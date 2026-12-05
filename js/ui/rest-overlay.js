function placeRestToast(el, left, top) {
  const w = el.offsetWidth || 280;
  const h = el.offsetHeight || 148;
  const maxL = Math.max(8, window.innerWidth - w - 8);
  const maxT = Math.max(8, window.innerHeight - h - 8);
  const l = Math.round(Math.min(Math.max(8, left), maxL));
  const t = Math.round(Math.min(Math.max(8, top), maxT));
  el.style.left = l + 'px';
  el.style.top = t + 'px';
  el.style.bottom = 'auto';
  el.style.right = 'auto';
  el.style.transform = 'none';
  el.classList.add('is-placed');
  return { left: l, top: t };
}

/** Turn the centered card into a pixel position so later drags are not fighting a transform. */
export function pinRestToast(el) {
  if (!el || el.classList.contains('is-placed')) return null;
  const rect = el.getBoundingClientRect();
  if (!rect.width || !rect.height) return null;
  return placeRestToast(el, rect.left, rect.top);
}

/** Drag the rest card with mouse, touch or pen. It is not locked to a corner. */
export function bindRestToastDrag(el) {
  if (!el || el.dataset.dragBound) return;
  el.dataset.dragBound = '1';
  let drag = null;

  el.addEventListener('pointerdown', (e) => {
    if (e.button != null && e.button !== 0) return;
    if (e.target.closest('button, a, input, select, textarea')) return;
    const rect = el.getBoundingClientRect();
    drag = {
      id: e.pointerId,
      dx: e.clientX - rect.left,
      dy: e.clientY - rect.top
    };
    el.classList.add('dragging');
    try { el.setPointerCapture(e.pointerId); } catch { /* ignore */ }
  });

  el.addEventListener('pointermove', (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    if (e.cancelable) e.preventDefault();
    placeRestToast(el, e.clientX - drag.dx, e.clientY - drag.dy);
  }, { passive: false });

  const end = (e) => {
    if (!drag || (e && e.pointerId != null && e.pointerId !== drag.id)) return;
    drag = null;
    el.classList.remove('dragging');
  };
  el.addEventListener('pointerup', end);
  el.addEventListener('pointercancel', end);

  window.addEventListener('resize', () => {
    if (!el.classList.contains('is-placed') || el.hidden) return;
    const rect = el.getBoundingClientRect();
    placeRestToast(el, rect.left, rect.top);
  });
}
