import express from 'express';
import fs from 'node:fs';
import type { DatabaseSync } from 'node:sqlite';
import { getDb, getUploadsDir } from './db.ts';
import { attachDb } from './tenant.ts';
import { createAuthRouter } from './routes/authRoutes.ts';
import { createBusinessRouter } from './routes/businessRoutes.ts';
import { createCatalogRouter } from './routes/catalogRoutes.ts';
import { createInventoryRouter } from './routes/inventoryRoutes.ts';
import { createPosRouter } from './routes/posRoutes.ts';
import { createCommerceRouter } from './routes/commerceRoutes.ts';
import { createRestaurantRouter } from './routes/restaurantRoutes.ts';
import { createFinanceRouter } from './routes/financeRoutes.ts';
import { createSupportRouter } from './routes/supportRoutes.ts';

function getAllowedCorsOrigins(req: express.Request): Set<string> {
  const allowed = new Set<string>();
  const envOrigins = (process.env.ALLOWED_ORIGINS || '')
    .split(',')
    .map((o) => o.trim().replace(/\/+$/, ''))
    .filter(Boolean);
  for (const origin of envOrigins) {
    allowed.add(origin);
  }
  if (process.env.APP_URL) {
    try {
      allowed.add(new URL(process.env.APP_URL).origin);
    } catch {
      // ignore invalid APP_URL
    }
  }
  const host = (req.headers['x-forwarded-host'] as string) || req.headers.host;
  if (host) {
    const proto = (req.headers['x-forwarded-proto'] as string) || (req.secure ? 'https' : 'http');
    allowed.add(`${proto}://${host}`);
  }
  return allowed;
}

export function createApp(customDb?: DatabaseSync) {
  const db = customDb ?? getDb();
  const app = express();
  app.set('trust proxy', 1);

  // Strict origin-checked CORS for split Netlify frontend + Express backend deployments
  app.use((req, res, next) => {
    const origin = typeof req.headers.origin === 'string' ? req.headers.origin.replace(/\/+$/, '') : '';
    if (origin) {
      const allowedOrigins = getAllowedCorsOrigins(req);
      if (allowedOrigins.has(origin)) {
        res.setHeader('Vary', 'Origin');
        res.setHeader('Access-Control-Allow-Origin', origin);
        res.setHeader('Access-Control-Allow-Credentials', 'true');
        res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Requested-With');
        res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
      }
    }
    if (req.method === 'OPTIONS') {
      return res.status(204).end();
    }
    next();
  });

  app.use(express.json({ limit: '5mb' }));
  app.use(attachDb(db));

  // Safe static serving for uploaded product/business/support images
  const uploadsDir = getUploadsDir();
  fs.mkdirSync(uploadsDir, { recursive: true });
  app.use('/uploads', express.static(uploadsDir));

  // API routes
  app.use('/api/auth', createAuthRouter());
  app.use('/api/support', createSupportRouter());
  app.use('/api/businesses', createBusinessRouter());
  app.use('/api/businesses', createCatalogRouter());
  app.use('/api/businesses', createInventoryRouter());
  app.use('/api/businesses', createPosRouter());
  app.use('/api/businesses', createCommerceRouter());
  app.use('/api/businesses', createRestaurantRouter());
  app.use('/api/businesses', createFinanceRouter());

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, service: 'SMART BUSINESS' });
  });

  // Always return JSON 404 for unmatched /api/* endpoints instead of falling through to index.html
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found' });
  });

  return app;
}
