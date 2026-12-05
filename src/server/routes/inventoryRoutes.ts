import { randomUUID } from 'node:crypto';
import { Router } from 'express';
import { getDb, withTransaction } from '../db.ts';
import {
  evaluateRuleBasedNotifications,
  recordAuditLog,
  requireAuth,
  requireBusinessAccess,
  type AuthedRequest,
} from '../tenant.ts';

function computeDaysRemaining(expirationDate: string | null): number | null {
  if (!expirationDate) return null;
  const todayStr = new Date().toISOString().slice(0, 10);
  const expMs = new Date(`${expirationDate}T00:00:00Z`).getTime();
  const todayMs = new Date(`${todayStr}T00:00:00Z`).getTime();
  return Math.ceil((expMs - todayMs) / (1000 * 60 * 60 * 24));
}

export function createInventoryRouter(): Router {
  const router = Router();

  // Batches & Expiration monitoring
  router.get('/:slug/batches', requireAuth, requireBusinessAccess('inventory.view'), (req: AuthedRequest, res) => {
    const db = req.db ?? getDb();
    const business = req.business!;
    const filter = String(req.query.filter || 'all');

    const rows = db
      .prepare(
        `SELECT pb.*, p.name AS product_name, p.sku, p.track_expiration, u.symbol AS unit_symbol,
                s.name AS supplier_name, br.name AS branch_name, w.name AS warehouse_name,
                usr.full_name AS registered_by_name
         FROM product_batches pb
         JOIN products p ON p.id = pb.product_id
         LEFT JOIN units u ON u.id = p.base_unit_id
         LEFT JOIN suppliers s ON s.id = pb.supplier_id
         LEFT JOIN branches br ON br.id = pb.branch_id
         LEFT JOIN warehouses w ON w.id = pb.warehouse_id
         LEFT JOIN users usr ON usr.id = pb.registered_by
         WHERE pb.business_id = ?
         ORDER BY CASE WHEN pb.expiration_date IS NULL OR pb.expiration_date = '' THEN 1 ELSE 0 END ASC,
                  pb.expiration_date ASC,
                  pb.date_received ASC`
      )
      .all(business.id) as Array<Record<string, any>>;

    const enriched: Array<Record<string, any>> = rows.map((r) => {
      const daysRemaining = computeDaysRemaining(r.expiration_date ? String(r.expiration_date) : null);
      let expiryBucket = 'no_expiry';
      if (daysRemaining !== null) {
        if (daysRemaining < 0) expiryBucket = 'expired';
        else if (daysRemaining === 0) expiryBucket = 'today';
        else if (daysRemaining <= 7) expiryBucket = 'within_7';
        else if (daysRemaining <= 30) expiryBucket = 'within_30';
        else if (daysRemaining <= 60) expiryBucket = 'within_60';
        else expiryBucket = 'longer';
      }
      return {
        ...r,
        days_remaining: daysRemaining,
        expiry_bucket: expiryBucket,
      };
    });

    const filtered =
      filter === 'all'
        ? enriched
        : enriched.filter((b) => (filter === 'active_stock' ? Number(b.remaining_quantity) > 0 : b.expiry_bucket === filter));

    return res.json({ batches: filtered, allBatches: enriched });
  });

  // Receive Stock Batch independently (always preserves separate batch per received shipment)
  router.post('/:slug/batches', requireAuth, requireBusinessAccess('inventory.adjust'), (req: AuthedRequest, res) => {
    const db = req.db ?? getDb();
    const business = req.business!;
    const user = req.user!;
    const body = req.body ?? {};

    const productId = String(body.productId || '');
    const quantity = Number(body.quantity || 0);
    const dateReceived = String(body.dateReceived || new Date().toISOString().slice(0, 10));
    const purchaseDate = String(body.purchaseDate || dateReceived);
    const expirationDate = body.expirationDate ? String(body.expirationDate) : null;
    const purchasePrice = Number(body.purchasePrice ?? 0);
    const batchNumber = String(body.batchNumber || `B-${Date.now().toString(36).toUpperCase()}`);

    if (!productId || quantity <= 0) {
      return res.status(400).json({ error: 'Valid product and positive quantity are required' });
    }

    const product = db.prepare('SELECT * FROM products WHERE id = ? AND business_id = ?').get(productId, business.id);
    if (!product) return res.status(404).json({ error: 'Product not found' });

    const batchId = randomUUID();
    withTransaction(db, () => {
      db.prepare(
        `INSERT INTO product_batches (id, business_id, product_id, branch_id, warehouse_id, supplier_id, batch_number,
         quantity_received, remaining_quantity, date_received, purchase_date, expiration_date, purchase_price, registered_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        batchId,
        business.id,
        productId,
        body.branchId || null,
        body.warehouseId || null,
        body.supplierId || product.supplier_id || null,
        batchNumber,
        quantity,
        quantity,
        dateReceived,
        purchaseDate,
        expirationDate,
        purchasePrice || product.purchase_price,
        user.id
      );

      db.prepare(
        `INSERT INTO stock_movements (id, business_id, product_id, batch_id, branch_id, warehouse_id, movement_type, quantity, reason, user_id)
         VALUES (?, ?, ?, ?, ?, ?, 'STOCK_IN', ?, ?, ?)`
      ).run(
        randomUUID(),
        business.id,
        productId,
        batchId,
        body.branchId || null,
        body.warehouseId || null,
        quantity,
        String(body.reason || 'Stock receiving'),
        user.id
      );

      recordAuditLog(db, {
        businessId: business.id,
        userId: user.id,
        action: 'STOCK_BATCH_RECEIVED',
        recordId: batchId,
        newValue: { productId, batchNumber, quantity, dateReceived, expirationDate },
      });
    });

    evaluateRuleBasedNotifications(db, business.id);
    return res.status(201).json({ batch: db.prepare('SELECT * FROM product_batches WHERE id = ?').get(batchId) });
  });

  // Stock Adjustments (Issuing, Adjustment, Damaged, Expired)
  router.post('/:slug/stock-adjustments', requireAuth, requireBusinessAccess('inventory.adjust'), (req: AuthedRequest, res) => {
    const db = req.db ?? getDb();
    const business = req.business!;
    const user = req.user!;
    const body = req.body ?? {};

    const productId = String(body.productId || '');
    const batchId = String(body.batchId || '');
    const movementType = String(body.movementType || 'ADJUSTMENT');
    const quantity = Number(body.quantity || 0); // positive for gain, negative or deduction qty for out
    const reason = String(body.reason || '').trim();

    if (!productId || !batchId || quantity === 0 || !reason) {
      return res.status(400).json({ error: 'Product, batch, non-zero quantity, and reason are required' });
    }

    const batch = db
      .prepare('SELECT * FROM product_batches WHERE id = ? AND product_id = ? AND business_id = ?')
      .get(batchId, productId, business.id);
    if (!batch) return res.status(404).json({ error: 'Batch not found' });

    const isOutflow = ['STOCK_OUT', 'DAMAGED', 'EXPIRED', 'ISSUING'].includes(movementType);
    const delta = isOutflow ? -Math.abs(quantity) : quantity;
    const newRemaining = Number(batch.remaining_quantity) + delta;

    if (newRemaining < 0) {
      return res.status(400).json({ error: 'Adjustment would result in negative batch stock' });
    }

    withTransaction(db, () => {
      db.prepare('UPDATE product_batches SET remaining_quantity = ? WHERE id = ? AND business_id = ?').run(
        newRemaining,
        batchId,
        business.id
      );
      db.prepare(
        `INSERT INTO stock_movements (id, business_id, product_id, batch_id, branch_id, warehouse_id, movement_type, quantity, reason, user_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        randomUUID(),
        business.id,
        productId,
        batchId,
        batch.branch_id ?? null,
        batch.warehouse_id ?? null,
        movementType,
        delta,
        reason,
        user.id
      );

      recordAuditLog(db, {
        businessId: business.id,
        userId: user.id,
        action: 'STOCK_ADJUSTED',
        recordId: batchId,
        previousValue: { remaining: batch.remaining_quantity },
        newValue: { remaining: newRemaining, movementType, reason },
      });
    });

    evaluateRuleBasedNotifications(db, business.id);
    return res.json({ ok: true, remainingQuantity: newRemaining });
  });

  // Stock Movements Ledger
  router.get('/:slug/stock-movements', requireAuth, requireBusinessAccess('inventory.view'), (req: AuthedRequest, res) => {
    const db = req.db ?? getDb();
    const business = req.business!;
    const movements = db
      .prepare(
        `SELECT sm.*, p.name AS product_name, p.sku, pb.batch_number, u.full_name AS user_name,
                br.name AS branch_name, w.name AS warehouse_name
         FROM stock_movements sm
         JOIN products p ON p.id = sm.product_id
         LEFT JOIN product_batches pb ON pb.id = sm.batch_id
         LEFT JOIN users u ON u.id = sm.user_id
         LEFT JOIN branches br ON br.id = sm.branch_id
         LEFT JOIN warehouses w ON w.id = sm.warehouse_id
         WHERE sm.business_id = ?
         ORDER BY sm.created_at DESC LIMIT 200`
      )
      .all(business.id);
    return res.json({ movements });
  });

  // Stock Transfers (between branches/warehouses — moves stock without duplication)
  router.get('/:slug/stock-transfers', requireAuth, requireBusinessAccess('inventory.view'), (req: AuthedRequest, res) => {
    const db = req.db ?? getDb();
    const business = req.business!;
    const transfers = db
      .prepare(
        `SELECT st.*, u.full_name AS employee_name
         FROM stock_transfers st
         JOIN users u ON u.id = st.employee_id
         WHERE st.business_id = ?
         ORDER BY st.transfer_date DESC`
      )
      .all(business.id);
    const items = db
      .prepare(
        `SELECT sti.*, p.name AS product_name, pb.batch_number
         FROM stock_transfer_items sti
         JOIN products p ON p.id = sti.product_id
         LEFT JOIN product_batches pb ON pb.id = sti.batch_id
         WHERE sti.business_id = ?`
      )
      .all(business.id);
    return res.json({ transfers, items });
  });

  router.post('/:slug/stock-transfers', requireAuth, requireBusinessAccess('inventory.adjust'), (req: AuthedRequest, res) => {
    const db = req.db ?? getDb();
    const business = req.business!;
    const user = req.user!;
    const body = req.body ?? {};

    const sourceLocation = String(body.sourceLocation || '').trim();
    const destinationLocation = String(body.destinationLocation || '').trim();
    const destinationBranchId = body.destinationBranchId ? String(body.destinationBranchId) : null;
    const destinationWarehouseId = body.destinationWarehouseId ? String(body.destinationWarehouseId) : null;
    const batchId = String(body.batchId || '');
    const quantity = Number(body.quantity || 0);

    if (!sourceLocation || !destinationLocation || !batchId || quantity <= 0) {
      return res.status(400).json({ error: 'Source, destination, batch, and positive quantity are required' });
    }

    const sourceBatch = db
      .prepare('SELECT * FROM product_batches WHERE id = ? AND business_id = ?')
      .get(batchId, business.id);
    if (!sourceBatch) return res.status(404).json({ error: 'Source batch not found' });
    if (Number(sourceBatch.remaining_quantity) < quantity) {
      return res.status(400).json({ error: 'Insufficient batch quantity for transfer' });
    }

    const transferId = randomUUID();
    const destBatchId = randomUUID();

    withTransaction(db, () => {
      // Deduct from source batch and move into destination batch so total stock across business stays identical
      db.prepare('UPDATE product_batches SET remaining_quantity = remaining_quantity - ? WHERE id = ?').run(quantity, batchId);

      db.prepare(
        `INSERT INTO product_batches (id, business_id, product_id, branch_id, warehouse_id, supplier_id, batch_number,
         quantity_received, remaining_quantity, date_received, purchase_date, expiration_date, purchase_price, registered_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        destBatchId,
        business.id,
        sourceBatch.product_id,
        destinationBranchId,
        destinationWarehouseId,
        sourceBatch.supplier_id,
        `${sourceBatch.batch_number}-TR`,
        quantity,
        quantity,
        sourceBatch.date_received,
        sourceBatch.purchase_date,
        sourceBatch.expiration_date,
        sourceBatch.purchase_price,
        user.id
      );

      db.prepare(
        `INSERT INTO stock_transfers (id, business_id, source_location, destination_location, employee_id, status)
         VALUES (?, ?, ?, ?, ?, 'completed')`
      ).run(transferId, business.id, sourceLocation, destinationLocation, user.id);

      db.prepare(
        `INSERT INTO stock_transfer_items (id, business_id, transfer_id, product_id, batch_id, quantity)
         VALUES (?, ?, ?, ?, ?, ?)`
      ).run(randomUUID(), business.id, transferId, sourceBatch.product_id, batchId, quantity);

      db.prepare(
        `INSERT INTO stock_movements (id, business_id, product_id, batch_id, branch_id, warehouse_id, movement_type, quantity, reason, related_transaction_id, user_id)
         VALUES (?, ?, ?, ?, ?, ?, 'TRANSFER_OUT', ?, ?, ?, ?)`
      ).run(
        randomUUID(),
        business.id,
        sourceBatch.product_id,
        batchId,
        sourceBatch.branch_id,
        sourceBatch.warehouse_id,
        -quantity,
        `Transfer to ${destinationLocation}`,
        transferId,
        user.id
      );

      db.prepare(
        `INSERT INTO stock_movements (id, business_id, product_id, batch_id, branch_id, warehouse_id, movement_type, quantity, reason, related_transaction_id, user_id)
         VALUES (?, ?, ?, ?, ?, ?, 'TRANSFER_IN', ?, ?, ?, ?)`
      ).run(
        randomUUID(),
        business.id,
        sourceBatch.product_id,
        destBatchId,
        destinationBranchId,
        destinationWarehouseId,
        quantity,
        `Transfer from ${sourceLocation}`,
        transferId,
        user.id
      );
    });

    return res.status(201).json({ transferId });
  });

  // Stock Count & Reconciliation
  router.post('/:slug/stock-counts', requireAuth, requireBusinessAccess('inventory.adjust'), (req: AuthedRequest, res) => {
    const db = req.db ?? getDb();
    const business = req.business!;
    const user = req.user!;
    const productId = String(req.body?.productId || '');
    const countedQuantity = Number(req.body?.countedQuantity);
    const notes = String(req.body?.notes || 'Physical stock count reconciliation');

    if (!productId || Number.isNaN(countedQuantity) || countedQuantity < 0) {
      return res.status(400).json({ error: 'Valid product and non-negative counted quantity are required' });
    }

    const batches = db
      .prepare(
        `SELECT * FROM product_batches WHERE business_id = ? AND product_id = ? ORDER BY date_received DESC`
      )
      .all(business.id, productId);
    const systemQty = batches.reduce((sum, b) => sum + Number(b.remaining_quantity), 0);
    const variance = countedQuantity - systemQty;

    const countId = randomUUID();
    withTransaction(db, () => {
      db.prepare('INSERT INTO stock_counts (id, business_id, user_id, notes) VALUES (?, ?, ?, ?)').run(
        countId,
        business.id,
        user.id,
        notes
      );
      db.prepare(
        `INSERT INTO stock_count_items (id, business_id, count_id, product_id, system_quantity, counted_quantity, variance)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      ).run(randomUUID(), business.id, countId, productId, systemQty, countedQuantity, variance);

      if (variance !== 0 && batches.length > 0) {
        if (variance > 0) {
          const targetBatch = batches[0];
          db.prepare('UPDATE product_batches SET remaining_quantity = remaining_quantity + ? WHERE id = ?').run(
            variance,
            targetBatch.id
          );
          db.prepare(
            `INSERT INTO stock_movements (id, business_id, product_id, batch_id, movement_type, quantity, reason, related_transaction_id, user_id)
             VALUES (?, ?, ?, ?, 'RECONCILIATION', ?, ?, ?, ?)`
          ).run(randomUUID(), business.id, productId, targetBatch.id, variance, notes, countId, user.id);
        } else {
          let toDeduct = Math.abs(variance);
          for (const b of batches) {
            if (toDeduct <= 0) break;
            const avail = Number(b.remaining_quantity);
            if (avail <= 0) continue;
            const take = Math.min(avail, toDeduct);
            db.prepare('UPDATE product_batches SET remaining_quantity = remaining_quantity - ? WHERE id = ?').run(take, b.id);
            db.prepare(
              `INSERT INTO stock_movements (id, business_id, product_id, batch_id, movement_type, quantity, reason, related_transaction_id, user_id)
               VALUES (?, ?, ?, ?, 'RECONCILIATION', ?, ?, ?, ?)`
            ).run(randomUUID(), business.id, productId, b.id, -take, notes, countId, user.id);
            toDeduct -= take;
          }
        }
      }
    });

    return res.status(201).json({ countId, systemQuantity: systemQty, countedQuantity, variance });
  });

  return router;
}
