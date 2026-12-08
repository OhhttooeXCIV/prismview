/**
 * Sankofa Digital — Blocking Busy Loader & Overlay `inert` Utilities
 * Zero-dependency helpers preventing UI deadlocks on throttled mobile tabs
 * and preventing keyboard/screen-reader leakage under fullscreen overlays.
 */

/**
 * Wait for the next paint with a safety timeout fallback so throttled
 * mobile/background tabs (where requestAnimationFrame may pause) never deadlock.
 */
export function nextPaint(timeoutMs = 60) {
  return new Promise((resolve) => {
    let settled = false;
    const done = () => {
      if (settled) return;
      settled = true;
      resolve();
    };
    const timer = setTimeout(done, timeoutMs);
    const finish = () => {
      clearTimeout(timer);
      done();
    };
    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(() => requestAnimationFrame(finish));
    } else {
      finish();
    }
  });
}

/**
 * Safely toggle `inert` on an underlying app shell element while covered by a
 * non-<dialog> fullscreen overlay (busy loader, privacy curtain, fullscreen deck).
 */
export function syncInertTarget(target, isCovered) {
  if (!target) return false;
  const next = Boolean(isCovered);
  target.inert = next;
  return next;
}

/**
 * Ref-counted blocking loader controller for data-heavy operations (sorting,
 * filtering, indexing thousands of items).
 */
export function createBlockingLoaderController({
  overlayEl,
  titleEl = null,
  subEl = null,
  inertTarget = null,
  extraCoverageCheck = null,
  paintTimeoutMs = 60,
} = {}) {
  let depth = 0;

  const syncInert = () => {
    const extra = typeof extraCoverageCheck === 'function' ? Boolean(extraCoverageCheck()) : false;
    syncInertTarget(inertTarget, depth > 0 || extra);
  };

  function show(title = 'Working…', sub = 'Please wait a moment') {
    depth += 1;
    if (titleEl && title != null) titleEl.textContent = title;
    if (subEl && sub != null) subEl.textContent = sub;
    overlayEl?.classList?.add('show');
    syncInert();
  }

  function update(title, sub) {
    if (titleEl && title != null) titleEl.textContent = title;
    if (subEl && sub != null) subEl.textContent = sub;
  }

  function hide(force = false) {
    depth = force ? 0 : Math.max(0, depth - 1);
    if (depth === 0) overlayEl?.classList?.remove('show');
    syncInert();
  }

  async function run(title, sub, fn) {
    show(title, sub);
    try {
      await nextPaint(paintTimeoutMs);
      return await fn();
    } finally {
      hide();
    }
  }

  return {
    show,
    update,
    hide,
    run,
    syncInert,
    isBusy: () => depth > 0,
  };
}
