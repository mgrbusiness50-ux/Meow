import { Capacitor } from '@capacitor/core';
import { Haptics, ImpactStyle } from '@capacitor/haptics';

const MEOW_LOGO_SOUND_URL = '/assets/meow-logo-click.ogg';
const MEOW_LOGO_SOUND_VOLUME = 0.58;
const PAW_TRAIL_DURATION_MS = 620;
const MEOW_SOUND_COOLDOWN_MS = 650;
const MEOW_LOGO_VIBRATE_MS = 35;

let logoSound: HTMLAudioElement | null = null;
let audioCtx: AudioContext | null = null;
let decodedLogoBuffer: AudioBuffer | null = null;
let audioDecodeStarted = false;
let lastLogoSoundAt = -Infinity;
let lastLogoHapticAt = -Infinity;
let lastPawAt = -Infinity;

function getElementTarget(target: EventTarget | null): Element | null {
  return target instanceof Element ? target : null;
}

function createPawSvg(): string {
  return `
    <svg viewBox="0 0 32 30" aria-hidden="true" focusable="false">
      <ellipse cx="16" cy="20" rx="8" ry="6.5" />
      <ellipse cx="6.5" cy="10" rx="3" ry="4" transform="rotate(-24 6.5 10)" />
      <ellipse cx="13" cy="5.5" rx="3" ry="4" transform="rotate(-8 13 5.5)" />
      <ellipse cx="20" cy="5.5" rx="3" ry="4" transform="rotate(8 20 5.5)" />
      <ellipse cx="25.5" cy="10" rx="3" ry="4" transform="rotate(24 25.5 10)" />
    </svg>
  `;
}

function showPawTrail(x: number, y: number): void {
  const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
  if (now - lastPawAt < 180) return;
  lastPawAt = now;

  const trail = document.createElement('div');
  trail.className = 'meow-paw-trail';
  trail.setAttribute('aria-hidden', 'true');
  trail.style.left = `${Math.round(x)}px`;
  trail.style.top = `${Math.round(y)}px`;
  trail.innerHTML = [0, 1, 2]
    .map(
      (index) =>
        `<span class="meow-paw-step meow-paw-step-${index + 1}">${createPawSvg()}</span>`
    )
    .join('');
  document.body.appendChild(trail);

  window.setTimeout(() => {
    trail.remove();
  }, PAW_TRAIL_DURATION_MS);
}

const NON_EMPTY_INTERACTIVE_SELECTOR = [
  'button',
  'a',
  'input',
  'textarea',
  'select',
  'option',
  'label',
  'form',
  '[role="button"]',
  '[role="link"]',
  '[role="menuitem"]',
  '[role="option"]',
  '[role="switch"]',
  '[role="tab"]',
  '[role="checkbox"]',
  '[role="radio"]',
  '[contenteditable="true"]',
  'nav',
  'footer',
  'ul',
  'ol',
  'menu',
  'img',
  'picture',
  'video',
  'audio',
  'svg',
  'path',
  'canvas',
  'i',
  'p',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'span',
  'strong',
  'em',
  'b',
  'small',
  'li',
  'td',
  'th',
  'dt',
  'dd',
  'blockquote',
  'code',
  'pre',
  'figcaption',
  '#pet-gallery-viewport',
  '.member-gallery-viewport',
  '.meow-bubble-out',
  '.meow-bubble-in',
  '.meow-bubble-grouped-out',
  '.meow-bubble-grouped-in',
  '#chat-pinned-privacy-notice > span',
  '#chat-unread-divider > span',
  '[data-msg-id] > span',
  '.chat-msg-menu-trigger',
  '.chat-reaction-chip',
  '#chat-reaction-bar',
  '#chat-header-selection-bar',
  '#chat-emoji-picker-backdrop',
  '#chat-msg-context-menu',
  '#chat-msg-context-backdrop',
  '#chat-composer-bar',
  '.chat-msg-actions',
  '.pet-card',
  '.saved-pet-card',
  '.conversation-item-card',
  '.request-item-card',
  '.shadow-card',
  '[class*="bg-white"]',
  '[data-purpose="empty-messages-state"]',
  '.meow-more-menu-container',
  '.meow-more-dropdown',
  '.drawer-item-btn',
  '.ss-panel',
  '.ss-option',
  '.ss-trigger',
  '.search-bar',
  '#chat-stickers-drawer',
  '#recording-ui-bar',
  '.onboarding-step-dot',
  '.trait-chip-btn',
  '.modal-trait-chip-btn',
  '.cursor-pointer',
  '[data-pet-id]',
  '[data-open-pet-id]',
  '[data-open-member-detail-id]',
  '[data-meow-no-paw]',
].join(', ');

function hasDirectVisibleText(el: Element): boolean {
  for (let i = 0; i < el.childNodes.length; i += 1) {
    const node = el.childNodes[i];
    if (node.nodeType === 3 && Boolean(node.textContent?.trim())) {
      return true;
    }
  }
  return false;
}

function isPointerInteractiveElement(el: Element): boolean {
  if (typeof window === 'undefined' || typeof window.getComputedStyle !== 'function') {
    return false;
  }
  try {
    return window.getComputedStyle(el).cursor === 'pointer';
  } catch {
    return false;
  }
}

const NON_TEXT_INPUT_TYPES = new Set([
  'button',
  'submit',
  'reset',
  'checkbox',
  'radio',
  'file',
  'range',
  'color',
  'image',
  'hidden',
]);

function isEditableControlTarget(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  if (target instanceof HTMLInputElement) {
    const inputType = (target.type || 'text').toLowerCase();
    return !target.readOnly && !target.disabled && !NON_TEXT_INPUT_TYPES.has(inputType);
  }
  if (target instanceof HTMLTextAreaElement) {
    return !target.readOnly && !target.disabled;
  }
  return Boolean(target.closest('[contenteditable="true"]'));
}

function getSelectionNodeElement(node: Node | null): Element | null {
  if (!node) return null;
  if (node instanceof Element) return node;
  return node.parentElement;
}

function vibrateWithWebApi(): void {
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      navigator.vibrate(MEOW_LOGO_VIBRATE_MS);
    }
  } catch {
    // Ignore vibration errors on unsupported WebViews or strict browsers
  }
}

function triggerLogoHaptic(now: number): void {
  if (now - lastLogoHapticAt < MEOW_SOUND_COOLDOWN_MS) return;
  lastLogoHapticAt = now;

  try {
    if (Capacitor.isNativePlatform()) {
      void Promise.resolve(Haptics.impact({ style: ImpactStyle.Medium })).catch(() => {
        vibrateWithWebApi();
      });
      return;
    }
  } catch {
    // Fall back to standard Web Vibration API
  }

  vibrateWithWebApi();
}

function ensureHtmlAudio(): HTMLAudioElement {
  if (!logoSound) {
    logoSound = document.createElement('audio');
    logoSound.src = MEOW_LOGO_SOUND_URL;
    logoSound.preload = 'auto';
    logoSound.volume = MEOW_LOGO_SOUND_VOLUME;
    try {
      if (typeof logoSound.load === 'function') {
        logoSound.load();
      }
    } catch {
      // Ignore preload errors in restricted environments
    }
  }
  logoSound.volume = MEOW_LOGO_SOUND_VOLUME;
  return logoSound;
}

function getOrCreateAudioContext(): AudioContext | null {
  if (audioCtx) return audioCtx;
  const win = typeof window !== 'undefined' ? window : undefined;
  const glob = typeof globalThis !== 'undefined' ? globalThis : undefined;
  const AudioCtxCtor =
    win?.AudioContext ||
    glob?.AudioContext ||
    (win as unknown as { webkitAudioContext?: typeof AudioContext } | undefined)?.webkitAudioContext;
  if (typeof AudioCtxCtor !== 'function') return null;
  try {
    audioCtx = new AudioCtxCtor();
    return audioCtx;
  } catch {
    return null;
  }
}

function preloadWebAudioBuffer(): void {
  if (audioDecodeStarted) return;
  const ctx = getOrCreateAudioContext();
  if (!ctx || typeof fetch !== 'function') return;
  audioDecodeStarted = true;

  void fetch(MEOW_LOGO_SOUND_URL)
    .then((res) => (res.ok ? res.arrayBuffer() : Promise.reject(new Error('audio fetch failed'))))
    .then((arr) => ctx.decodeAudioData(arr))
    .then((buffer) => {
      decodedLogoBuffer = buffer;
    })
    .catch(() => {
      // Fall back silently to preloaded HTMLAudioElement
    });
}

function unlockAudioContext(): void {
  const ctx = audioCtx ?? getOrCreateAudioContext();
  if (!ctx || ctx.state !== 'suspended') return;
  try {
    void ctx.resume().catch(() => {});
  } catch {
    // Ignore unlock failures
  }
}

function preloadLogoAudio(): void {
  ensureHtmlAudio();
  preloadWebAudioBuffer();
}

function playLogoMeow(): void {
  const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
  if (now - lastLogoSoundAt < MEOW_SOUND_COOLDOWN_MS) return;
  lastLogoSoundAt = now;

  triggerLogoHaptic(now);

  const ctx = audioCtx;
  if (ctx && decodedLogoBuffer) {
    if (ctx.state === 'suspended') {
      void ctx.resume().catch(() => {});
    }
    if (ctx.state === 'running') {
      try {
        const source = ctx.createBufferSource();
        source.buffer = decodedLogoBuffer;
        const gainNode = ctx.createGain();
        gainNode.gain.value = MEOW_LOGO_SOUND_VOLUME;
        source.connect(gainNode);
        gainNode.connect(ctx.destination);
        source.start(0);
        return;
      } catch {
        // Fall through to preloaded HTMLAudioElement
      }
    }
  }

  const audioEl = ensureHtmlAudio();
  try {
    if (audioEl.readyState > 0) {
      audioEl.currentTime = 0;
    }
  } catch {
    // Ignore currentTime seek errors before audio metadata is ready
  }
  try {
    void Promise.resolve(audioEl.play()).catch(() => {});
  } catch {
    // Ignore synchronous playback failures in restricted environments
  }
}

const INTERACTIONS_ABORT_KEY = '__meowInteractionsAbortController';

export function resetGlobalInteractionsForTests(): void {
  if (typeof globalThis !== 'undefined') {
    const prev = (globalThis as Record<string, unknown>)[INTERACTIONS_ABORT_KEY] as
      | AbortController
      | undefined;
    prev?.abort();
    delete (globalThis as Record<string, unknown>)[INTERACTIONS_ABORT_KEY];
  }
  if (typeof document !== 'undefined') {
    delete document.documentElement.dataset.meowInteractionsReady;
  }
  logoSound = null;
  audioCtx = null;
  decodedLogoBuffer = null;
  audioDecodeStarted = false;
  lastLogoSoundAt = -Infinity;
  lastLogoHapticAt = -Infinity;
  lastPawAt = -Infinity;
}

export function setupGlobalInteractions(): void {
  if (typeof document === 'undefined' || document.documentElement.dataset.meowInteractionsReady) {
    return;
  }
  document.documentElement.dataset.meowInteractionsReady = 'true';

  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  if (controller && typeof globalThis !== 'undefined') {
    const prev = (globalThis as Record<string, unknown>)[INTERACTIONS_ABORT_KEY] as
      | AbortController
      | undefined;
    prev?.abort();
    (globalThis as Record<string, unknown>)[INTERACTIONS_ABORT_KEY] = controller;
  }
  const signalOpt = controller ? { signal: controller.signal } : undefined;

  preloadLogoAudio();

  document.addEventListener('pointerdown', unlockAudioContext, {
    passive: true,
    ...(signalOpt ?? {}),
  });

  document.addEventListener(
    'error',
    (event) => {
      const target = event.target;
      if (!(target instanceof HTMLImageElement)) return;
      const fallback = target.dataset.fallbackSrc;
      if (!fallback) return;
      delete target.dataset.fallbackSrc;
      if (
        fallback.startsWith('data:image/') ||
        fallback.startsWith('/') ||
        fallback.startsWith('https://')
      ) {
        target.src = fallback;
      }
    },
    {
      capture: true,
      ...(signalOpt ?? {}),
    }
  );

  document.addEventListener('selectstart', (event) => {
    if (isEditableControlTarget(event.target)) return;
    event.preventDefault();
  }, signalOpt);

  document.addEventListener('contextmenu', (event) => {
    if (isEditableControlTarget(event.target)) return;
    event.preventDefault();
  }, signalOpt);

  document.addEventListener('copy', (event) => {
    if (
      isEditableControlTarget(event.target) ||
      isEditableControlTarget(document.activeElement)
    ) {
      return;
    }
    event.preventDefault();
  }, signalOpt);

  document.addEventListener('cut', (event) => {
    if (
      isEditableControlTarget(event.target) ||
      isEditableControlTarget(document.activeElement)
    ) {
      return;
    }
    event.preventDefault();
  }, signalOpt);

  document.addEventListener('dragstart', (event) => {
    if (isEditableControlTarget(event.target)) return;
    event.preventDefault();
  }, signalOpt);

  document.addEventListener('selectionchange', () => {
    if (typeof window === 'undefined' || typeof window.getSelection !== 'function') return;
    if (isEditableControlTarget(document.activeElement)) return;
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed || sel.rangeCount === 0) return;
    const anchorEl = getSelectionNodeElement(sel.anchorNode);
    const focusEl = getSelectionNodeElement(sel.focusNode);
    if (isEditableControlTarget(anchorEl) || isEditableControlTarget(focusEl)) {
      return;
    }
    try {
      sel.removeAllRanges();
    } catch {
      // Ignore selection clear failures
    }
  }, signalOpt);

  document.addEventListener('click', (event) => {
    const target = getElementTarget(event.target);
    const logoEl = target?.closest('[data-meow-logo]');
    if (logoEl) {
      playLogoMeow();
      return;
    }

    if (event.defaultPrevented) return;
    if (
      typeof window !== 'undefined' &&
      !isEditableControlTarget(target) &&
      window.getSelection?.()?.toString().trim()
    ) {
      return;
    }

    const hasPointerCoords =
      typeof event.clientX === 'number' &&
      typeof event.clientY === 'number' &&
      (event.clientX !== 0 || event.clientY !== 0);
    if (!hasPointerCoords || !target) return;

    if (
      target.closest(NON_EMPTY_INTERACTIVE_SELECTOR) ||
      hasDirectVisibleText(target) ||
      isPointerInteractiveElement(target)
    ) {
      return;
    }

    showPawTrail(event.clientX, event.clientY);
  }, signalOpt);
}
