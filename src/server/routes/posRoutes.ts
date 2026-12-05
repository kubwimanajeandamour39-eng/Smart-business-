import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { Router } from 'express';
import { getDb, withTransaction } from '../db.ts';
import {
  createNotification,
  evaluateRuleBasedNotifications,
  recordAuditLog,
  requireAuth,
  requireBusinessAccess,
  type AuthedRequest,
} from '../tenant.ts';

export function allocateFefoBatches(
  db: DatabaseSync,
  businessId: string,
  productId: string,
  baseQtyNeeded: number,
  userId: string,
  relatedTransactionId: string,
  reason: string,
  allowNegativeStock = false
): { totalCost: number; allocations: Array<{ batchId: string; quantity: number; unitCost: number }> } {
  const todayStr = new Date().toISOString().slice(0, 10);

  // FEFO: earliest non-expired batch first; products with no expiration date come after dated batches in FIFO order
  const eligibleBatches = db
    .prepare(
      `SELECT * FROM product_batches
       WHERE business_id = ? AND product_id = ? AND remaining_quantity > 0
         AND (expiration_date IS NULL OR expiration_date = '' OR expiration_date >= ?)
       ORDER BY CASE WHEN expiration_date IS NULL OR expiration_date = '' THEN 1 ELSE 0 END ASC,
                expiration_date ASC,
                date_received ASC,
                created_at ASC`
    )
    .all(businessId, productId, todayStr) as Array<Record<string, any>>;

  const totalEligible = eligibleBatches.reduce((sum, b) => sum + Number(b.remaining_quantity), 0);
  const prod = db.prepare('SELECT name, purchase_price FROM products WHERE id = ? AND business_id = ?').get(
    productId,
    businessId
  ) as Record<string, any> | undefined;

  if (totalEligible < baseQtyNeeded) {
    const expiredOnlyQty = Number(
      (
        db
          .prepare(
            `SELECT COALESCE(SUM(remaining_quantity), 0) AS qty FROM product_batches
             WHERE business_id = ? AND product_id = ? AND remaining_quantity > 0
               AND expiration_date IS NOT NULL AND expiration_date != '' AND expiration_date < ?`
          )
          .get(businessId, productId, todayStr) as Record<string, any> | undefined
      )?.qty ?? 0
    );

    if (expiredOnlyQty > 0 && totalEligible + expiredOnlyQty >= baseQtyNeeded) {
      throw new Error(`Cannot sell "${prod?.name || 'Product'}": available stock is expired`);
    }
    if (!allowNegativeStock) {
      throw new Error(
        `Insufficient non-expired stock for "${prod?.name || 'Product'}" (needed ${baseQtyNeeded}, available ${totalEligible})`
      );
    }
  }

  let remainingToAllocate = baseQtyNeeded;
  let totalCost = 0;
  const allocations: Array<{ batchId: string; quantity: number; unitCost: number }> = [];

  for (const batch of eligibleBatches) {
    if (remainingToAllocate <= 0) break;
    const avail = Number(batch.remaining_quantity);
    const take = Math.min(avail, remainingToAllocate);
    const unitCost = Number(batch.purchase_price || 0);

    db.prepare('UPDATE product_batches SET remaining_quantity = remaining_quantity - ? WHERE id = ? AND business_id = ?').run(
      take,
      batch.id,
      businessId
    );
    db.prepare(
      `INSERT INTO stock_movements (id, business_id, product_id, batch_id, branch_id, warehouse_id, movement_type, quantity, reason, related_transaction_id, user_id)
       VALUES (?, ?, ?, ?, ?, ?, 'SALE', ?, ?, ?, ?)`
    ).run(
      randomUUID(),
      businessId,
      productId,
      batch.id,
      batch.branch_id ?? null,
      batch.warehouse_id ?? null,
      -take,
      reason,
      relatedTransactionId,
      userId
    );

    totalCost += take * unitCost;
    allocations.push({ batchId: String(batch.id), quantity: take, unitCost });
    remainingToAllocate -= take;
  }

  // Only reachable when owner explicitly enabled allow_negative_stock
  if (remainingToAllocate > 0 && allowNegativeStock) {
    const unitCost = Number(prod?.purchase_price || 0);
    const shortfallBatchId = randomUUID();
    db.prepare(
      `INSERT INTO product_batches (id, business_id, product_id, batch_number, quantity_received, remaining_quantity, date_received, purchase_date, expiration_date, purchase_price, registered_by)
       VALUES (?, ?, ?, ?, 0, ?, ?, ?, NULL, ?, ?)`
    ).run(
      shortfallBatchId,
      businessId,
      productId,
      `NEG-${Date.now().toString(36).toUpperCase()}`,
      -remainingToAllocate,
      todayStr,
      todayStr,
      unitCost,
      userId
    );
    db.prepare(
      `INSERT INTO stock_movements (id, business_id, product_id, batch_id, movement_type, quantity, reason, related_transaction_id, user_id)
       VALUES (?, ?, ?, ?, 'SALE', ?, ?, ?, ?)`
    ).run(
      randomUUID(),
      businessId,
      productId,
      shortfallBatchId,
      -remainingToAllocate,
      reason,
      relatedTransactionId,
      userId
    );
    totalCost += remainingToAllocate * unitCost;
    allocations.push({ batchId: shortfallBatchId, quantity: remainingToAllocate, unitCost });
  }

  return { totalCost, allocations };
}

export function resolveUnitMultiplier(
  db: DatabaseSync,
  businessId: string,
  baseUnitId: string,
  selectedUnitId?: string | null
): { multiplier: number; unitId: string; unitName: string } {
  const baseUnit = db.prepare('SELECT id, name FROM units WHERE id = ? AND business_id = ?').get(baseUnitId, businessId) as
    | Record<string, any>
    | undefined;
  if (!selectedUnitId || selectedUnitId === baseUnitId) {
    return { multiplier: 1, unitId: baseUnitId, unitName: String(baseUnit?.name || 'Unit') };
  }
  const conv = db
    .prepare(
      'SELECT multiplier FROM unit_conversions WHERE business_id = ? AND from_unit_id = ? AND to_unit_id = ?'
    )
    .get(businessId, selectedUnitId, baseUnitId) as Record<string, any> | undefined;
  const selectedUnit = db.prepare('SELECT id, name FROM units WHERE id = ? AND business_id = ?').get(selectedUnitId, businessId) as
    | Record<string, any>
    | undefined;
  if (conv && Number(conv.multiplier) > 0) {
    return { multiplier: Number(conv.multiplier), unitId: selectedUnitId, unitName: String(selectedUnit?.name || 'Unit') };
  }
  const rev = db
    .prepare(
      'SELECT multiplier FROM unit_conversions WHERE business_id = ? AND from_unit_id = ? AND to_unit_id = ?'
    )
    .get(businessId, baseUnitId, selectedUnitId) as Record<string, any> | undefined;
  if (rev && Number(rev.multiplier) > 0) {
    return { multiplier: 1 / Number(rev.multiplier), unitId: selectedUnitId, unitName: String(selectedUnit?.name || 'Unit') };
  }
  return { multiplier: 1, unitId: selectedUnitId, unitName: String(selectedUnit?.name || 'Unit') };
}

export function createPosRouter(): Router {
  const router = Router();

  // Checkout / Create Sale (Atomic transaction, FEFO, Unit conversions, Split payments, Idempotency)
  router.post('/:slug/sales', requireAuth, requireBusinessAccess('pos.use'), (req: AuthedRequest, res) => {
    const db = req.db ?? getDb();
    const business = req.business!;
    const user = req.user!;
    const body = req.body ?? {};

    const items: Array<{ productId: string; quantity: number; unitId?: string; unitPrice?: number }> = Array.isArray(
      body.items
    )
      ? body.items
      : [];
    const payments: Array<{ method: string; amount: number; reference?: string }> = Array.isArray(body.payments)
      ? body.payments
      : [];
    const idempotencyKey = String(body.idempotencyKey || randomUUID());
    const discount = Math.max(0, Number(body.discount || 0));
    const applyTax = Boolean(body.applyTax);
    const customerId = body.customerId ? String(body.customerId) : null;
    const branchId = body.branchId ? String(body.branchId) : req.membership?.branchId || null;

    if (items.length === 0) {
      return res.status(400).json({ error: 'Cart must contain at least one product' });
    }

    // Duplicate-click / retry protection
    const existingSale = db
      .prepare('SELECT * FROM sales WHERE business_id = ? AND idempotency_key = ?')
      .get(business.id, idempotencyKey) as Record<string, any> | undefined;
    if (existingSale) {
      const saleItems = db.prepare('SELECT * FROM sale_items WHERE sale_id = ?').all(existingSale.id);
      const salePayments = db.prepare('SELECT * FROM payments WHERE sale_id = ?').all(existingSale.id);
      return res.json({ sale: existingSale, items: saleItems, payments: salePayments, deduplicated: true });
    }

    const settings = db
      .prepare('SELECT tax_rate, notify_sales, allow_negative_stock FROM business_settings WHERE business_id = ?')
      .get(business.id) as Record<string, any> | undefined;
    const taxRate = applyTax ? Number(settings?.tax_rate ?? 0) : 0;
    const allowNegativeStock = Boolean(settings?.allow_negative_stock);

    const saleId = randomUUID();
    const dateStamp = new Date().toISOString().slice(0, 10).replace(/-/g, '');
    const countToday =
      db.prepare('SELECT COUNT(*) AS cnt FROM sales WHERE business_id = ?').get(business.id)?.cnt ?? 0;
    const transactionNumber = `TXN-${dateStamp}-${String(Number(countToday) + 1).padStart(4, '0')}`;

    try {
      const result = withTransaction(db, () => {
        let subtotal = 0;
        let cogsTotal = 0;
        const preparedItems: Array<{
          saleItemId: string;
          productId: string;
          productName: string;
          unitId: string;
          unitName: string;
          quantity: number;
          baseQty: number;
          unitPrice: number;
          lineTotal: number;
          cogsAmount: number;
          allocations: Array<{ batchId: string; quantity: number; unitCost: number }>;
        }> = [];

        for (const item of items) {
          const qty = Number(item.quantity || 0);
          if (qty <= 0) throw new Error('Item quantity must be positive');

          const product = db
            .prepare('SELECT * FROM products WHERE id = ? AND business_id = ? AND status = ?')
            .get(item.productId, business.id, 'active') as Record<string, any> | undefined;
          if (!product) {
            throw new Error('Selected product is unavailable or inactive');
          }

          const unitInfo = resolveUnitMultiplier(db, business.id, String(product.base_unit_id), item.unitId);
          const baseQty = qty * unitInfo.multiplier;
          const unitPrice =
            item.unitPrice !== undefined ? Number(item.unitPrice) : Number(product.selling_price) * unitInfo.multiplier;
          const lineTotal = qty * unitPrice;

          const fefo = allocateFefoBatches(
            db,
            business.id,
            String(product.id),
            baseQty,
            user.id,
            saleId,
            `POS Sale ${transactionNumber}`,
            allowNegativeStock
          );

          subtotal += lineTotal;
          cogsTotal += fefo.totalCost;

          preparedItems.push({
            saleItemId: randomUUID(),
            productId: String(product.id),
            productName: String(product.name),
            unitId: unitInfo.unitId,
            unitName: unitInfo.unitName,
            quantity: qty,
            baseQty,
            unitPrice,
            lineTotal,
            cogsAmount: fefo.totalCost,
            allocations: fefo.allocations,
          });
        }

        const taxableAmount = Math.max(0, subtotal - discount);
        const tax = Number(((taxableAmount * taxRate) / 100).toFixed(2));
        const total = Number((taxableAmount + tax).toFixed(2));
        const paidAmount = payments.reduce((sum, p) => sum + Math.max(0, Number(p.amount || 0)), 0);
        const changeAmount = paidAmount > total ? Number((paidAmount - total).toFixed(2)) : 0;

        if (paidAmount < total && !customerId) {
          throw new Error('Walk-in customers must pay the full total amount');
        }

        db.prepare(
          `INSERT INTO sales (id, business_id, branch_id, customer_id, cashier_id, transaction_number, idempotency_key,
           subtotal, discount, tax, total, cogs_total, paid_amount, change_amount, status)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'completed')`
        ).run(
          saleId,
          business.id,
          branchId,
          customerId,
          user.id,
          transactionNumber,
          idempotencyKey,
          subtotal,
          discount,
          tax,
          total,
          cogsTotal,
          paidAmount,
          changeAmount
        );

        for (const pi of preparedItems) {
          db.prepare(
            `INSERT INTO sale_items (id, business_id, sale_id, product_id, product_name, unit_id, unit_name, quantity, base_quantity, unit_price, line_total, cogs_amount)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          ).run(
            pi.saleItemId,
            business.id,
            saleId,
            pi.productId,
            pi.productName,
            pi.unitId,
            pi.unitName,
            pi.quantity,
            pi.baseQty,
            pi.unitPrice,
            pi.lineTotal,
            pi.cogsAmount
          );

          for (const alloc of pi.allocations) {
            db.prepare(
              `INSERT INTO sale_item_batches (id, business_id, sale_item_id, batch_id, quantity_deducted, unit_cost)
               VALUES (?, ?, ?, ?, ?, ?)`
            ).run(randomUUID(), business.id, pi.saleItemId, alloc.batchId, alloc.quantity, alloc.unitCost);
          }
        }

        let remainingChangeToDeduct = changeAmount;
        const insLedger = db.prepare(
          `INSERT INTO financial_ledger (id, business_id, account_code, payment_method, debit, credit, amount_signed, reference_type, reference_id, description, user_id)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        );

        for (const p of payments) {
          const amt = Number(p.amount || 0);
          if (amt > 0) {
            const method = String(p.method || 'Cash');
            db.prepare(
              `INSERT INTO payments (id, business_id, sale_id, method, amount, reference) VALUES (?, ?, ?, ?, ?, ?)`
            ).run(randomUUID(), business.id, saleId, method, amt, String(p.reference || ''));

            let netAmt = amt;
            if (remainingChangeToDeduct > 0) {
              const deduct = Math.min(netAmt, remainingChangeToDeduct);
              netAmt -= deduct;
              remainingChangeToDeduct -= deduct;
            }
            if (netAmt > 0) {
              insLedger.run(
                randomUUID(),
                business.id,
                'CASH_AND_BANK',
                method,
                netAmt,
                0,
                netAmt,
                'SALE',
                saleId,
                `Payment received for ${transactionNumber}`,
                user.id
              );
            }
          }
        }

        if (customerId) {
          const creditBalanceAdded = Math.max(0, total - paidAmount);
          if (creditBalanceAdded > 0) {
            db.prepare('UPDATE customers SET balance = balance + ? WHERE id = ? AND business_id = ?').run(
              creditBalanceAdded,
              customerId,
              business.id
            );
            insLedger.run(
              randomUUID(),
              business.id,
              'ACCOUNTS_RECEIVABLE',
              '',
              creditBalanceAdded,
              0,
              creditBalanceAdded,
              'SALE',
              saleId,
              `Customer credit for ${transactionNumber}`,
              user.id
            );
          }
          db.prepare(
            `INSERT INTO customer_transactions (id, business_id, customer_id, transaction_type, amount, reference)
             VALUES (?, ?, ?, 'SALE', ?, ?)`
          ).run(randomUUID(), business.id, customerId, total, transactionNumber);
        }

        // Atomic double-entry revenue, inventory asset reduction, COGS, and retained earnings update
        insLedger.run(
          randomUUID(),
          business.id,
          'SALES_REVENUE',
          '',
          0,
          total,
          total,
          'SALE',
          saleId,
          `Sales revenue ${transactionNumber}`,
          user.id
        );
        if (cogsTotal > 0) {
          insLedger.run(
            randomUUID(),
            business.id,
            'INVENTORY_ASSET',
            '',
            0,
            cogsTotal,
            -cogsTotal,
            'SALE',
            saleId,
            `Inventory cost reduction for ${transactionNumber}`,
            user.id
          );
          insLedger.run(
            randomUUID(),
            business.id,
            'COGS',
            '',
            cogsTotal,
            0,
            cogsTotal,
            'SALE',
            saleId,
            `Cost of goods sold for ${transactionNumber}`,
            user.id
          );
        }
        const grossProfitDelta = total - cogsTotal;
        insLedger.run(
          randomUUID(),
          business.id,
          'RETAINED_EARNINGS',
          '',
          grossProfitDelta < 0 ? Math.abs(grossProfitDelta) : 0,
          grossProfitDelta >= 0 ? grossProfitDelta : 0,
          grossProfitDelta,
          'SALE',
          saleId,
          `Gross profit retained earnings from ${transactionNumber}`,
          user.id
        );

        if (settings?.notify_sales) {
          createNotification(db, {
            businessId: business.id,
            eventType: `sale:${saleId}`,
            title: `Sale Completed: ${transactionNumber}`,
            message: `Total ${total.toLocaleString()} ${business.currency} processed by ${user.fullName}.`,
          });
        }

        recordAuditLog(db, {
          businessId: business.id,
          userId: user.id,
          action: 'SALE_COMPLETED',
          recordId: saleId,
          newValue: { transactionNumber, total, cogsTotal },
        });

        return {
          sale: db.prepare('SELECT * FROM sales WHERE id = ?').get(saleId),
          items: db.prepare('SELECT * FROM sale_items WHERE sale_id = ?').all(saleId),
          payments: db.prepare('SELECT * FROM payments WHERE sale_id = ?').all(saleId),
        };
      });

      evaluateRuleBasedNotifications(db, business.id);
      return res.status(201).json(result);
    } catch (err: any) {
      return res.status(400).json({ error: err.message || 'Sale transaction failed' });
    }
  });

  // Sales History & Receipt Details (supports search & date filters)
  router.get('/:slug/sales', requireAuth, requireBusinessAccess('sales.view'), (req: AuthedRequest, res) => {
    const db = req.db ?? getDb();
    const business = req.business!;
    const search = String(req.query.search || '').trim();
    const fromDate = String(req.query.from || '').trim();
    const toDate = String(req.query.to || '').trim();
    const hasFinancial = req.permissions?.has('reports.financial') ?? false;

    const conditions = ['s.business_id = ?'];
    const params: Array<string | number> = [business.id];

    if (search) {
      const pat = `%${search}%`;
      conditions.push(
        `(s.transaction_number LIKE ? OR u.full_name LIKE ? OR COALESCE(c.name, '') LIKE ? OR EXISTS (SELECT 1 FROM sale_items si WHERE si.sale_id = s.id AND si.product_name LIKE ?))`
      );
      params.push(pat, pat, pat, pat);
    }
    if (fromDate) {
      conditions.push('date(s.created_at) >= ?');
      params.push(fromDate);
    }
    if (toDate) {
      conditions.push('date(s.created_at) <= ?');
      params.push(toDate);
    }

    const sales = db
      .prepare(
        `SELECT s.*, u.full_name AS cashier_name, c.name AS customer_name, br.name AS branch_name,
                (SELECT GROUP_CONCAT(DISTINCT p.method) FROM payments p WHERE p.sale_id = s.id) AS payment_methods
         FROM sales s
         JOIN users u ON u.id = s.cashier_id
         LEFT JOIN customers c ON c.id = s.customer_id
         LEFT JOIN branches br ON br.id = s.branch_id
         WHERE ${conditions.join(' AND ')}
         ORDER BY s.created_at DESC LIMIT 200`
      )
      .all(...params) as Array<Record<string, any>>;

    const sanitized = hasFinancial
      ? sales
      : sales.map(({ cogs_total: _hiddenCogs, ...rest }) => rest);

    return res.json({ sales: sanitized, hasFinancialAccess: hasFinancial });
  });

  router.get('/:slug/sales/:saleId', requireAuth, requireBusinessAccess('sales.view'), (req: AuthedRequest, res) => {
    const db = req.db ?? getDb();
    const business = req.business!;
    const saleId = String(req.params.saleId);
    const hasFinancial = req.permissions?.has('reports.financial') ?? false;

    const sale = db
      .prepare(
        `SELECT s.*, u.full_name AS cashier_name, c.name AS customer_name, br.name AS branch_name
         FROM sales s
         JOIN users u ON u.id = s.cashier_id
         LEFT JOIN customers c ON c.id = s.customer_id
         LEFT JOIN branches br ON br.id = s.branch_id
         WHERE s.id = ? AND s.business_id = ?`
      )
      .get(saleId, business.id) as Record<string, any> | undefined;
    if (!sale) return res.status(404).json({ error: 'Sale not found' });

    const items = db.prepare('SELECT * FROM sale_items WHERE sale_id = ?').all(saleId) as Array<Record<string, any>>;
    const payments = db.prepare('SELECT * FROM payments WHERE sale_id = ?').all(saleId);
    const refunds = db.prepare('SELECT * FROM refunds WHERE sale_id = ?').all(saleId);

    const safeSale = hasFinancial ? sale : (({ cogs_total: _c, ...rest }) => rest)(sale);
    const safeItems = hasFinancial ? items : items.map(({ cogs_amount: _ca, ...rest }) => rest);

    return res.json({ sale: safeSale, items: safeItems, payments, refunds, hasFinancialAccess: hasFinancial });
  });

  // Returns & Refunds (immutable reversal transaction; preserves sales history)
  router.post('/:slug/sales/:saleId/refunds', requireAuth, requireBusinessAccess('sales.refund'), (req: AuthedRequest, res) => {
    const db = req.db ?? getDb();
    const business = req.business!;
    const user = req.user!;
    const saleId = String(req.params.saleId);
    const body = req.body ?? {};

    const sale = db.prepare('SELECT * FROM sales WHERE id = ? AND business_id = ?').get(saleId, business.id) as
      | Record<string, any>
      | undefined;
    if (!sale) return res.status(404).json({ error: 'Sale not found' });
    if (sale.status === 'refunded') {
      return res.status(409).json({ error: 'This sale has already been fully refunded' });
    }

    const reason = String(body.reason || '').trim();
    const refundType = String(body.refundType || 'partial');
    const returnItems: Array<{ productId: string; quantity: number; condition: 'resellable' | 'damaged' | 'expired'; refundAmount: number }> =
      Array.isArray(body.items) ? body.items : [];

    if (!reason || returnItems.length === 0) {
      return res.status(400).json({ error: 'Refund reason and at least one returned item are required' });
    }

    const totalRefund = returnItems.reduce((sum, ri) => sum + Number(ri.refundAmount || 0), 0);
    const alreadyRefunded = Number(
      (
        db
          .prepare('SELECT COALESCE(SUM(total_refund), 0) AS amt FROM refunds WHERE sale_id = ? AND business_id = ?')
          .get(saleId, business.id) as Record<string, any> | undefined
      )?.amt ?? 0
    );
    if (alreadyRefunded + totalRefund > Number(sale.total) + 0.01) {
      return res.status(400).json({ error: 'Refund amount cannot exceed original sale total' });
    }

    const refundId = randomUUID();
    const primaryPayment = db.prepare('SELECT method FROM payments WHERE sale_id = ? LIMIT 1').get(saleId) as
      | Record<string, any>
      | undefined;
    const refundMethod = String(primaryPayment?.method || 'Cash');

    withTransaction(db, () => {
      let cogsReversed = 0;

      db.prepare(
        `INSERT INTO refunds (id, business_id, sale_id, approved_by, refund_type, reason, total_refund, cogs_reversed)
         VALUES (?, ?, ?, ?, ?, ?, ?, 0)`
      ).run(refundId, business.id, saleId, user.id, refundType, reason, totalRefund);

      for (const ri of returnItems) {
        const qty = Number(ri.quantity || 0);
        if (qty <= 0) continue;
        db.prepare(
          `INSERT INTO refund_items (id, business_id, refund_id, product_id, quantity, condition, refund_amount)
           VALUES (?, ?, ?, ?, ?, ?, ?)`
        ).run(randomUUID(), business.id, refundId, ri.productId, qty, ri.condition, Number(ri.refundAmount || 0));

        const soldLine = db
          .prepare('SELECT * FROM sale_items WHERE sale_id = ? AND product_id = ? LIMIT 1')
          .get(saleId, ri.productId) as Record<string, any> | undefined;
        const unitCostEstimate =
          soldLine && Number(soldLine.quantity) > 0
            ? Number(soldLine.cogs_amount || 0) / Number(soldLine.quantity)
            : Number(
                (
                  db
                    .prepare('SELECT purchase_price FROM products WHERE id = ? AND business_id = ?')
                    .get(ri.productId, business.id) as Record<string, any> | undefined
                )?.purchase_price ?? 0
              );

        // Only resellable items re-enter sellable stock; damaged/expired items are logged separately without inflating sellable stock
        if (ri.condition === 'resellable') {
          const restoreBaseQty =
            soldLine && Number(soldLine.quantity) > 0
              ? qty * (Number(soldLine.base_quantity) / Number(soldLine.quantity))
              : qty;
          cogsReversed += qty * unitCostEstimate;

          const latestBatch = db
            .prepare(
              `SELECT * FROM product_batches WHERE business_id = ? AND product_id = ? ORDER BY date_received DESC LIMIT 1`
            )
            .get(business.id, ri.productId) as Record<string, any> | undefined;
          if (latestBatch) {
            db.prepare('UPDATE product_batches SET remaining_quantity = remaining_quantity + ? WHERE id = ?').run(
              restoreBaseQty,
              latestBatch.id
            );
            db.prepare(
              `INSERT INTO stock_movements (id, business_id, product_id, batch_id, movement_type, quantity, reason, related_transaction_id, user_id)
               VALUES (?, ?, ?, ?, 'RETURN_RESELLABLE', ?, ?, ?, ?)`
            ).run(randomUUID(), business.id, ri.productId, latestBatch.id, restoreBaseQty, reason, refundId, user.id);
          }
        } else {
          db.prepare(
            `INSERT INTO stock_movements (id, business_id, product_id, movement_type, quantity, reason, related_transaction_id, user_id)
             VALUES (?, ?, ?, ?, 0, ?, ?, ?)`
          ).run(
            randomUUID(),
            business.id,
            ri.productId,
            ri.condition === 'expired' ? 'RETURN_EXPIRED' : 'RETURN_DAMAGED',
            reason,
            refundId,
            user.id
          );
        }
      }

      db.prepare('UPDATE refunds SET cogs_reversed = ? WHERE id = ?').run(cogsReversed, refundId);

      const insLedger = db.prepare(
        `INSERT INTO financial_ledger (id, business_id, account_code, payment_method, debit, credit, amount_signed, reference_type, reference_id, description, user_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      );
      insLedger.run(
        randomUUID(),
        business.id,
        'CASH_AND_BANK',
        refundMethod,
        0,
        totalRefund,
        -totalRefund,
        'REFUND',
        refundId,
        `Refund issued for ${sale.transaction_number}: ${reason}`,
        user.id
      );
      insLedger.run(
        randomUUID(),
        business.id,
        'REFUND_REVERSAL',
        '',
        totalRefund,
        0,
        -totalRefund,
        'REFUND',
        refundId,
        `Sales revenue reversal for ${sale.transaction_number}`,
        user.id
      );
      if (cogsReversed > 0) {
        insLedger.run(
          randomUUID(),
          business.id,
          'INVENTORY_ASSET',
          '',
          cogsReversed,
          0,
          cogsReversed,
          'REFUND',
          refundId,
          `Resellable inventory restored for ${sale.transaction_number}`,
          user.id
        );
        insLedger.run(
          randomUUID(),
          business.id,
          'COGS',
          '',
          0,
          cogsReversed,
          -cogsReversed,
          'REFUND',
          refundId,
          `COGS reversed for ${sale.transaction_number}`,
          user.id
        );
      }
      const profitReversal = totalRefund - cogsReversed;
      insLedger.run(
        randomUUID(),
        business.id,
        'RETAINED_EARNINGS',
        '',
        profitReversal >= 0 ? profitReversal : 0,
        profitReversal < 0 ? Math.abs(profitReversal) : 0,
        -profitReversal,
        'REFUND',
        refundId,
        `Retained earnings adjustment from refund (${sale.transaction_number})`,
        user.id
      );

      db.prepare('UPDATE sales SET status = ? WHERE id = ?').run(
        refundType === 'full' || alreadyRefunded + totalRefund >= Number(sale.total) - 0.01 ? 'refunded' : 'partially_refunded',
        saleId
      );

      createNotification(db, {
        businessId: business.id,
        eventType: `refund:${refundId}`,
        title: `Refund Approved (${sale.transaction_number})`,
        message: `${totalRefund.toLocaleString()} ${business.currency} refunded (${reason}).`,
      });

      recordAuditLog(db, {
        businessId: business.id,
        userId: user.id,
        action: 'REFUND_APPROVED',
        recordId: refundId,
        newValue: { saleId, totalRefund, cogsReversed, refundType, reason },
      });
    });

    return res.status(201).json({ refundId, totalRefund });
  });

  return router;
}
