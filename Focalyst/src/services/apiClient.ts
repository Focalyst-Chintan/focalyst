import { supabase } from '../utils/supabase';

const API_BASE = (process.env.EXPO_PUBLIC_API_URL || 'https://focalyst.online').replace(/\/$/, '');

export class MobileApiError extends Error {
  readonly status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = 'MobileApiError';
    this.status = status;
  }
}

async function getAccessToken(): Promise<string> {
  const { data: { session } } = await supabase.auth.getSession();
  if (session?.access_token) {
    // Proactively refresh if expiring within 60 seconds
    if (session.expires_at && session.expires_at * 1000 - Date.now() < 60_000) {
      const { data: refreshed } = await supabase.auth.refreshSession();
      if (refreshed.session?.access_token) {
        return refreshed.session.access_token;
      }
    }
    return session.access_token;
  }
  const { data: refreshed } = await supabase.auth.refreshSession();
  if (refreshed.session?.access_token) {
    return refreshed.session.access_token;
  }
  throw new MobileApiError('Not authenticated', 401);
}

/**
 * Authenticated fetch helper for Focalyst Mobile -> Azure-backed Next.js /api/* routes.
 */
export async function apiFetch<T = any>(
  path: string,
  options: RequestInit & { timeoutMs?: number } = {}
): Promise<T> {
  const token = await getAccessToken();
  const { timeoutMs = 15000, headers: rawHeaders, ...rest } = options;

  const headers: Record<string, string> = {
    Authorization: `Bearer ${token}`,
    ...(rawHeaders as Record<string, string> | undefined),
  };
  if (!headers['Content-Type'] && rest.body && typeof rest.body === 'string') {
    headers['Content-Type'] = 'application/json';
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const url = path.startsWith('http') ? path : `${API_BASE}${path.startsWith('/') ? path : `/${path}`}`;
    const res = await fetch(url, {
      ...rest,
      headers,
      signal: controller.signal,
    });

    const text = await res.text();
    let json: any = null;
    if (text) {
      try {
        json = JSON.parse(text);
      } catch {
        json = null;
      }
    }

    if (!res.ok) {
      const msg = json?.error || json?.message || `Request failed (${res.status})`;
      throw new MobileApiError(msg, res.status);
    }

    return json as T;
  } finally {
    clearTimeout(timer);
  }
}
