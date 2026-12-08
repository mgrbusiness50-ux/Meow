import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const flushMicrotasks = async (rounds = 6) => {
  for (let i = 0; i < rounds; i += 1) {
    await Promise.resolve();
  }
};

describe('Splash screen minimum duration (2000ms) and readiness gating', () => {
  beforeEach(() => {
    vi.resetModules();
    vi.useFakeTimers();
    localStorage.clear();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.doUnmock('../src/services/supabaseClient.ts');
    vi.doUnmock('../src/services/supabaseAuthService.ts');
  });

  it('holds splash for at least 2000ms, blocks premature skips, and transitions automatically without user interaction', async () => {
    vi.doMock('../src/services/supabaseClient.ts', () => ({
      isSupabaseConfigured: () => false,
    }));

    const { state } = await import('../src/state.ts');
    state.resetSplashState();

    expect(state.getOnboardingStep()).toBe('splash');
    expect(state.getSplashMinDurationMs()).toBe(2000);

    // Attempt early transition before 2000ms elapses
    state.setOnboardingStep('welcome');
    expect(state.getOnboardingStep()).toBe('splash');

    await vi.advanceTimersByTimeAsync(1999);
    expect(state.getOnboardingStep()).toBe('splash');

    // Transitions automatically right after 2000ms without needing any click
    await vi.advanceTimersByTimeAsync(1);
    expect(state.getOnboardingStep()).toBe('welcome');
    expect(state.isSplashLoadingDelayed()).toBe(false);
  });

  it('waits until 2000ms when initialization completes early (1500ms) and transitions without extra delay at 2000ms', async () => {
    let resolveSession!: (val: unknown) => void;
    const sessionPromise = new Promise((resolve) => {
      resolveSession = resolve;
    });

    vi.doMock('../src/services/supabaseClient.ts', () => ({
      isSupabaseConfigured: () => true,
    }));
    vi.doMock('../src/services/supabaseAuthService.ts', () => ({
      clearSupabasePasswordRecoveryState: vi.fn(),
      closeExternalAuthBrowserIfOpen: vi.fn(async () => {}),
      fetchSupabaseUserAccountBundle: vi.fn(),
      getCurrentSupabaseSession: vi.fn(() => sessionPromise),
      handleSupabaseAuthCallbackUrl: vi.fn(async () => ({ handled: false })),
      isSupabaseAuthCallbackUrl: vi.fn(() => false),
      isSupabasePasswordRecoveryActive: vi.fn(() => false),
      saveSupabaseUserAccountBundle: vi.fn(),
      signOutFromSupabase: vi.fn(async () => ({ success: true })),
      subscribeToSupabaseAuthChanges: vi.fn(() => () => {}),
      updateSupabaseAccountPreferences: vi.fn(),
    }));

    const { state } = await import('../src/state.ts');
    expect(state.getOnboardingStep()).toBe('splash');

    await vi.advanceTimersByTimeAsync(1500);
    resolveSession({ configured: true, session: null, user: null, isPasswordRecovery: false });
    await flushMicrotasks();

    // Still holds splash until 2000ms minimum duration passes
    expect(state.getOnboardingStep()).toBe('splash');

    await vi.advanceTimersByTimeAsync(499);
    expect(state.getOnboardingStep()).toBe('splash');

    await vi.advanceTimersByTimeAsync(1);
    expect(state.getOnboardingStep()).toBe('welcome');
    expect(state.isSplashLoadingDelayed()).toBe(false);
  });

  it('stays on splash with loading indicator when initialization is delayed past 2000ms and transitions immediately upon readiness', async () => {
    let resolveSession!: (val: unknown) => void;
    const sessionPromise = new Promise((resolve) => {
      resolveSession = resolve;
    });

    vi.doMock('../src/services/supabaseClient.ts', () => ({
      isSupabaseConfigured: () => true,
    }));
    vi.doMock('../src/services/supabaseAuthService.ts', () => ({
      clearSupabasePasswordRecoveryState: vi.fn(),
      closeExternalAuthBrowserIfOpen: vi.fn(async () => {}),
      fetchSupabaseUserAccountBundle: vi.fn(),
      getCurrentSupabaseSession: vi.fn(() => sessionPromise),
      handleSupabaseAuthCallbackUrl: vi.fn(async () => ({ handled: false })),
      isSupabaseAuthCallbackUrl: vi.fn(() => false),
      isSupabasePasswordRecoveryActive: vi.fn(() => false),
      saveSupabaseUserAccountBundle: vi.fn(),
      signOutFromSupabase: vi.fn(async () => ({ success: true })),
      subscribeToSupabaseAuthChanges: vi.fn(() => () => {}),
      updateSupabaseAccountPreferences: vi.fn(),
    }));

    const { state } = await import('../src/state.ts');
    expect(state.getOnboardingStep()).toBe('splash');

    // Pass 2000ms while auth session check is still pending -> shows loading indicator
    await vi.advanceTimersByTimeAsync(2000);
    expect(state.getOnboardingStep()).toBe('splash');
    expect(state.isSplashLoadingDelayed()).toBe(true);

    // Even past 3500ms, still waits because initialization has not settled yet
    await vi.advanceTimersByTimeAsync(1500);
    expect(state.getOnboardingStep()).toBe('splash');
    expect(state.isSplashLoadingDelayed()).toBe(true);

    // As soon as delayed initialization completes at 3500ms, transitions immediately
    resolveSession({ configured: true, session: null, user: null, isPasswordRecovery: false });
    await flushMicrotasks();

    expect(state.getOnboardingStep()).toBe('welcome');
    expect(state.isSplashLoadingDelayed()).toBe(false);
  });

  it('avoids duplicate transitions or conflicting timers when scheduleSplashAutoTransition is called multiple times', async () => {
    vi.doMock('../src/services/supabaseClient.ts', () => ({
      isSupabaseConfigured: () => false,
    }));

    const { state } = await import('../src/state.ts');
    let notifications = 0;
    const unsub = state.subscribe(() => {
      notifications += 1;
    });

    state.resetSplashState();
    state.scheduleSplashAutoTransition();
    state.scheduleSplashAutoTransition();
    const beforeCount = notifications;

    await vi.advanceTimersByTimeAsync(2000);
    expect(state.getOnboardingStep()).toBe('welcome');
    expect(notifications - beforeCount).toBe(1);

    // Re-calling scheduleSplashAutoTransition after transition has completed is a safe no-op
    state.scheduleSplashAutoTransition();
    await vi.advanceTimersByTimeAsync(15000);
    expect(state.getOnboardingStep()).toBe('welcome');
    expect(notifications - beforeCount).toBe(1);
    unsub();
  });

  it('routes a valid returning session directly to completed after >=2000ms without needing user click', async () => {
    const fakeSession = { access_token: 'tok', user: { id: 'u-1', email: 'user@example.com' } };
    vi.doMock('../src/services/supabaseClient.ts', () => ({
      isSupabaseConfigured: () => true,
    }));
    vi.doMock('../src/services/supabaseAuthService.ts', () => ({
      clearSupabasePasswordRecoveryState: vi.fn(),
      closeExternalAuthBrowserIfOpen: vi.fn(async () => {}),
      fetchSupabaseUserAccountBundle: vi.fn(async () => ({
        success: true,
        bundle: {
          exists: true,
          profile: {
            id: 'u-1',
            name: 'أحمد',
            email: 'user@example.com',
            phone: '01012345678',
            city: 'القاهرة',
            governorate: 'القاهرة',
            gender: 'male',
            avatar: '',
            privacyMode: 'private',
            showPhoneOnlyAfterApproval: false,
            showPhoneInProfile: false,
            notificationsEnabled: true,
          },
          role: 'user',
          onboardingDone: true,
          adviceDismissed: false,
          isDeleted: false,
          rawProfile: null,
          rawPrivateDetails: null,
        },
      })),
      getCurrentSupabaseSession: vi.fn(async () => ({
        configured: true,
        session: fakeSession,
        user: fakeSession.user,
        isPasswordRecovery: false,
      })),
      handleSupabaseAuthCallbackUrl: vi.fn(async () => ({ handled: false })),
      isSupabaseAuthCallbackUrl: vi.fn(() => false),
      isSupabasePasswordRecoveryActive: vi.fn(() => false),
      saveSupabaseUserAccountBundle: vi.fn(),
      signOutFromSupabase: vi.fn(async () => ({ success: true })),
      subscribeToSupabaseAuthChanges: vi.fn(() => () => {}),
      updateSupabaseAccountPreferences: vi.fn(),
    }));

    const { state } = await import('../src/state.ts');
    await flushMicrotasks();
    expect(state.getOnboardingStep()).toBe('splash');

    await vi.advanceTimersByTimeAsync(2000);
    expect(state.getOnboardingStep()).toBe('completed');
  });

  it('lands on auth_method (not owner_details or splash) when cached session exists but profile load fails offline', async () => {
    const fakeSession = { access_token: 'tok', user: { id: 'u-offline', email: 'offline@example.com' } };
    vi.doMock('../src/services/supabaseClient.ts', () => ({
      isSupabaseConfigured: () => true,
    }));
    vi.doMock('../src/services/supabaseAuthService.ts', () => ({
      clearSupabasePasswordRecoveryState: vi.fn(),
      closeExternalAuthBrowserIfOpen: vi.fn(async () => {}),
      fetchSupabaseUserAccountBundle: vi.fn(async () => ({
        success: false,
        bundle: null,
        errorMessage: 'تعذر حفظ أو جلب بيانات الحساب بسبب مشكلة في الاتصال بالإنترنت.',
      })),
      getCurrentSupabaseSession: vi.fn(async () => ({
        configured: true,
        session: fakeSession,
        user: fakeSession.user,
        isPasswordRecovery: false,
      })),
      handleSupabaseAuthCallbackUrl: vi.fn(async () => ({ handled: false })),
      isSupabaseAuthCallbackUrl: vi.fn(() => false),
      isSupabasePasswordRecoveryActive: vi.fn(() => false),
      saveSupabaseUserAccountBundle: vi.fn(),
      signOutFromSupabase: vi.fn(async () => ({ success: true })),
      subscribeToSupabaseAuthChanges: vi.fn(() => () => {}),
      updateSupabaseAccountPreferences: vi.fn(),
    }));

    const { state } = await import('../src/state.ts');
    await flushMicrotasks();
    expect(state.getOnboardingStep()).toBe('splash');

    await vi.advanceTimersByTimeAsync(2000);
    expect(state.getOnboardingStep()).toBe('auth_method');
    expect(state.getSupabaseAuthError()).toContain('مشكلة في الاتصال بالإنترنت');
  });

  it('preserves exact Splash DOM nodes across delayed auth updates so logo never disappears or flickers', async () => {
    let resolveSession!: (val: unknown) => void;
    const sessionPromise = new Promise((resolve) => {
      resolveSession = resolve;
    });

    vi.doMock('../src/services/supabaseClient.ts', () => ({
      isSupabaseConfigured: () => true,
    }));
    vi.doMock('../src/services/supabaseAuthService.ts', () => ({
      clearSupabasePasswordRecoveryState: vi.fn(),
      closeExternalAuthBrowserIfOpen: vi.fn(async () => {}),
      fetchSupabaseUserAccountBundle: vi.fn(),
      getCurrentSupabaseSession: vi.fn(() => sessionPromise),
      handleSupabaseAuthCallbackUrl: vi.fn(async () => ({ handled: false })),
      isSupabaseAuthCallbackUrl: vi.fn(() => false),
      isSupabasePasswordRecoveryActive: vi.fn(() => false),
      saveSupabaseUserAccountBundle: vi.fn(),
      signOutFromSupabase: vi.fn(async () => ({ success: true })),
      subscribeToSupabaseAuthChanges: vi.fn(() => () => {}),
      updateSupabaseAccountPreferences: vi.fn(),
    }));

    document.body.innerHTML = `
      <div id="root">
        <div id="splash-screen-container">
          <img id="splash-logo-img" alt="Meow Logo" src="/assets/meow-logo.png" />
          <div id="splash-loading-slot"></div>
        </div>
      </div>
    `;
    const root = document.getElementById('root')!;
    const initialContainer = document.getElementById('splash-screen-container');
    const initialLogo = document.getElementById('splash-logo-img') as HTMLImageElement | null;

    const [{ state }, { MeowApp }] = await Promise.all([
      import('../src/state.ts'),
      import('../src/ui/App.ts'),
    ]);

    const app = new MeowApp(root);
    app.init();

    expect(state.getOnboardingStep()).toBe('splash');
    expect(document.getElementById('splash-screen-container')).toBe(initialContainer);
    expect(document.getElementById('splash-logo-img')).toBe(initialLogo);
    expect(initialLogo?.getAttribute('src')).toBe('/assets/meow-logo.png');

    // At 2000ms while session is still pending -> NO loading message is displayed; DOM container & static logo remain exact same nodes
    await vi.advanceTimersByTimeAsync(2000);
    expect(state.isSplashLoadingDelayed()).toBe(true);
    expect(document.getElementById('splash-screen-container')).toBe(initialContainer);
    expect(document.getElementById('splash-logo-img')).toBe(initialLogo);
    expect(document.getElementById('splash-loading-indicator')).toBeNull();
    expect(document.body.textContent).not.toContain('جاري تجهيز الحساب');

    // Settle delayed session -> auto-transitions cleanly to Welcome screen
    resolveSession({ configured: true, session: null, user: null, isPasswordRecovery: false });
    await flushMicrotasks();
    expect(state.getOnboardingStep()).toBe('welcome');
  });

  it('renders logo and developer credit simultaneously in both index.html and OnboardingView without render-blocking remote stylesheets', async () => {
    const fs = await import('node:fs');
    const path = await import('node:path');
    const indexHtml = fs.readFileSync(path.resolve(process.cwd(), 'index.html'), 'utf8');
    const indexCss = fs.readFileSync(path.resolve(process.cwd(), 'src/index.css'), 'utf8');

    // Verify no blocking remote @import inside src/index.css and non-deferred Google Fonts in index.html
    expect(indexCss).not.toContain('@import url(');
    expect(indexHtml).toContain('id="splash-logo-img"');
    expect(indexHtml).toContain('id="splash-brand-credit"');
    expect(indexHtml).toContain('Mohamed Gamil');
    expect(indexHtml).not.toContain('media="print"');
    expect(indexHtml).toContain('font-size: 17px');
    expect(indexHtml).toContain("Baloo Bhaijaan 2");

    vi.doMock('../src/services/supabaseClient.ts', () => ({
      isSupabaseConfigured: () => false,
    }));
    const [{ state }, { renderOnboardingView }] = await Promise.all([
      import('../src/state.ts'),
      import('../src/ui/views/OnboardingView.ts'),
    ]);
    state.resetSplashState();
    const html = renderOnboardingView();
    const wrapper = document.createElement('div');
    wrapper.innerHTML = html;

    const logoEl = wrapper.querySelector('#splash-logo-img') as HTMLImageElement | null;
    const creditEl = wrapper.querySelector('#splash-brand-credit') as HTMLElement | null;
    expect(logoEl).not.toBeNull();
    expect(creditEl).not.toBeNull();
    expect(logoEl?.getAttribute('src')).toBe('/assets/meow-logo.png');
    expect(creditEl?.textContent).toContain('By');
    expect(creditEl?.textContent).toContain('Mohamed Gamil');
  });
});

describe('Splash wink animation, parallel sync, and FLIP transition (6 scenarios)', () => {
  const OriginalImage = globalThis.Image;
  const OriginalGetContext = HTMLCanvasElement.prototype.getContext;
  const OriginalMatchMedia = window.matchMedia;

  const installSpriteAndCanvasMocks = () => {
    const drawImageCalls: number[] = [];
    const mockCtx = {
      clearRect: vi.fn(),
      drawImage: vi.fn((_img: unknown, sx: number, sy: number) => {
        const col = Math.round(sx / 320);
        const row = Math.round(sy / 291);
        drawImageCalls.push(row * 6 + col);
      }),
    };

    HTMLCanvasElement.prototype.getContext = vi.fn(() => mockCtx as unknown as CanvasRenderingContext2D) as unknown as typeof HTMLCanvasElement.prototype.getContext;

    class MockImage {
      public onload: (() => void) | null = null;
      public onerror: (() => void) | null = null;
      public decoding = 'async';
      public complete = true;
      public naturalWidth = 1920;
      public naturalHeight = 1746;
      private _src = '';

      get src() {
        return this._src;
      }

      set src(val: string) {
        this._src = val;
        queueMicrotask(() => {
          this.onload?.();
        });
      }

      decode() {
        return Promise.resolve();
      }
    }

    globalThis.Image = MockImage as unknown as typeof Image;
    return { drawImageCalls, mockCtx };
  };

  const mockSupabaseAuthenticated = (onboardingDone = true) => {
    const fakeSession = { access_token: 'tok', user: { id: 'u-auth', email: 'auth@example.com' } };
    vi.doMock('../src/services/supabaseClient.ts', () => ({
      isSupabaseConfigured: () => true,
    }));
    vi.doMock('../src/services/supabaseAuthService.ts', () => ({
      clearSupabasePasswordRecoveryState: vi.fn(),
      closeExternalAuthBrowserIfOpen: vi.fn(async () => {}),
      fetchSupabaseUserAccountBundle: vi.fn(async () => ({
        success: true,
        bundle: {
          exists: true,
          profile: {
            id: 'u-auth',
            name: 'سارة',
            email: 'auth@example.com',
            phone: '01012345678',
            city: 'القاهرة',
            governorate: 'القاهرة',
            gender: 'female',
            avatar: '',
            privacyMode: 'private',
            showPhoneOnlyAfterApproval: false,
            showPhoneInProfile: false,
            notificationsEnabled: true,
          },
          role: 'user',
          onboardingDone,
          adviceDismissed: false,
          isDeleted: false,
          rawProfile: null,
          rawPrivateDetails: null,
        },
      })),
      getCurrentSupabaseSession: vi.fn(async () => ({
        configured: true,
        session: fakeSession,
        user: fakeSession.user,
        isPasswordRecovery: false,
      })),
      handleSupabaseAuthCallbackUrl: vi.fn(async () => ({ handled: false })),
      isSupabaseAuthCallbackUrl: vi.fn(() => false),
      isSupabasePasswordRecoveryActive: vi.fn(() => false),
      saveSupabaseUserAccountBundle: vi.fn(),
      signOutFromSupabase: vi.fn(async () => ({ success: true })),
      subscribeToSupabaseAuthChanges: vi.fn(() => () => {}),
      updateSupabaseAccountPreferences: vi.fn(),
    }));
  };

  beforeEach(() => {
    vi.resetModules();
    vi.useFakeTimers();
    localStorage.clear();
    document.body.innerHTML = '<div id="root"></div>';
  });

  afterEach(() => {
    vi.useRealTimers();
    globalThis.Image = OriginalImage;
    HTMLCanvasElement.prototype.getContext = OriginalGetContext;
    window.matchMedia = OriginalMatchMedia;
    vi.doUnmock('../src/services/supabaseClient.ts');
    vi.doUnmock('../src/services/supabaseAuthService.ts');
    document.body.innerHTML = '';
  });

  it('Scenario 1: app ready BEFORE wink ends -> waits 1s, plays single wink, waits for wink completion before transitioning', async () => {
    const { drawImageCalls } = installSpriteAndCanvasMocks();
    vi.doMock('../src/services/supabaseClient.ts', () => ({
      isSupabaseConfigured: () => false,
    }));

    const [{ state }, { MeowApp }, { hasSplashWinkPlayedInLaunch, resetSplashWinkForTests }] =
      await Promise.all([
        import('../src/state.ts'),
        import('../src/ui/App.ts'),
        import('../src/utils/splashTransition.ts'),
      ]);

    resetSplashWinkForTests();
    const root = document.getElementById('root')!;
    const app = new MeowApp(root);
    app.init();

    const canvas = document.getElementById('splash-logo-wink-canvas') as HTMLCanvasElement | null;
    const img = document.getElementById('splash-logo-img') as HTMLImageElement | null;
    expect(canvas).not.toBeNull();
    expect(img).not.toBeNull();
    expect(img?.getAttribute('src')).toBe('/assets/meow-logo.png');

    // Before 1000ms: waiting with static logo only (zero wink frames drawn yet)
    await vi.advanceTimersByTimeAsync(900);
    expect(drawImageCalls.length).toBe(0);
    expect(state.getOnboardingStep()).toBe('splash');

    // At 1000ms: single wink starts
    await vi.advanceTimersByTimeAsync(150);
    await flushMicrotasks();
    expect(drawImageCalls.length).toBeGreaterThan(0);
    expect(canvas?.style.opacity).toBe('1');

    // At 2000ms: auth/init already finished, but wink (~1480ms) is still running -> stays on splash
    await vi.advanceTimersByTimeAsync(950);
    expect(state.getOnboardingStep()).toBe('splash');
    expect(state.isSplashAnimationPending()).toBe(true);

    // Finish remaining wink (~1480ms total wink -> 2480ms total)
    await vi.advanceTimersByTimeAsync(500);
    await flushMicrotasks();

    expect(hasSplashWinkPlayedInLaunch()).toBe(true);
    expect(state.isSplashAnimationPending()).toBe(false);
    expect(state.getOnboardingStep()).toBe('welcome');
  });

  it('Scenario 2: wink ends BEFORE user loading finishes -> stops wink cleanly on static logo with zero loading text, then transitions upon readiness', async () => {
    installSpriteAndCanvasMocks();
    let resolveSession!: (val: unknown) => void;
    const sessionPromise = new Promise((resolve) => {
      resolveSession = resolve;
    });

    vi.doMock('../src/services/supabaseClient.ts', () => ({
      isSupabaseConfigured: () => true,
    }));
    vi.doMock('../src/services/supabaseAuthService.ts', () => ({
      clearSupabasePasswordRecoveryState: vi.fn(),
      closeExternalAuthBrowserIfOpen: vi.fn(async () => {}),
      fetchSupabaseUserAccountBundle: vi.fn(),
      getCurrentSupabaseSession: vi.fn(() => sessionPromise),
      handleSupabaseAuthCallbackUrl: vi.fn(async () => ({ handled: false })),
      isSupabaseAuthCallbackUrl: vi.fn(() => false),
      isSupabasePasswordRecoveryActive: vi.fn(() => false),
      saveSupabaseUserAccountBundle: vi.fn(),
      signOutFromSupabase: vi.fn(async () => ({ success: true })),
      subscribeToSupabaseAuthChanges: vi.fn(() => () => {}),
      updateSupabaseAccountPreferences: vi.fn(),
    }));

    const [
      { state },
      { MeowApp },
      { hasSplashWinkPlayedInLaunch, isSplashWinkRunning, resetSplashWinkForTests },
    ] = await Promise.all([
      import('../src/state.ts'),
      import('../src/ui/App.ts'),
      import('../src/utils/splashTransition.ts'),
    ]);

    resetSplashWinkForTests();
    const root = document.getElementById('root')!;
    const app = new MeowApp(root);
    app.init();

    // Advance past 1s wait + 1.48s wink while auth is still pending
    await vi.advanceTimersByTimeAsync(2600);
    await flushMicrotasks();

    expect(hasSplashWinkPlayedInLaunch()).toBe(true);
    expect(isSplashWinkRunning()).toBe(false);
    expect(state.getOnboardingStep()).toBe('splash');

    const img = document.getElementById('splash-logo-img') as HTMLImageElement | null;
    const canvas = document.getElementById('splash-logo-wink-canvas') as HTMLCanvasElement | null;
    expect(img).not.toBeNull();
    expect(img?.style.opacity).toBe('1');
    expect(canvas?.style.opacity).toBe('0');
    expect(document.getElementById('splash-loading-indicator')).toBeNull();
    expect(document.body.textContent).not.toContain('جاري تجهيز الحساب');

    // Now user loading finishes at ~3.5s -> immediately exits Splash without replaying wink
    await vi.advanceTimersByTimeAsync(900);
    resolveSession({ configured: true, session: null, user: null, isPasswordRecovery: false });
    await flushMicrotasks();

    expect(state.getOnboardingStep()).toBe('welcome');
  });

  it('Scenario 3: authenticated user -> transitions from Splash to Main App Header logo cleanly', async () => {
    installSpriteAndCanvasMocks();
    mockSupabaseAuthenticated(true);

    const [{ state }, { MeowApp }, { resetSplashWinkForTests }] = await Promise.all([
      import('../src/state.ts'),
      import('../src/ui/App.ts'),
      import('../src/utils/splashTransition.ts'),
    ]);

    resetSplashWinkForTests();
    const root = document.getElementById('root')!;
    const app = new MeowApp(root);
    app.init();

    await vi.advanceTimersByTimeAsync(2700);
    await flushMicrotasks();

    expect(state.getOnboardingStep()).toBe('completed');
    const headerLogo = document.getElementById('header-logo-img') as HTMLImageElement | null;
    expect(headerLogo).not.toBeNull();
    expect(headerLogo?.getAttribute('src')).toBe('/assets/meow-logo.png');
    expect(document.getElementById('app-shell-root')).not.toBeNull();

    // Wait for FLIP cleanup timers -> no orphaned overlay remains and header logo is visible
    await vi.advanceTimersByTimeAsync(800);
    expect(document.getElementById('meow-splash-flip-backdrop')).toBeNull();
    expect(document.getElementById('meow-splash-flip-logo')).toBeNull();
    expect(headerLogo?.style.opacity).not.toBe('0');
  });

  it('Scenario 4: unauthenticated user -> transitions from Splash to Welcome screen with intact layout', async () => {
    installSpriteAndCanvasMocks();
    vi.doMock('../src/services/supabaseClient.ts', () => ({
      isSupabaseConfigured: () => false,
    }));

    const [{ state }, { MeowApp }, { resetSplashWinkForTests }] = await Promise.all([
      import('../src/state.ts'),
      import('../src/ui/App.ts'),
      import('../src/utils/splashTransition.ts'),
    ]);

    resetSplashWinkForTests();
    const root = document.getElementById('root')!;
    const app = new MeowApp(root);
    app.init();

    await vi.advanceTimersByTimeAsync(2700);
    await flushMicrotasks();

    expect(state.getOnboardingStep()).toBe('welcome');
    const welcomeLogo = document.getElementById('welcome-logo-img') as HTMLImageElement | null;
    expect(welcomeLogo).not.toBeNull();
    expect(welcomeLogo?.getAttribute('src')).toBe('/assets/meow-logo.png');
    expect(document.getElementById('welcome-mascot-block')).not.toBeNull();
    expect(document.getElementById('btn-welcome-next')).not.toBeNull();

    await vi.advanceTimersByTimeAsync(800);
    expect(document.getElementById('meow-splash-flip-backdrop')).toBeNull();
    expect(welcomeLogo?.style.opacity).not.toBe('0');
  });

  it('Scenario 5: cold app open ships untouched static logo, preloads wink sheet, and keeps 1s initial pause constant', async () => {
    const fs = await import('node:fs');
    const path = await import('node:path');
    const indexHtml = fs.readFileSync(path.resolve(process.cwd(), 'index.html'), 'utf8');
    const staticLogoExists = fs.existsSync(
      path.resolve(process.cwd(), 'public/assets/meow-logo.png')
    );
    const winkSheetExists = fs.existsSync(
      path.resolve(process.cwd(), 'public/assets/meow-logo-wink-sheet.webp')
    );
    const { SPLASH_WINK_INITIAL_WAIT_MS } = await import('../src/utils/splashTransition.ts');

    expect(staticLogoExists).toBe(true);
    expect(winkSheetExists).toBe(true);
    expect(SPLASH_WINK_INITIAL_WAIT_MS).toBe(1000);
    expect(indexHtml).toContain('href="/assets/meow-logo-wink-sheet.webp"');
    expect(indexHtml).toContain('id="splash-logo-wink-canvas"');
  });

  it('Scenario 6: returning from background does NOT replay Splash or wink animation', async () => {
    const { drawImageCalls } = installSpriteAndCanvasMocks();
    mockSupabaseAuthenticated(true);

    const [{ state }, { MeowApp }, { resetSplashWinkForTests }] = await Promise.all([
      import('../src/state.ts'),
      import('../src/ui/App.ts'),
      import('../src/utils/splashTransition.ts'),
    ]);

    resetSplashWinkForTests();
    const root = document.getElementById('root')!;
    const app = new MeowApp(root);
    app.init();

    await vi.advanceTimersByTimeAsync(2700);
    await flushMicrotasks();
    expect(state.getOnboardingStep()).toBe('completed');
    const drawCountAfterLaunch = drawImageCalls.length;

    // Simulate background -> foreground resume
    state.handleAppBackgrounded();
    state.resumeFromBackground();
    await vi.advanceTimersByTimeAsync(3000);
    await flushMicrotasks();

    expect(state.getOnboardingStep()).toBe('completed');
    expect(document.getElementById('splash-screen-container')).toBeNull();
    expect(drawImageCalls.length).toBe(drawCountAfterLaunch);
  });

  it('respects prefers-reduced-motion cleanly without throwing or playing sprite frames', async () => {
    const { drawImageCalls } = installSpriteAndCanvasMocks();
    window.matchMedia = vi.fn().mockImplementation((query: string) => ({
      matches: query === '(prefers-reduced-motion: reduce)',
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }));
    vi.doMock('../src/services/supabaseClient.ts', () => ({
      isSupabaseConfigured: () => false,
    }));

    const [{ state }, { MeowApp }, { resetSplashWinkForTests }] = await Promise.all([
      import('../src/state.ts'),
      import('../src/ui/App.ts'),
      import('../src/utils/splashTransition.ts'),
    ]);

    resetSplashWinkForTests();
    const root = document.getElementById('root')!;
    const app = new MeowApp(root);
    app.init();

    await vi.advanceTimersByTimeAsync(2100);
    await flushMicrotasks();

    expect(drawImageCalls.length).toBe(0);
    expect(state.getOnboardingStep()).toBe('welcome');
  });

  it('synchronizes splash image and wink canvas without opacity transition overlap or layer mismatch', async () => {
    const fs = await import('node:fs');
    const path = await import('node:path');
    const indexHtml = fs.readFileSync(path.resolve(process.cwd(), 'index.html'), 'utf8');

    vi.doMock('../src/services/supabaseClient.ts', () => ({
      isSupabaseConfigured: () => false,
    }));
    const [{ state }, { renderOnboardingView }, { startSplashWinkSequence, resetSplashWinkForTests }] =
      await Promise.all([
        import('../src/state.ts'),
        import('../src/ui/views/OnboardingView.ts'),
        import('../src/utils/splashTransition.ts'),
      ]);

    state.resetSplashState();
    resetSplashWinkForTests();

    const onboardingHtml = renderOnboardingView();

    for (const markup of [indexHtml, onboardingHtml]) {
      expect(markup).toContain('id="splash-logo-wink-canvas"');
      expect(markup).not.toContain('transition-opacity duration-75');
      expect(markup).toContain('object-contain');
    }

    installSpriteAndCanvasMocks();
    document.body.innerHTML = onboardingHtml;
    const imgEl = document.getElementById('splash-logo-img') as HTMLImageElement;
    const canvasEl = document.getElementById('splash-logo-wink-canvas') as HTMLCanvasElement;

    startSplashWinkSequence({ imgEl, canvasEl });
    expect(imgEl.style.transition).toBe('none');
    expect(canvasEl.style.transition).toBe('none');
    expect(imgEl.style.opacity).toBe('1');
    expect(canvasEl.style.opacity).toBe('0');

    await vi.advanceTimersByTimeAsync(1000);
    await flushMicrotasks();

    // Atomic layer handoff without semi-transparent overlap
    expect(canvasEl.style.opacity).toBe('1');
    expect(imgEl.style.opacity).toBe('0');

    await vi.advanceTimersByTimeAsync(1520);
    await flushMicrotasks();

    expect(imgEl.style.opacity).toBe('1');
    expect(canvasEl.style.opacity).toBe('0');
  });
});


