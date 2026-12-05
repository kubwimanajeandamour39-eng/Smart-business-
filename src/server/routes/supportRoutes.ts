import { randomBytes, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Router } from 'express';
import { getDb, getUploadsDir } from '../db.ts';
import { requireAuth, type AuthedRequest } from '../tenant.ts';

export const OFFICIAL_SUPPORT_INFO = {
  title: 'SMART BUSINESS SUPPORT',
  email: 'smartbusinessgobal@gmail.com',
  phone: '0791790128',
} as const;

const SUPPORT_UPLOADS_DIR = path.resolve(getUploadsDir(), 'support');

function saveSupportScreenshot(userId: string, dataUrl: string): string {
  if (!dataUrl) return '';
  const match = /^data:image\/(png|jpeg|jpg|webp);base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl);
  if (!match) {
    throw new Error('Unsupported screenshot format. Please use PNG, JPG, or WEBP.');
  }
  const ext = match[1] === 'jpeg' ? 'jpg' : match[1];
  const buffer = Buffer.from(match[2], 'base64');
  if (buffer.byteLength > 3 * 1024 * 1024) {
    throw new Error('Screenshot size must be under 3MB.');
  }
  const userDir = path.resolve(SUPPORT_UPLOADS_DIR, userId);
  if (!userDir.startsWith(SUPPORT_UPLOADS_DIR + path.sep)) {
    throw new Error('Invalid upload directory.');
  }
  fs.mkdirSync(userDir, { recursive: true });
  const fileName = `${randomUUID()}.${ext}`;
  const fullPath = path.resolve(userDir, fileName);
  if (!fullPath.startsWith(userDir + path.sep)) {
    throw new Error('Invalid upload file path.');
  }
  fs.writeFileSync(fullPath, buffer);
  return `/uploads/support/${userId}/${fileName}`;
}

export function createSupportRouter(): Router {
  const router = Router();

  // Read-only official Smart Business platform support details
  router.get('/info', (_req, res) => {
    return res.json({ support: OFFICIAL_SUPPORT_INFO });
  });

  // User's support ticket history (strictly scoped to authenticated user_id)
  router.get('/tickets', requireAuth, (req: AuthedRequest, res) => {
    const db = req.db ?? getDb();
    const user = req.user!;
    const businessSlug = String(req.query.businessSlug || '').trim().toLowerCase();

    if (businessSlug) {
      const biz = db
        .prepare(
          `SELECT b.id FROM businesses b
           JOIN business_members bm ON bm.business_id = b.id
           WHERE b.slug = ? AND bm.user_id = ? AND bm.status = 'active'`
        )
        .get(businessSlug, user.id) as Record<string, any> | undefined;
      if (!biz) {
        return res.status(403).json({ error: 'Access denied for this business workspace' });
      }
      const tickets = db
        .prepare(
          `SELECT st.*, b.name AS business_name, b.slug AS business_slug
           FROM support_tickets st
           LEFT JOIN businesses b ON b.id = st.business_id
           WHERE st.user_id = ? AND (st.business_id = ? OR st.business_id IS NULL)
           ORDER BY st.created_at DESC LIMIT 100`
        )
        .all(user.id, biz.id);
      return res.json({ tickets, support: OFFICIAL_SUPPORT_INFO });
    }

    const tickets = db
      .prepare(
        `SELECT st.*, b.name AS business_name, b.slug AS business_slug
         FROM support_tickets st
         LEFT JOIN businesses b ON b.id = st.business_id
         WHERE st.user_id = ?
         ORDER BY st.created_at DESC LIMIT 100`
      )
      .all(user.id);
    return res.json({ tickets, support: OFFICIAL_SUPPORT_INFO });
  });

  // Submit technical problem report (with optional screenshot attachment)
  router.post('/tickets', requireAuth, (req: AuthedRequest, res) => {
    const db = req.db ?? getDb();
    const user = req.user!;
    const subject = String(req.body?.subject || '').trim();
    const description = String(req.body?.description || '').trim();
    const businessSlug = String(req.body?.businessSlug || '').trim().toLowerCase();
    const screenshotRaw = String(req.body?.screenshotDataUrl || '');

    if (!description) {
      return res.status(400).json({ error: 'Problem description is required' });
    }

    let businessId: string | null = null;
    if (businessSlug) {
      const biz = db
        .prepare(
          `SELECT b.id FROM businesses b
           JOIN business_members bm ON bm.business_id = b.id
           WHERE b.slug = ? AND bm.user_id = ? AND bm.status = 'active'`
        )
        .get(businessSlug, user.id) as Record<string, any> | undefined;
      if (!biz) {
        return res.status(403).json({ error: 'Access denied for this business workspace' });
      }
      businessId = String(biz.id);
    }

    let screenshotUrl = '';
    try {
      if (screenshotRaw) {
        screenshotUrl = saveSupportScreenshot(user.id, screenshotRaw);
      }
    } catch (err: any) {
      return res.status(400).json({ error: err.message || 'Invalid screenshot attachment' });
    }

    const id = randomUUID();
    const dateStamp = new Date().toISOString().slice(0, 10).replace(/-/g, '');
    const suffix = randomBytes(3).toString('hex').toUpperCase();
    const ticketNumber = `SBT-${dateStamp}-${suffix}`;

    db.prepare(
      `INSERT INTO support_tickets (id, ticket_number, business_id, user_id, subject, description, screenshot_url, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'open')`
    ).run(id, ticketNumber, businessId, user.id, subject, description, screenshotUrl);

    const ticket = db
      .prepare(
        `SELECT st.*, b.name AS business_name, b.slug AS business_slug
         FROM support_tickets st
         LEFT JOIN businesses b ON b.id = st.business_id
         WHERE st.id = ?`
      )
      .get(id);

    return res.status(201).json({ ticket, support: OFFICIAL_SUPPORT_INFO });
  });

  return router;
}
