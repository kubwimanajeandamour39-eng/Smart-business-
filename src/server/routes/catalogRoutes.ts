import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Router } from 'express';
import { getDb, withTransaction } from '../db.ts';
import { recordAuditLog, requireAuth, requireBusinessAccess, type AuthedRequest } from '../tenant.ts';

const UPLOADS_DIR = path.resolve(process.cwd(), 'uploads');

function saveSafeImageDataUrl(businessId: string, dataUrl: string): string {
  if (!dataUrl) return '';
  if (dataUrl.startsWith('/src/assets/images/') || dataUrl.startsWith('/uploads/')) {
    return dataUrl;
  }
  const match = /^data:image\/(png|jpeg|jpg|webp);base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl);
  if (!match) return '';
  const ext = match[1] === 'jpeg' ? 'jpg' : match[1];
  const buffer = Buffer.from(match[2], 'base64');
  if (buffer.byteLength > 3 * 1024 * 1024) {
    throw new Error('Image size must be under 3MB');
  }
  const bizDir = path.resolve(UPLOADS_DIR, businessId);
  if (!bizDir.startsWith(UPLOADS_DIR + path.sep)) {
    throw new Error('Invalid upload path');
  }
  fs.mkdirSync(bizDir, { recursive: true });
  const fileName = `${randomUUID()}.${ext}`;
  const fullPath = path.resolve(bizDir, fileName);
  if (!fullPath.startsWith(bizDir + path.sep)) {
    throw new Error('Invalid file path');
  }
  fs.writeFileSync(fullPath, buffer);
  return `/uploads/${businessId}/${fileName}`;
}

export function createCatalogRouter(): Router {
  const router = Router();

  // Categories
  router.get('/:slug/categories', requireAuth, requireBusinessAccess('products.view'), (req: AuthedRequest, res) => {
    const db = req.db ?? getDb();
    const business = req.business!;
    const categories = db
      .prepare(
        `SELECT c.*,
                (SELECT COUNT(*) FROM products p WHERE p.category_id = c.id) AS product_count
         FROM categories c WHERE c.business_id = ? ORDER BY c.name ASC`
      )
      .all(business.id);
    return res.json({ categories });
  });

  router.post('/:slug/categories', requireAuth, requireBusinessAccess('products.manage'), (req: AuthedRequest, res) => {
    const db = req.db ?? getDb();
    const business = req.business!;
    const name = String(req.body?.name || '').trim();
    if (!name) return res.status(400).json({ error: 'Category name is required' });
    const id = randomUUID();
    db.prepare('INSERT INTO categories (id, business_id, parent_id, name, description) VALUES (?, ?, ?, ?, ?)').run(
      id,
      business.id,
      req.body?.parentId ? String(req.body.parentId) : null,
      name,
      String(req.body?.description || '').trim()
    );
    return res.status(201).json({ category: db.prepare('SELECT * FROM categories WHERE id = ?').get(id) });
  });

  router.delete('/:slug/categories/:id', requireAuth, requireBusinessAccess('products.manage'), (req: AuthedRequest, res) => {
    const db = req.db ?? getDb();
    const business = req.business!;
    db.prepare('DELETE FROM categories WHERE id = ? AND business_id = ?').run(String(req.params.id), business.id);
    return res.json({ ok: true });
  });

  // Units & Conversions
  router.get('/:slug/units', requireAuth, requireBusinessAccess('products.view'), (req: AuthedRequest, res) => {
    const db = req.db ?? getDb();
    const business = req.business!;
    const units = db.prepare('SELECT * FROM units WHERE business_id = ? ORDER BY name ASC').all(business.id);
    const conversions = db
      .prepare(
        `SELECT uc.*, u1.name AS from_unit_name, u1.symbol AS from_symbol, u2.name AS to_unit_name, u2.symbol AS to_symbol
         FROM unit_conversions uc
         JOIN units u1 ON u1.id = uc.from_unit_id
         JOIN units u2 ON u2.id = uc.to_unit_id
         WHERE uc.business_id = ?`
      )
      .all(business.id);
    return res.json({ units, conversions });
  });

  router.post('/:slug/units', requireAuth, requireBusinessAccess('products.manage'), (req: AuthedRequest, res) => {
    const db = req.db ?? getDb();
    const business = req.business!;
    const name = String(req.body?.name || '').trim();
    const symbol = String(req.body?.symbol || '').trim();
    if (!name || !symbol) return res.status(400).json({ error: 'Unit name and symbol are required' });
    const id = randomUUID();
    db.prepare('INSERT INTO units (id, business_id, name, symbol) VALUES (?, ?, ?, ?)').run(id, business.id, name, symbol);
    return res.status(201).json({ unit: db.prepare('SELECT * FROM units WHERE id = ?').get(id) });
  });

  router.post('/:slug/unit-conversions', requireAuth, requireBusinessAccess('products.manage'), (req: AuthedRequest, res) => {
    const db = req.db ?? getDb();
    const business = req.business!;
    const fromUnitId = String(req.body?.fromUnitId || '');
    const toUnitId = String(req.body?.toUnitId || '');
    const multiplier = Number(req.body?.multiplier || 0);
    if (!fromUnitId || !toUnitId || multiplier <= 0) {
      return res.status(400).json({ error: 'Valid units and positive multiplier are required' });
    }
    const id = randomUUID();
    db.prepare(
      'INSERT INTO unit_conversions (id, business_id, from_unit_id, to_unit_id, multiplier) VALUES (?, ?, ?, ?, ?)'
    ).run(id, business.id, fromUnitId, toUnitId, multiplier);
    return res.status(201).json({ id, fromUnitId, toUnitId, multiplier });
  });

  // Products list (search, filter, sort, pagination)
  router.get('/:slug/products', requireAuth, requireBusinessAccess('products.view'), (req: AuthedRequest, res) => {
    const db = req.db ?? getDb();
    const business = req.business!;
    const search = String(req.query.search || '').trim();
    const categoryId = String(req.query.categoryId || '').trim();
    const status = String(req.query.status || '').trim();
    const page = Math.max(1, Number(req.query.page || 1));
    const pageSize = Math.min(200, Math.max(1, Number(req.query.pageSize || 50)));
    const offset = (page - 1) * pageSize;

    const conditions = ['p.business_id = ?'];
    const params: (string | number)[] = [business.id];

    if (search) {
      conditions.push('(p.name LIKE ? OR p.sku LIKE ? OR p.barcode LIKE ? OR p.brand LIKE ?)');
      const pat = `%${search}%`;
      params.push(pat, pat, pat, pat);
    }
    if (categoryId) {
      conditions.push('p.category_id = ?');
      params.push(categoryId);
    }
    if (status === 'active' || status === 'inactive') {
      conditions.push('p.status = ?');
      params.push(status);
    }

    const whereSql = conditions.join(' AND ');
    const total = db.prepare(`SELECT COUNT(*) AS cnt FROM products p WHERE ${whereSql}`).get(...params)?.cnt ?? 0;

    const todayStr = new Date().toISOString().slice(0, 10);
    const products = db
      .prepare(
        `SELECT p.*, c.name AS category_name, u.name AS unit_name, u.symbol AS unit_symbol, s.name AS supplier_name,
                COALESCE((SELECT SUM(pb.remaining_quantity) FROM product_batches pb WHERE pb.product_id = p.id), 0) AS total_stock,
                COALESCE((SELECT SUM(pb.remaining_quantity) FROM product_batches pb WHERE pb.product_id = p.id AND (pb.expiration_date IS NULL OR pb.expiration_date = '' OR pb.expiration_date >= ?)), 0) AS sellable_stock,
                COALESCE((SELECT SUM(pb.remaining_quantity) FROM product_batches pb WHERE pb.product_id = p.id AND pb.expiration_date IS NOT NULL AND pb.expiration_date != '' AND pb.expiration_date < ?), 0) AS expired_stock,
                (SELECT MIN(pb.expiration_date) FROM product_batches pb WHERE pb.product_id = p.id AND pb.remaining_quantity > 0 AND pb.expiration_date IS NOT NULL AND pb.expiration_date != '') AS nearest_expiration
         FROM products p
         LEFT JOIN categories c ON c.id = p.category_id
         LEFT JOIN units u ON u.id = p.base_unit_id
         LEFT JOIN suppliers s ON s.id = p.supplier_id
         WHERE ${whereSql}
         ORDER BY p.created_at DESC
         LIMIT ? OFFSET ?`
      )
      .all(todayStr, todayStr, ...params, pageSize, offset);

    return res.json({ products, total, page, pageSize });
  });

  // Create Product (with optional initial opening batch)
  router.post('/:slug/products', requireAuth, requireBusinessAccess('products.manage'), (req: AuthedRequest, res) => {
    const db = req.db ?? getDb();
    const business = req.business!;
    const user = req.user!;
    const body = req.body ?? {};

    const name = String(body.name || '').trim();
    const sku = String(body.sku || '').trim() || `SKU-${Date.now().toString(36).toUpperCase()}`;
    const baseUnitId = String(body.baseUnitId || '').trim();
    if (!name || !baseUnitId) {
      return res.status(400).json({ error: 'Product name and base unit are required' });
    }

    const dupSku = db.prepare('SELECT id FROM products WHERE business_id = ? AND sku = ?').get(business.id, sku);
    if (dupSku) {
      return res.status(409).json({ error: 'A product with this SKU already exists in your business' });
    }

    let imageUrl = '';
    try {
      imageUrl = saveSafeImageDataUrl(business.id, String(body.imageUrl || ''));
    } catch (e: any) {
      return res.status(400).json({ error: e.message || 'Invalid image upload' });
    }

    const productId = randomUUID();
    const openingQty = Number(body.openingQuantity || 0);
    const purchasePrice = Number(body.purchasePrice || 0);
    const sellingPrice = Number(body.sellingPrice || 0);
    const wholesalePrice = Number(body.wholesalePrice || sellingPrice);
    const trackExpiration = body.trackExpiration ? 1 : 0;

    withTransaction(db, () => {
      db.prepare(
        `INSERT INTO products (id, business_id, category_id, supplier_id, base_unit_id, name, sku, barcode, brand, variant_label, description,
         purchase_price, selling_price, wholesale_price, min_stock_level, reorder_threshold, track_expiration, image_url, status)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active')`
      ).run(
        productId,
        business.id,
        body.categoryId || null,
        body.supplierId || null,
        baseUnitId,
        name,
        sku,
        String(body.barcode || '').trim(),
        String(body.brand || '').trim(),
        String(body.variantLabel || '').trim(),
        String(body.description || '').trim(),
        purchasePrice,
        sellingPrice,
        wholesalePrice,
        Number(body.minStockLevel ?? 5),
        Number(body.reorderThreshold ?? 10),
        trackExpiration,
        imageUrl
      );

      if (imageUrl) {
        db.prepare(
          `INSERT INTO product_images (id, business_id, product_id, image_url, is_primary) VALUES (?, ?, ?, ?, 1)`
        ).run(randomUUID(), business.id, productId, imageUrl);
      }

      if (openingQty > 0) {
        const defaultBranch = db
          .prepare('SELECT id FROM branches WHERE business_id = ? ORDER BY is_default DESC LIMIT 1')
          .get(business.id);
        const defaultWarehouse = db
          .prepare('SELECT id FROM warehouses WHERE business_id = ? ORDER BY is_default DESC LIMIT 1')
          .get(business.id);
        const batchId = randomUUID();
        const today = new Date().toISOString().slice(0, 10);
        const dateReceived = String(body.dateReceived || today);
        const purchaseDate = String(body.purchaseDate || dateReceived);
        const expirationDate = trackExpiration && body.expirationDate ? String(body.expirationDate) : null;
        const batchNumber = String(body.batchNumber || `B-${Date.now().toString(36).toUpperCase()}`);

        db.prepare(
          `INSERT INTO product_batches (id, business_id, product_id, branch_id, warehouse_id, supplier_id, batch_number,
           quantity_received, remaining_quantity, date_received, purchase_date, expiration_date, purchase_price, registered_by)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).run(
          batchId,
          business.id,
          productId,
          body.branchId || defaultBranch?.id || null,
          body.warehouseId || defaultWarehouse?.id || null,
          body.supplierId || null,
          batchNumber,
          openingQty,
          openingQty,
          dateReceived,
          purchaseDate,
          expirationDate,
          purchasePrice,
          user.id
        );

        db.prepare(
          `INSERT INTO stock_movements (id, business_id, product_id, batch_id, branch_id, warehouse_id, movement_type, quantity, reason, user_id)
           VALUES (?, ?, ?, ?, ?, ?, 'OPENING_BALANCE', ?, 'Opening balance on product creation', ?)`
        ).run(
          randomUUID(),
          business.id,
          productId,
          batchId,
          body.branchId || defaultBranch?.id || null,
          body.warehouseId || defaultWarehouse?.id || null,
          openingQty,
          user.id
        );
      }

      recordAuditLog(db, {
        businessId: business.id,
        userId: user.id,
        action: 'PRODUCT_CREATED',
        recordId: productId,
        newValue: { name, sku, sellingPrice, openingQty },
      });
    });

    const product = db.prepare('SELECT * FROM products WHERE id = ?').get(productId);
    return res.status(201).json({ product });
  });

  // Update Product
  router.put('/:slug/products/:id', requireAuth, requireBusinessAccess('products.manage'), (req: AuthedRequest, res) => {
    const db = req.db ?? getDb();
    const business = req.business!;
    const user = req.user!;
    const productId = String(req.params.id);

    const existing = db.prepare('SELECT * FROM products WHERE id = ? AND business_id = ?').get(productId, business.id);
    if (!existing) return res.status(404).json({ error: 'Product not found' });

    const body = req.body ?? {};
    let imageUrl = existing.image_url;
    if (body.imageUrl !== undefined && body.imageUrl !== existing.image_url) {
      try {
        imageUrl = saveSafeImageDataUrl(business.id, String(body.imageUrl || ''));
      } catch (e: any) {
        return res.status(400).json({ error: e.message || 'Invalid image upload' });
      }
    }

    const newSku = String(body.sku ?? existing.sku).trim();
    const dupSku = db
      .prepare('SELECT id FROM products WHERE business_id = ? AND sku = ? AND id != ?')
      .get(business.id, newSku, productId);
    if (dupSku) return res.status(409).json({ error: 'SKU already exists in this business' });

    const newStatus = body.status === 'inactive' ? 'inactive' : body.status === 'active' ? 'active' : existing.status;

    db.prepare(
      `UPDATE products SET category_id = ?, supplier_id = ?, base_unit_id = ?, name = ?, sku = ?, barcode = ?, brand = ?,
       variant_label = ?, description = ?, purchase_price = ?, selling_price = ?, wholesale_price = ?, min_stock_level = ?,
       reorder_threshold = ?, track_expiration = ?, image_url = ?, status = ?
       WHERE id = ? AND business_id = ?`
    ).run(
      body.categoryId !== undefined ? body.categoryId || null : existing.category_id,
      body.supplierId !== undefined ? body.supplierId || null : existing.supplier_id,
      String(body.baseUnitId ?? existing.base_unit_id),
      String(body.name ?? existing.name).trim(),
      newSku,
      String(body.barcode ?? existing.barcode).trim(),
      String(body.brand ?? existing.brand).trim(),
      String(body.variantLabel ?? existing.variant_label).trim(),
      String(body.description ?? existing.description).trim(),
      Number(body.purchasePrice ?? existing.purchase_price),
      Number(body.sellingPrice ?? existing.selling_price),
      Number(body.wholesalePrice ?? existing.wholesale_price),
      Number(body.minStockLevel ?? existing.min_stock_level),
      Number(body.reorderThreshold ?? existing.reorder_threshold),
      body.trackExpiration !== undefined ? (body.trackExpiration ? 1 : 0) : existing.track_expiration,
      imageUrl,
      newStatus,
      productId,
      business.id
    );

    recordAuditLog(db, {
      businessId: business.id,
      userId: user.id,
      action: newStatus !== existing.status && newStatus === 'inactive' ? 'PRODUCT_DEACTIVATED' : 'PRODUCT_UPDATED',
      recordId: productId,
      previousValue: { name: existing.name, selling_price: existing.selling_price, status: existing.status },
      newValue: { name: body.name ?? existing.name, selling_price: body.sellingPrice ?? existing.selling_price, status: newStatus },
    });

    return res.json({ product: db.prepare('SELECT * FROM products WHERE id = ?').get(productId) });
  });

  // Permanent Product Deletion (OWNER / products.delete_permanent only, blocked if financial history exists)
  router.delete(
    '/:slug/products/:id',
    requireAuth,
    requireBusinessAccess('products.delete_permanent'),
    (req: AuthedRequest, res) => {
      const db = req.db ?? getDb();
      const business = req.business!;
      const user = req.user!;
      const productId = String(req.params.id);

      const existing = db.prepare('SELECT * FROM products WHERE id = ? AND business_id = ?').get(productId, business.id);
      if (!existing) return res.status(404).json({ error: 'Product not found' });

      const hasSales = db
        .prepare('SELECT 1 FROM sale_items WHERE product_id = ? AND business_id = ? LIMIT 1')
        .get(productId, business.id);
      const hasPurchases = db
        .prepare('SELECT 1 FROM purchase_items WHERE product_id = ? AND business_id = ? LIMIT 1')
        .get(productId, business.id);

      if (hasSales || hasPurchases) {
        return res.status(409).json({
          error: 'Cannot permanently delete product with financial history; deactivate it instead to preserve records',
        });
      }

      withTransaction(db, () => {
        db.prepare('DELETE FROM stock_movements WHERE product_id = ? AND business_id = ?').run(productId, business.id);
        db.prepare('DELETE FROM product_batches WHERE product_id = ? AND business_id = ?').run(productId, business.id);
        db.prepare('DELETE FROM products WHERE id = ? AND business_id = ?').run(productId, business.id);
        recordAuditLog(db, {
          businessId: business.id,
          userId: user.id,
          action: 'PRODUCT_DELETED_PERMANENT',
          recordId: productId,
          previousValue: { name: existing.name, sku: existing.sku },
        });
      });

      return res.json({ deleted: true });
    }
  );

  return router;
}
