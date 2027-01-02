import { Capacitor } from '@capacitor/core';
import { App as CapApp } from '@capacitor/app';
import { MeowApp } from './ui/App.ts';
import { state } from './state.ts';
import { initUpdateService } from './services/updateService.ts';
import { setupGlobalInteractions } from './utils/globalInteractions.ts';
import { initMotionTier } from './utils/motion.ts';

function setupAndroidBackHandler(): void {
  try {
    if (Capacitor.isNativePlatform()) {
      void CapApp.addListener('backButton', ({ canGoBack }) => {
        const handled = state.handleHardwareBack();
        if (handled) return;
        if (canGoBack) {
          window.history.back();
        } else {
          void CapApp.exitApp();
        }
      });
    }
  } catch (err) {
    console.warn('Capacitor backButton listener skipped:', err);
  }
}

function setupAndroidDeepLinkHandler(): void {
  try {
    if (Capacitor.isNativePlatform()) {
      void CapApp.addListener('appUrlOpen', ({ url }) => {
        if (url) {
          void state.handleAuthDeepLinkUrl(url);
        }
      });
    }
  } catch (err) {
    console.warn('Capacitor appUrlOpen listener skipped:', err);
  }
}

function setupLifecycleAndConnectivityHandlers(): void {
  try {
    if (Capacitor.isNativePlatform()) {
      void CapApp.addListener('appStateChange', ({ isActive }) => {
        if (isActive) {
          state.resumeFromBackground();
        } else {
          state.handleAppBackgrounded();
        }
      });
    } else if (
      typeof window !== 'undefined' &&
      typeof navigator !== 'undefined' &&
      'serviceWorker' in navigator &&
      (window.location.protocol === 'https:' || window.location.protocol === 'http:')
    ) {
      void navigator.serviceWorker.register('/sw.js').catch(() => {});
    }
  } catch (err) {
    console.warn('Lifecycle / service worker setup skipped:', err);
  }
}

function maybeInitDevXrOverlay(): void {
  if (!import.meta.env.DEV || Capacitor.isNativePlatform()) {
    return;
  }
  const hasXrFlag =
    typeof window !== 'undefined' && new URLSearchParams(window.location.search).has('xr');
  if (!hasXrFlag) {
    return;
  }

  void Promise.all([import('xrblocks'), import('./xr/CatScene.ts')])
    .then(([xb, { CatScene }]) => {
      const options = new xb.Options();
      options.setAppTitle('Meow - مواء');
      options.setAppDescription('منصة رعاية وتزاوج وتبني الحيوانات الأليفة');
      xb.add(new CatScene());
      return xb.init(options);
    })
    .catch((err) => {
      console.warn('XR dev overlay initialization skipped:', err);
    });
}

async function bootMeowApp(): Promise<void> {
  const isDevAppPreview = import.meta.env.DEV && state.isAppPreviewMode();
  const isReviewOrPreview =
    (import.meta.env.DEV ||
      (typeof __MEOW_REVIEW_MODE__ !== 'undefined' && __MEOW_REVIEW_MODE__)) &&
    state.isReviewOrPreviewMode();

  if (isDevAppPreview) {
    await state.waitForPreviewFixtures();
  }

  // 1. Mount Meow Responsive 2D Application into #root
  //    Keep OTA notifyAppReady() AFTER app.init() + setupGlobalInteractions()
  //    so a crashing startup bundle is NOT marked ready and Capgo rolls it back.
  const rootElement = document.getElementById('root');
  if (rootElement) {
    const app = new MeowApp(rootElement);
    app.init();
  }
  initMotionTier();
  setupGlobalInteractions();

  // 2. Mark running bundle ready only after successful mount (OTA rollback protection)
  if (!isDevAppPreview && !isReviewOrPreview) {
    void initUpdateService();
  }

  // 3. Register Android Hardware Back Button, Deep Link, Resume & Web Service Worker Handlers
  setupAndroidBackHandler();
  if (!isReviewOrPreview) {
    setupAndroidDeepLinkHandler();
    setupLifecycleAndConnectivityHandlers();
  }

  // 4. Background check for OTA / APK updates without blocking startup
  if (!isReviewOrPreview && typeof window !== 'undefined') {
    setTimeout(() => {
      void state.checkForAppUpdates(false);
    }, 1800);
  }

  // 5. Optional Dev-Only XR Simulator (?xr) — excluded from production & Android APK builds
  maybeInitDevXrOverlay();
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', () => {
    void bootMeowApp();
  });
} else {
  void bootMeowApp();
}
