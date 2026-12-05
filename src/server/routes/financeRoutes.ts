import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { Router } from 'express';
import { getDb, withTransaction } from '../db.ts';
import { recordAuditLog, requireAuth, requireBusinessAccess, type AuthedRequest } from '../tenant.ts';

function computeCashAndEquity(db: DatabaseSync, businessId: string) {
  const paymentBalances: Record<string, number> = {
    Cash: 0,
    'Mobile Money': 0,
    'Bank Transfer': 0,
    Card: 0,
  };

  const addMethod = (method: string, delta: number) => {
    const m = method || 'Cash';
    paymentBalances[m] = Number(((paymentBalances[m] || 0) + delta).toFixed(2));
  };

  // Net payments collected from valid completed/partially-refunded/refunded sales (subtracting change given back)
  const completedSales = db
    .prepare(
      `SELECT id, total, paid_amount, change_amount FROM sales
       WHERE business_id = ? AND status NOT IN ('cancelled', 'failed', 'pending')`
    )
    .all(businessId) as Array<Record<string, any>>;

  const paymentStmt = db.prepare('SELECT method, amount FROM payments WHERE sale_id = ? AND business_id = ?');
  for (const s of completedSales) {
    const salePayments = paymentStmt.all(s.id, businessId) as Array<Record<string, any>>;
    let remainingChange = Math.max(0, Number(s.change_amount || 0));
    if (salePayments.length === 0) {
      const net = Math.max(0, Math.min(Number(s.paid_amount || 0), Number(s.total || 0)));
      if (net > 0) addMethod('Cash', net);
    } else {
      // Deduct change from Cash first if present, then remaining methods
      const sorted = [...salePayments].sort((a, b) => (a.method === 'Cash' ? -1 : b.method === 'Cash' ? 1 : 0));
      for (const p of sorted) {
        let amt = Math.max(0, Number(p.amount || 0));
        if (remainingChange > 0) {
          const d = Math.min(amt, remainingChange);
          amt -= d;
          remainingChange -= d;
        }
        if (amt > 0) addMethod(String(p.method || 'Cash'), amt);
      }
    }
  }

  // Subtract refunds (default Cash if no linked sale payment method)
  const refundRows = db
    .prepare(
      `SELECT r.total_refund,
              COALESCE((SELECT p.method FROM payments p WHERE p.sale_id = r.sale_id LIMIT 1), 'Cash') AS method
       FROM refunds r WHERE r.business_id = ?`
    )
    .all(businessId) as Array<Record<string, any>>;
  for (const r of refundRows) {
    addMethod(String(r.method || 'Cash'), -Number(r.total_refund || 0));
  }

  // Capital contributions (+) and withdrawals (-) kept strictly separate from sales revenue
  const capitalRows = db
    .prepare('SELECT entry_type, amount, payment_method FROM capital_entries WHERE business_id = ?')
    .all(businessId) as Array<Record<string, any>>;
  let ownerCapital = 0;
  for (const c of capitalRows) {
    const amt = Number(c.amount || 0);
    if (c.entry_type === 'CONTRIBUTION') {
      ownerCapital += amt;
      addMethod(String(c.payment_method || 'Cash'), amt);
    } else {
      ownerCapital -= amt;
      addMethod(String(c.payment_method || 'Cash'), -amt);
    }
  }

  // Operating expenses (-)
  const expenseRows = db
    .prepare('SELECT amount, payment_method FROM expenses WHERE business_id = ?')
    .all(businessId) as Array<Record<string, any>>;
  for (const e of expenseRows) {
    addMethod(String(e.payment_method || 'Cash'), -Number(e.amount || 0));
  }

  // Supplier payments (-)
  const supPayRows = db
    .prepare('SELECT amount, method FROM supplier_payments WHERE business_id = ?')
    .all(businessId) as Array<Record<string, any>>;
  for (const sp of supPayRows) {
    addMethod(String(sp.method || 'Cash'), -Number(sp.amount || 0));
  }

  // Customer debt repayments (+)
  const custPayRows = db
    .prepare(
      `SELECT amount FROM customer_transactions WHERE business_id = ? AND transaction_type = 'PAYMENT'`
    )
    .all(businessId) as Array<Record<string, any>>;
  for (const cp of custPayRows) {
    addMethod('Cash', Number(cp.amount || 0));
  }

  const availableCashBalance = Number(
    Object.values(paymentBalances)
      .reduce((sum, v) => sum + v, 0)
      .toFixed(2)
  );

  // All-time retained earnings (Net Profit accumulated, separate from owner capital)
  const allSalesAgg = db
    .prepare(
      `SELECT COALESCE(SUM(total), 0) AS rev, COALESCE(SUM(cogs_total), 0) AS cogs
       FROM sales WHERE business_id = ? AND status NOT IN ('cancelled', 'failed', 'pending')`
    )
    .get(businessId) as Record<string, any>;
  const allRefundsAgg = db
    .prepare(
      `SELECT COALESCE(SUM(total_refund), 0) AS ref, COALESCE(SUM(cogs_reversed), 0) AS cogs_rev
       FROM refunds WHERE business_id = ?`
    )
    .get(businessId) as Record<string, any>;
  const allExpAmt = Number(
    (
      db.prepare('SELECT COALESCE(SUM(amount), 0) AS amt FROM expenses WHERE business_id = ?').get(businessId) as Record<
        string,
        any
      >
    )?.amt ?? 0
  );

  const allTimeRevenue = Math.max(0, Number(allSalesAgg?.rev ?? 0) - Number(allRefundsAgg?.ref ?? 0));
  const allTimeCogs = Math.max(0, Number(allSalesAgg?.cogs ?? 0) - Number(allRefundsAgg?.cogs_rev ?? 0));
  const retainedEarnings = Number((allTimeRevenue - allTimeCogs - allExpAmt).toFixed(2));
  const totalEquity = Number((ownerCapital + retainedEarnings).toFixed(2));

  return {
    availableCashBalance,
    paymentBalances,
    ownerCapital: Number(ownerCapital.toFixed(2)),
    retainedEarnings,
    totalEquity,
  };
}

export function createFinanceRouter(): Router {
  const router = Router();

  // Dashboard aggregated KPIs (100% real DB queries)
  router.get('/:slug/dashboard', requireAuth, requireBusinessAccess('dashboard.view'), (req: AuthedRequest, res) => {
    const db = req.db ?? getDb();
    const business = req.business!;
    const fromDate = String(req.query.from || '').trim();
    const toDate = String(req.query.to || '').trim();
    const branchId = String(req.query.branchId || '').trim();
    const todayStr = new Date().toISOString().slice(0, 10);

    const totalProducts =
      db.prepare(`SELECT COUNT(*) AS cnt FROM products WHERE business_id = ? AND status = 'active'`).get(business.id)
        ?.cnt ?? 0;
    const totalCategories =
      db.prepare('SELECT COUNT(*) AS cnt FROM categories WHERE business_id = ?').get(business.id)?.cnt ?? 0;

    const batchRows = db
      .prepare(
        `SELECT pb.*, p.name AS product_name, p.min_stock_level
         FROM product_batches pb
         JOIN products p ON p.id = pb.product_id
         WHERE pb.business_id = ? ${branchId ? 'AND pb.branch_id = ?' : ''}`
      )
      .all(...(branchId ? [business.id, branchId] : [business.id]));

    let totalStockQuantity = 0;
    let totalInventoryValue = 0;
    let expiredProductsCount = 0;
    let expiringProductsCount = 0;
    const settings = db.prepare('SELECT expiry_warning_days FROM business_settings WHERE business_id = ?').get(business.id);
    const warningDays = Number(settings?.expiry_warning_days ?? 30);

    for (const b of batchRows) {
      const rem = Number(b.remaining_quantity);
      if (rem <= 0) continue;
      totalStockQuantity += rem;
      totalInventoryValue += rem * Number(b.purchase_price || 0);
      if (b.expiration_date) {
        const diff = Math.ceil(
          (new Date(`${b.expiration_date}T00:00:00Z`).getTime() - new Date(`${todayStr}T00:00:00Z`).getTime()) /
            (1000 * 60 * 60 * 24)
        );
        if (diff < 0) expiredProductsCount += 1;
        else if (diff <= warningDays) expiringProductsCount += 1;
      }
    }

    const lowStockProducts = db
      .prepare(
        `SELECT p.id, p.name, p.sku, p.min_stock_level,
                COALESCE((SELECT SUM(pb.remaining_quantity) FROM product_batches pb WHERE pb.product_id = p.id), 0) AS total_stock
         FROM products p
         WHERE p.business_id = ? AND p.status = 'active'`
      )
      .all(business.id)
      .filter((p) => Number(p.total_stock) <= Number(p.min_stock_level));

    const dateFilterSql =
      fromDate && toDate
        ? `AND date(created_at) >= ? AND date(created_at) <= ?`
        : fromDate
        ? `AND date(created_at) >= ?`
        : '';
    const dateParams = fromDate && toDate ? [fromDate, toDate] : fromDate ? [fromDate] : [];

    const branchSql = branchId ? 'AND branch_id = ?' : '';
    const branchParams = branchId ? [branchId] : [];

    const validSalesSql = `status NOT IN ('cancelled', 'failed', 'pending')`;

    const todaySalesRaw =
      db
        .prepare(
          `SELECT COALESCE(SUM(total), 0) AS amt FROM sales WHERE business_id = ? AND date(created_at) = ? AND ${validSalesSql} ${branchSql}`
        )
        .get(business.id, todayStr, ...branchParams)?.amt ?? 0;
    const todayRefunds =
      db
        .prepare(`SELECT COALESCE(SUM(total_refund), 0) AS amt FROM refunds WHERE business_id = ? AND date(created_at) = ?`)
        .get(business.id, todayStr)?.amt ?? 0;
    const todaySales = Math.max(0, Number(todaySalesRaw) - Number(todayRefunds));

    const weeklySalesRaw =
      db
        .prepare(
          `SELECT COALESCE(SUM(total), 0) AS amt FROM sales WHERE business_id = ? AND date(created_at) >= date(?, '-7 days') AND ${validSalesSql} ${branchSql}`
        )
        .get(business.id, todayStr, ...branchParams)?.amt ?? 0;
    const weeklyRefunds =
      db
        .prepare(
          `SELECT COALESCE(SUM(total_refund), 0) AS amt FROM refunds WHERE business_id = ? AND date(created_at) >= date(?, '-7 days')`
        )
        .get(business.id, todayStr)?.amt ?? 0;
    const weeklySales = Math.max(0, Number(weeklySalesRaw) - Number(weeklyRefunds));

    const monthlySalesRaw =
      db
        .prepare(
          `SELECT COALESCE(SUM(total), 0) AS amt FROM sales WHERE business_id = ? AND date(created_at) >= date(?, '-30 days') AND ${validSalesSql} ${branchSql}`
        )
        .get(business.id, todayStr, ...branchParams)?.amt ?? 0;
    const monthlyRefunds =
      db
        .prepare(
          `SELECT COALESCE(SUM(total_refund), 0) AS amt FROM refunds WHERE business_id = ? AND date(created_at) >= date(?, '-30 days')`
        )
        .get(business.id, todayStr)?.amt ?? 0;
    const monthlySales = Math.max(0, Number(monthlySalesRaw) - Number(monthlyRefunds));

    const periodSales = db
      .prepare(
        `SELECT COALESCE(SUM(total), 0) AS revenue, COALESCE(SUM(cogs_total), 0) AS cogs
         FROM sales WHERE business_id = ? AND ${validSalesSql} ${dateFilterSql} ${branchSql}`
      )
      .get(business.id, ...dateParams, ...branchParams);

    const periodRefunds = db
      .prepare(
        `SELECT COALESCE(SUM(total_refund), 0) AS amt, COALESCE(SUM(cogs_reversed), 0) AS cogs_rev
         FROM refunds WHERE business_id = ? ${dateFilterSql}`
      )
      .get(business.id, ...dateParams);

    const expenseDateSql =
      fromDate && toDate
        ? `AND expense_date >= ? AND expense_date <= ?`
        : fromDate
        ? `AND expense_date >= ?`
        : '';
    const totalExpenses =
      db
        .prepare(
          `SELECT COALESCE(SUM(amount), 0) AS amt FROM expenses WHERE business_id = ? ${expenseDateSql} ${branchSql}`
        )
        .get(business.id, ...dateParams, ...branchParams)?.amt ?? 0;

    const revenue = Math.max(0, Number(periodSales?.revenue ?? 0) - Number(periodRefunds?.amt ?? 0));
    const cogs = Math.max(0, Number(periodSales?.cogs ?? 0) - Number(periodRefunds?.cogs_rev ?? 0));
    const grossProfit = revenue - cogs;
    const netProfit = grossProfit - Number(totalExpenses);
    const cashAndEquity = computeCashAndEquity(db, business.id);
    const hasFinancialAccess = req.permissions?.has('reports.financial') ?? false;

    const recentTransactions = db
      .prepare(
        `SELECT s.id, s.transaction_number, s.total, s.status, s.created_at, u.full_name AS cashier_name
         FROM sales s JOIN users u ON u.id = s.cashier_id
         WHERE s.business_id = ? AND s.${validSalesSql} ORDER BY s.created_at DESC LIMIT 6`
      )
      .all(business.id);

    const recentMovements = db
      .prepare(
        `SELECT sm.id, sm.movement_type, sm.quantity, sm.reason, sm.created_at, p.name AS product_name
         FROM stock_movements sm JOIN products p ON p.id = sm.product_id
         WHERE sm.business_id = ? ORDER BY sm.created_at DESC LIMIT 6`
      )
      .all(business.id);

    const bestSelling = db
      .prepare(
        `SELECT si.product_name, SUM(si.quantity) AS units_sold, SUM(si.line_total) AS revenue
         FROM sale_items si
         JOIN sales s ON s.id = si.sale_id
         WHERE si.business_id = ? AND s.${validSalesSql}
         GROUP BY si.product_name
         ORDER BY units_sold DESC LIMIT 6`
      )
      .all(business.id);

    return res.json({
      hasFinancialAccess,
      metrics: {
        totalProducts,
        totalCategories,
        totalStockQuantity,
        totalInventoryValue,
        todaySales,
        weeklySales,
        monthlySales,
        revenue,
        cogs: hasFinancialAccess ? cogs : null,
        grossProfit: hasFinancialAccess ? grossProfit : null,
        totalExpenses: hasFinancialAccess ? Number(totalExpenses) : null,
        netProfit: hasFinancialAccess ? netProfit : null,
        availableCashBalance: hasFinancialAccess ? cashAndEquity.availableCashBalance : null,
        paymentBalances: hasFinancialAccess ? cashAndEquity.paymentBalances : null,
        ownerCapital: hasFinancialAccess ? cashAndEquity.ownerCapital : null,
        retainedEarnings: hasFinancialAccess ? cashAndEquity.retainedEarnings : null,
        totalEquity: hasFinancialAccess ? cashAndEquity.totalEquity : null,
        lowStockCount: lowStockProducts.length,
        expiringCount: expiringProductsCount,
        expiredCount: expiredProductsCount,
      },
      lowStockProducts,
      recentTransactions,
      recentMovements,
      bestSelling,
    });
  });

  // Expenses
  router.get('/:slug/expenses', requireAuth, requireBusinessAccess('expenses.manage'), (req: AuthedRequest, res) => {
    const db = req.db ?? getDb();
    const business = req.business!;
    const expenses = db
      .prepare(
        `SELECT e.*, u.full_name AS user_name, br.name AS branch_name
         FROM expenses e
         JOIN users u ON u.id = e.user_id
         LEFT JOIN branches br ON br.id = e.branch_id
         WHERE e.business_id = ?
         ORDER BY e.expense_date DESC, e.created_at DESC LIMIT 150`
      )
      .all(business.id);
    return res.json({ expenses });
  });

  router.post('/:slug/expenses', requireAuth, requireBusinessAccess('expenses.manage'), (req: AuthedRequest, res) => {
    const db = req.db ?? getDb();
    const business = req.business!;
    const user = req.user!;
    const body = req.body ?? {};
    const category = String(body.category || 'Other').trim();
    const amount = Number(body.amount || 0);
    const expenseDate = String(body.expenseDate || new Date().toISOString().slice(0, 10));
    const description = String(body.description || '').trim();
    const paymentMethod = String(body.paymentMethod || 'Cash').trim();

    if (amount <= 0) return res.status(400).json({ error: 'Expense amount must be positive' });

    const id = randomUUID();
    withTransaction(db, () => {
      db.prepare(
        `INSERT INTO expenses (id, business_id, branch_id, category, amount, expense_date, description, payment_method, attachment_name, user_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        id,
        business.id,
        body.branchId || null,
        category,
        amount,
        expenseDate,
        description,
        paymentMethod,
        String(body.attachmentName || ''),
        user.id
      );

      const insLedger = db.prepare(
        `INSERT INTO financial_ledger (id, business_id, account_code, payment_method, debit, credit, amount_signed, reference_type, reference_id, description, user_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      );
      insLedger.run(randomUUID(), business.id, 'EXPENSES', '', amount, 0, amount, 'EXPENSE', id, `${category}: ${description}`, user.id);
      insLedger.run(randomUUID(), business.id, 'CASH_AND_BANK', paymentMethod, 0, amount, -amount, 'EXPENSE', id, `Expense paid (${category})`, user.id);
      insLedger.run(randomUUID(), business.id, 'RETAINED_EARNINGS', '', amount, 0, -amount, 'EXPENSE', id, `Expense impact on net profit (${category})`, user.id);

      recordAuditLog(db, {
        businessId: business.id,
        userId: user.id,
        action: 'EXPENSE_REGISTERED',
        recordId: id,
        newValue: { category, amount, expenseDate },
      });
    });

    return res.status(201).json({ expense: db.prepare('SELECT * FROM expenses WHERE id = ?').get(id) });
  });

  // Daily Cash Closing Sessions
  router.get('/:slug/cash-sessions', requireAuth, requireBusinessAccess('pos.use'), (req: AuthedRequest, res) => {
    const db = req.db ?? getDb();
    const business = req.business!;
    const sessions = db
      .prepare(
        `SELECT cs.*, u.full_name AS opened_by_name
         FROM cash_sessions cs
         JOIN users u ON u.id = cs.opened_by
         WHERE cs.business_id = ?
         ORDER BY cs.opened_at DESC LIMIT 50`
      )
      .all(business.id);
    return res.json({ sessions });
  });

  router.post('/:slug/cash-sessions/open', requireAuth, requireBusinessAccess('pos.use'), (req: AuthedRequest, res) => {
    const db = req.db ?? getDb();
    const business = req.business!;
    const user = req.user!;
    const openingCash = Math.max(0, Number(req.body?.openingCash || 0));
    const id = randomUUID();
    db.prepare(
      `INSERT INTO cash_sessions (id, business_id, branch_id, opened_by, opening_cash, status)
       VALUES (?, ?, ?, ?, ?, 'open')`
    ).run(id, business.id, req.body?.branchId || null, user.id, openingCash);
    return res.status(201).json({ session: db.prepare('SELECT * FROM cash_sessions WHERE id = ?').get(id) });
  });

  router.post('/:slug/cash-sessions/:id/close', requireAuth, requireBusinessAccess('pos.use'), (req: AuthedRequest, res) => {
    const db = req.db ?? getDb();
    const business = req.business!;
    const sessionId = String(req.params.id);
    const closingCash = Math.max(0, Number(req.body?.closingCash || 0));
    const session = db.prepare('SELECT * FROM cash_sessions WHERE id = ? AND business_id = ?').get(sessionId, business.id);
    if (!session) return res.status(404).json({ error: 'Cash session not found' });

    const cashSales =
      db
        .prepare(
          `SELECT COALESCE(SUM(p.amount), 0) AS amt
           FROM payments p
           JOIN sales s ON s.id = p.sale_id
           WHERE p.business_id = ? AND p.method = 'Cash' AND s.created_at >= ?`
        )
        .get(business.id, session.opened_at)?.amt ?? 0;

    const expectedCash = Number(session.opening_cash) + Number(cashSales);
    db.prepare(
      `UPDATE cash_sessions SET closing_cash = ?, expected_cash = ?, status = 'closed', closed_at = datetime('now') WHERE id = ?`
    ).run(closingCash, expectedCash, sessionId);

    return res.json({ session: db.prepare('SELECT * FROM cash_sessions WHERE id = ?').get(sessionId) });
  });

  // Reports & Financial Summary + Backup Export
  router.get('/:slug/reports', requireAuth, requireBusinessAccess('reports.view'), (req: AuthedRequest, res) => {
    const db = req.db ?? getDb();
    const business = req.business!;
    const hasFinancialAccess = req.permissions?.has('reports.financial') ?? false;
    const fromDate = String(req.query.from || '').trim();
    const toDate = String(req.query.to || '').trim();
    const branchId = String(req.query.branchId || '').trim();

    const dateFilter =
      fromDate && toDate ? 'AND date(s.created_at) >= ? AND date(s.created_at) <= ?' : '';
    const params = fromDate && toDate ? [business.id, fromDate, toDate] : [business.id];

    const salesReport = db
      .prepare(
        `SELECT s.transaction_number, s.created_at, s.subtotal, s.discount, s.tax, s.total, s.cogs_total, s.status,
                u.full_name AS cashier_name, br.name AS branch_name
         FROM sales s
         JOIN users u ON u.id = s.cashier_id
         LEFT JOIN branches br ON br.id = s.branch_id
         WHERE s.business_id = ? ${dateFilter} ${branchId ? 'AND s.branch_id = ?' : ''}
         ORDER BY s.created_at DESC LIMIT 300`
      )
      .all(...(branchId ? [...params, branchId] : params));

    const inventoryValuation = db
      .prepare(
        `SELECT p.name, p.sku, c.name AS category_name,
                COALESCE(SUM(pb.remaining_quantity), 0) AS quantity_on_hand,
                COALESCE(SUM(pb.remaining_quantity * pb.purchase_price), 0) AS cost_value,
                COALESCE(SUM(pb.remaining_quantity * p.selling_price), 0) AS retail_value
         FROM products p
         LEFT JOIN categories c ON c.id = p.category_id
         LEFT JOIN product_batches pb ON pb.product_id = p.id
         WHERE p.business_id = ?
         GROUP BY p.id
         ORDER BY cost_value DESC`
      )
      .all(business.id);

    const employeeActivity = db
      .prepare(
        `SELECT u.full_name, u.email, r.name AS role_name,
                (SELECT COUNT(*) FROM sales s WHERE s.business_id = ? AND s.cashier_id = u.id) AS sales_count,
                (SELECT COALESCE(SUM(s.total), 0) FROM sales s WHERE s.business_id = ? AND s.cashier_id = u.id) AS sales_total
         FROM business_members bm
         JOIN users u ON u.id = bm.user_id
         JOIN roles r ON r.id = bm.role_id
         WHERE bm.business_id = ?`
      )
      .all(business.id, business.id, business.id);

    const branchPerformance = db
      .prepare(
        `SELECT br.name, br.address,
                COALESCE((SELECT SUM(s.total) FROM sales s WHERE s.branch_id = br.id), 0) AS revenue,
                COALESCE((SELECT SUM(e.amount) FROM expenses e WHERE e.branch_id = br.id), 0) AS expenses
         FROM branches br WHERE br.business_id = ?`
      )
      .all(business.id);

    let financialSummary = null;
    let capitalEntries: Array<Record<string, any>> = [];
    let ledgerEntries: Array<Record<string, any>> = [];

    if (hasFinancialAccess) {
      const validSales = salesReport.filter((s: any) => !['cancelled', 'failed', 'pending'].includes(s.status));
      const salesGrossTotal = validSales.reduce((sum, s) => sum + Number(s.total), 0);
      const salesCogsTotal = validSales.reduce((sum, s) => sum + Number(s.cogs_total), 0);
      const refundFilter =
        fromDate && toDate ? 'AND date(created_at) >= ? AND date(created_at) <= ?' : '';
      const refundParams = fromDate && toDate ? [business.id, fromDate, toDate] : [business.id];
      const refundsAgg = db
        .prepare(
          `SELECT COALESCE(SUM(total_refund), 0) AS amt, COALESCE(SUM(cogs_reversed), 0) AS cogs_rev
           FROM refunds WHERE business_id = ? ${refundFilter}`
        )
        .get(...refundParams) as Record<string, any>;

      const totalRevenue = Math.max(0, salesGrossTotal - Number(refundsAgg?.amt ?? 0));
      const totalCogs = Math.max(0, salesCogsTotal - Number(refundsAgg?.cogs_rev ?? 0));
      const expenseSum =
        db.prepare('SELECT COALESCE(SUM(amount), 0) AS amt FROM expenses WHERE business_id = ?').get(business.id)?.amt ?? 0;
      const supplierBalances =
        db.prepare('SELECT COALESCE(SUM(balance), 0) AS amt FROM suppliers WHERE business_id = ?').get(business.id)?.amt ?? 0;
      const customerBalances =
        db.prepare('SELECT COALESCE(SUM(balance), 0) AS amt FROM customers WHERE business_id = ?').get(business.id)?.amt ?? 0;
      const grossProfit = totalRevenue - totalCogs;
      const netProfit = grossProfit - Number(expenseSum);
      const cashAndEquity = computeCashAndEquity(db, business.id);

      financialSummary = {
        totalRevenue,
        totalCogs,
        grossProfit,
        totalExpenses: Number(expenseSum),
        netProfit,
        supplierBalances: Number(supplierBalances),
        customerBalances: Number(customerBalances),
        availableCashBalance: cashAndEquity.availableCashBalance,
        paymentBalances: cashAndEquity.paymentBalances,
        ownerCapital: cashAndEquity.ownerCapital,
        retainedEarnings: cashAndEquity.retainedEarnings,
        totalEquity: cashAndEquity.totalEquity,
      };

      capitalEntries = db
        .prepare(
          `SELECT ce.*, u.full_name AS recorded_by_name
           FROM capital_entries ce
           JOIN users u ON u.id = ce.recorded_by
           WHERE ce.business_id = ?
           ORDER BY ce.created_at DESC LIMIT 50`
        )
        .all(business.id);

      ledgerEntries = db
        .prepare(
          `SELECT fl.*, u.full_name AS user_name
           FROM financial_ledger fl
           JOIN users u ON u.id = fl.user_id
           WHERE fl.business_id = ?
           ORDER BY fl.created_at DESC LIMIT 80`
        )
        .all(business.id);
    }

    return res.json({
      hasFinancialAccess,
      financialSummary,
      capitalEntries,
      ledgerEntries,
      salesReport,
      inventoryValuation,
      employeeActivity,
      branchPerformance,
    });
  });

  // Owner Capital & Equity Contributions / Withdrawals (Strictly restricted to settings.manage / Owner)
  router.get('/:slug/capital', requireAuth, requireBusinessAccess('reports.financial'), (req: AuthedRequest, res) => {
    const db = req.db ?? getDb();
    const business = req.business!;
    const entries = db
      .prepare(
        `SELECT ce.*, u.full_name AS recorded_by_name
         FROM capital_entries ce JOIN users u ON u.id = ce.recorded_by
         WHERE ce.business_id = ? ORDER BY ce.created_at DESC LIMIT 100`
      )
      .all(business.id);
    const ledger = db
      .prepare(
        `SELECT fl.*, u.full_name AS user_name
         FROM financial_ledger fl JOIN users u ON u.id = fl.user_id
         WHERE fl.business_id = ? ORDER BY fl.created_at DESC LIMIT 100`
      )
      .all(business.id);
    return res.json({ entries, ledger, summary: computeCashAndEquity(db, business.id) });
  });

  router.post('/:slug/capital', requireAuth, requireBusinessAccess('settings.manage'), (req: AuthedRequest, res) => {
    const db = req.db ?? getDb();
    const business = req.business!;
    const user = req.user!;
    const entryType = req.body?.entryType === 'WITHDRAWAL' ? 'WITHDRAWAL' : 'CONTRIBUTION';
    const amount = Number(req.body?.amount || 0);
    const paymentMethod = String(req.body?.paymentMethod || 'Cash').trim();
    const note = String(req.body?.note || '').trim();

    if (amount <= 0) {
      return res.status(400).json({ error: 'Capital amount must be positive' });
    }

    const id = randomUUID();
    withTransaction(db, () => {
      db.prepare(
        `INSERT INTO capital_entries (id, business_id, entry_type, amount, payment_method, note, recorded_by)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      ).run(id, business.id, entryType, amount, paymentMethod, note, user.id);

      const insLedger = db.prepare(
        `INSERT INTO financial_ledger (id, business_id, account_code, payment_method, debit, credit, amount_signed, reference_type, reference_id, description, user_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      );
      if (entryType === 'CONTRIBUTION') {
        insLedger.run(randomUUID(), business.id, 'CASH_AND_BANK', paymentMethod, amount, 0, amount, 'CAPITAL', id, note || 'Owner capital contribution', user.id);
        insLedger.run(randomUUID(), business.id, 'OWNER_CAPITAL', '', 0, amount, amount, 'CAPITAL', id, note || 'Owner capital contribution', user.id);
      } else {
        insLedger.run(randomUUID(), business.id, 'CASH_AND_BANK', paymentMethod, 0, amount, -amount, 'CAPITAL', id, note || 'Owner capital withdrawal', user.id);
        insLedger.run(randomUUID(), business.id, 'OWNER_CAPITAL', '', amount, 0, -amount, 'CAPITAL', id, note || 'Owner capital withdrawal', user.id);
      }

      recordAuditLog(db, {
        businessId: business.id,
        userId: user.id,
        action: entryType === 'CONTRIBUTION' ? 'CAPITAL_CONTRIBUTION' : 'CAPITAL_WITHDRAWAL',
        recordId: id,
        newValue: { entryType, amount, paymentMethod, note },
      });
    });

    return res.status(201).json({
      entry: db.prepare('SELECT * FROM capital_entries WHERE id = ?').get(id),
      summary: computeCashAndEquity(db, business.id),
    });
  });

  // Full Business Data Backup Export (Owner / settings.manage)
  router.get('/:slug/backup', requireAuth, requireBusinessAccess('settings.manage'), (req: AuthedRequest, res) => {
    const db = req.db ?? getDb();
    const business = req.business!;
    const payload = {
      exportedAt: new Date().toISOString(),
      business,
      categories: db.prepare('SELECT * FROM categories WHERE business_id = ?').all(business.id),
      units: db.prepare('SELECT * FROM units WHERE business_id = ?').all(business.id),
      products: db.prepare('SELECT * FROM products WHERE business_id = ?').all(business.id),
      batches: db.prepare('SELECT * FROM product_batches WHERE business_id = ?').all(business.id),
      suppliers: db.prepare('SELECT * FROM suppliers WHERE business_id = ?').all(business.id),
      customers: db.prepare('SELECT * FROM customers WHERE business_id = ?').all(business.id),
      sales: db.prepare('SELECT * FROM sales WHERE business_id = ?').all(business.id),
      expenses: db.prepare('SELECT * FROM expenses WHERE business_id = ?').all(business.id),
    };
    return res.json(payload);
  });

  return router;
}
