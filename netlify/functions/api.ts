import serverless from 'serverless-http';
import type { DatabaseSync } from 'node:sqlite';
import { createApp } from '../../src/server/app.ts';

let cachedHandler: ReturnType<typeof serverless> | null = null;

export function normalizeNetlifyPath(rawPath: string, rawUrl?: string): string {
  const path = rawPath || '/';
  if (path === '/.netlify/functions/api' && rawUrl) {
    try {
      const parsed = new URL(rawUrl);
      if (parsed.pathname.startsWith('/api') || parsed.pathname.startsWith('/uploads')) {
        return parsed.pathname;
      }
    } catch {
      // ignore invalid rawUrl and fall back to prefix normalization
    }
  }
  if (path.startsWith('/.netlify/functions/api/uploads')) {
    return path.replace(/^\/\.netlify\/functions\/api\/uploads/, '/uploads');
  }
  if (path.startsWith('/.netlify/functions/api')) {
    return path.replace(/^\/\.netlify\/functions\/api/, '/api') || '/api';
  }
  return path;
}

export function createNetlifyApiHandler(customDb?: DatabaseSync) {
  const app = createApp(customDb);
  const baseHandler = serverless(app, {
    binary: ['image/*', 'application/octet-stream'],
  });

  return async (event: any, context: any) => {
    const normalizedPath = normalizeNetlifyPath(event?.path || '/', event?.rawUrl);
    const normalizedEvent = {
      ...event,
      path: normalizedPath,
    };
    return baseHandler(normalizedEvent, context);
  };
}

export const handler = async (event: any, context: any) => {
  if (!cachedHandler) {
    cachedHandler = createNetlifyApiHandler();
  }
  return cachedHandler(event, context);
};
