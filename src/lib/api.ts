let inMemoryToken: string | null = null;

const RAW_API_BASE = (import.meta as any).env?.VITE_API_BASE_URL || '';
export const API_BASE_URL = String(RAW_API_BASE).trim().replace(/\/+$/, '');

export function buildApiUrl(pathOrUrl: string): string {
  if (/^https?:\/\//i.test(pathOrUrl)) return pathOrUrl;
  if (!API_BASE_URL) return pathOrUrl;
  return `${API_BASE_URL}${pathOrUrl.startsWith('/') ? '' : '/'}${pathOrUrl}`;
}

export function resolveAssetUrl(pathOrUrl: string): string {
  if (!pathOrUrl) return '';
  if (/^https?:\/\//i.test(pathOrUrl) || pathOrUrl.startsWith('data:')) return pathOrUrl;
  if (pathOrUrl.startsWith('/uploads/') && API_BASE_URL) {
    return `${API_BASE_URL}${pathOrUrl}`;
  }
  return pathOrUrl;
}

export function setInMemoryToken(token: string | null) {
  inMemoryToken = token;
}

export async function apiRequest<T = any>(
  url: string,
  options: {
    method?: string;
    body?: unknown;
    headers?: Record<string, string>;
  } = {}
): Promise<T> {
  const targetUrl = buildApiUrl(url);
  const headers: Record<string, string> = {
    'X-Requested-With': 'SmartBusinessApp',
    ...(options.headers ?? {}),
  };

  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }
  if (inMemoryToken) {
    headers['Authorization'] = `Bearer ${inMemoryToken}`;
  }

  let response: Response;
  try {
    response = await fetch(targetUrl, {
      method: options.method ?? 'GET',
      headers,
      credentials: 'include',
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
    });
  } catch {
    throw new Error('Network error: please check your internet connection and retry.');
  }

  const contentType = response.headers.get('content-type') || '';
  const data = contentType.includes('application/json') ? await response.json() : null;

  if (!response.ok) {
    const err: any = new Error(data?.error || `Request failed (${response.status})`);
    err.status = response.status;
    err.data = data;
    throw err;
  }

  if (url.startsWith('/api') && !contentType.includes('application/json')) {
    const err: any = new Error(
      'API endpoint returned HTML instead of JSON. Check Netlify API routing or VITE_API_BASE_URL.'
    );
    err.status = 502;
    throw err;
  }

  return data as T;
}
