/**
 * Unified, low-end-safe motion system for Meow Android.
 * Strictly GPU-composited (transform / opacity) with automatic `lite` tier
 * detection and `prefers-reduced-motion` fallback.
 */

export type MotionTier = 'full' | 'lite' | 'reduced';

export function detectMotionTier(): MotionTier {
  if (typeof window === 'undefined') return 'lite';
  try {
    if (
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches
    ) {
      return 'reduced';
    }
  } catch {
    // Ignore matchMedia errors
  }

  const nav = typeof navigator !== 'undefined'
    ? (navigator as Navigator & { deviceMemory?: number })
    : undefined;
  const mem = typeof nav?.deviceMemory === 'number' ? nav.deviceMemory : undefined;
  const cores = typeof nav?.hardwareConcurrency === 'number' ? nav.hardwareConcurrency : undefined;

  if ((mem !== undefined && mem <= 3) || (cores !== undefined && cores <= 4)) {
    return 'lite';
  }
  return 'full';
}

export function initMotionTier(): MotionTier {
  const tier = detectMotionTier();
  if (typeof document !== 'undefined' && document.documentElement) {
    document.documentElement.setAttribute('data-motion-tier', tier);
  }
  return tier;
}

export function getActiveMotionTier(): MotionTier {
  if (typeof document !== 'undefined' && document.documentElement) {
    const attr = document.documentElement.getAttribute('data-motion-tier');
    if (attr === 'full' || attr === 'lite' || attr === 'reduced') return attr;
  }
  return detectMotionTier();
}

/** 1. Toggle Squash — tactile press response on toggle buttons & pills */
export function triggerToggleSquash(el: HTMLElement | null): void {
  if (!el || getActiveMotionTier() === 'reduced') return;
  el.classList.remove('meow-toggle-squash-active');
  void el.offsetWidth;
  el.classList.add('meow-toggle-squash-active');
  window.setTimeout(() => el.classList.remove('meow-toggle-squash-active'), 190);
}

/** 2. Hold to confirm — fills a progress bar over holdMs before executing action */
export function attachHoldToConfirm(
  el: HTMLElement | null,
  onConfirm: () => void,
  opts?: { holdMs?: number; onFallbackTap?: () => void }
): () => void {
  if (!el) return () => {};
  const holdMs = opts?.holdMs ?? 650;
  let timer: number | null = null;
  let completed = false;
  let startedAt = 0;

  // Ensure inner progress bar element exists for GPU scaleX fill
  let progressBar = el.querySelector<HTMLElement>('.meow-hold-progress');
  if (!progressBar) {
    progressBar = document.createElement('span');
    progressBar.className = 'meow-hold-progress';
    progressBar.setAttribute('aria-hidden', 'true');
    el.classList.add('meow-hold-confirm');
    el.appendChild(progressBar);
  }

  const cancel = () => {
    if (timer !== null) {
      window.clearTimeout(timer);
      timer = null;
    }
    el.classList.remove('is-holding');
    progressBar!.style.transitionDuration = '120ms';
    progressBar!.style.transform = 'scaleX(0)';
  };

  const onDown = (e: PointerEvent) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    if (getActiveMotionTier() === 'reduced') {
      return; // Fallback to regular click confirm
    }
    completed = false;
    startedAt = Date.now();
    el.classList.add('is-holding');
    progressBar!.style.transitionDuration = `${holdMs}ms`;
    progressBar!.style.transform = 'scaleX(1)';
    timer = window.setTimeout(() => {
      timer = null;
      completed = true;
      el.classList.remove('is-holding');
      progressBar!.style.transform = 'scaleX(0)';
      onConfirm();
    }, holdMs);
  };

  const onUp = () => {
    const heldMs = Date.now() - startedAt;
    if (!completed) {
      cancel();
      if (heldMs < holdMs && opts?.onFallbackTap) {
        opts.onFallbackTap();
      }
    }
  };

  const onClick = (e: MouseEvent) => {
    if (completed) {
      e.preventDefault();
      e.stopPropagation();
      completed = false;
      return;
    }
    if (getActiveMotionTier() === 'reduced' && opts?.onFallbackTap) {
      opts.onFallbackTap();
    }
  };

  el.addEventListener('pointerdown', onDown);
  el.addEventListener('pointerup', onUp);
  el.addEventListener('pointerleave', cancel);
  el.addEventListener('pointercancel', cancel);
  el.addEventListener('click', onClick);

  return () => {
    cancel();
    el.removeEventListener('pointerdown', onDown);
    el.removeEventListener('pointerup', onUp);
    el.removeEventListener('pointerleave', cancel);
    el.removeEventListener('pointercancel', cancel);
    el.removeEventListener('click', onClick);
  };
}

/** 3. Magnetic button — desktop fine-pointer only; no-op on touch/lite/reduced */
export function attachMagneticButton(el: HTMLElement | null, maxOffsetPx = 4): () => void {
  if (!el) return () => {};
  const canUseMagnetic =
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(pointer: fine) and (hover: hover)').matches &&
    getActiveMotionTier() === 'full';

  if (!canUseMagnetic) return () => {};

  const onMove = (e: PointerEvent) => {
    if (e.pointerType !== 'mouse') return;
    const rect = el.getBoundingClientRect();
    const dx = e.clientX - (rect.left + rect.width / 2);
    const dy = e.clientY - (rect.top + rect.height / 2);
    const dist = Math.hypot(dx, dy);
    const radius = Math.max(rect.width, rect.height) * 1.1;
    if (dist > radius) {
      el.style.transform = '';
      return;
    }
    const tx = Math.max(-maxOffsetPx, Math.min(maxOffsetPx, (dx / radius) * maxOffsetPx));
    const ty = Math.max(-maxOffsetPx, Math.min(maxOffsetPx, (dy / radius) * maxOffsetPx));
    el.style.transform = `translate3d(${tx.toFixed(1)}px, ${ty.toFixed(1)}px, 0)`;
  };

  const onLeave = () => {
    el.style.transform = '';
  };

  el.addEventListener('pointermove', onMove);
  el.addEventListener('pointerleave', onLeave);

  return () => {
    el.style.transform = '';
    el.removeEventListener('pointermove', onMove);
    el.removeEventListener('pointerleave', onLeave);
  };
}

/** 4. Tap Pill glide — GPU translate3d pill indicator between sibling tabs */
export function updateSlidingPillTransform(
  container: HTMLElement | null,
  activeBtn: HTMLElement | null
): void {
  if (!container || !activeBtn) return;
  let pill = container.querySelector<HTMLElement>(':scope > .meow-glide-pill');
  if (!pill) {
    pill = document.createElement('span');
    pill.className = 'meow-glide-pill';
    pill.setAttribute('aria-hidden', 'true');
    container.prepend(pill);
  }
  const cRect = container.getBoundingClientRect();
  const bRect = activeBtn.getBoundingClientRect();
  if (!bRect.width) return;
  const offsetX = bRect.left - cRect.left + container.scrollLeft;
  pill.style.width = `${Math.round(bRect.width)}px`;
  pill.style.transform = `translate3d(${Math.round(offsetX)}px, 0, 0)`;
}

/** 7. Origin-aware menu — compute transform-origin from anchor point */
export function applyMenuTransformOrigin(
  menuEl: HTMLElement | null,
  anchorX: number,
  anchorY: number
): void {
  if (!menuEl) return;
  const rect = menuEl.getBoundingClientRect();
  const ox = Math.max(0, Math.min(rect.width || 160, anchorX - rect.left));
  const oy = Math.max(0, Math.min(rect.height || 56, anchorY - rect.top));
  menuEl.style.transformOrigin = `${Math.round(ox)}px ${Math.round(oy)}px`;
}

/** 10. Liquid heart — single-shot heart pop on 🧡 reaction tap */
export function triggerLiquidHeart(el: HTMLElement | null): void {
  if (!el) return;
  const tier = getActiveMotionTier();
  if (tier === 'reduced') return;
  el.classList.remove('meow-liquid-heart-pop');
  void el.offsetWidth;
  el.classList.add('meow-liquid-heart-pop');

  if (tier === 'full') {
    const burst = document.createElement('span');
    burst.className = 'meow-liquid-heart-burst';
    burst.setAttribute('aria-hidden', 'true');
    burst.innerHTML = '<i></i><i></i><i></i><i></i>';
    el.appendChild(burst);
    window.setTimeout(() => burst.remove(), 420);
  }
  window.setTimeout(() => el.classList.remove('meow-liquid-heart-pop'), 380);
}
