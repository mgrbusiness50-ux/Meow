import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

function makeDummyAnonJwt(ref: string, role = 'anon'): string {
  const encode = (obj: Record<string, unknown>) =>
    Buffer.from(JSON.stringify(obj), 'utf8').toString('base64url');
  return `${encode({ alg: 'HS256', typ: 'JWT' })}.${encode({ ref, role })}.sig`;
}

describe('Auth error diagnostics, nonce symmetry, and real /auth/v1/health probe', () => {
  beforeEach(() => {
    vi.resetModules();
    vi.restoreAllMocks();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.doUnmock('@capacitor/core');
    vi.doUnmock('../src/services/supabaseClient.ts');
  });

  it('classifies API key, 404, 503, TLS, nonce, timeout, and network errors accurately without swallowing bare "fetch"', async () => {
    vi.stubEnv('VITE_SUPABASE_URL', 'https://xpqddjbccaqqygrmhkme.supabase.co');
    const { mapSupabaseAuthErrorToArabic } = await import('../src/services/supabaseAuthService.ts');

    const apiKeyErr = mapSupabaseAuthErrorToArabic(
      { name: 'AuthApiError', status: 401, code: 'UNAUTHORIZED_MISSING_API_KEY', message: 'Invalid API key' },
      'fallback',
      'email_signin'
    );
    expect(apiKeyErr.code).toBe('invalid_api_key');
    expect(apiKeyErr.category).toBe('api_key');
    expect(apiKeyErr.message).toContain('invalid_api_key');
    expect(apiKeyErr.diagnostic.targetRef).toBe('xpqddjbccaqqygrmhkme');
    expect(apiKeyErr.diagnostic.status).toBe(401);

    const notFoundErr = mapSupabaseAuthErrorToArabic(
      { name: 'AuthApiError', status: 404, message: 'Project not found' },
      'fallback',
      'email_signup'
    );
    expect(notFoundErr.code).toBe('auth_endpoint_not_found');
    expect(notFoundErr.category).toBe('endpoint');

    const serverErr = mapSupabaseAuthErrorToArabic(
      { name: 'AuthRetryableFetchError', status: 503, message: 'Service Unavailable' },
      'fallback',
      'google_native_id_token'
    );
    expect(serverErr.code).toBe('auth_server_unavailable');
    expect(serverErr.category).toBe('server');

    const tlsErr = mapSupabaseAuthErrorToArabic(
      new Error('ERR_CERT_AUTHORITY_INVALID while connecting'),
      'fallback',
      'email_signin'
    );
    expect(tlsErr.code).toBe('tls_certificate_error');
    expect(tlsErr.category).toBe('tls');

    const nonceErr = mapSupabaseAuthErrorToArabic(
      { name: 'AuthApiError', status: 400, message: 'Passed nonce and nonce in id_token should either both exist or not.' },
      'fallback',
      'google_native_id_token'
    );
    expect(nonceErr.code).toBe('google_nonce_mismatch');
    expect(nonceErr.category).toBe('google_oauth');

    const timeoutErr = mapSupabaseAuthErrorToArabic(
      Object.assign(new Error('Request timed out'), { name: 'AbortError' }),
      'fallback',
      'email_signin'
    );
    expect(timeoutErr.code).toBe('network_error');
    expect(timeoutErr.category).toBe('timeout');
    expect(timeoutErr.message).toContain('network_timeout');

    const realNetworkErr = mapSupabaseAuthErrorToArabic(
      { name: 'AuthRetryableFetchError', status: 0, message: 'Failed to fetch' },
      'fallback',
      'google_native_id_token'
    );
    expect(realNetworkErr.code).toBe('network_error');
    expect(realNetworkErr.category).toBe('network');

    const nonNetworkWithFetchWord = mapSupabaseAuthErrorToArabic(
      { name: 'AuthApiError', status: 400, message: 'Unable to fetch user identity claim from provider' },
      'رسالة بديلة مخصصة',
      'google_native_id_token'
    );
    expect(nonNetworkWithFetchWord.code).not.toBe('network_error');
    expect(nonNetworkWithFetchWord.message).toBe('رسالة بديلة مخصصة');
  });

  it('logs safe non-PII diagnostics without leaking email, password, idToken, or API keys across Google & Email flows', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const secretEmail = 'private-user@example.com';
    const secretPassword = 'SuperSecretPassword!123';
    const secretIdToken = 'eyJhbGciOiJSUzI1NiJ9.secret-google-token.sig';

    const mockSignInWithIdToken = vi.fn().mockResolvedValue({
      data: { session: null, user: null },
      error: { name: 'AuthApiError', status: 401, message: `Invalid API key for ${secretEmail} ${secretIdToken}` },
    });
    const mockSignInWithPassword = vi.fn().mockResolvedValue({
      data: { session: null, user: null },
      error: { name: 'AuthRetryableFetchError', status: 503, message: `Service unavailable for ${secretEmail} ${secretPassword}` },
    });
    const mockSignUp = vi.fn().mockResolvedValue({
      data: { session: null, user: null },
      error: { name: 'AuthRetryableFetchError', status: 0, message: `Failed to fetch for ${secretEmail}` },
    });
    const mockNativeSignIn = vi.fn().mockResolvedValue({ idToken: secretIdToken });

    vi.stubEnv('VITE_SUPABASE_URL', 'https://xpqddjbccaqqygrmhkme.supabase.co');
    vi.stubEnv('VITE_GOOGLE_WEB_CLIENT_ID', '123456-test.apps.googleusercontent.com');

    vi.doMock('@capacitor/core', () => ({
      Capacitor: {
        isNativePlatform: () => true,
        getPlatform: () => 'android',
        isPluginAvailable: () => true,
      },
      registerPlugin: () => ({ signIn: mockNativeSignIn }),
    }));
    vi.doMock('../src/services/supabaseClient.ts', () => ({
      isSupabaseConfigured: () => true,
      getSupabaseClient: () => ({
        auth: {
          signInWithIdToken: mockSignInWithIdToken,
          signInWithPassword: mockSignInWithPassword,
          signUp: mockSignUp,
        },
      }),
    }));

    const {
      signInWithGoogleSupabaseOAuth,
      signInWithEmailPassword,
      signUpWithEmailPassword,
    } = await import('../src/services/supabaseAuthService.ts');

    const googleRes = await signInWithGoogleSupabaseOAuth();
    expect(googleRes.success).toBe(false);
    expect(googleRes.errorCode).toBe('invalid_api_key');
    expect(googleRes.diagnostic).toMatchObject({
      operation: 'google_native_id_token',
      category: 'api_key',
      status: 401,
      targetRef: 'xpqddjbccaqqygrmhkme',
    });

    const emailInRes = await signInWithEmailPassword({
      email: secretEmail,
      password: secretPassword,
    });
    expect(emailInRes.success).toBe(false);
    expect(emailInRes.errorCode).toBe('auth_server_unavailable');
    expect(emailInRes.diagnostic?.operation).toBe('email_signin');

    const signUpRes = await signUpWithEmailPassword({
      email: secretEmail,
      password: secretPassword,
    });
    expect(signUpRes.success).toBe(false);
    expect(signUpRes.errorCode).toBe('network_error');
    expect(signUpRes.diagnostic?.operation).toBe('email_signup');

    const serializedWarnings = JSON.stringify(warnSpy.mock.calls);
    expect(serializedWarnings).toContain('[Meow Auth Diag]');
    expect(serializedWarnings).not.toContain(secretEmail);
    expect(serializedWarnings).not.toContain(secretPassword);
    expect(serializedWarnings).not.toContain(secretIdToken);
  });

  it('keeps Google nonce symmetric (omits both rawNonce and hashedNonce when subtle.digest is unavailable)', async () => {
    const originalCrypto = globalThis.crypto;
    Object.defineProperty(globalThis, 'crypto', {
      configurable: true,
      value: {
        getRandomValues: (arr: Uint8Array) => arr.fill(7),
        subtle: undefined,
      },
    });

    const mockNativeSignIn = vi.fn().mockResolvedValue({ idToken: 'valid-id-token' });
    const mockSignInWithIdToken = vi.fn().mockResolvedValue({
      data: { session: { access_token: 'tok', user: { id: 'u1' } }, user: { id: 'u1' } },
      error: null,
    });

    vi.stubEnv('VITE_GOOGLE_WEB_CLIENT_ID', '123456-test.apps.googleusercontent.com');
    vi.doMock('@capacitor/core', () => ({
      Capacitor: {
        isNativePlatform: () => true,
        getPlatform: () => 'android',
        isPluginAvailable: () => true,
      },
      registerPlugin: () => ({ signIn: mockNativeSignIn }),
    }));
    vi.doMock('../src/services/supabaseClient.ts', () => ({
      isSupabaseConfigured: () => true,
      getSupabaseClient: () => ({
        auth: {
          signInWithIdToken: mockSignInWithIdToken,
          updateUser: vi.fn(),
        },
      }),
    }));

    try {
      const { signInWithGoogleSupabaseOAuth } = await import('../src/services/supabaseAuthService.ts');
      const res = await signInWithGoogleSupabaseOAuth();
      expect(res.success).toBe(true);
      expect(mockNativeSignIn).toHaveBeenCalledWith({
        serverClientId: '123456-test.apps.googleusercontent.com',
      });
      expect(mockSignInWithIdToken).toHaveBeenCalledWith({
        provider: 'google',
        token: 'valid-id-token',
      });
    } finally {
      Object.defineProperty(globalThis, 'crypto', {
        configurable: true,
        value: originalCrypto,
      });
    }
  });

  it('probes GET /auth/v1/health in testSupabaseConnection and distinguishes 200, 401, 503, project mismatch, and network errors without leaking apikey', async () => {
    const dummyKey = makeDummyAnonJwt('xpqddjbccaqqygrmhkme', 'anon');
    vi.stubEnv('VITE_SUPABASE_URL', 'https://xpqddjbccaqqygrmhkme.supabase.co');
    vi.stubEnv('VITE_SUPABASE_ANON_KEY', dummyKey);
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    const { testSupabaseConnection } = await import('../src/services/supabaseClient.ts');

    // 200 OK
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ version: 'v2' }), {
        status: 200,
        headers: { 'sb-project-ref': 'xpqddjbccaqqygrmhkme' },
      })
    );
    const okRes = await testSupabaseConnection();
    expect(okRes.ok).toBe(true);
    expect(okRes.reachable).toBe(true);
    expect(okRes.httpStatus).toBe(200);
    expect(okRes.projectRef).toBe('xpqddjbccaqqygrmhkme');
    expect(fetchMock).toHaveBeenCalledWith(
      'https://xpqddjbccaqqygrmhkme.supabase.co/auth/v1/health',
      expect.objectContaining({
        method: 'GET',
        headers: { apikey: dummyKey },
      })
    );

    // 401 bad API key
    fetchMock.mockResolvedValueOnce(
      new Response('', {
        status: 401,
        headers: { 'sb-project-ref': 'xpqddjbccaqqygrmhkme' },
      })
    );
    const badKeyRes = await testSupabaseConnection();
    expect(badKeyRes.ok).toBe(false);
    expect(badKeyRes.reachable).toBe(true);
    expect(badKeyRes.errorCategory).toBe('api_key');

    // 503 server unavailable
    fetchMock.mockResolvedValueOnce(new Response('', { status: 503 }));
    const serverDownRes = await testSupabaseConnection();
    expect(serverDownRes.ok).toBe(false);
    expect(serverDownRes.reachable).toBe(true);
    expect(serverDownRes.errorCategory).toBe('server');

    // Project ref mismatch header
    fetchMock.mockResolvedValueOnce(
      new Response('', {
        status: 200,
        headers: { 'sb-project-ref': 'unexpectedotherref00' },
      })
    );
    const mismatchRes = await testSupabaseConnection();
    expect(mismatchRes.ok).toBe(false);
    expect(mismatchRes.errorCategory).toBe('project_mismatch');

    // Network failure
    fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    const netRes = await testSupabaseConnection();
    expect(netRes.ok).toBe(false);
    expect(netRes.reachable).toBe(false);
    expect(netRes.errorCategory).toBe('network');

    const serializedLogs = JSON.stringify(warnSpy.mock.calls);
    const serializedResults = JSON.stringify([okRes, badKeyRes, serverDownRes, mismatchRes, netRes]);
    expect(serializedLogs).not.toContain(dummyKey);
    expect(serializedResults).not.toContain(dummyKey);
  });
});
