const MEOW_LOGO_SOUND_URL = '/assets/meow-logo-click.ogg';
const PAW_TRAIL_DURATION_MS = 820;
const MEOW_SOUND_COOLDOWN_MS = 650;

let logoSound: HTMLAudioElement | null = null;
let lastLogoSoundAt = 0;
let lastPawAt = 0;
let pendingPointer: {
  pointerId: number;
  x: number;
  y: number;
  startedAt: number;
} | null = null;

function getElementTarget(target: EventTarget | null): Element | null {
  return target instanceof Element ? target : null;
}

function isPawExcludedTarget(target: Element): boolean {
  return Boolean(
    target.closest(
      '#active-chat-room, #chat-list-view-root, [data-no-paw], button, a, input, textarea, select, img, video, canvas, [role="button"], [contenteditable="true"], .meow-card, .brand-card, [class*="card"], .modal, [role="dialog"], [data-no-ptr]'
    )
  );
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
  const now = performance.now();
  if (now - lastPawAt < 150) return;
  lastPawAt = now;

  const trail = document.createElement('div');
  trail.className = 'meow-paw-trail';
  trail.setAttribute('aria-hidden', 'true');
  trail.style.left = `${x}px`;
  trail.style.top = `${y}px`;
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

function playLogoMeow(): void {
  const now = performance.now();
  if (now - lastLogoSoundAt < MEOW_SOUND_COOLDOWN_MS) return;
  lastLogoSoundAt = now;

  if (!logoSound) {
    logoSound = document.createElement('audio');
    logoSound.src = MEOW_LOGO_SOUND_URL;
    logoSound.preload = 'auto';
    logoSound.volume = 0.55;
  }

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
    if (target?.closest('[data-meow-logo]')) {
      playLogoMeow();
    }
  });

  document.addEventListener(
    'pointerdown',
    (event) => {
      const target = getElementTarget(event.target);
      if (!target || isPawExcludedTarget(target)) {
        pendingPointer = null;
        return;
      }
      pendingPointer = {
        pointerId: event.pointerId,
        x: event.clientX,
        y: event.clientY,
        startedAt: performance.now(),
      };
    },
    { passive: true }
  );

  document.addEventListener(
    'pointerup',
    (event) => {
      const pointer = pendingPointer;
      pendingPointer = null;
      if (!pointer || pointer.pointerId !== event.pointerId) return;
      const distance = Math.hypot(event.clientX - pointer.x, event.clientY - pointer.y);
      const duration = performance.now() - pointer.startedAt;
      const target = getElementTarget(event.target);
      if (
        distance <= 10 &&
        duration <= 450 &&
        target &&
        !isPawExcludedTarget(target)
      ) {
        showPawTrail(event.clientX, event.clientY);
      }
    },
    { passive: true }
  );

  document.addEventListener(
    'pointercancel',
    () => {
      pendingPointer = null;
    },
    { passive: true }
  );
}
