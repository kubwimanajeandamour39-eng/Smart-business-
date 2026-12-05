import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { createServer as createViteServer } from 'vite';
import { getDb } from './src/server/db.ts';
import { attachDb } from './src/server/tenant.ts';
import { createAuthRouter } from './src/server/routes/authRoutes.ts';
import { createBusinessRouter } from './src/server/routes/businessRoutes.ts';
import { createCatalogRouter } from './src/server/routes/catalogRoutes.ts';
import { createInventoryRouter } from './src/server/routes/inventoryRoutes.ts';
import { createPosRouter } from './src/server/routes/posRoutes.ts';
import { createCommerceRouter } from './src/server/routes/commerceRoutes.ts';
import { createRestaurantRouter } from './src/server/routes/restaurantRoutes.ts';
import { createFinanceRouter } from './src/server/routes/financeRoutes.ts';
import { createSupportRouter } from './src/server/routes/supportRoutes.ts';

export function createApp(customDb?: DatabaseSync) {
  const db = customDb ?? getDb();
  const app = express();
  app.set('trust proxy', 1);

  app.use(express.json({ limit: '5mb' }));
  app.use(attachDb(db));

  // Safe static serving for uploaded product/business images
  const uploadsDir = path.resolve(process.cwd(), 'uploads');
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

  return app;
}

async function startServer() {
  const app = createApp();
  const port = Number(process.env.PORT || 3000);

  if (process.env.NODE_ENV === 'production') {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  app.listen(port, '0.0.0.0', () => {
    console.log(`SMART BUSINESS server running on http://0.0.0.0:${port}`);
  });
}

// Start HTTP server only when executed directly (not when imported by automated tests)
const entryFile = process.argv[1] ? path.resolve(process.argv[1]) : '';
const isDirectRun = entryFile.endsWith('server.ts') || entryFile.endsWith('server.js');
if (isDirectRun) {
  startServer();
}
