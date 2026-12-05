import { randomUUID } from 'node:crypto';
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

export function createCommerceRouter(): Router {
  const router = Router();

  // Suppliers
  router.get('/:slug/suppliers', requireAuth, requireBusinessAccess('purchases.view'), (req: AuthedRequest, res) => {
    const db = req.db ?? getDb();
    const business = req.business!;
    const suppliers = db.prepare('SELECT * FROM suppliers WHERE business_id = ? ORDER BY name ASC').all(business.id);
    const payments = db
      .prepare(
        `SELECT sp.*, s.name AS supplier_name, u.full_name AS paid_by_name
         FROM supplier_payments sp
         JOIN suppliers s ON s.id = sp.supplier_id
         JOIN users u ON u.id = sp.paid_by
         WHERE sp.business_id = ? ORDER BY sp.created_at DESC LIMIT 100`
      )
      .all(business.id);
    return res.json({ suppliers, payments });
  });

  router.post('/:slug/suppliers', requireAuth, requireBusinessAccess('purchases.manage'), (req: AuthedRequest, res) => {
    const db = req.db ?? getDb();
    const business = req.business!;
    const name = String(req.body?.name || '').trim();
    if (!name) return res.status(400).json({ error: 'Supplier name is required' });
    const id = randomUUID();
    db.prepare('INSERT INTO suppliers (id, business_id, name, phone, email, address) VALUES (?, ?, ?, ?, ?, ?)').run(
      id,
      business.id,
      name,
      String(req.body?.phone || '').trim(),
      String(req.body?.email || '').trim(),
      String(req.body?.address || '').trim()
    );
    return res.status(201).json({ supplier: db.prepare('SELECT * FROM suppliers WHERE id = ?').get(id) });
  });

  router.post('/:slug/suppliers/:id/payments', requireAuth, requireBusinessAccess('purchases.manage'), (req: AuthedRequest, res) => {
    const db = req.db ?? getDb();
    const business = req.business!;
    const user = req.user!;
    const supplierId = String(req.params.id);
    const amount = Number(req.body?.amount || 0);
    const method = String(req.body?.method || 'Cash');

    if (amount <= 0) return res.status(400).json({ error: 'Payment amount must be positive' });
    const supplier = db.prepare('SELECT * FROM suppliers WHERE id = ? AND business_id = ?').get(supplierId, business.id);
    if (!supplier) return res.status(404).json({ error: 'Supplier not found' });

    withTransaction(db, () => {
      db.prepare(
        `INSERT INTO supplier_payments (id, business_id, supplier_id, purchase_id, amount, method, paid_by)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      ).run(randomUUID(), business.id, supplierId, req.body?.purchaseId || null, amount, method, user.id);

      db.prepare('UPDATE suppliers SET balance = MAX(0, balance - ?) WHERE id = ? AND business_id = ?').run(
        amount,
        supplierId,
        business.id
      );

      recordAuditLog(db, {
        businessId: business.id,
        userId: user.id,
        action: 'SUPPLIER_PAYMENT_RECORDED',
        recordId: supplierId,
        newValue: { amount, method },
      });
    });

    return res.status(201).json({ ok: true });
  });

  // Purchases
  router.get('/:slug/purchases', requireAuth, requireBusinessAccess('purchases.view'), (req: AuthedRequest, res) => {
    const db = req.db ?? getDb();
    const business = req.business!;
    const purchases = db
      .prepare(
        `SELECT pu.*, s.name AS supplier_name, u.full_name AS ordered_by_name, br.name AS branch_name
         FROM purchases pu
         JOIN suppliers s ON s.id = pu.supplier_id
         JOIN users u ON u.id = pu.ordered_by
         LEFT JOIN branches br ON br.id = pu.branch_id
         WHERE pu.business_id = ?
         ORDER BY pu.created_at DESC LIMIT 100`
      )
      .all(business.id);
    const items = db
      .prepare(
        `SELECT pi.*, pr.name AS product_name, pr.sku
         FROM purchase_items pi
         JOIN products pr ON pr.id = pi.product_id
         WHERE pi.business_id = ?`
      )
      .all(business.id);
    return res.json({ purchases, items });
  });

  router.post('/:slug/purchases', requireAuth, requireBusinessAccess('purchases.manage'), (req: AuthedRequest, res) => {
    const db = req.db ?? getDb();
    const business = req.business!;
    const user = req.user!;
    const body = req.body ?? {};

    const supplierId = String(body.supplierId || '');
    const items: Array<{
      productId: string;
      quantity: number;
      unitCost: number;
      expirationDate?: string | null;
      batchNumber?: string;
    }> = Array.isArray(body.items) ? body.items : [];

    if (!supplierId || items.length === 0) {
      return res.status(400).json({ error: 'Supplier and at least one purchase item are required' });
    }

    const supplier = db.prepare('SELECT * FROM suppliers WHERE id = ? AND business_id = ?').get(supplierId, business.id);
    if (!supplier) return res.status(404).json({ error: 'Supplier not found' });

    const purchaseId = randomUUID();
    const invoiceNumber =
      String(body.invoiceNumber || '').trim() || `PO-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${Math.floor(100 + Math.random() * 900)}`;
    const paidAmount = Math.max(0, Number(body.paidAmount || 0));
    const totalAmount = items.reduce((sum, i) => sum + Number(i.quantity || 0) * Number(i.unitCost || 0), 0);

    withTransaction(db, () => {
      db.prepare(
        `INSERT INTO purchases (id, business_id, supplier_id, branch_id, warehouse_id, invoice_number, status, total_amount, paid_amount, ordered_by)
         VALUES (?, ?, ?, ?, ?, ?, 'ordered', ?, ?, ?)`
      ).run(
        purchaseId,
        business.id,
        supplierId,
        body.branchId || null,
        body.warehouseId || null,
        invoiceNumber,
        totalAmount,
        paidAmount,
        user.id
      );

      for (const item of items) {
        db.prepare(
          `INSERT INTO purchase_items (id, business_id, purchase_id, product_id, quantity, unit_cost, expiration_date, batch_number)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
        ).run(
          randomUUID(),
          business.id,
          purchaseId,
          item.productId,
          Number(item.quantity),
          Number(item.unitCost),
          item.expirationDate || null,
          String(item.batchNumber || '')
        );
      }

      const unpaid = Math.max(0, totalAmount - paidAmount);
      if (unpaid > 0) {
        db.prepare('UPDATE suppliers SET balance = balance + ? WHERE id = ?').run(unpaid, supplierId);
      }

      recordAuditLog(db, {
        businessId: business.id,
        userId: user.id,
        action: 'PURCHASE_ORDERED',
        recordId: purchaseId,
        newValue: { invoiceNumber, totalAmount },
      });
    });

    return res.status(201).json({ purchase: db.prepare('SELECT * FROM purchases WHERE id = ?').get(purchaseId) });
  });

  // Confirm Goods Received -> Stock increases ONLY here & creates independent inventory batches
  router.post('/:slug/purchases/:id/receive', requireAuth, requireBusinessAccess('purchases.manage'), (req: AuthedRequest, res) => {
    const db = req.db ?? getDb();
    const business = req.business!;
    const user = req.user!;
    const purchaseId = String(req.params.id);

    const purchase = db
      .prepare('SELECT * FROM purchases WHERE id = ? AND business_id = ?')
      .get(purchaseId, business.id) as Record<string, any> | undefined;
    if (!purchase) return res.status(404).json({ error: 'Purchase order not found' });
    if (purchase.status === 'received') {
      return res.status(400).json({ error: 'Purchase order has already been received' });
    }

    const items = db
      .prepare('SELECT * FROM purchase_items WHERE purchase_id = ? AND business_id = ?')
      .all(purchaseId, business.id) as Array<Record<string, any>>;
    const today = new Date().toISOString().slice(0, 10);
    const dateReceived = String(req.body?.dateReceived || today);

    withTransaction(db, () => {
      db.prepare(`UPDATE purchases SET status = 'received', received_at = datetime('now') WHERE id = ?`).run(purchaseId);

      for (const item of items) {
        const batchId = randomUUID();
        const batchNum =
          String(item.batch_number || '') ||
          `${String(purchase.invoice_number)}-${String(item.product_id).slice(0, 4).toUpperCase()}`;

        db.prepare(
          `INSERT INTO product_batches (id, business_id, product_id, branch_id, warehouse_id, supplier_id, batch_number,
           quantity_received, remaining_quantity, date_received, purchase_date, expiration_date, purchase_price, registered_by)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).run(
          batchId,
          business.id,
          item.product_id,
          purchase.branch_id,
          purchase.warehouse_id,
          purchase.supplier_id,
          batchNum,
          item.quantity,
          item.quantity,
          dateReceived,
          String(purchase.created_at || today).slice(0, 10),
          item.expiration_date || null,
          item.unit_cost,
          user.id
        );

        db.prepare(
          `INSERT INTO stock_movements (id, business_id, product_id, batch_id, branch_id, warehouse_id, movement_type, quantity, reason, related_transaction_id, user_id)
           VALUES (?, ?, ?, ?, ?, ?, 'PURCHASE_RECEIVED', ?, ?, ?, ?)`
        ).run(
          randomUUID(),
          business.id,
          item.product_id,
          batchId,
          purchase.branch_id,
          purchase.warehouse_id,
          item.quantity,
          `Received PO ${purchase.invoice_number}`,
          purchaseId,
          user.id
        );
      }

      createNotification(db, {
        businessId: business.id,
        eventType: `purchase_received:${purchaseId}`,
        title: `Purchase Received: ${purchase.invoice_number}`,
        message: `${items.length} item line(s) added into inventory batches.`,
      });

      recordAuditLog(db, {
        businessId: business.id,
        userId: user.id,
        action: 'PURCHASE_RECEIVED',
        recordId: purchaseId,
        newValue: { invoiceNumber: purchase.invoice_number, dateReceived },
      });
    });

    evaluateRuleBasedNotifications(db, business.id);
    return res.json({ ok: true });
  });

  // Customers
  router.get('/:slug/customers', requireAuth, requireBusinessAccess('customers.manage'), (req: AuthedRequest, res) => {
    const db = req.db ?? getDb();
    const business = req.business!;
    const customers = db.prepare('SELECT * FROM customers WHERE business_id = ? ORDER BY name ASC').all(business.id);
    const transactions = db
      .prepare(
        `SELECT ct.*, c.name AS customer_name
         FROM customer_transactions ct
         JOIN customers c ON c.id = ct.customer_id
         WHERE ct.business_id = ? ORDER BY ct.created_at DESC LIMIT 100`
      )
      .all(business.id);
    return res.json({ customers, transactions });
  });

  router.post('/:slug/customers', requireAuth, requireBusinessAccess('customers.manage'), (req: AuthedRequest, res) => {
    const db = req.db ?? getDb();
    const business = req.business!;
    const name = String(req.body?.name || '').trim();
    if (!name) return res.status(400).json({ error: 'Customer name is required' });
    const id = randomUUID();
    db.prepare('INSERT INTO customers (id, business_id, name, phone, email, address) VALUES (?, ?, ?, ?, ?, ?)').run(
      id,
      business.id,
      name,
      String(req.body?.phone || '').trim(),
      String(req.body?.email || '').trim(),
      String(req.body?.address || '').trim()
    );
    return res.status(201).json({ customer: db.prepare('SELECT * FROM customers WHERE id = ?').get(id) });
  });

  router.post('/:slug/customers/:id/payments', requireAuth, requireBusinessAccess('customers.manage'), (req: AuthedRequest, res) => {
    const db = req.db ?? getDb();
    const business = req.business!;
    const customerId = String(req.params.id);
    const amount = Number(req.body?.amount || 0);
    if (amount <= 0) return res.status(400).json({ error: 'Payment amount must be positive' });

    const customer = db.prepare('SELECT * FROM customers WHERE id = ? AND business_id = ?').get(customerId, business.id);
    if (!customer) return res.status(404).json({ error: 'Customer not found' });

    withTransaction(db, () => {
      db.prepare('UPDATE customers SET balance = MAX(0, balance - ?) WHERE id = ?').run(amount, customerId);
      db.prepare(
        `INSERT INTO customer_transactions (id, business_id, customer_id, transaction_type, amount, reference)
         VALUES (?, ?, ?, 'PAYMENT', ?, ?)`
      ).run(randomUUID(), business.id, customerId, amount, String(req.body?.reference || 'Debt repayment'));
    });

    return res.status(201).json({ ok: true });
  });

  return router;
}
