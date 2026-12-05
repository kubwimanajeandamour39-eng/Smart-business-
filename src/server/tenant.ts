import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { NextFunction, Request, Response } from 'express';
import { extractSessionToken, hashToken, verifyCsrfForCookieMutation } from './auth.ts';
import { getDb } from './db.ts';

export interface AuthUser {
  id: string;
  fullName: string;
  email: string;
  phone: string;
  emailVerified: boolean;
  preferredLanguage: 'rw' | 'en';
}

export interface BusinessContext {
  id: string;
  ownerId: string;
  name: string;
  slug: string;
  businessUrl: string;
  businessType: string;
  logoUrl: string;
  ownerName: string;
  email: string;
  phone: string;
  address: string;
  country: string;
  currency: string;
  timezone: string;
  openingDate: string;
  description: string;
  status: string;
}

export interface AuthedRequest extends Request {
  db?: DatabaseSync;
  user?: AuthUser;
  sessionId?: string;
  business?: BusinessContext;
  membership?: {
    id: string;
    roleId: string;
    roleCode: string;
    roleName: string;
    branchId: string | null;
  };
  permissions?: Set<string>;
}

export function attachDb(db: DatabaseSync) {
  return (req: AuthedRequest, _res: Response, next: NextFunction) => {
    req.db = db;
    next();
  };
}

export function requireAuth(req: AuthedRequest, res: Response, next: NextFunction) {
  const db = req.db ?? getDb();
  const { token, viaCookie } = extractSessionToken(req);
  if (!token) {
    return res.status(401).json({ error: 'Authentication required' });
  }
  if (!verifyCsrfForCookieMutation(req, viaCookie)) {
    return res.status(403).json({ error: 'CSRF check failed' });
  }
  const tokenHash = hashToken(token);
  const row = db
    .prepare(
      `SELECT s.id AS session_id, s.expires_at, u.id, u.full_name, u.email, u.phone, u.email_verified, u.preferred_language
       FROM sessions s
       JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = ?`
    )
    .get(tokenHash) as Record<string, any> | undefined;

  if (!row) {
    return res.status(401).json({ error: 'Invalid or expired session' });
  }
  if (new Date(String(row.expires_at)).getTime() <= Date.now()) {
    db.prepare('DELETE FROM sessions WHERE id = ?').run(row.session_id);
    return res.status(401).json({ error: 'Session expired' });
  }

  req.sessionId = String(row.session_id);
  req.user = {
    id: String(row.id),
    fullName: String(row.full_name),
    email: String(row.email),
    phone: String(row.phone || ''),
    emailVerified: Boolean(row.email_verified),
    preferredLanguage: row.preferred_language === 'en' ? 'en' : 'rw',
  };
  next();
}

export function requireBusinessAccess(requiredPermission?: string, allowSuspendedForOwner = false) {
  return (req: AuthedRequest, res: Response, next: NextFunction) => {
    const db = req.db ?? getDb();
    const user = req.user;
    if (!user) {
      return res.status(401).json({ error: 'Authentication required' });
    }
    const slug = String(req.params.slug || '').trim().toLowerCase();
    if (!slug) {
      return res.status(400).json({ error: 'Business slug is required' });
    }

    const biz = db
      .prepare(
        `SELECT id, owner_id, name, slug, business_url, business_type, logo_url, owner_name,
                email, phone, address, country, currency, timezone, opening_date, description, status
         FROM businesses WHERE slug = ?`
      )
      .get(slug) as Record<string, any> | undefined;

    if (!biz) {
      return res.status(404).json({ error: 'Business not found' });
    }

    const member = db
      .prepare(
        `SELECT bm.id, bm.role_id, bm.branch_id, bm.status, r.code AS role_code, r.name AS role_name
         FROM business_members bm
         JOIN roles r ON r.id = bm.role_id
         WHERE bm.business_id = ? AND bm.user_id = ?`
      )
      .get(biz.id, user.id) as Record<string, any> | undefined;

    if (!member || member.status !== 'active') {
      return res.status(403).json({ error: 'Access denied: you are not an active member of this business' });
    }

    if (biz.status !== 'active' && !(allowSuspendedForOwner && biz.owner_id === user.id)) {
      return res.status(403).json({
        error: `This business workspace is currently ${biz.status}`,
        businessStatus: biz.status,
      });
    }

    const permRows = db
      .prepare(
        `SELECT p.key
         FROM role_permissions rp
         JOIN permissions p ON p.id = rp.permission_id
         WHERE rp.role_id = ?`
      )
      .all(member.role_id) as Array<Record<string, any>>;

    const permSet = new Set<string>(permRows.map((p) => String(p.key)));
    // Owner always retains full control over their business
    if (biz.owner_id === user.id && member.role_code === 'OWNER') {
      // already has full permissions, and check explicit role_permissions
    }

    if (requiredPermission && !permSet.has(requiredPermission)) {
      return res.status(403).json({
        error: `Permission denied: missing ${requiredPermission}`,
      });
    }

    req.business = {
      id: String(biz.id),
      ownerId: String(biz.owner_id),
      name: String(biz.name),
      slug: String(biz.slug),
      businessUrl: String(biz.business_url),
      businessType: String(biz.business_type),
      logoUrl: String(biz.logo_url || ''),
      ownerName: String(biz.owner_name),
      email: String(biz.email),
      phone: String(biz.phone),
      address: String(biz.address || ''),
      country: String(biz.country),
      currency: String(biz.currency),
      timezone: String(biz.timezone),
      openingDate: String(biz.opening_date || ''),
      description: String(biz.description || ''),
      status: String(biz.status),
    };
    req.membership = {
      id: String(member.id),
      roleId: String(member.role_id),
      roleCode: String(member.role_code),
      roleName: String(member.role_name),
      branchId: member.branch_id ? String(member.branch_id) : null,
    };
    req.permissions = permSet;
    next();
  };
}

export function slugifyName(input: string): string {
  const base = input
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return base || 'business';
}

export function generateUniqueSlug(db: DatabaseSync, rawName: string): string {
  const base = slugifyName(rawName);
  let candidate = base;
  let counter = 2;
  while (db.prepare('SELECT 1 FROM businesses WHERE slug = ?').get(candidate)) {
    candidate = `${base}-${counter}`;
    counter += 1;
  }
  return candidate;
}

export function recordAuditLog(
  db: DatabaseSync,
  params: {
    businessId: string;
    userId: string;
    action: string;
    recordId?: string;
    previousValue?: unknown;
    newValue?: unknown;
  }
) {
  db.prepare(
    `INSERT INTO audit_logs (id, business_id, user_id, action, record_id, previous_value, new_value)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  ).run(
    randomUUID(),
    params.businessId,
    params.userId,
    params.action,
    params.recordId ?? '',
    params.previousValue !== undefined ? JSON.stringify(params.previousValue) : '',
    params.newValue !== undefined ? JSON.stringify(params.newValue) : ''
  );
}

export function createNotification(
  db: DatabaseSync,
  params: {
    businessId: string;
    userId?: string | null;
    eventType: string;
    title: string;
    message: string;
  }
) {
  db.prepare(
    `INSERT INTO notifications (id, business_id, user_id, event_type, title, message)
     VALUES (?, ?, ?, ?, ?, ?)`
  ).run(
    randomUUID(),
    params.businessId,
    params.userId ?? null,
    params.eventType,
    params.title,
    params.message
  );
}

export function evaluateRuleBasedNotifications(db: DatabaseSync, businessId: string) {
  const settings = db
    .prepare('SELECT expiry_warning_days, notify_expiring, notify_low_stock FROM business_settings WHERE business_id = ?')
    .get(businessId);
  const warningDays = Number(settings?.expiry_warning_days ?? 30);
  const todayStr = new Date().toISOString().slice(0, 10);

  if (settings?.notify_expiring !== 0) {
    const batches = db
      .prepare(
        `SELECT pb.id, pb.batch_number, pb.expiration_date, pb.remaining_quantity, p.name AS product_name
         FROM product_batches pb
         JOIN products p ON p.id = pb.product_id
         WHERE pb.business_id = ? AND pb.remaining_quantity > 0 AND pb.expiration_date IS NOT NULL AND pb.expiration_date != ''`
      )
      .all(businessId);

    for (const b of batches) {
      const diffDays = Math.ceil(
        (new Date(b.expiration_date + 'T00:00:00Z').getTime() - new Date(todayStr + 'T00:00:00Z').getTime()) /
          (1000 * 60 * 60 * 24)
      );
      if (diffDays < 0) {
        const key = `expired:${b.id}`;
        const existing = db
          .prepare('SELECT 1 FROM notifications WHERE business_id = ? AND event_type = ?')
          .get(businessId, key);
        if (!existing) {
          createNotification(db, {
            businessId,
            eventType: key,
            title: `Expired: ${b.product_name}`,
            message: `Batch ${b.batch_number} expired on ${b.expiration_date} (${b.remaining_quantity} remaining).`,
          });
        }
      } else if (diffDays <= warningDays) {
        const key = `expiring:${b.id}`;
        const existing = db
          .prepare('SELECT 1 FROM notifications WHERE business_id = ? AND event_type = ?')
          .get(businessId, key);
        if (!existing) {
          createNotification(db, {
            businessId,
            eventType: key,
            title: `Expiring Soon: ${b.product_name}`,
            message: `Batch ${b.batch_number} expires in ${diffDays} day(s) on ${b.expiration_date}.`,
          });
        }
      }
    }
  }

  if (settings?.notify_low_stock !== 0) {
    const lowStockProducts = db
      .prepare(
        `SELECT p.id, p.name, p.min_stock_level,
                COALESCE((SELECT SUM(pb.remaining_quantity) FROM product_batches pb WHERE pb.product_id = p.id), 0) AS total_stock
         FROM products p
         WHERE p.business_id = ? AND p.status = 'active'`
      )
      .all(businessId);

    for (const p of lowStockProducts) {
      if (Number(p.total_stock) <= Number(p.min_stock_level)) {
        const key = `low_stock:${p.id}:${todayStr}`;
        const existing = db
          .prepare('SELECT 1 FROM notifications WHERE business_id = ? AND event_type = ?')
          .get(businessId, key);
        if (!existing) {
          createNotification(db, {
            businessId,
            eventType: key,
            title: `Low Stock: ${p.name}`,
            message: `Remaining stock (${p.total_stock}) is at or below minimum level (${p.min_stock_level}).`,
          });
        }
      }
    }
  }
}
