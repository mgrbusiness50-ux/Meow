export const SPLASH_STATIC_LOGO_URL = '/assets/meow-logo.png';
export const SPLASH_WINK_SHEET_URL = '/assets/meow-logo-wink-sheet.webp';

export const SPLASH_WINK_COLS = 6;
export const SPLASH_WINK_ROWS = 6;
export const SPLASH_WINK_TOTAL_FRAMES = 36;
export const SPLASH_WINK_FRAME_WIDTH = 320;
export const SPLASH_WINK_FRAME_HEIGHT = 291;

export const SPLASH_WINK_INITIAL_WAIT_MS = 1000;
export const SPLASH_WINK_PLAY_DURATION_MS = 1480;
export const SPLASH_WINK_SAFETY_MAX_MS = 3400;

let hasPlayedSplashWinkInLaunch = false;
let isSplashWinkSequenceActive = false;
let activeWinkCleanup: (() => void) | null = null;
let activeFlipCleanup: (() => void) | null = null;
let staticLogoPreloadStarted = false;

export function preloadSplashStaticLogo(): void {
  if (staticLogoPreloadStarted || typeof Image === 'undefined') return;
  staticLogoPreloadStarted = true;
  try {
    const img = new Image();
    img.decoding = 'sync';
    img.src = SPLASH_STATIC_LOGO_URL;
    if (typeof img.decode === 'function') {
      void img.decode().catch(() => {});
    }
  } catch {
    // Ignore image preload error
  }
}

function waitForImageDecode(img: HTMLImageElement | null, maxWaitMs = 90): Promise<void> {
  if (!img) return Promise.resolve();
  if (img.complete && img.naturalWidth > 0 && typeof img.decode !== 'function') {
    return Promise.resolve();
  }
  return new Promise<void>((resolve) => {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(finish, maxWaitMs);
    if (typeof img.decode === 'function') {
      img.decode().then(finish, finish);
    } else if (img.complete) {
      finish();
    } else {
      img.addEventListener('load', finish, { once: true });
      img.addEventListener('error', finish, { once: true });
    }
  });
}

export function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  try {
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  } catch {
    return false;
  }
}

export function hasSplashWinkPlayedInLaunch(): boolean {
  return hasPlayedSplashWinkInLaunch;
}

export function isSplashWinkRunning(): boolean {
  return isSplashWinkSequenceActive;
}

export function resetSplashWinkForTests(): void {
  activeWinkCleanup?.();
  activeWinkCleanup = null;
  activeFlipCleanup?.();
  activeFlipCleanup = null;
  hasPlayedSplashWinkInLaunch = false;
  isSplashWinkSequenceActive = false;
}

export interface SplashWinkSequenceOptions {
  imgEl: HTMLImageElement | null;
  canvasEl: HTMLCanvasElement | null;
  onPendingChange?: (pending: boolean) => void;
}

function getSafeCanvas2DContext(
  canvasEl: HTMLCanvasElement | null
): CanvasRenderingContext2D | null {
  if (!canvasEl || typeof canvasEl.getContext !== 'function') return null;
  try {
    return canvasEl.getContext('2d');
  } catch {
    return null;
  }
}

function drawSpriteFrame(
  ctx: CanvasRenderingContext2D,
  sheetImg: HTMLImageElement,
  frameIndex: number,
  targetWidth: number,
  targetHeight: number
): void {
  const clamped = Math.max(0, Math.min(SPLASH_WINK_TOTAL_FRAMES - 1, frameIndex));
  const col = clamped % SPLASH_WINK_COLS;
  const row = Math.floor(clamped / SPLASH_WINK_COLS);
  const sx = col * SPLASH_WINK_FRAME_WIDTH;
  const sy = row * SPLASH_WINK_FRAME_HEIGHT;

  ctx.clearRect(0, 0, targetWidth, targetHeight);
  ctx.drawImage(
    sheetImg,
    sx,
    sy,
    SPLASH_WINK_FRAME_WIDTH,
    SPLASH_WINK_FRAME_HEIGHT,
    0,
    0,
    targetWidth,
    targetHeight
  );
}

/**
 * Runs the Splash single-wink animation once per app launch:
 * 1. Immediately keeps `/assets/meow-logo.png` centered and visible (`t = 0`).
 * 2. Waits 1000ms while preloading & decoding `/assets/meow-logo-wink-sheet.webp` in background.
 * 3. Plays one single wink (`~1480ms`) on `#splash-logo-wink-canvas` layered over the static logo.
 * 4. Fades canvas cleanly back to 0 so the exact untouched `/assets/meow-logo.png` rests in place.
 * 5. Never loops and never replays if the user returns from background or re-renders while waiting.
 */
export function startSplashWinkSequence(options: SplashWinkSequenceOptions): void {
  const { imgEl, canvasEl, onPendingChange } = options;
  preloadSplashStaticLogo();

  if (hasPlayedSplashWinkInLaunch) {
    if (canvasEl) {
      canvasEl.style.opacity = '0';
    }
    onPendingChange?.(false);
    return;
  }

  if (isSplashWinkSequenceActive) {
    return;
  }

  if (imgEl) {
    imgEl.style.transition = 'none';
    imgEl.style.opacity = '1';
  }
  if (canvasEl) {
    canvasEl.style.transition = 'none';
    canvasEl.style.opacity = '0';
  }

  isSplashWinkSequenceActive = true;
  onPendingChange?.(true);

  let settled = false;
  let waitTimer: ReturnType<typeof setTimeout> | null = null;
  let decodeWaitTimer: ReturnType<typeof setTimeout> | null = null;
  let safetyTimer: ReturnType<typeof setTimeout> | null = null;
  let rafId: number | null = null;

  const cleanup = () => {
    if (waitTimer !== null) {
      clearTimeout(waitTimer);
      waitTimer = null;
    }
    if (decodeWaitTimer !== null) {
      clearTimeout(decodeWaitTimer);
      decodeWaitTimer = null;
    }
    if (safetyTimer !== null) {
      clearTimeout(safetyTimer);
      safetyTimer = null;
    }
    if (rafId !== null && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
  };

  const finishSequence = () => {
    if (settled) return;
    settled = true;
    cleanup();
    isSplashWinkSequenceActive = false;
    hasPlayedSplashWinkInLaunch = true;
    activeWinkCleanup = null;

    if (imgEl) {
      imgEl.style.opacity = '1';
    }
    if (canvasEl) {
      canvasEl.style.opacity = '0';
      canvasEl.dataset.winkCompleted = 'true';
    }
    onPendingChange?.(false);
  };

  activeWinkCleanup = () => {
    settled = true;
    cleanup();
    isSplashWinkSequenceActive = false;
  };

  // Hard ceiling so broken asset or background-paused rAF can never hang splash indefinitely
  safetyTimer = setTimeout(() => {
    finishSequence();
  }, SPLASH_WINK_SAFETY_MAX_MS);

  const ctx = getSafeCanvas2DContext(canvasEl);
  const canAttemptSprite =
    !prefersReducedMotion() &&
    Boolean(canvasEl) &&
    Boolean(ctx) &&
    typeof Image !== 'undefined';

  let sheetImg: HTMLImageElement | null = null;
  let sheetReady = false;
  let sheetErrored = false;

  if (canAttemptSprite) {
    try {
      sheetImg = new Image();
      sheetImg.decoding = 'async';
      sheetImg.onload = () => {
        if (settled || !sheetImg) return;
        const markReady = () => {
          if (settled) return;
          sheetReady = (sheetImg?.naturalWidth ?? 0) > 0;
          if (!sheetReady) sheetErrored = true;
        };
        if (typeof sheetImg.decode === 'function') {
          sheetImg.decode().then(markReady, markReady);
        } else {
          markReady();
        }
      };
      sheetImg.onerror = () => {
        sheetErrored = true;
      };
      sheetImg.src = SPLASH_WINK_SHEET_URL;
      if (sheetImg.complete && sheetImg.naturalWidth > 0) {
        sheetReady = true;
      }
    } catch {
      sheetErrored = true;
    }
  }

  const playWinkFrames = () => {
    if (settled) return;
    if (!canvasEl || !ctx || !sheetImg || !sheetReady || !canvasEl.isConnected) {
      // Static logo fallback: wait remaining min splash time cleanly with static logo untouched
      waitTimer = setTimeout(() => {
        finishSequence();
      }, SPLASH_WINK_INITIAL_WAIT_MS);
      return;
    }

    const cw = canvasEl.width || SPLASH_WINK_FRAME_WIDTH;
    const ch = canvasEl.height || SPLASH_WINK_FRAME_HEIGHT;

    drawSpriteFrame(ctx, sheetImg, 0, cw, ch);
    canvasEl.style.opacity = '1';
    if (imgEl) {
      imgEl.style.opacity = '0';
    }

    const animStart = Date.now();
    let lastDrawnFrame = 0;

    const tick = () => {
      if (settled) return;
      if (!canvasEl.isConnected) {
        finishSequence();
        return;
      }

      const elapsed = Date.now() - animStart;
      const progress = Math.min(1, Math.max(0, elapsed / SPLASH_WINK_PLAY_DURATION_MS));
      const frameIndex = Math.min(
        SPLASH_WINK_TOTAL_FRAMES - 1,
        Math.floor(progress * (SPLASH_WINK_TOTAL_FRAMES - 1))
      );

      if (frameIndex !== lastDrawnFrame) {
        drawSpriteFrame(ctx, sheetImg!, frameIndex, cw, ch);
        lastDrawnFrame = frameIndex;
      }

      if (progress >= 1) {
        drawSpriteFrame(ctx, sheetImg!, SPLASH_WINK_TOTAL_FRAMES - 1, cw, ch);
        finishSequence();
        return;
      }

      if (typeof requestAnimationFrame === 'function') {
        rafId = requestAnimationFrame(tick);
      } else {
        waitTimer = setTimeout(tick, 16);
      }
    };

    if (typeof requestAnimationFrame === 'function') {
      rafId = requestAnimationFrame(tick);
    } else {
      waitTimer = setTimeout(tick, 16);
    }
  };

  // Phase 1: Wait exactly 1 second before starting the wink animation
  waitTimer = setTimeout(() => {
    waitTimer = null;
    if (settled) return;

    if (!canAttemptSprite || sheetErrored) {
      waitTimer = setTimeout(() => {
        finishSequence();
      }, SPLASH_WINK_INITIAL_WAIT_MS);
      return;
    }

    if (sheetReady) {
      playWinkFrames();
      return;
    }

    // Give preloaded sprite a short grace window (up to 450ms) to finish decoding
    const waitStart = Date.now();
    const pollDecode = () => {
      if (settled) return;
      if (sheetReady) {
        playWinkFrames();
        return;
      }
      if (sheetErrored || Date.now() - waitStart >= 450) {
        waitTimer = setTimeout(() => {
          finishSequence();
        }, Math.max(0, SPLASH_WINK_INITIAL_WAIT_MS - (Date.now() - waitStart)));
        return;
      }
      decodeWaitTimer = setTimeout(pollDecode, 45);
    };
    pollDecode();
  }, SPLASH_WINK_INITIAL_WAIT_MS);
}

export interface SplashFlipTransitionOptions {
  fromRect: DOMRect | null;
  toMode: 'main' | 'welcome';
  rootEl: HTMLElement;
}

function applyStaggeredEntrance(toMode: 'main' | 'welcome', rootEl: HTMLElement): () => void {
  const animatedEls: HTMLElement[] = [];

  if (toMode === 'main') {
    const headerControls = rootEl.querySelector<HTMLElement>('#header-actions-group');
    const filterRow = rootEl.querySelector<HTMLElement>('#header-filter-row');
    const mainSlot = rootEl.querySelector<HTMLElement>('#app-main-slot');
    const tabbarSlot = rootEl.querySelector<HTMLElement>('#app-tabbar-slot');

    const sequence: Array<[HTMLElement | null, string]> = [
      [headerControls, 'meow-stagger-enter meow-stagger-delay-1'],
      [filterRow, 'meow-stagger-enter meow-stagger-delay-2'],
      [mainSlot, 'meow-stagger-enter meow-stagger-delay-2'],
      [tabbarSlot, 'meow-stagger-enter meow-stagger-delay-3'],
    ];

    for (const [el, classes] of sequence) {
      if (!el) continue;
      const classList = classes.split(' ');
      el.classList.add(...classList);
      animatedEls.push(el);
    }
  } else {
    const mascotBlock = rootEl.querySelector<HTMLElement>('#welcome-mascot-block');
    const ctaBlock = rootEl.querySelector<HTMLElement>('#welcome-cta-block');
    const stepDots = rootEl.querySelector<HTMLElement>('#onboarding-step-dots-bar');

    const sequence: Array<[HTMLElement | null, string]> = [
      [stepDots, 'meow-stagger-enter meow-stagger-delay-1'],
      [mascotBlock, 'meow-stagger-enter meow-stagger-delay-2'],
      [ctaBlock, 'meow-stagger-enter meow-stagger-delay-3'],
    ];

    for (const [el, classes] of sequence) {
      if (!el) continue;
      const classList = classes.split(' ');
      el.classList.add(...classList);
      animatedEls.push(el);
    }
  }

  return () => {
    for (const el of animatedEls) {
      el.classList.remove(
        'meow-stagger-enter',
        'meow-stagger-delay-1',
        'meow-stagger-delay-2',
        'meow-stagger-delay-3'
      );
    }
  };
}

/**
 * Smoothly flies the exact Splash logo (`/assets/meow-logo.png`) via GPU FLIP
 * (`transform` + `opacity`) into either the Main App Header logo or Welcome screen logo.
 */
export function runSplashLogoFlipTransition(options: SplashFlipTransitionOptions): void {
  if (typeof document === 'undefined' || !document.body) return;

  activeFlipCleanup?.();
  activeFlipCleanup = null;

  const { fromRect, toMode, rootEl } = options;
  const targetSelector = toMode === 'main' ? '#header-logo-img' : '#welcome-logo-img';
  const targetImg = rootEl.querySelector<HTMLImageElement>(targetSelector);

  const removeStaggerClasses = applyStaggeredEntrance(toMode, rootEl);
  let staggerCleanupTimer: ReturnType<typeof setTimeout> | null = setTimeout(() => {
    removeStaggerClasses();
    staggerCleanupTimer = null;
  }, 460);

  if (prefersReducedMotion()) {
    if (targetImg) targetImg.style.opacity = '1';
    activeFlipCleanup = () => {
      if (staggerCleanupTimer !== null) clearTimeout(staggerCleanupTimer);
      removeStaggerClasses();
    };
    return;
  }

  const backdrop = document.createElement('div');
  backdrop.id = 'meow-splash-flip-backdrop';
  backdrop.setAttribute('aria-hidden', 'true');
  backdrop.style.position = 'fixed';
  backdrop.style.inset = '0';
  backdrop.style.zIndex = '120';
  backdrop.style.pointerEvents = 'none';
  backdrop.style.background = 'radial-gradient(circle at center, #FFFBEB 0%, #FFF8E7 100%)';
  backdrop.style.opacity = '1';
  backdrop.style.willChange = 'opacity';

  const hasValidFromRect = Boolean(fromRect && fromRect.width > 0 && fromRect.height > 0);
  let flyLogo: HTMLImageElement | null = null;

  if (hasValidFromRect && fromRect && targetImg) {
    targetImg.style.opacity = '0';

    flyLogo = document.createElement('img');
    flyLogo.id = 'meow-splash-flip-logo';
    flyLogo.alt = '';
    flyLogo.setAttribute('aria-hidden', 'true');
    flyLogo.decoding = 'sync';
    flyLogo.src = SPLASH_STATIC_LOGO_URL;
    flyLogo.style.position = 'fixed';
    flyLogo.style.left = `${fromRect.left}px`;
    flyLogo.style.top = `${fromRect.top}px`;
    flyLogo.style.width = `${fromRect.width}px`;
    flyLogo.style.height = `${fromRect.height}px`;
    flyLogo.style.objectFit = 'contain';
    flyLogo.style.pointerEvents = 'none';
    flyLogo.style.zIndex = '121';
    flyLogo.style.margin = '0';
    flyLogo.style.transformOrigin = 'center center';
    flyLogo.style.transform = 'translate3d(0, 0, 0) scale(1, 1)';
    flyLogo.style.willChange = 'transform';
  }

  document.body.appendChild(backdrop);
  if (flyLogo) {
    document.body.appendChild(flyLogo);
  }

  let finished = false;
  let safetyTimer: ReturnType<typeof setTimeout> | null = null;
  let rafStart: number | null = null;
  let rafFinish: number | null = null;

  const removeOverlaysNow = () => {
    flyLogo?.remove();
    backdrop.remove();
    activeFlipCleanup = null;
  };

  const finalize = (immediate = false) => {
    if (finished) return;
    finished = true;
    if (safetyTimer !== null) {
      clearTimeout(safetyTimer);
      safetyTimer = null;
    }
    if (rafStart !== null && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(rafStart);
      rafStart = null;
    }

    if (immediate) {
      if (targetImg) targetImg.style.opacity = '1';
      removeOverlaysNow();
      return;
    }

    void waitForImageDecode(targetImg, 90).then(() => {
      if (targetImg) {
        targetImg.style.opacity = '1';
      }
      if (typeof requestAnimationFrame === 'function') {
        rafFinish = requestAnimationFrame(removeOverlaysNow);
      } else {
        removeOverlaysNow();
      }
    });
  };

  activeFlipCleanup = () => {
    if (staggerCleanupTimer !== null) {
      clearTimeout(staggerCleanupTimer);
      staggerCleanupTimer = null;
    }
    if (rafFinish !== null && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(rafFinish);
      rafFinish = null;
    }
    removeStaggerClasses();
    finalize(true);
  };

  const startAnimation = () => {
    if (finished) return;
    const toRect = targetImg ? targetImg.getBoundingClientRect() : null;
    const canFlip = Boolean(
      flyLogo &&
        hasValidFromRect &&
        fromRect &&
        toRect &&
        toRect.width > 0 &&
        toRect.height > 0
    );

    if (!canFlip || !flyLogo || !fromRect || !toRect) {
      if (targetImg) targetImg.style.opacity = '1';
      flyLogo?.remove();
      flyLogo = null;
      backdrop.style.transition = 'opacity 240ms ease-out';
      backdrop.style.opacity = '0';
      safetyTimer = setTimeout(finalize, 260);
      return;
    }

    const fromCenterX = fromRect.left + fromRect.width / 2;
    const fromCenterY = fromRect.top + fromRect.height / 2;
    const toCenterX = toRect.left + toRect.width / 2;
    const toCenterY = toRect.top + toRect.height / 2;
    const dx = toCenterX - fromCenterX;
    const dy = toCenterY - fromCenterY;
    const sx = toRect.width / fromRect.width;
    const sy = toRect.height / fromRect.height;

    void flyLogo.offsetWidth;
    backdrop.style.transition = 'opacity 380ms cubic-bezier(0.22, 1, 0.36, 1)';
    backdrop.style.opacity = '0';
    flyLogo.style.transition = 'transform 560ms cubic-bezier(0.22, 1, 0.36, 1)';
    flyLogo.style.transform = `translate3d(${dx}px, ${dy}px, 0) scale(${sx}, ${sy})`;

    flyLogo.addEventListener(
      'transitionend',
      (e) => {
        if (e.propertyName === 'transform') {
          finalize();
        }
      },
      { once: true }
    );
    safetyTimer = setTimeout(finalize, 640);
  };

  if (typeof requestAnimationFrame === 'function') {
    rafStart = requestAnimationFrame(startAnimation);
  } else {
    safetyTimer = setTimeout(startAnimation, 16);
  }
}
