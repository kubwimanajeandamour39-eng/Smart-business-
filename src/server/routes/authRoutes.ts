import { randomUUID } from 'node:crypto';
import { Router } from 'express';
import {
  clearSessionCookie,
  generateSessionToken,
  generateShortToken,
  hashPassword,
  hashToken,
  setSessionCookie,
  verifyPassword,
} from '../auth.ts';
import { getDb, withTransaction } from '../db.ts';
import { requireAuth, type AuthedRequest } from '../tenant.ts';

export function createAuthRouter(): Router {
  const router = Router();

  router.post('/register', (req: AuthedRequest, res) => {
    const db = req.db ?? getDb();
    const fullName = String(req.body?.fullName || '').trim();
    const email = String(req.body?.email || '').trim().toLowerCase();
    const phone = String(req.body?.phone || '').trim();
    const password = String(req.body?.password || '');
    const preferredLanguage = req.body?.preferredLanguage === 'en' ? 'en' : 'rw';

    if (!fullName || !email || !email.includes('@') || password.length < 6) {
      return res.status(400).json({ error: 'Valid full name, email, and password (min 6 chars) are required' });
    }

    const existing = db.prepare('SELECT id FROM users WHERE email = ?').get(email);
    if (existing) {
      return res.status(409).json({ error: 'An account with this email already exists' });
    }

    const userId = randomUUID();
    const verificationToken = generateShortToken();
    const passwordHash = hashPassword(password);
    const rawSessionToken = generateSessionToken();
    const sessionTokenHash = hashToken(rawSessionToken);
    const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();

    withTransaction(db, () => {
      db.prepare(
        `INSERT INTO users (id, full_name, email, phone, password_hash, email_verified, verification_token, preferred_language)
         VALUES (?, ?, ?, ?, ?, 0, ?, ?)`
      ).run(userId, fullName, email, phone, passwordHash, verificationToken, preferredLanguage);

      db.prepare(
        `INSERT INTO sessions (id, user_id, token_hash, expires_at) VALUES (?, ?, ?, ?)`
      ).run(randomUUID(), userId, sessionTokenHash, expiresAt);
    });

    setSessionCookie(res, rawSessionToken);
    return res.status(201).json({
      token: rawSessionToken,
      verificationToken,
      user: {
        id: userId,
        fullName,
        email,
        phone,
        emailVerified: false,
        preferredLanguage,
      },
    });
  });

  router.post('/verify-email', (req: AuthedRequest, res) => {
    const db = req.db ?? getDb();
    const token = String(req.body?.token || '').trim();
    if (!token) {
      return res.status(400).json({ error: 'Verification token is required' });
    }
    const user = db.prepare('SELECT id, email FROM users WHERE verification_token = ?').get(token);
    if (!user) {
      return res.status(400).json({ error: 'Invalid or expired verification token' });
    }
    db.prepare(`UPDATE users SET email_verified = 1, verification_token = NULL, updated_at = datetime('now') WHERE id = ?`).run(
      user.id
    );
    return res.json({ verified: true, email: user.email });
  });

  router.post('/resend-verification', requireAuth, (req: AuthedRequest, res) => {
    const db = req.db ?? getDb();
    const user = req.user!;
    const verificationToken = generateShortToken();
    db.prepare('UPDATE users SET verification_token = ? WHERE id = ?').run(verificationToken, user.id);
    return res.json({ verificationToken });
  });

  router.post('/login', (req: AuthedRequest, res) => {
    const db = req.db ?? getDb();
    const email = String(req.body?.email || '').trim().toLowerCase();
    const password = String(req.body?.password || '');

    if (!email || !password) {
      return res.status(400).json({ error: 'Email and password are required' });
    }

    const user = db
      .prepare(
        `SELECT id, full_name, email, phone, password_hash, email_verified, preferred_language
         FROM users WHERE email = ?`
      )
      .get(email) as Record<string, any> | undefined;

    if (!user || !verifyPassword(password, String(user.password_hash))) {
      return res.status(401).json({ error: 'Invalid email or password' });
    }

    const rawSessionToken = generateSessionToken();
    const sessionTokenHash = hashToken(rawSessionToken);
    const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();

    db.prepare('INSERT INTO sessions (id, user_id, token_hash, expires_at) VALUES (?, ?, ?, ?)').run(
      randomUUID(),
      user.id,
      sessionTokenHash,
      expiresAt
    );

    const memberships = db
      .prepare(
        `SELECT b.id, b.name, b.slug, b.business_url, b.business_type, b.status, r.code AS role_code, r.name AS role_name
         FROM business_members bm
         JOIN businesses b ON b.id = bm.business_id
         JOIN roles r ON r.id = bm.role_id
         WHERE bm.user_id = ? AND bm.status = 'active'
         ORDER BY b.created_at ASC`
      )
      .all(user.id);

    for (const m of memberships) {
      db.prepare('INSERT INTO audit_logs (id, business_id, user_id, action, record_id) VALUES (?, ?, ?, ?, ?)').run(
        randomUUID(),
        m.id,
        user.id,
        'USER_LOGIN',
        user.id
      );
    }

    setSessionCookie(res, rawSessionToken);
    return res.json({
      token: rawSessionToken,
      user: {
        id: user.id,
        fullName: user.full_name,
        email: user.email,
        phone: user.phone,
        emailVerified: Boolean(user.email_verified),
        preferredLanguage: user.preferred_language === 'en' ? 'en' : 'rw',
      },
      businesses: memberships,
    });
  });

  router.post('/logout', requireAuth, (req: AuthedRequest, res) => {
    const db = req.db ?? getDb();
    const user = req.user!;
    const memberships = db
      .prepare(`SELECT business_id FROM business_members WHERE user_id = ? AND status = 'active'`)
      .all(user.id);
    for (const m of memberships) {
      db.prepare('INSERT INTO audit_logs (id, business_id, user_id, action, record_id) VALUES (?, ?, ?, ?, ?)').run(
        randomUUID(),
        m.business_id,
        user.id,
        'USER_LOGOUT',
        user.id
      );
    }
    if (req.sessionId) {
      db.prepare('DELETE FROM sessions WHERE id = ?').run(req.sessionId);
    }
    clearSessionCookie(res);
    return res.json({ ok: true });
  });

  router.get('/me', requireAuth, (req: AuthedRequest, res) => {
    const db = req.db ?? getDb();
    const user = req.user!;
    const businesses = db
      .prepare(
        `SELECT b.id, b.name, b.slug, b.business_url, b.business_type, b.logo_url, b.currency, b.status,
                r.code AS role_code, r.name AS role_name
         FROM business_members bm
         JOIN businesses b ON b.id = bm.business_id
         JOIN roles r ON r.id = bm.role_id
         WHERE bm.user_id = ? AND bm.status = 'active'
         ORDER BY b.created_at ASC`
      )
      .all(user.id);

    const pendingInvitations = db
      .prepare(
        `SELECT i.id, i.token, i.status, i.expires_at, b.name AS business_name, b.slug AS business_slug, r.name AS role_name
         FROM invitations i
         JOIN businesses b ON b.id = i.business_id
         JOIN roles r ON r.id = i.role_id
         WHERE (LOWER(i.email) = LOWER(?) OR (i.phone != '' AND i.phone = ?))
           AND i.status = 'pending'`
      )
      .all(user.email, user.phone || '__none__');

    return res.json({ user, businesses, pendingInvitations });
  });

  router.put('/profile', requireAuth, (req: AuthedRequest, res) => {
    const db = req.db ?? getDb();
    const user = req.user!;
    const fullName = String(req.body?.fullName || user.fullName).trim();
    const phone = String(req.body?.phone ?? user.phone).trim();
    const preferredLanguage = req.body?.preferredLanguage === 'en' ? 'en' : req.body?.preferredLanguage === 'rw' ? 'rw' : user.preferredLanguage;

    if (!fullName) {
      return res.status(400).json({ error: 'Full name is required' });
    }

    db.prepare(
      `UPDATE users SET full_name = ?, phone = ?, preferred_language = ?, updated_at = datetime('now') WHERE id = ?`
    ).run(fullName, phone, preferredLanguage, user.id);

    return res.json({
      user: {
        ...user,
        fullName,
        phone,
        preferredLanguage,
      },
    });
  });

  router.post('/change-password', requireAuth, (req: AuthedRequest, res) => {
    const db = req.db ?? getDb();
    const user = req.user!;
    const currentPassword = String(req.body?.currentPassword || '');
    const newPassword = String(req.body?.newPassword || '');
    if (newPassword.length < 6) {
      return res.status(400).json({ error: 'New password must be at least 6 characters' });
    }
    const row = db.prepare('SELECT password_hash FROM users WHERE id = ?').get(user.id) as Record<string, any> | undefined;
    if (!row || !verifyPassword(currentPassword, String(row.password_hash))) {
      return res.status(400).json({ error: 'Current password is incorrect' });
    }
    db.prepare(`UPDATE users SET password_hash = ?, updated_at = datetime('now') WHERE id = ?`).run(
      hashPassword(newPassword),
      user.id
    );
    return res.json({ updated: true });
  });

  router.post('/forgot-password', (req: AuthedRequest, res) => {
    const db = req.db ?? getDb();
    const email = String(req.body?.email || '').trim().toLowerCase();
    const user = db.prepare('SELECT id FROM users WHERE email = ?').get(email);
    if (!user) {
      return res.json({ ok: true });
    }
    const resetToken = generateShortToken();
    const resetExpiresAt = new Date(Date.now() + 60 * 60 * 1000).toISOString();
    db.prepare('UPDATE users SET reset_token = ?, reset_expires_at = ? WHERE id = ?').run(
      resetToken,
      resetExpiresAt,
      user.id
    );
    return res.json({ ok: true, resetToken });
  });

  router.post('/reset-password', (req: AuthedRequest, res) => {
    const db = req.db ?? getDb();
    const token = String(req.body?.token || '').trim();
    const newPassword = String(req.body?.newPassword || '');
    if (!token || newPassword.length < 6) {
      return res.status(400).json({ error: 'Valid token and new password (min 6 chars) are required' });
    }
    const user = db.prepare('SELECT id, reset_expires_at FROM users WHERE reset_token = ?').get(token) as
      | Record<string, any>
      | undefined;
    if (!user || !user.reset_expires_at || new Date(String(user.reset_expires_at)).getTime() <= Date.now()) {
      return res.status(400).json({ error: 'Invalid or expired reset token' });
    }
    db.prepare(
      `UPDATE users SET password_hash = ?, reset_token = NULL, reset_expires_at = NULL, updated_at = datetime('now') WHERE id = ?`
    ).run(hashPassword(newPassword), user.id);
    return res.json({ reset: true });
  });

  router.get('/invitations/:token', (req: AuthedRequest, res) => {
    const db = req.db ?? getDb();
    const token = String(req.params.token || '').trim();
    const inv = db
      .prepare(
        `SELECT i.id, i.email, i.phone, i.status, i.expires_at, b.name AS business_name, b.slug AS business_slug, r.name AS role_name
         FROM invitations i
         JOIN businesses b ON b.id = i.business_id
         JOIN roles r ON r.id = i.role_id
         WHERE i.token = ?`
      )
      .get(token);
    if (!inv) {
      return res.status(404).json({ error: 'Invitation not found' });
    }
    return res.json({ invitation: inv });
  });

  router.post('/invitations/:token/accept', requireAuth, (req: AuthedRequest, res) => {
    const db = req.db ?? getDb();
    const user = req.user!;
    const token = String(req.params.token || '').trim();
    const inv = db
      .prepare(
        `SELECT i.*, b.slug AS business_slug, b.name AS business_name
         FROM invitations i
         JOIN businesses b ON b.id = i.business_id
         WHERE i.token = ?`
      )
      .get(token) as Record<string, any> | undefined;

    if (!inv || inv.status !== 'pending') {
      return res.status(400).json({ error: 'Invitation is no longer valid' });
    }
    if (new Date(String(inv.expires_at)).getTime() <= Date.now()) {
      db.prepare(`UPDATE invitations SET status = 'expired' WHERE id = ?`).run(inv.id);
      return res.status(400).json({ error: 'Invitation has expired' });
    }
    if (inv.email && String(inv.email).toLowerCase() !== user.email.toLowerCase()) {
      return res.status(403).json({ error: 'This invitation was issued to a different email address' });
    }

    withTransaction(db, () => {
      const existingMember = db
        .prepare('SELECT id FROM business_members WHERE business_id = ? AND user_id = ?')
        .get(inv.business_id, user.id);

      if (existingMember) {
        db.prepare(`UPDATE business_members SET role_id = ?, branch_id = ?, status = 'active' WHERE id = ?`).run(
          inv.role_id,
          inv.branch_id ?? null,
          existingMember.id
        );
      } else {
        db.prepare(
          `INSERT INTO business_members (id, business_id, user_id, role_id, branch_id, status)
           VALUES (?, ?, ?, ?, ?, 'active')`
        ).run(randomUUID(), inv.business_id, user.id, inv.role_id, inv.branch_id ?? null);
      }

      db.prepare(`UPDATE invitations SET status = 'accepted' WHERE id = ?`).run(inv.id);
      db.prepare('INSERT INTO audit_logs (id, business_id, user_id, action, record_id) VALUES (?, ?, ?, ?, ?)').run(
        randomUUID(),
        inv.business_id,
        user.id,
        'INVITATION_ACCEPTED',
        inv.id
      );
    });

    return res.json({
      accepted: true,
      businessSlug: inv.business_slug,
      businessName: inv.business_name,
    });
  });

  return router;
}
