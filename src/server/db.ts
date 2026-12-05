import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

export const ALL_PERMISSIONS = [
  { key: 'dashboard.view', description: 'View dashboard overview and analytics' },
  { key: 'products.view', description: 'View products and categories' },
  { key: 'products.manage', description: 'Create and edit products, categories, units' },
  { key: 'products.delete_permanent', description: 'Permanently delete products (Owner)' },
  { key: 'inventory.view', description: 'View stock balances, batches, and expiration' },
  { key: 'inventory.adjust', description: 'Receive, adjust, count, and transfer stock' },
  { key: 'pos.use', description: 'Operate POS and process customer sales' },
  { key: 'sales.view', description: 'View sales history and receipts' },
  { key: 'sales.refund', description: 'Approve returns and issue refunds' },
  { key: 'purchases.view', description: 'View purchase orders and suppliers' },
  { key: 'purchases.manage', description: 'Manage suppliers, purchases, and goods receiving' },
  { key: 'customers.manage', description: 'Manage customers and customer balances' },
  { key: 'restaurant.use', description: 'Manage tables, dine-in/takeaway orders, kitchen tickets' },
  { key: 'restaurant.manage', description: 'Manage menu items and recipes' },
  { key: 'branches.manage', description: 'Manage branches and warehouses' },
  { key: 'expenses.manage', description: 'Register and manage business expenses' },
  { key: 'reports.view', description: 'View operational inventory and sales reports' },
  { key: 'reports.financial', description: 'View profit & loss and sensitive financial reports' },
  { key: 'employees.manage', description: 'Invite, deactivate, and manage employees' },
  { key: 'roles.manage', description: 'Create and edit roles and permissions' },
  { key: 'settings.manage', description: 'Configure business profile, slug, and system settings' },
  { key: 'audit.view', description: 'View audit logs' },
  { key: 'notifications.view', description: 'View notifications' },
] as const;

export const ROLE_PERMISSION_DEFAULTS: Record<string, string[]> = {
  OWNER: ALL_PERMISSIONS.map((p) => p.key),
  MANAGER: [
    'dashboard.view',
    'products.view',
    'products.manage',
    'inventory.view',
    'inventory.adjust',
    'pos.use',
    'sales.view',
    'sales.refund',
    'purchases.view',
    'purchases.manage',
    'customers.manage',
    'restaurant.use',
    'restaurant.manage',
    'branches.manage',
    'expenses.manage',
    'reports.view',
    'reports.financial',
    'notifications.view',
  ],
  CASHIER: [
    'dashboard.view',
    'products.view',
    'pos.use',
    'sales.view',
    'customers.manage',
    'restaurant.use',
    'notifications.view',
  ],
  STOCK_MANAGER: [
    'dashboard.view',
    'products.view',
    'products.manage',
    'inventory.view',
    'inventory.adjust',
    'purchases.view',
    'purchases.manage',
    'reports.view',
    'notifications.view',
  ],
};

let dbInstance: DatabaseSync | null = null;

export function isServerlessRuntime(): boolean {
  return Boolean(process.env.NETLIFY || process.env.AWS_LAMBDA_FUNCTION_NAME || process.env.LAMBDA_TASK_ROOT);
}

export function getDefaultDbPath(): string {
  if (process.env.SQLITE_DB_PATH) {
    return path.resolve(process.env.SQLITE_DB_PATH);
  }
  if (isServerlessRuntime()) {
    return path.join(os.tmpdir(), 'smart_business.db');
  }
  return path.resolve(process.cwd(), 'smart_business.db');
}

export function getUploadsDir(): string {
  if (process.env.UPLOADS_DIR) {
    return path.resolve(process.env.UPLOADS_DIR);
  }
  if (isServerlessRuntime()) {
    return path.join(os.tmpdir(), 'smart-business-uploads');
  }
  return path.resolve(process.cwd(), 'uploads');
}

export function createDatabase(dbPath?: string): DatabaseSync {
  const targetPath = dbPath ?? getDefaultDbPath();
  fs.mkdirSync(path.dirname(targetPath), { recursive: true });
  const db = new DatabaseSync(targetPath);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA foreign_keys = ON;');
  initSchema(db);
  return db;
}

export function getDb(): DatabaseSync {
  if (!dbInstance) {
    dbInstance = createDatabase();
  }
  return dbInstance;
}

export function withTransaction<T>(db: DatabaseSync, fn: () => T): T {
  db.exec('BEGIN IMMEDIATE;');
  try {
    const result = fn();
    db.exec('COMMIT;');
    return result;
  } catch (err) {
    try {
      db.exec('ROLLBACK;');
    } catch {
      // ignore rollback errors
    }
    throw err;
  }
}

function initSchema(db: DatabaseSync) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      full_name TEXT NOT NULL,
      email TEXT NOT NULL UNIQUE,
      phone TEXT NOT NULL DEFAULT '',
      password_hash TEXT NOT NULL,
      email_verified INTEGER NOT NULL DEFAULT 0,
      verification_token TEXT,
      reset_token TEXT,
      reset_expires_at TEXT,
      preferred_language TEXT NOT NULL DEFAULT 'rw',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS sessions (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      token_hash TEXT NOT NULL UNIQUE,
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS businesses (
      id TEXT PRIMARY KEY,
      owner_id TEXT NOT NULL REFERENCES users(id),
      name TEXT NOT NULL,
      slug TEXT NOT NULL UNIQUE,
      business_url TEXT NOT NULL UNIQUE,
      business_type TEXT NOT NULL,
      logo_url TEXT NOT NULL DEFAULT '',
      owner_name TEXT NOT NULL,
      email TEXT NOT NULL,
      phone TEXT NOT NULL,
      address TEXT NOT NULL DEFAULT '',
      country TEXT NOT NULL DEFAULT 'Rwanda',
      currency TEXT NOT NULL DEFAULT 'RWF',
      timezone TEXT NOT NULL DEFAULT 'Africa/Kigali',
      opening_date TEXT NOT NULL DEFAULT '',
      description TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'active',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS roles (
      id TEXT PRIMARY KEY,
      business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      code TEXT NOT NULL,
      is_system INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE (business_id, code)
    );

    CREATE TABLE IF NOT EXISTS permissions (
      id TEXT PRIMARY KEY,
      key TEXT NOT NULL UNIQUE,
      description TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS role_permissions (
      role_id TEXT NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
      permission_id TEXT NOT NULL REFERENCES permissions(id) ON DELETE CASCADE,
      PRIMARY KEY (role_id, permission_id)
    );

    CREATE TABLE IF NOT EXISTS branches (
      id TEXT PRIMARY KEY,
      business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      address TEXT NOT NULL DEFAULT '',
      manager_name TEXT NOT NULL DEFAULT '',
      phone TEXT NOT NULL DEFAULT '',
      is_default INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'active',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS warehouses (
      id TEXT PRIMARY KEY,
      business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
      branch_id TEXT REFERENCES branches(id) ON DELETE SET NULL,
      name TEXT NOT NULL,
      location TEXT NOT NULL DEFAULT '',
      is_default INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS business_members (
      id TEXT PRIMARY KEY,
      business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      role_id TEXT NOT NULL REFERENCES roles(id),
      branch_id TEXT REFERENCES branches(id) ON DELETE SET NULL,
      status TEXT NOT NULL DEFAULT 'active',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE (business_id, user_id)
    );

    CREATE TABLE IF NOT EXISTS invitations (
      id TEXT PRIMARY KEY,
      business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
      email TEXT NOT NULL DEFAULT '',
      phone TEXT NOT NULL DEFAULT '',
      role_id TEXT NOT NULL REFERENCES roles(id),
      branch_id TEXT REFERENCES branches(id) ON DELETE SET NULL,
      token TEXT NOT NULL UNIQUE,
      status TEXT NOT NULL DEFAULT 'pending',
      invited_by TEXT NOT NULL REFERENCES users(id),
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS business_settings (
      business_id TEXT PRIMARY KEY REFERENCES businesses(id) ON DELETE CASCADE,
      expiry_warning_days INTEGER NOT NULL DEFAULT 30,
      low_stock_threshold_default REAL NOT NULL DEFAULT 5,
      tax_rate REAL NOT NULL DEFAULT 18,
      receipt_footer TEXT NOT NULL DEFAULT '',
      payment_methods_json TEXT NOT NULL DEFAULT '["Cash","Mobile Money","Bank Transfer","Card"]',
      notify_expiring INTEGER NOT NULL DEFAULT 1,
      notify_low_stock INTEGER NOT NULL DEFAULT 1,
      notify_sales INTEGER NOT NULL DEFAULT 1,
      allow_negative_stock INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS categories (
      id TEXT PRIMARY KEY,
      business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
      parent_id TEXT REFERENCES categories(id) ON DELETE SET NULL,
      name TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS units (
      id TEXT PRIMARY KEY,
      business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      symbol TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS unit_conversions (
      id TEXT PRIMARY KEY,
      business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
      from_unit_id TEXT NOT NULL REFERENCES units(id) ON DELETE CASCADE,
      to_unit_id TEXT NOT NULL REFERENCES units(id) ON DELETE CASCADE,
      multiplier REAL NOT NULL
    );

    CREATE TABLE IF NOT EXISTS suppliers (
      id TEXT PRIMARY KEY,
      business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      phone TEXT NOT NULL DEFAULT '',
      email TEXT NOT NULL DEFAULT '',
      address TEXT NOT NULL DEFAULT '',
      balance REAL NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS products (
      id TEXT PRIMARY KEY,
      business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
      category_id TEXT REFERENCES categories(id) ON DELETE SET NULL,
      supplier_id TEXT REFERENCES suppliers(id) ON DELETE SET NULL,
      base_unit_id TEXT NOT NULL REFERENCES units(id),
      name TEXT NOT NULL,
      sku TEXT NOT NULL,
      barcode TEXT NOT NULL DEFAULT '',
      brand TEXT NOT NULL DEFAULT '',
      variant_label TEXT NOT NULL DEFAULT '',
      description TEXT NOT NULL DEFAULT '',
      purchase_price REAL NOT NULL DEFAULT 0,
      selling_price REAL NOT NULL DEFAULT 0,
      wholesale_price REAL NOT NULL DEFAULT 0,
      min_stock_level REAL NOT NULL DEFAULT 5,
      reorder_threshold REAL NOT NULL DEFAULT 10,
      track_expiration INTEGER NOT NULL DEFAULT 0,
      image_url TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'active',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE (business_id, sku)
    );

    CREATE TABLE IF NOT EXISTS product_variants (
      id TEXT PRIMARY KEY,
      business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
      product_id TEXT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      sku TEXT NOT NULL,
      selling_price REAL NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS product_images (
      id TEXT PRIMARY KEY,
      business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
      product_id TEXT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
      image_url TEXT NOT NULL,
      is_primary INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS product_batches (
      id TEXT PRIMARY KEY,
      business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
      product_id TEXT NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
      branch_id TEXT REFERENCES branches(id) ON DELETE SET NULL,
      warehouse_id TEXT REFERENCES warehouses(id) ON DELETE SET NULL,
      supplier_id TEXT REFERENCES suppliers(id) ON DELETE SET NULL,
      batch_number TEXT NOT NULL,
      quantity_received REAL NOT NULL,
      remaining_quantity REAL NOT NULL,
      date_received TEXT NOT NULL,
      purchase_date TEXT NOT NULL,
      expiration_date TEXT,
      purchase_price REAL NOT NULL DEFAULT 0,
      registered_by TEXT NOT NULL REFERENCES users(id),
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS stock_movements (
      id TEXT PRIMARY KEY,
      business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
      product_id TEXT NOT NULL REFERENCES products(id),
      batch_id TEXT REFERENCES product_batches(id),
      branch_id TEXT REFERENCES branches(id),
      warehouse_id TEXT REFERENCES warehouses(id),
      movement_type TEXT NOT NULL,
      quantity REAL NOT NULL,
      reason TEXT NOT NULL DEFAULT '',
      related_transaction_id TEXT,
      user_id TEXT NOT NULL REFERENCES users(id),
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS stock_transfers (
      id TEXT PRIMARY KEY,
      business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
      source_location TEXT NOT NULL,
      destination_location TEXT NOT NULL,
      transfer_date TEXT NOT NULL DEFAULT (datetime('now')),
      employee_id TEXT NOT NULL REFERENCES users(id),
      status TEXT NOT NULL DEFAULT 'completed'
    );

    CREATE TABLE IF NOT EXISTS stock_transfer_items (
      id TEXT PRIMARY KEY,
      business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
      transfer_id TEXT NOT NULL REFERENCES stock_transfers(id) ON DELETE CASCADE,
      product_id TEXT NOT NULL REFERENCES products(id),
      batch_id TEXT REFERENCES product_batches(id),
      quantity REAL NOT NULL
    );

    CREATE TABLE IF NOT EXISTS stock_counts (
      id TEXT PRIMARY KEY,
      business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
      branch_id TEXT REFERENCES branches(id),
      user_id TEXT NOT NULL REFERENCES users(id),
      notes TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS stock_count_items (
      id TEXT PRIMARY KEY,
      business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
      count_id TEXT NOT NULL REFERENCES stock_counts(id) ON DELETE CASCADE,
      product_id TEXT NOT NULL REFERENCES products(id),
      system_quantity REAL NOT NULL,
      counted_quantity REAL NOT NULL,
      variance REAL NOT NULL
    );

    CREATE TABLE IF NOT EXISTS customers (
      id TEXT PRIMARY KEY,
      business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      phone TEXT NOT NULL DEFAULT '',
      email TEXT NOT NULL DEFAULT '',
      address TEXT NOT NULL DEFAULT '',
      balance REAL NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS sales (
      id TEXT PRIMARY KEY,
      business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
      branch_id TEXT REFERENCES branches(id),
      customer_id TEXT REFERENCES customers(id),
      cashier_id TEXT NOT NULL REFERENCES users(id),
      transaction_number TEXT NOT NULL,
      idempotency_key TEXT NOT NULL,
      subtotal REAL NOT NULL,
      discount REAL NOT NULL DEFAULT 0,
      tax REAL NOT NULL DEFAULT 0,
      total REAL NOT NULL,
      cogs_total REAL NOT NULL DEFAULT 0,
      paid_amount REAL NOT NULL DEFAULT 0,
      change_amount REAL NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'completed',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE (business_id, transaction_number),
      UNIQUE (business_id, idempotency_key)
    );

    CREATE TABLE IF NOT EXISTS sale_items (
      id TEXT PRIMARY KEY,
      business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
      sale_id TEXT NOT NULL REFERENCES sales(id) ON DELETE CASCADE,
      product_id TEXT REFERENCES products(id),
      product_name TEXT NOT NULL,
      unit_id TEXT REFERENCES units(id),
      unit_name TEXT NOT NULL DEFAULT '',
      quantity REAL NOT NULL,
      base_quantity REAL NOT NULL,
      unit_price REAL NOT NULL,
      line_total REAL NOT NULL,
      cogs_amount REAL NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS sale_item_batches (
      id TEXT PRIMARY KEY,
      business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
      sale_item_id TEXT NOT NULL REFERENCES sale_items(id) ON DELETE CASCADE,
      batch_id TEXT NOT NULL REFERENCES product_batches(id),
      quantity_deducted REAL NOT NULL,
      unit_cost REAL NOT NULL
    );

    CREATE TABLE IF NOT EXISTS payments (
      id TEXT PRIMARY KEY,
      business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
      sale_id TEXT NOT NULL REFERENCES sales(id) ON DELETE CASCADE,
      method TEXT NOT NULL,
      amount REAL NOT NULL,
      reference TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS refunds (
      id TEXT PRIMARY KEY,
      business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
      sale_id TEXT NOT NULL REFERENCES sales(id),
      approved_by TEXT NOT NULL REFERENCES users(id),
      refund_type TEXT NOT NULL,
      reason TEXT NOT NULL,
      total_refund REAL NOT NULL,
      cogs_reversed REAL NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS refund_items (
      id TEXT PRIMARY KEY,
      business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
      refund_id TEXT NOT NULL REFERENCES refunds(id) ON DELETE CASCADE,
      product_id TEXT NOT NULL REFERENCES products(id),
      quantity REAL NOT NULL,
      condition TEXT NOT NULL,
      refund_amount REAL NOT NULL
    );

    CREATE TABLE IF NOT EXISTS customer_transactions (
      id TEXT PRIMARY KEY,
      business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
      customer_id TEXT NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
      transaction_type TEXT NOT NULL,
      amount REAL NOT NULL,
      reference TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS purchases (
      id TEXT PRIMARY KEY,
      business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
      supplier_id TEXT NOT NULL REFERENCES suppliers(id),
      branch_id TEXT REFERENCES branches(id),
      warehouse_id TEXT REFERENCES warehouses(id),
      invoice_number TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'ordered',
      total_amount REAL NOT NULL DEFAULT 0,
      paid_amount REAL NOT NULL DEFAULT 0,
      ordered_by TEXT NOT NULL REFERENCES users(id),
      received_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS purchase_items (
      id TEXT PRIMARY KEY,
      business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
      purchase_id TEXT NOT NULL REFERENCES purchases(id) ON DELETE CASCADE,
      product_id TEXT NOT NULL REFERENCES products(id),
      quantity REAL NOT NULL,
      unit_cost REAL NOT NULL,
      expiration_date TEXT,
      batch_number TEXT NOT NULL DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS supplier_payments (
      id TEXT PRIMARY KEY,
      business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
      supplier_id TEXT NOT NULL REFERENCES suppliers(id) ON DELETE CASCADE,
      purchase_id TEXT REFERENCES purchases(id),
      amount REAL NOT NULL,
      method TEXT NOT NULL,
      paid_by TEXT NOT NULL REFERENCES users(id),
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS restaurant_tables (
      id TEXT PRIMARY KEY,
      business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
      table_number TEXT NOT NULL,
      capacity INTEGER NOT NULL DEFAULT 4,
      status TEXT NOT NULL DEFAULT 'available'
    );

    CREATE TABLE IF NOT EXISTS menu_items (
      id TEXT PRIMARY KEY,
      business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      category_type TEXT NOT NULL,
      price REAL NOT NULL,
      is_available INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS recipes (
      id TEXT PRIMARY KEY,
      business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
      menu_item_id TEXT NOT NULL UNIQUE REFERENCES menu_items(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS recipe_ingredients (
      id TEXT PRIMARY KEY,
      business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
      recipe_id TEXT NOT NULL REFERENCES recipes(id) ON DELETE CASCADE,
      product_id TEXT NOT NULL REFERENCES products(id),
      quantity REAL NOT NULL
    );

    CREATE TABLE IF NOT EXISTS restaurant_orders (
      id TEXT PRIMARY KEY,
      business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
      table_id TEXT REFERENCES restaurant_tables(id),
      order_number TEXT NOT NULL,
      order_type TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      split_count INTEGER NOT NULL DEFAULT 1,
      total_amount REAL NOT NULL DEFAULT 0,
      sale_id TEXT REFERENCES sales(id),
      created_by TEXT NOT NULL REFERENCES users(id),
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS restaurant_order_items (
      id TEXT PRIMARY KEY,
      business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
      order_id TEXT NOT NULL REFERENCES restaurant_orders(id) ON DELETE CASCADE,
      menu_item_id TEXT NOT NULL REFERENCES menu_items(id),
      quantity INTEGER NOT NULL,
      unit_price REAL NOT NULL,
      notes TEXT NOT NULL DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS expenses (
      id TEXT PRIMARY KEY,
      business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
      branch_id TEXT REFERENCES branches(id),
      category TEXT NOT NULL,
      amount REAL NOT NULL,
      expense_date TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      payment_method TEXT NOT NULL,
      attachment_name TEXT NOT NULL DEFAULT '',
      user_id TEXT NOT NULL REFERENCES users(id),
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS cash_sessions (
      id TEXT PRIMARY KEY,
      business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
      branch_id TEXT REFERENCES branches(id),
      opened_by TEXT NOT NULL REFERENCES users(id),
      opening_cash REAL NOT NULL DEFAULT 0,
      closing_cash REAL,
      expected_cash REAL,
      status TEXT NOT NULL DEFAULT 'open',
      opened_at TEXT NOT NULL DEFAULT (datetime('now')),
      closed_at TEXT
    );

    CREATE TABLE IF NOT EXISTS cash_movements (
      id TEXT PRIMARY KEY,
      business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
      session_id TEXT NOT NULL REFERENCES cash_sessions(id) ON DELETE CASCADE,
      movement_type TEXT NOT NULL,
      amount REAL NOT NULL,
      note TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS audit_logs (
      id TEXT PRIMARY KEY,
      business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id),
      action TEXT NOT NULL,
      record_id TEXT NOT NULL DEFAULT '',
      previous_value TEXT NOT NULL DEFAULT '',
      new_value TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS notifications (
      id TEXT PRIMARY KEY,
      business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
      user_id TEXT REFERENCES users(id),
      event_type TEXT NOT NULL,
      title TEXT NOT NULL,
      message TEXT NOT NULL,
      is_read INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS capital_entries (
      id TEXT PRIMARY KEY,
      business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
      entry_type TEXT NOT NULL,
      amount REAL NOT NULL,
      payment_method TEXT NOT NULL DEFAULT 'Cash',
      note TEXT NOT NULL DEFAULT '',
      recorded_by TEXT NOT NULL REFERENCES users(id),
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS financial_ledger (
      id TEXT PRIMARY KEY,
      business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
      account_code TEXT NOT NULL,
      payment_method TEXT NOT NULL DEFAULT '',
      debit REAL NOT NULL DEFAULT 0,
      credit REAL NOT NULL DEFAULT 0,
      amount_signed REAL NOT NULL DEFAULT 0,
      reference_type TEXT NOT NULL,
      reference_id TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      user_id TEXT NOT NULL REFERENCES users(id),
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS support_tickets (
      id TEXT PRIMARY KEY,
      ticket_number TEXT NOT NULL UNIQUE,
      business_id TEXT REFERENCES businesses(id) ON DELETE SET NULL,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      subject TEXT NOT NULL DEFAULT '',
      description TEXT NOT NULL,
      screenshot_url TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'open',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE INDEX IF NOT EXISTS idx_members_user_biz ON business_members(user_id, business_id);
    CREATE INDEX IF NOT EXISTS idx_products_biz ON products(business_id);
    CREATE INDEX IF NOT EXISTS idx_batches_biz_prod_exp ON product_batches(business_id, product_id, expiration_date);
    CREATE INDEX IF NOT EXISTS idx_sales_biz_date ON sales(business_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_movements_biz ON stock_movements(business_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_audit_biz ON audit_logs(business_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_notif_biz ON notifications(business_id, is_read);
    CREATE INDEX IF NOT EXISTS idx_ledger_biz ON financial_ledger(business_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_capital_biz ON capital_entries(business_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_support_user ON support_tickets(user_id, created_at);
  `);

  // Safe additive column migrations for existing databases
  const settingsCols = db.prepare(`PRAGMA table_info(business_settings)`).all() as Array<Record<string, any>>;
  if (!settingsCols.some((c) => c.name === 'allow_negative_stock')) {
    db.exec(`ALTER TABLE business_settings ADD COLUMN allow_negative_stock INTEGER NOT NULL DEFAULT 0;`);
  }
  const refundCols = db.prepare(`PRAGMA table_info(refunds)`).all() as Array<Record<string, any>>;
  if (!refundCols.some((c) => c.name === 'cogs_reversed')) {
    db.exec(`ALTER TABLE refunds ADD COLUMN cogs_reversed REAL NOT NULL DEFAULT 0;`);
  }

  const insertPerm = db.prepare(
    'INSERT OR IGNORE INTO permissions (id, key, description) VALUES (?, ?, ?)'
  );
  for (const perm of ALL_PERMISSIONS) {
    insertPerm.run(randomUUID(), perm.key, perm.description);
  }
}
