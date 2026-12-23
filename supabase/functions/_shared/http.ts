// ============================================================================
// Shared Edge Function HTTP, Env, Validation & Security Helpers
// Works cleanly in both Deno runtime and Node/Vitest unit tests.
// ============================================================================

export const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export interface DenoEnvLike {
  get: (key: string) => string | undefined;
}

export interface DenoGlobalLike {
  env?: DenoEnvLike;
  serve?: (handler: (req: Request) => Response | Promise<Response>) => void;
}

export const DEV_LOCAL_CORS_ORIGINS = [
  'http://localhost:3000',
  'http://localhost:5173',
  'http://127.0.0.1:3000',
  'http://127.0.0.1:5173',
  'http://localhost',
  'https://localhost',
  'capacitor://localhost',
] as const;

const BASE_CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  Vary: 'Origin',
};

export function getRuntimeEnv(key: string): string {
  const denoObj = (globalThis as { Deno?: DenoGlobalLike }).Deno;
  const fromDeno = denoObj?.env?.get?.(key);
  if (typeof fromDeno === 'string') return fromDeno.trim();
  const proc = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process;
  const fromNode = proc?.env?.[key];
  return typeof fromNode === 'string' ? fromNode.trim() : '';
}

function isExplicitDevCorsMode(): boolean {
  const envName = (
    getRuntimeEnv('ENVIRONMENT') ||
    getRuntimeEnv('DENO_ENV') ||
    getRuntimeEnv('NODE_ENV')
  ).toLowerCase();
  if (envName === 'production' || envName === 'prod' || envName === 'staging') {
    return false;
  }
  if (envName === 'development' || envName === 'local' || envName === 'dev') {
    return true;
  }
  return getRuntimeEnv('CORS_ALLOW_DEV_LOCALHOST').toLowerCase() === 'true';
}

export function parseAllowedOrigins(raw?: string): string[] {
  const source = typeof raw === 'string' ? raw : getRuntimeEnv('ALLOWED_ORIGINS');
  if (!source) return [];
  return Array.from(
    new Set(
      source
        .split(',')
        .map((entry) => entry.trim().replace(/\/+$/, ''))
        // Never allow wildcard bypass in ALLOWED_ORIGINS on authenticated endpoints.
        .filter((entry) => Boolean(entry) && entry !== '*')
    )
  );
}

export function getEffectiveAllowedOrigins(): string[] {
  const configured = parseAllowedOrigins();
  if (configured.length > 0) {
    return configured;
  }
  if (isExplicitDevCorsMode()) {
    return [...DEV_LOCAL_CORS_ORIGINS];
  }
  // Fail closed in production when ALLOWED_ORIGINS is unset.
  return [];
}

/**
 * Builds strict CORS headers from ALLOWED_ORIGINS (or bounded dev origins only
 * when explicit non-production dev mode is enabled). Never emits wildcard '*'.
 */
export function buildCorsHeaders(req?: Request): Record<string, string> {
  const allowed = getEffectiveAllowedOrigins();
  const requestOrigin = (req?.headers?.get('Origin') || req?.headers?.get('origin') || '')
    .trim()
    .replace(/\/+$/, '');

  const headers: Record<string, string> = { ...BASE_CORS_HEADERS };
  if (requestOrigin && allowed.includes(requestOrigin)) {
    headers['Access-Control-Allow-Origin'] = requestOrigin;
  }
  return headers;
}

export function handleCorsPreflight(req: Request): Response {
  const allowed = getEffectiveAllowedOrigins();
  const requestOrigin = (req.headers.get('Origin') || req.headers.get('origin') || '')
    .trim()
    .replace(/\/+$/, '');

  if (requestOrigin && !allowed.includes(requestOrigin)) {
    return new Response(JSON.stringify({ error: 'Origin not allowed' }), {
      status: 403,
      headers: {
        ...buildCorsHeaders(req),
        'Content-Type': 'application/json; charset=utf-8',
      },
    });
  }

  return new Response('ok', { headers: buildCorsHeaders(req) });
}

export function jsonResponse(
  body: Record<string, unknown>,
  status = 200,
  req?: Request,
  options?: { includeCors?: boolean }
): Response {
  const includeCors = options?.includeCors !== false;
  const headers: Record<string, string> = {
    ...(includeCors ? buildCorsHeaders(req) : {}),
    'Content-Type': 'application/json; charset=utf-8',
  };
  return new Response(JSON.stringify(body), { status, headers });
}

export function sanitizeShortError(value: unknown): string {
  return String(value ?? '')
    .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, 'Bearer [redacted]')
    .replace(/re_[A-Za-z0-9_]+/g, '[redacted]')
    .replace(/xkeysib-[A-Za-z0-9_-]+/gi, '[redacted]')
    .replace(/[\r\n]+/g, ' ')
    .trim()
    .slice(0, 240);
}

export function sanitizeHeaderValue(value: unknown): string {
  return String(value ?? '').replace(/[\r\n]+/g, ' ').trim();
}

export function escapeHtml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function constantTimeEqual(a: string, b: string): boolean {
  if (!a || !b || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

export function getDenoGlobal(): DenoGlobalLike | undefined {
  return (globalThis as { Deno?: DenoGlobalLike }).Deno;
}
