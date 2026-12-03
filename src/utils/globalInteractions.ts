const MEOW_LOGO_SOUND_URL = '/assets/meow-logo-click.ogg';
const PAW_TRAIL_DURATION_MS = 620;
const MEOW_SOUND_COOLDOWN_MS = 650;

let logoSound: HTMLAudioElement | null = null;
let lastLogoSoundAt = -Infinity;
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
  '[role="button"]',
  '[role="link"]',
  '[role="menuitem"]',
  '[role="option"]',
  '[role="switch"]',
  '[role="tab"]',
  '[role="checkbox"]',
  '[role="radio"]',
  '[contenteditable="true"]',
  'header',
  'nav',
  'footer',
  'ul',
  'ol',
  'menu',
  'video',
  'audio',
  'img[data-chat-image-preview]',
  '[data-msg-id]',
  '.meow-bubble-out',
  '.meow-bubble-in',
  '.meow-bubble-grouped-out',
  '.meow-bubble-grouped-in',
  '.pet-card',
  '.saved-pet-card',
  '.conversation-item-card',
  '.request-item-card',
  '.meow-more-menu-container',
  '.meow-more-dropdown',
  '.drawer-item-btn',
  '.ss-panel',
  '.ss-option',
  '.ss-trigger',
  '.search-bar',
  '#chat-messages-list > div',
  '#chat-stickers-drawer',
  '#recording-ui-bar',
  '.onboarding-step-dot',
  '.trait-chip-btn',
  '.modal-trait-chip-btn',
].join(', ');

function playLogoMeow(): void {
  const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
  if (now - lastLogoSoundAt < MEOW_SOUND_COOLDOWN_MS) return;
  lastLogoSoundAt = now;

  if (!logoSound) {
    logoSound = document.createElement('audio');
    logoSound.src = MEOW_LOGO_SOUND_URL;
    logoSound.preload = 'auto';
  }
  logoSound.volume = 0.24;

  logoSound.currentTime = 0;
  void logoSound.play().catch(() => {});
}

export function setupGlobalInteractions(): void {
  if (typeof document === 'undefined' || document.documentElement.dataset.meowInteractionsReady) {
    return;
  }
  document.documentElement.dataset.meowInteractionsReady = 'true';

  document.addEventListener('click', (event) => {
    const target = getElementTarget(event.target);
    const logoEl = target?.closest('[data-meow-logo]');
    if (logoEl) {
      playLogoMeow();
      return;
    }

    if (event.defaultPrevented) return;
    if (typeof window !== 'undefined' && window.getSelection?.()?.toString().trim()) {
      return;
    }

    const hasPointerCoords =
      typeof event.clientX === 'number' &&
      typeof event.clientY === 'number' &&
      (event.clientX !== 0 || event.clientY !== 0);
    if (!hasPointerCoords) return;

    if (target?.closest(NON_EMPTY_INTERACTIVE_SELECTOR)) {
      return;
    }

    showPawTrail(event.clientX, event.clientY);
  });
}
