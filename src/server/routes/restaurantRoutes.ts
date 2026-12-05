import { randomUUID } from 'node:crypto';
import { Router } from 'express';
import { getDb, withTransaction } from '../db.ts';
import { allocateFefoBatches } from './posRoutes.ts';
import { recordAuditLog, requireAuth, requireBusinessAccess, type AuthedRequest } from '../tenant.ts';

export function createRestaurantRouter(): Router {
  const router = Router();

  router.get('/:slug/restaurant/overview', requireAuth, requireBusinessAccess('restaurant.use'), (req: AuthedRequest, res) => {
    const db = req.db ?? getDb();
    const business = req.business!;
    const tables = db
      .prepare('SELECT * FROM restaurant_tables WHERE business_id = ? ORDER BY table_number ASC')
      .all(business.id);
    const menuItems = db
      .prepare('SELECT * FROM menu_items WHERE business_id = ? ORDER BY category_type ASC, name ASC')
      .all(business.id);
    const ingredients = db
      .prepare(
        `SELECT ri.*, r.menu_item_id, p.name AS product_name, u.symbol AS unit_symbol
         FROM recipe_ingredients ri
         JOIN recipes r ON r.id = ri.recipe_id
         JOIN products p ON p.id = ri.product_id
         LEFT JOIN units u ON u.id = p.base_unit_id
         WHERE ri.business_id = ?`
      )
      .all(business.id);
    const orders = db
      .prepare(
        `SELECT ro.*, rt.table_number, u.full_name AS created_by_name
         FROM restaurant_orders ro
         LEFT JOIN restaurant_tables rt ON rt.id = ro.table_id
         JOIN users u ON u.id = ro.created_by
         WHERE ro.business_id = ?
         ORDER BY ro.created_at DESC LIMIT 80`
      )
      .all(business.id);
    const orderItems = db
      .prepare(
        `SELECT roi.*, mi.name AS menu_item_name, mi.category_type
         FROM restaurant_order_items roi
         JOIN menu_items mi ON mi.id = roi.menu_item_id
         WHERE roi.business_id = ?`
      )
      .all(business.id);

    return res.json({ tables, menuItems, ingredients, orders, orderItems });
  });

  router.post('/:slug/restaurant/tables', requireAuth, requireBusinessAccess('restaurant.manage'), (req: AuthedRequest, res) => {
    const db = req.db ?? getDb();
    const business = req.business!;
    const tableNumber = String(req.body?.tableNumber || '').trim();
    const capacity = Math.max(1, Number(req.body?.capacity || 4));
    if (!tableNumber) return res.status(400).json({ error: 'Table number is required' });
    const id = randomUUID();
    db.prepare(`INSERT INTO restaurant_tables (id, business_id, table_number, capacity, status) VALUES (?, ?, ?, ?, 'available')`).run(
      id,
      business.id,
      tableNumber,
      capacity
    );
    return res.status(201).json({ table: db.prepare('SELECT * FROM restaurant_tables WHERE id = ?').get(id) });
  });

  router.post('/:slug/restaurant/menu', requireAuth, requireBusinessAccess('restaurant.manage'), (req: AuthedRequest, res) => {
    const db = req.db ?? getDb();
    const business = req.business!;
    const name = String(req.body?.name || '').trim();
    const categoryType = req.body?.categoryType === 'drink' ? 'drink' : 'food';
    const price = Number(req.body?.price || 0);
    const ingredients: Array<{ productId: string; quantity: number }> = Array.isArray(req.body?.ingredients)
      ? req.body.ingredients
      : [];

    if (!name || price <= 0) {
      return res.status(400).json({ error: 'Menu item name and positive price are required' });
    }

    const menuItemId = randomUUID();
    const recipeId = randomUUID();

    withTransaction(db, () => {
      db.prepare(
        `INSERT INTO menu_items (id, business_id, name, category_type, price, is_available) VALUES (?, ?, ?, ?, ?, 1)`
      ).run(menuItemId, business.id, name, categoryType, price);

      db.prepare('INSERT INTO recipes (id, business_id, menu_item_id) VALUES (?, ?, ?)').run(
        recipeId,
        business.id,
        menuItemId
      );

      for (const ing of ingredients) {
        if (ing.productId && Number(ing.quantity) > 0) {
          db.prepare(
            `INSERT INTO recipe_ingredients (id, business_id, recipe_id, product_id, quantity) VALUES (?, ?, ?, ?, ?)`
          ).run(randomUUID(), business.id, recipeId, ing.productId, Number(ing.quantity));
        }
      }
    });

    return res.status(201).json({ menuItem: db.prepare('SELECT * FROM menu_items WHERE id = ?').get(menuItemId) });
  });

  // Create Dine-in or Takeaway Order (Kitchen Order Ticket + Automatic Ingredient Deduction)
  router.post('/:slug/restaurant/orders', requireAuth, requireBusinessAccess('restaurant.use'), (req: AuthedRequest, res) => {
    const db = req.db ?? getDb();
    const business = req.business!;
    const user = req.user!;
    const body = req.body ?? {};

    const orderType = body.orderType === 'takeaway' ? 'takeaway' : 'dine_in';
    const tableId = orderType === 'dine_in' && body.tableId ? String(body.tableId) : null;
    const splitCount = Math.max(1, Number(body.splitCount || 1));
    const items: Array<{ menuItemId: string; quantity: number; notes?: string }> = Array.isArray(body.items)
      ? body.items
      : [];

    if (items.length === 0) {
      return res.status(400).json({ error: 'Order must contain at least one menu item' });
    }
    if (orderType === 'dine_in' && !tableId) {
      return res.status(400).json({ error: 'Table selection is required for dine-in orders' });
    }

    const orderId = randomUUID();
    const orderNumber = `KOT-${String(Date.now()).slice(-6)}`;

    try {
      withTransaction(db, () => {
        let totalAmount = 0;
        const preparedOrderItems: Array<{
          menuItemId: string;
          menuItemName: string;
          quantity: number;
          unitPrice: number;
          notes: string;
        }> = [];

        for (const item of items) {
          const qty = Math.max(1, Number(item.quantity || 1));
          const menuItem = db
            .prepare('SELECT * FROM menu_items WHERE id = ? AND business_id = ?')
            .get(item.menuItemId, business.id) as Record<string, any> | undefined;
          if (!menuItem) throw new Error('Menu item not found');

          totalAmount += qty * Number(menuItem.price);
          preparedOrderItems.push({
            menuItemId: String(menuItem.id),
            menuItemName: String(menuItem.name),
            quantity: qty,
            unitPrice: Number(menuItem.price),
            notes: String(item.notes || ''),
          });

          // Automatic ingredient inventory deduction via FEFO
          const recipe = db
            .prepare('SELECT id FROM recipes WHERE menu_item_id = ? AND business_id = ?')
            .get(menuItem.id, business.id) as Record<string, any> | undefined;
          if (recipe) {
            const ings = db
              .prepare('SELECT * FROM recipe_ingredients WHERE recipe_id = ? AND business_id = ?')
              .all(recipe.id, business.id) as Array<Record<string, any>>;
            for (const ing of ings) {
              const totalIngQty = Number(ing.quantity) * qty;
              allocateFefoBatches(
                db,
                business.id,
                String(ing.product_id),
                totalIngQty,
                user.id,
                orderId,
                `Kitchen Order ${orderNumber} (${menuItem.name})`
              );
            }
          }
        }

        db.prepare(
          `INSERT INTO restaurant_orders (id, business_id, table_id, order_number, order_type, status, split_count, total_amount, created_by)
           VALUES (?, ?, ?, ?, ?, 'pending', ?, ?, ?)`
        ).run(orderId, business.id, tableId, orderNumber, orderType, splitCount, totalAmount, user.id);

        for (const poi of preparedOrderItems) {
          db.prepare(
            `INSERT INTO restaurant_order_items (id, business_id, order_id, menu_item_id, quantity, unit_price, notes)
             VALUES (?, ?, ?, ?, ?, ?, ?)`
          ).run(randomUUID(), business.id, orderId, poi.menuItemId, poi.quantity, poi.unitPrice, poi.notes);
        }

        if (tableId) {
          db.prepare(`UPDATE restaurant_tables SET status = 'occupied' WHERE id = ? AND business_id = ?`).run(
            tableId,
            business.id
          );
        }

        recordAuditLog(db, {
          businessId: business.id,
          userId: user.id,
          action: 'RESTAURANT_ORDER_CREATED',
          recordId: orderId,
          newValue: { orderNumber, orderType, totalAmount },
        });
      });

      return res.status(201).json({ order: db.prepare('SELECT * FROM restaurant_orders WHERE id = ?').get(orderId) });
    } catch (err: any) {
      return res.status(400).json({ error: err.message || 'Failed to place restaurant order' });
    }
  });

  router.put('/:slug/restaurant/orders/:id/status', requireAuth, requireBusinessAccess('restaurant.use'), (req: AuthedRequest, res) => {
    const db = req.db ?? getDb();
    const business = req.business!;
    const user = req.user!;
    const orderId = String(req.params.id);
    const nextStatus = String(req.body?.status || '');
    const paymentMethod = String(req.body?.paymentMethod || 'Cash');

    if (!['pending', 'preparing', 'ready', 'served', 'paid'].includes(nextStatus)) {
      return res.status(400).json({ error: 'Invalid order status' });
    }

    const order = db
      .prepare('SELECT * FROM restaurant_orders WHERE id = ? AND business_id = ?')
      .get(orderId, business.id) as Record<string, any> | undefined;
    if (!order) return res.status(404).json({ error: 'Order not found' });

    withTransaction(db, () => {
      let saleId = order.sale_id;
      if (nextStatus === 'paid' && order.status !== 'paid') {
        // Record financial sale entry for restaurant order payment
        saleId = randomUUID();
        const txnNum = `RST-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${String(Date.now()).slice(-4)}`;
        const orderItems = db
          .prepare(
            `SELECT roi.*, mi.name AS menu_item_name
             FROM restaurant_order_items roi
             JOIN menu_items mi ON mi.id = roi.menu_item_id
             WHERE roi.order_id = ?`
          )
          .all(orderId) as Array<Record<string, any>>;

        db.prepare(
          `INSERT INTO sales (id, business_id, cashier_id, transaction_number, idempotency_key, subtotal, discount, tax, total, cogs_total, paid_amount, change_amount, status)
           VALUES (?, ?, ?, ?, ?, ?, 0, 0, ?, 0, ?, 0, 'completed')`
        ).run(saleId, business.id, user.id, txnNum, `rest-${orderId}`, order.total_amount, order.total_amount, order.total_amount);

        for (const oi of orderItems) {
          const lineTotal = Number(oi.quantity) * Number(oi.unit_price);
          db.prepare(
            `INSERT INTO sale_items (id, business_id, sale_id, product_id, product_name, unit_name, quantity, base_quantity, unit_price, line_total, cogs_amount)
             VALUES (?, ?, ?, NULL, ?, 'Serving', ?, ?, ?, ?, 0)`
          ).run(
            randomUUID(),
            business.id,
            saleId,
            oi.menu_item_name,
            oi.quantity,
            oi.quantity,
            oi.unit_price,
            lineTotal
          );
        }

        db.prepare(`INSERT INTO payments (id, business_id, sale_id, method, amount) VALUES (?, ?, ?, ?, ?)`).run(
          randomUUID(),
          business.id,
          saleId,
          paymentMethod,
          order.total_amount
        );

        if (order.table_id) {
          db.prepare(`UPDATE restaurant_tables SET status = 'available' WHERE id = ? AND business_id = ?`).run(
            order.table_id,
            business.id
          );
        }
      }

      db.prepare('UPDATE restaurant_orders SET status = ?, sale_id = ? WHERE id = ?').run(nextStatus, saleId, orderId);
    });

    return res.json({ ok: true, status: nextStatus });
  });

  return router;
}
