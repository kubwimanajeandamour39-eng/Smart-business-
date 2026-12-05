import express from 'express';
import path from 'node:path';
import { createServer as createViteServer } from 'vite';
import { createApp } from './src/server/app.ts';

export { createApp };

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
