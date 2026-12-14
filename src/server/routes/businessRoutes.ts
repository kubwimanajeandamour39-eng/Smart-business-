import { randomUUID } from 'node:crypto';
import { Router } from 'express';
import { generateShortToken } from '../auth.ts';
import { getDb, ROLE_PERMISSION_DEFAULTS, withTransaction } from '../db.ts';
import {
  createNotification,
  evaluateRuleBasedNotifications,
  generateUniqueSlug,
  recordAuditLog,
  requireAuth,
  requireBusinessAccess,
  slugifyName,
  type AuthedRequest,
} from '../tenant.ts';

function resolvePublicBusinessUrl(req: AuthedRequest, slug: string): string {
  const configuredAppUrl = String(process.env.APP_URL || '').trim().replace(/\/+$/, '');
  if (configuredAppUrl && configuredAppUrl !== 'MY_APP_URL') {
    return `${configuredAppUrl}/b/${slug}`;
  }
  const host = (req.headers['x-forwarded-host'] as string) || req.get('host');
  if (host) {
    const proto = (req.headers['x-forwarded-proto'] as string) || req.protocol || 'https';
    return `${proto}://${host}/b/${slug}`;
  }
  return `/b/${slug}`;
}

export function createBusinessRouter(): Router {
  const router = Router();

  // Public slug existence check (returns only safe workspace metadata for login routing)
  router.get('/public/slug/:slug', (req: AuthedRequest, res) => {
    const db = req.db ?? getDb();
    const slug = String(req.params.slug || '').trim().toLowerCase();
    const biz = db
      .prepare('SELECT id, name, slug, business_type, logo_url, status, email, phone FROM businesses WHERE slug = ?')
      .get(slug);
    if (!biz) {
      return res.status(404).json({ error: 'Business workspace not found' });
    }
    return res.json({
      business: {
        name: biz.name,
        slug: biz.slug,
        businessType: biz.business_type,
        logoUrl: biz.logo_url,
        status: biz.status,
        email: biz.email,
        phone: biz.phone,
      },
    });
  });

  router.get('/slug-available/:slug', requireAuth, (req: AuthedRequest, res) => {
    const db = req.db ?? getDb();
    const slug = slugifyName(String(req.params.slug || ''));
    const excludeId = String(req.query.excludeBusinessId || '');
    const existing = db.prepare('SELECT id FROM businesses WHERE slug = ?').get(slug);
    const available = !existing || (excludeId !== '' && existing.id === excludeId);
    return res.json({ slug, available, url: resolvePublicBusinessUrl(req, slug) });
  });

  // Create Business Workspace
  router.post('/', requireAuth, (req: AuthedRequest, res) => {
    const db = req.db ?? getDb();
    const user = req.user!;
    const name = String(req.body?.name || '').trim();
    const businessType = String(req.body?.businessType || 'Retail Shop').trim();
    const ownerName = String(req.body?.ownerName || user.fullName).trim();
    const email = String(req.body?.email || user.email).trim().toLowerCase();
    const phone = String(req.body?.phone || user.phone || '').trim();
    const address = String(req.body?.address || '').trim();
    const country = String(req.body?.country || 'Rwanda').trim();
    const currency = String(req.body?.currency || 'RWF').trim();
    const timezone = String(req.body?.timezone || 'Africa/Kigali').trim();
    const openingDate = String(req.body?.openingDate || new Date().toISOString().slice(0, 10)).trim();
    const description = String(req.body?.description || '').trim();
    const includeStarterCatalog = Boolean(req.body?.includeStarterCatalog);

    if (!name || !ownerName || !email || !phone) {
      return res.status(400).json({ error: 'Business name, owner name, email, and telephone are required' });
    }

    const requestedSlug = req.body?.slug ? slugifyName(String(req.body.slug)) : '';
    const slug = requestedSlug
      ? db.prepare('SELECT 1 FROM businesses WHERE slug = ?').get(requestedSlug)
        ? generateUniqueSlug(db, requestedSlug)
        : requestedSlug
      : generateUniqueSlug(db, name);
    const businessUrl = resolvePublicBusinessUrl(req, slug);
    const businessId = randomUUID();

    withTransaction(db, () => {
      db.prepare(
        `INSERT INTO businesses (id, owner_id, name, slug, business_url, business_type, owner_name, email, phone, address, country, currency, timezone, opening_date, description, status)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active')`
      ).run(
        businessId,
        user.id,
        name,
        slug,
        businessUrl,
        businessType,
        ownerName,
        email,
        phone,
        address,
        country,
        currency,
        timezone,
        openingDate,
        description
      );

      db.prepare(
        `INSERT INTO business_settings (business_id, expiry_warning_days, low_stock_threshold_default, tax_rate, receipt_footer)
         VALUES (?, 30, 5, 18, ?)`
      ).run(businessId, `Murakoze kugura na ${name}! / Thank you for shopping with ${name}!`);

      const branchId = randomUUID();
      db.prepare(
        `INSERT INTO branches (id, business_id, name, address, manager_name, phone, is_default, status)
         VALUES (?, ?, ?, ?, ?, ?, 1, 'active')`
      ).run(branchId, businessId, 'Main Branch', address || 'Kigali', ownerName, phone);

      const warehouseId = randomUUID();
      db.prepare(
        `INSERT INTO warehouses (id, business_id, branch_id, name, location, is_default)
         VALUES (?, ?, ?, ?, ?, 1)`
      ).run(warehouseId, businessId, branchId, 'Main Warehouse', address || 'Kigali');

      // Create default roles and assign permissions
      const permRows = db.prepare('SELECT id, key FROM permissions').all() as Array<Record<string, any>>;
      const permByKey = new Map<string, string>(permRows.map((p) => [String(p.key), String(p.id)]));
      let ownerRoleId = '';

      for (const [code, permKeys] of Object.entries(ROLE_PERMISSION_DEFAULTS)) {
        const roleId = randomUUID();
        if (code === 'OWNER') ownerRoleId = roleId;
        const roleLabel =
          code === 'OWNER'
            ? 'Owner'
            : code === 'MANAGER'
            ? 'Manager'
            : code === 'CASHIER'
            ? 'Cashier'
            : 'Stock Manager';
        db.prepare('INSERT INTO roles (id, business_id, name, code, is_system) VALUES (?, ?, ?, ?, 1)').run(
          roleId,
          businessId,
          roleLabel,
          code
        );
        const insRP = db.prepare('INSERT INTO role_permissions (role_id, permission_id) VALUES (?, ?)');
        for (const pk of permKeys) {
          const pid = permByKey.get(pk);
          if (pid) insRP.run(roleId, pid);
        }
      }

      db.prepare(
        `INSERT INTO business_members (id, business_id, user_id, role_id, branch_id, status)
         VALUES (?, ?, ?, ?, ?, 'active')`
      ).run(randomUUID(), businessId, user.id, ownerRoleId, branchId);

      // Default units
      const unitMap = new Map<string, string>();
      const defaultUnits = [
        ['Piece', 'pcs'],
        ['Packet', 'pkt'],
        ['Carton', 'ctn'],
        ['Box', 'box'],
        ['Bottle', 'btl'],
        ['Kilogram', 'kg'],
        ['Gram', 'g'],
        ['Litre', 'L'],
        ['Millilitre', 'mL'],
        ['Bag', 'bag'],
        ['Crate', 'crt'],
        ['Pack', 'pk'],
      ];
      const insUnit = db.prepare('INSERT INTO units (id, business_id, name, symbol) VALUES (?, ?, ?, ?)');
      for (const [uName, uSym] of defaultUnits) {
        const uid = randomUUID();
        unitMap.set(uName, uid);
        insUnit.run(uid, businessId, uName, uSym);
      }

      // 1 Carton = 12 Packets conversion
      db.prepare(
        `INSERT INTO unit_conversions (id, business_id, from_unit_id, to_unit_id, multiplier) VALUES (?, ?, ?, ?, ?)`
      ).run(randomUUID(), businessId, unitMap.get('Carton')!, unitMap.get('Packet')!, 12);
      db.prepare(
        `INSERT INTO unit_conversions (id, business_id, from_unit_id, to_unit_id, multiplier) VALUES (?, ?, ?, ?, ?)`
      ).run(randomUUID(), businessId, unitMap.get('Crate')!, unitMap.get('Bottle')!, 24);
      db.prepare(
        `INSERT INTO unit_conversions (id, business_id, from_unit_id, to_unit_id, multiplier) VALUES (?, ?, ?, ?, ?)`
      ).run(randomUUID(), businessId, unitMap.get('Kilogram')!, unitMap.get('Gram')!, 1000);
      db.prepare(
        `INSERT INTO unit_conversions (id, business_id, from_unit_id, to_unit_id, multiplier) VALUES (?, ?, ?, ?, ?)`
      ).run(randomUUID(), businessId, unitMap.get('Litre')!, unitMap.get('Millilitre')!, 1000);

      // Default categories
      const catNames = [
        'Biscuits',
        'Sweets',
        'Milk 5L',
        'Cooking oil',
        'Avocados',
        'Water',
        'Soft drinks',
        'Rice',
        'Sugar',
        'Flour',
        'Cosmetics',
        'Household goods',
        'Other products',
      ];
      const catMap = new Map<string, string>();
      const insCat = db.prepare('INSERT INTO categories (id, business_id, name, description) VALUES (?, ?, ?, ?)');
      for (const cName of catNames) {
        const cid = randomUUID();
        catMap.set(cName, cid);
        insCat.run(cid, businessId, cName, '');
      }

      if (includeStarterCatalog) {
        const sup1Id = randomUUID();
        const sup2Id = randomUUID();
        db.prepare('INSERT INTO suppliers (id, business_id, name, phone, email, address) VALUES (?, ?, ?, ?, ?, ?)').run(
          sup1Id,
          businessId,
          'Inyange Dairy & Beverages Ltd',
          '+250788300100',
          'orders@inyange.example',
          'Masaka, Kigali'
        );
        db.prepare('INSERT INTO suppliers (id, business_id, name, phone, email, address) VALUES (?, ?, ?, ?, ?, ?)').run(
          sup2Id,
          businessId,
          'Nyabugogo Wholesale Traders',
          '+250788450200',
          'sales@nyabugogo.example',
          'Nyabugogo, Kigali'
        );

        const starterProducts = [
          {
            name: 'Fresh Dairy Milk 5L',
            sku: 'MLK-5L-001',
            barcode: '6161100100011',
            cat: 'Milk 5L',
            unit: 'Litre',
            supplier: sup1Id,
            cost: 4200,
            sell: 5500,
            wholesale: 5000,
            trackExp: 1,
            image: '/src/assets/images/product_milk_5l_1796411156857.jpg',
            batches: [
              { num: 'MLK-B01', qty: 10, rec: '2026-12-04', exp: '2026-12-10', cost: 4200 },
              { num: 'MLK-B02', qty: 15, rec: '2026-12-05', exp: '2027-01-20', cost: 4300 },
            ],
          },
          {
            name: 'Golden Cooking Oil 2L',
            sku: 'OIL-2L-002',
            barcode: '6161100100028',
            cat: 'Cooking oil',
            unit: 'Bottle',
            supplier: sup2Id,
            cost: 3800,
            sell: 4800,
            wholesale: 4400,
            trackExp: 1,
            image: '/src/assets/images/product_cooking_oil_1796411157165.jpg',
            batches: [{ num: 'OIL-B01', qty: 30, rec: '2026-11-28', exp: '2027-08-15', cost: 3800 }],
          },
          {
            name: 'Long Grain Rice 5kg',
            sku: 'RCE-5KG-003',
            barcode: '6161100100035',
            cat: 'Rice',
            unit: 'Bag',
            supplier: sup2Id,
            cost: 6500,
            sell: 8000,
            wholesale: 7400,
            trackExp: 0,
            image: '/src/assets/images/product_rice_bag_1796411157293.jpg',
            batches: [{ num: 'RCE-B01', qty: 40, rec: '2026-11-20', exp: null, cost: 6500 }],
          },
          {
            name: 'Fresh Rwandan Avocados',
            sku: 'AVO-KG-004',
            barcode: '6161100100042',
            cat: 'Avocados',
            unit: 'Kilogram',
            supplier: sup2Id,
            cost: 800,
            sell: 1400,
            wholesale: 1100,
            trackExp: 1,
            image: '/src/assets/images/product_avocados_1796411158488.jpg',
            batches: [{ num: 'AVO-B01', qty: 25, rec: '2026-12-03', exp: '2026-12-09', cost: 800 }],
          },
          {
            name: 'Assorted Soft Drinks 300ml',
            sku: 'DRK-300-005',
            barcode: '6161100100059',
            cat: 'Soft drinks',
            unit: 'Bottle',
            supplier: sup1Id,
            cost: 450,
            sell: 700,
            wholesale: 600,
            trackExp: 1,
            image: '/src/assets/images/product_soft_drinks_1796411159597.jpg',
            batches: [{ num: 'DRK-B01', qty: 96, rec: '2026-12-01', exp: '2027-06-30', cost: 450 }],
          },
          {
            name: 'Butter Biscuits Pack',
            sku: 'BSC-PKT-006',
            barcode: '6161100100066',
            cat: 'Biscuits',
            unit: 'Packet',
            supplier: sup2Id,
            cost: 300,
            sell: 500,
            wholesale: 400,
            trackExp: 1,
            image: '',
            batches: [{ num: 'BSC-B01', qty: 60, rec: '2026-12-01', exp: '2027-04-15', cost: 300 }],
          },
        ];

        for (const sp of starterProducts) {
          const prodId = randomUUID();
          db.prepare(
            `INSERT INTO products (id, business_id, category_id, supplier_id, base_unit_id, name, sku, barcode, purchase_price, selling_price, wholesale_price, min_stock_level, reorder_threshold, track_expiration, image_url, status)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 5, 10, ?, ?, 'active')`
          ).run(
            prodId,
            businessId,
            catMap.get(sp.cat) ?? null,
            sp.supplier,
            unitMap.get(sp.unit)!,
            sp.name,
            sp.sku,
            sp.barcode,
            sp.cost,
            sp.sell,
            sp.wholesale,
            sp.trackExp,
            sp.image
          );

          for (const bt of sp.batches) {
            const batchId = randomUUID();
            db.prepare(
              `INSERT INTO product_batches (id, business_id, product_id, branch_id, warehouse_id, supplier_id, batch_number, quantity_received, remaining_quantity, date_received, purchase_date, expiration_date, purchase_price, registered_by)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
            ).run(
              batchId,
              businessId,
              prodId,
              branchId,
              warehouseId,
              sp.supplier,
              bt.num,
              bt.qty,
              bt.qty,
              bt.rec,
              bt.rec,
              bt.exp,
              bt.cost,
              user.id
            );
            db.prepare(
              `INSERT INTO stock_movements (id, business_id, product_id, batch_id, branch_id, warehouse_id, movement_type, quantity, reason, user_id)
               VALUES (?, ?, ?, ?, ?, ?, 'OPENING_BALANCE', ?, 'Initial catalog opening balance', ?)`
            ).run(randomUUID(), businessId, prodId, batchId, branchId, warehouseId, bt.qty, user.id);
          }
        }

        // Starter restaurant tables & menu item if restaurant/cafe or general
        for (let t = 1; t <= 4; t += 1) {
          db.prepare(
            `INSERT INTO restaurant_tables (id, business_id, table_number, capacity, status) VALUES (?, ?, ?, ?, 'available')`
          ).run(randomUUID(), businessId, `Table ${t}`, 4);
        }
        const riceProd = db.prepare('SELECT id FROM products WHERE business_id = ? AND sku = ?').get(businessId, 'RCE-5KG-003');
        const avoProd = db.prepare('SELECT id FROM products WHERE business_id = ? AND sku = ?').get(businessId, 'AVO-KG-004');
        const menuId = randomUUID();
        db.prepare(`INSERT INTO menu_items (id, business_id, name, category_type, price, is_available) VALUES (?, ?, ?, 'food', 4500, 1)`).run(
          menuId,
          businessId,
          'Special Rice & Avocado Plate'
        );
        const recipeId = randomUUID();
        db.prepare(`INSERT INTO recipes (id, business_id, menu_item_id) VALUES (?, ?, ?)`).run(recipeId, businessId, menuId);
        if (riceProd) {
          db.prepare(`INSERT INTO recipe_ingredients (id, business_id, recipe_id, product_id, quantity) VALUES (?, ?, ?, ?, 0.25)`).run(
            randomUUID(),
            businessId,
            recipeId,
            riceProd.id
          );
        }
        if (avoProd) {
          db.prepare(`INSERT INTO recipe_ingredients (id, business_id, recipe_id, product_id, quantity) VALUES (?, ?, ?, ?, 0.3)`).run(
            randomUUID(),
            businessId,
            recipeId,
            avoProd.id
          );
        }
      }

      recordAuditLog(db, {
        businessId,
        userId: user.id,
        action: 'BUSINESS_CREATED',
        recordId: businessId,
        newValue: { name, slug, businessUrl },
      });
    });

    const business = db.prepare('SELECT * FROM businesses WHERE id = ?').get(businessId);
    return res.status(201).json({ business });
  });

  // Get workspace bootstrap context (for authenticated member of :slug)
  router.get('/:slug/context', requireAuth, requireBusinessAccess(undefined, true), (req: AuthedRequest, res) => {
    const db = req.db ?? getDb();
    const business = req.business!;
    evaluateRuleBasedNotifications(db, business.id);
    const settings = db.prepare('SELECT * FROM business_settings WHERE business_id = ?').get(business.id);
    const branches = db.prepare('SELECT * FROM branches WHERE business_id = ? ORDER BY is_default DESC, name ASC').all(business.id);
    const warehouses = db.prepare('SELECT * FROM warehouses WHERE business_id = ? ORDER BY is_default DESC, name ASC').all(business.id);
    const unreadNotifications = db
      .prepare('SELECT COUNT(*) AS cnt FROM notifications WHERE business_id = ? AND is_read = 0')
      .get(business.id)?.cnt ?? 0;

    return res.json({
      business,
      membership: req.membership,
      permissions: Array.from(req.permissions ?? []),
      settings,
      branches,
      warehouses,
      unreadNotifications,
    });
  });

  // Update business profile & settings (Owner / settings.manage)
  router.put('/:slug/settings', requireAuth, requireBusinessAccess('settings.manage', true), (req: AuthedRequest, res) => {
    const db = req.db ?? getDb();
    const business = req.business!;
    const user = req.user!;
    const body = req.body ?? {};

    const newName = String(body.name ?? business.name).trim();
    const newType = String(body.businessType ?? business.businessType).trim();
    const newOwnerName = String(body.ownerName ?? business.ownerName).trim();
    const newEmail = String(body.email ?? business.email).trim().toLowerCase();
    const newPhone = String(body.phone ?? business.phone).trim();
    const newAddress = String(body.address ?? business.address).trim();
    const newCountry = String(body.country ?? business.country).trim();
    const newCurrency = String(body.currency ?? business.currency).trim();
    const newTimezone = String(body.timezone ?? business.timezone).trim();
    const newOpeningDate = String(body.openingDate ?? business.openingDate).trim();
    const newDescription = String(body.description ?? business.description).trim();
    const newLogoUrl = String(body.logoUrl ?? business.logoUrl).trim();
    const newStatus = ['active', 'suspended', 'deactivated'].includes(String(body.status))
      ? String(body.status)
      : business.status;

    let newSlug = business.slug;
    if (body.slug && slugifyName(String(body.slug)) !== business.slug) {
      const candidate = slugifyName(String(body.slug));
      const conflict = db.prepare('SELECT id FROM businesses WHERE slug = ? AND id != ?').get(candidate, business.id);
      if (conflict) {
        return res.status(409).json({ error: 'This business URL slug is already taken' });
      }
      newSlug = candidate;
    }
    const newUrl = resolvePublicBusinessUrl(req, newSlug);

    withTransaction(db, () => {
      db.prepare(
        `UPDATE businesses SET name = ?, slug = ?, business_url = ?, business_type = ?, logo_url = ?, owner_name = ?,
         email = ?, phone = ?, address = ?, country = ?, currency = ?, timezone = ?, opening_date = ?, description = ?,
         status = ?, updated_at = datetime('now') WHERE id = ?`
      ).run(
        newName,
        newSlug,
        newUrl,
        newType,
        newLogoUrl,
        newOwnerName,
        newEmail,
        newPhone,
        newAddress,
        newCountry,
        newCurrency,
        newTimezone,
        newOpeningDate,
        newDescription,
        newStatus,
        business.id
      );

      db.prepare(
        `UPDATE business_settings SET expiry_warning_days = ?, low_stock_threshold_default = ?, tax_rate = ?,
         receipt_footer = ?, payment_methods_json = ?, notify_expiring = ?, notify_low_stock = ?, notify_sales = ?,
         allow_negative_stock = ?
         WHERE business_id = ?`
      ).run(
        Number(body.expiryWarningDays ?? 30),
        Number(body.lowStockThresholdDefault ?? 5),
        Number(body.taxRate ?? 18),
        String(body.receiptFooter ?? ''),
        JSON.stringify(Array.isArray(body.paymentMethods) ? body.paymentMethods : ['Cash', 'Mobile Money', 'Bank Transfer', 'Card']),
        body.notifyExpiring === false ? 0 : 1,
        body.notifyLowStock === false ? 0 : 1,
        body.notifySales === false ? 0 : 1,
        body.allowNegativeStock ? 1 : 0,
        business.id
      );

      recordAuditLog(db, {
        businessId: business.id,
        userId: user.id,
        action: 'BUSINESS_SETTINGS_UPDATED',
        recordId: business.id,
        previousValue: { name: business.name, slug: business.slug, status: business.status },
        newValue: { name: newName, slug: newSlug, status: newStatus },
      });
    });

    const updated = db.prepare('SELECT * FROM businesses WHERE id = ?').get(business.id);
    const settings = db.prepare('SELECT * FROM business_settings WHERE business_id = ?').get(business.id);
    return res.json({ business: updated, settings });
  });

  // Employees & Invitations
  router.get('/:slug/employees', requireAuth, requireBusinessAccess('employees.manage'), (req: AuthedRequest, res) => {
    const db = req.db ?? getDb();
    const business = req.business!;
    const members = db
      .prepare(
        `SELECT bm.id, bm.user_id, bm.role_id, bm.branch_id, bm.status, bm.created_at,
                u.full_name, u.email, u.phone, r.code AS role_code, r.name AS role_name, br.name AS branch_name
         FROM business_members bm
         JOIN users u ON u.id = bm.user_id
         JOIN roles r ON r.id = bm.role_id
         LEFT JOIN branches br ON br.id = bm.branch_id
         WHERE bm.business_id = ?
         ORDER BY bm.created_at ASC`
      )
      .all(business.id);
    const invitations = db
      .prepare(
        `SELECT i.*, r.name AS role_name, r.code AS role_code
         FROM invitations i
         JOIN roles r ON r.id = i.role_id
         WHERE i.business_id = ?
         ORDER BY i.created_at DESC`
      )
      .all(business.id);
    return res.json({ members, invitations });
  });

  router.post('/:slug/employees/invite', requireAuth, requireBusinessAccess('employees.manage'), (req: AuthedRequest, res) => {
    const db = req.db ?? getDb();
    const business = req.business!;
    const user = req.user!;
    const email = String(req.body?.email || '').trim().toLowerCase();
    const phone = String(req.body?.phone || '').trim();
    const roleId = String(req.body?.roleId || '').trim();
    const branchId = req.body?.branchId ? String(req.body.branchId) : null;

    if ((!email && !phone) || !roleId) {
      return res.status(400).json({ error: 'Employee email or telephone and role are required' });
    }
    const role = db.prepare('SELECT id, code, name FROM roles WHERE id = ? AND business_id = ?').get(roleId, business.id);
    if (!role) {
      return res.status(404).json({ error: 'Role not found in this business' });
    }
    if (role.code === 'OWNER' && business.ownerId !== user.id) {
      return res.status(403).json({ error: 'Only the business owner can assign the Owner role' });
    }

    const token = generateShortToken();
    const invId = randomUUID();
    const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();

    db.prepare(
      `INSERT INTO invitations (id, business_id, email, phone, role_id, branch_id, token, status, invited_by, expires_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?)`
    ).run(invId, business.id, email, phone, roleId, branchId, token, user.id, expiresAt);

    createNotification(db, {
      businessId: business.id,
      eventType: `invite:${invId}`,
      title: 'Employee Invitation Created',
      message: `Invitation generated for ${email || phone} as ${role.name}.`,
    });
    recordAuditLog(db, {
      businessId: business.id,
      userId: user.id,
      action: 'EMPLOYEE_INVITED',
      recordId: invId,
      newValue: { email, phone, role: role.name },
    });

    const invitation = db.prepare('SELECT * FROM invitations WHERE id = ?').get(invId);
    return res.status(201).json({ invitation });
  });

  router.put('/:slug/employees/:memberId', requireAuth, requireBusinessAccess('employees.manage'), (req: AuthedRequest, res) => {
    const db = req.db ?? getDb();
    const business = req.business!;
    const user = req.user!;
    const memberId = String(req.params.memberId);

    const member = db.prepare('SELECT * FROM business_members WHERE id = ? AND business_id = ?').get(memberId, business.id);
    if (!member) {
      return res.status(404).json({ error: 'Employee membership not found' });
    }
    if (member.user_id === business.ownerId && req.body?.status === 'inactive') {
      return res.status(400).json({ error: 'Cannot deactivate the primary business owner' });
    }

    const roleId = req.body?.roleId ? String(req.body.roleId) : member.role_id;
    const role = db.prepare('SELECT id, code FROM roles WHERE id = ? AND business_id = ?').get(roleId, business.id);
    if (!role) {
      return res.status(404).json({ error: 'Role not found' });
    }
    if (role.code === 'OWNER' && business.ownerId !== user.id) {
      return res.status(403).json({ error: 'Only the primary owner can promote to Owner' });
    }

    const status = req.body?.status === 'inactive' ? 'inactive' : 'active';
    const branchId = req.body?.branchId !== undefined ? (req.body.branchId || null) : member.branch_id;

    db.prepare('UPDATE business_members SET role_id = ?, branch_id = ?, status = ? WHERE id = ? AND business_id = ?').run(
      roleId,
      branchId,
      status,
      memberId,
      business.id
    );

    recordAuditLog(db, {
      businessId: business.id,
      userId: user.id,
      action: 'EMPLOYEE_UPDATED',
      recordId: memberId,
      previousValue: { roleId: member.role_id, status: member.status },
      newValue: { roleId, status },
    });

    return res.json({ ok: true });
  });

  // Roles & Custom Permissions
  router.get('/:slug/roles', requireAuth, requireBusinessAccess(), (req: AuthedRequest, res) => {
    const db = req.db ?? getDb();
    const business = req.business!;
    const roles = db.prepare('SELECT * FROM roles WHERE business_id = ? ORDER BY is_system DESC, name ASC').all(business.id);
    const allPermissions = db.prepare('SELECT * FROM permissions ORDER BY key ASC').all();
    const rolePerms = db
      .prepare(
        `SELECT rp.role_id, p.key
         FROM role_permissions rp
         JOIN roles r ON r.id = rp.role_id
         JOIN permissions p ON p.id = rp.permission_id
         WHERE r.business_id = ?`
      )
      .all(business.id) as Array<Record<string, any>>;

    const map = new Map<string, string[]>();
    for (const rp of rolePerms) {
      const rid = String(rp.role_id);
      if (!map.has(rid)) map.set(rid, []);
      map.get(rid)!.push(String(rp.key));
    }

    return res.json({
      roles: roles.map((r) => ({ ...r, permissions: map.get(String(r.id)) ?? [] })),
      allPermissions,
    });
  });

  router.post('/:slug/roles', requireAuth, requireBusinessAccess('roles.manage'), (req: AuthedRequest, res) => {
    const db = req.db ?? getDb();
    const business = req.business!;
    const user = req.user!;
    const name = String(req.body?.name || '').trim();
    const permissionKeys: string[] = Array.isArray(req.body?.permissions) ? req.body.permissions : [];

    if (!name) {
      return res.status(400).json({ error: 'Role name is required' });
    }
    const code = name.toUpperCase().replace(/[^A-Z0-9]+/g, '_');
    const roleId = randomUUID();

    withTransaction(db, () => {
      db.prepare('INSERT INTO roles (id, business_id, name, code, is_system) VALUES (?, ?, ?, ?, 0)').run(
        roleId,
        business.id,
        name,
        code
      );
      const ins = db.prepare('INSERT OR IGNORE INTO role_permissions (role_id, permission_id) VALUES (?, ?)');
      for (const pk of permissionKeys) {
        const perm = db.prepare('SELECT id FROM permissions WHERE key = ?').get(pk);
        if (perm) ins.run(roleId, perm.id);
      }
      recordAuditLog(db, {
        businessId: business.id,
        userId: user.id,
        action: 'ROLE_CREATED',
        recordId: roleId,
        newValue: { name, permissionKeys },
      });
    });

    return res.status(201).json({ id: roleId, name, code, permissions: permissionKeys });
  });

  router.put('/:slug/roles/:roleId', requireAuth, requireBusinessAccess('roles.manage'), (req: AuthedRequest, res) => {
    const db = req.db ?? getDb();
    const business = req.business!;
    const user = req.user!;
    const roleId = String(req.params.roleId);
    const role = db.prepare('SELECT * FROM roles WHERE id = ? AND business_id = ?').get(roleId, business.id);
    if (!role) return res.status(404).json({ error: 'Role not found' });
    if (role.code === 'OWNER') return res.status(400).json({ error: 'Owner permissions cannot be restricted' });

    const permissionKeys: string[] = Array.isArray(req.body?.permissions) ? req.body.permissions : [];
    withTransaction(db, () => {
      if (req.body?.name) {
        db.prepare('UPDATE roles SET name = ? WHERE id = ? AND business_id = ?').run(
          String(req.body.name).trim(),
          roleId,
          business.id
        );
      }
      db.prepare('DELETE FROM role_permissions WHERE role_id = ?').run(roleId);
      const ins = db.prepare('INSERT OR IGNORE INTO role_permissions (role_id, permission_id) VALUES (?, ?)');
      for (const pk of permissionKeys) {
        const perm = db.prepare('SELECT id FROM permissions WHERE key = ?').get(pk);
        if (perm) ins.run(roleId, perm.id);
      }
      recordAuditLog(db, {
        businessId: business.id,
        userId: user.id,
        action: 'ROLE_PERMISSIONS_UPDATED',
        recordId: roleId,
        newValue: { permissionKeys },
      });
    });
    return res.json({ ok: true });
  });

  // Branches & Warehouses
  router.get('/:slug/branches', requireAuth, requireBusinessAccess(), (req: AuthedRequest, res) => {
    const db = req.db ?? getDb();
    const business = req.business!;
    const branches = db
      .prepare(
        `SELECT b.*,
                (SELECT COUNT(*) FROM business_members bm WHERE bm.branch_id = b.id AND bm.status = 'active') AS employee_count,
                COALESCE((SELECT SUM(s.total) FROM sales s WHERE s.branch_id = b.id), 0) AS total_sales,
                COALESCE((SELECT SUM(e.amount) FROM expenses e WHERE e.branch_id = b.id), 0) AS total_expenses
         FROM branches b WHERE b.business_id = ? ORDER BY b.is_default DESC, b.name ASC`
      )
      .all(business.id);
    const warehouses = db
      .prepare(
        `SELECT w.*, br.name AS branch_name
         FROM warehouses w
         LEFT JOIN branches br ON br.id = w.branch_id
         WHERE w.business_id = ?
         ORDER BY w.is_default DESC, w.name ASC`
      )
      .all(business.id);
    return res.json({ branches, warehouses });
  });

  router.post('/:slug/branches', requireAuth, requireBusinessAccess('branches.manage'), (req: AuthedRequest, res) => {
    const db = req.db ?? getDb();
    const business = req.business!;
    const name = String(req.body?.name || '').trim();
    if (!name) return res.status(400).json({ error: 'Branch name is required' });
    const id = randomUUID();
    db.prepare(
      `INSERT INTO branches (id, business_id, name, address, manager_name, phone) VALUES (?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      business.id,
      name,
      String(req.body?.address || '').trim(),
      String(req.body?.managerName || '').trim(),
      String(req.body?.phone || '').trim()
    );
    return res.status(201).json({ branch: db.prepare('SELECT * FROM branches WHERE id = ?').get(id) });
  });

  router.post('/:slug/warehouses', requireAuth, requireBusinessAccess('branches.manage'), (req: AuthedRequest, res) => {
    const db = req.db ?? getDb();
    const business = req.business!;
    const name = String(req.body?.name || '').trim();
    if (!name) return res.status(400).json({ error: 'Warehouse name is required' });
    const id = randomUUID();
    db.prepare(`INSERT INTO warehouses (id, business_id, branch_id, name, location) VALUES (?, ?, ?, ?, ?)`).run(
      id,
      business.id,
      req.body?.branchId ? String(req.body.branchId) : null,
      name,
      String(req.body?.location || '').trim()
    );
    return res.status(201).json({ warehouse: db.prepare('SELECT * FROM warehouses WHERE id = ?').get(id) });
  });

  // Notifications & Audit Logs
  router.get('/:slug/notifications', requireAuth, requireBusinessAccess('notifications.view'), (req: AuthedRequest, res) => {
    const db = req.db ?? getDb();
    const business = req.business!;
    evaluateRuleBasedNotifications(db, business.id);
    const items = db
      .prepare('SELECT * FROM notifications WHERE business_id = ? ORDER BY created_at DESC LIMIT 100')
      .all(business.id);
    return res.json({ notifications: items });
  });

  router.post('/:slug/notifications/mark-read', requireAuth, requireBusinessAccess('notifications.view'), (req: AuthedRequest, res) => {
    const db = req.db ?? getDb();
    const business = req.business!;
    const id = req.body?.id ? String(req.body.id) : null;
    if (id) {
      db.prepare('UPDATE notifications SET is_read = 1 WHERE id = ? AND business_id = ?').run(id, business.id);
    } else {
      db.prepare('UPDATE notifications SET is_read = 1 WHERE business_id = ?').run(business.id);
    }
    return res.json({ ok: true });
  });

  router.get('/:slug/audit-logs', requireAuth, requireBusinessAccess('audit.view'), (req: AuthedRequest, res) => {
    const db = req.db ?? getDb();
    const business = req.business!;
    const logs = db
      .prepare(
        `SELECT a.*, u.full_name AS user_name, u.email AS user_email
         FROM audit_logs a
         JOIN users u ON u.id = a.user_id
         WHERE a.business_id = ?
         ORDER BY a.created_at DESC LIMIT 200`
      )
      .all(business.id);
    return res.json({ logs });
  });

  // Global search across business modules
  router.get('/:slug/search', requireAuth, requireBusinessAccess(), (req: AuthedRequest, res) => {
    const db = req.db ?? getDb();
    const business = req.business!;
    const q = `%${String(req.query.q || '').trim()}%`;
    if (q === '%%') {
      return res.json({ products: [], customers: [], suppliers: [], sales: [] });
    }
    const products = db
      .prepare(
        `SELECT id, name, sku, barcode, selling_price FROM products
         WHERE business_id = ? AND (name LIKE ? OR sku LIKE ? OR barcode LIKE ?) LIMIT 8`
      )
      .all(business.id, q, q, q);
    const customers = db
      .prepare(`SELECT id, name, phone FROM customers WHERE business_id = ? AND (name LIKE ? OR phone LIKE ?) LIMIT 6`)
      .all(business.id, q, q);
    const suppliers = db
      .prepare(`SELECT id, name, phone FROM suppliers WHERE business_id = ? AND (name LIKE ? OR phone LIKE ?) LIMIT 6`)
      .all(business.id, q, q);
    const sales = db
      .prepare(`SELECT id, transaction_number, total, created_at FROM sales WHERE business_id = ? AND transaction_number LIKE ? LIMIT 6`)
      .all(business.id, q);
    return res.json({ products, customers, suppliers, sales });
  });

  return router;
}
