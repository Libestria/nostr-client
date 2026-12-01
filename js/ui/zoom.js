// Zoom d'une image dans la visionneuse : pincement à deux doigts, double appui (ou double clic), glissement de l'image zoomée,
// molette. Le bouton de fermeture reste fixe : seule l'image est transformée.
const MIN = 1, MAX = 6, DOUBLE = 2.5;
const TAP_MS = 300, TAP_PX = 30, MOVE_PX = 8;

export function enableZoom(stage, media) {
  let s = 1, tx = 0, ty = 0;
  const ptrs = new Map();                 // pointerId -> { x, y }
  let pinch = null, pan = null, lastTap = null, busyUntil = 0;
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;

  const center = () => { const r = stage.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; };
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  const limit = () => ({
    x: Math.max(0, (media.offsetWidth * s - stage.clientWidth) / 2),
    y: Math.max(0, (media.offsetHeight * s - stage.clientHeight) / 2),
  });
  function apply(animate = false) {
    const m = limit();
    tx = clamp(tx, -m.x, m.x); ty = clamp(ty, -m.y, m.y);
    media.classList.toggle('mv-anim', animate && !reduce);
    media.style.transform = s === 1 && tx === 0 && ty === 0 ? '' : `translate(${tx}px, ${ty}px) scale(${s})`;
    stage.classList.toggle('mv-zoomed', s > 1.001);
  }
  // Zoom à l'échelle s2 en gardant sous le point `a` (écran) le même point de l'image
  function zoomAt(a, s2, animate = false) {
    const c = center();
    const vx = (a.x - c.x - tx) / s, vy = (a.y - c.y - ty) / s;
    s = clamp(s2, MIN, MAX);
    tx = a.x - c.x - s * vx; ty = a.y - c.y - s * vy;
    if (s === 1) { tx = 0; ty = 0; }
    apply(animate);
  }
  const reset = (animate = false) => { s = 1; tx = 0; ty = 0; apply(animate); };
  const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  const mid = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });

  media.addEventListener('pointerdown', (e) => {
    try { media.setPointerCapture(e.pointerId); } catch { /* pointeur synthétique */ }
    ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY, x0: e.clientX, y0: e.clientY, t0: performance.now() });
    media.classList.remove('mv-anim');
    if (ptrs.size === 2) {
      const [p, q] = [...ptrs.values()];
      const c = center(), m = mid(p, q);
      pinch = { d0: dist(p, q), s0: s, vx: (m.x - c.x - tx) / s, vy: (m.y - c.y - ty) / s };
      pan = null;
    } else if (ptrs.size === 1) {
      pan = { x: e.clientX, y: e.clientY, tx, ty };
    }
  });
  media.addEventListener('pointermove', (e) => {
    const p = ptrs.get(e.pointerId);
    if (!p) return;
    p.x = e.clientX; p.y = e.clientY;
    if (pinch && ptrs.size >= 2) {
      const [a, b] = [...ptrs.values()];
      const c = center(), m = mid(a, b);
      s = clamp(pinch.s0 * dist(a, b) / pinch.d0, MIN, MAX);
      tx = m.x - c.x - s * pinch.vx; ty = m.y - c.y - s * pinch.vy;
      if (s === 1) { tx = 0; ty = 0; }
      apply();
      busyUntil = performance.now() + 400;
    } else if (pan && s > 1.001) {
      tx = pan.tx + (e.clientX - pan.x); ty = pan.ty + (e.clientY - pan.y);
      apply();
      if (Math.hypot(e.clientX - p.x0, e.clientY - p.y0) > MOVE_PX) busyUntil = performance.now() + 400;
    }
  });
  const end = (e) => {
    const p = ptrs.get(e.pointerId);
    if (!p) return;
    ptrs.delete(e.pointerId);
    const now = performance.now();
    const tap = e.type === 'pointerup' && !pinch && Math.hypot(p.x - p.x0, p.y - p.y0) < MOVE_PX && now - p.t0 < TAP_MS;
    if (pinch && ptrs.size < 2) pinch = null;
    if (ptrs.size === 1) { const [q] = [...ptrs.values()]; pan = { x: q.x, y: q.y, tx, ty }; } else if (ptrs.size === 0) pan = null;
    if (tap) {
      if (lastTap && now - lastTap.t < TAP_MS && Math.hypot(p.x - lastTap.x, p.y - lastTap.y) < TAP_PX) {
        lastTap = null; busyUntil = now + 400;
        if (s > 1.001) reset(true); else zoomAt({ x: p.x, y: p.y }, DOUBLE, true);
      } else lastTap = { t: now, x: p.x, y: p.y };
    }
  };
  media.addEventListener('pointerup', end);
  media.addEventListener('pointercancel', end);
  media.addEventListener('dblclick', (e) => e.preventDefault());
  stage.addEventListener('wheel', (e) => {
    e.preventDefault();
    zoomAt({ x: e.clientX, y: e.clientY }, s * Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.002)));
  }, { passive: false });
  addEventListener('resize', () => apply());

  return {
    reset,
    in: () => zoomAt(center(), s * 1.5, true),
    out: () => zoomAt(center(), s / 1.5, true),
    busy: () => performance.now() < busyUntil,   // un geste vient de se terminer : ne pas le prendre pour un appui sur le fond
  };
}
