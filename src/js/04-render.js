/* =========================================================================
   04 · render — camera, canvas scene, overlays, rulers, minimap, export
   ========================================================================= */

const View = {
  canvas: null, ctx: null, dpr: 1, w: 0, h: 0,
  cam: { x: 0, y: 0, scale: 24 },
  palette: null,
  dirty: true,
  hoverId: null,
  hoverPoint: null,
  hoverHandle: null,
  guides: [],
  marquee: null,
  draft: null,
  routeDraft: null,
  pointer: { x: 0, y: 0, wx: 0, wy: 0, inside: false },
  time: 0,
  lowPower: false,
  frameAvg: 16,
  peers: [],
  review: null,
  commentsVisible: true,
  showGrid: true,
  selAnimAt: 0,
  exportMode: false,
  _lastFrame: 0,
  _raf: 0,
  _idle: true
};

const RULER = 20;

function roundRect(ctx, x, y, w, h, r) {
  const rr = Math.min(r, Math.abs(w) / 2, Math.abs(h) / 2);
  ctx.beginPath();
  if (ctx.roundRect) ctx.roundRect(x, y, w, h, Math.max(0, rr));
  else {
    ctx.moveTo(x + rr, y);
    ctx.arcTo(x + w, y, x + w, y + h, rr);
    ctx.arcTo(x + w, y + h, x, y + h, rr);
    ctx.arcTo(x, y + h, x, y, rr);
    ctx.arcTo(x, y, x + w, y, rr);
    ctx.closePath();
  }
}

function readTheme() {
  const dark = document.body.dataset.theme !== 'light';
  const css = getComputedStyle(document.documentElement);
  const accent = getComputedStyle(document.body).getPropertyValue('--accent').trim() || '#0a84ff';
  return {
    dark, accent,
    bg: dark ? '#0a0a0d' : '#eef0f5',
    bgEdge: dark ? '#07070a' : '#e6e8ef',
    panel: dark ? '#111114' : '#ffffff',
    panel2: dark ? '#17171b' : '#f4f4f7',
    text: dark ? '#f2f2f5' : '#15151a',
    text2: dark ? '#a2a2ac' : '#5b5b66',
    text3: dark ? '#6d6d78' : '#8a8a95',
    gridDot: dark ? 'rgba(255,255,255,.10)' : 'rgba(22,32,52,.17)',
    gridLine: dark ? 'rgba(255,255,255,.045)' : 'rgba(22,32,52,.065)',
    axis: dark ? 'rgba(90,200,250,.20)' : 'rgba(0,80,130,.18)',
    bound: dark ? 'rgba(255,255,255,.10)' : 'rgba(22,32,52,.18)',
    separator: dark ? 'rgba(255,255,255,.07)' : 'rgba(0,0,0,.08)',
    accentSoft: dark ? 'rgba(10,132,255,.16)' : 'rgba(0,122,255,.10)',
    guide: dark ? '#ff375f' : '#e3003f',
    shadow: dark ? 'rgba(0,0,0,.55)' : 'rgba(20,30,50,.18)',
    hairline: dark ? 'rgba(255,255,255,.16)' : 'rgba(255,255,255,.9)',
    regionAlpha: dark ? .075 : .075
  };
}

View.refreshTheme = () => {
  View.palette = readTheme();
  View.dirty = true;
};

/* ---------------- camera ---------------- */
const camToScreen = (cam, x, y) => ({ x: (x - cam.x) * cam.scale, y: (y - cam.y) * cam.scale });
const camToWorld = (cam, x, y) => ({ x: x / cam.scale + cam.x, y: y / cam.scale + cam.y });

View.visibleWorld = () => {
  const { cam, w, h } = View;
  return { x: cam.x, y: cam.y, w: w / cam.scale, h: h / cam.scale };
};

View.zoomAt = (screenX, screenY, factor, { animate = false } = {}) => {
  const cam = View.cam;
  const wx = screenX / cam.scale + cam.x;
  const wy = screenY / cam.scale + cam.y;
  const next = clamp(cam.scale * factor, 0.9, 220);
  if (Math.abs(next - cam.scale) < 1e-4) return;
  const nx = wx - screenX / next;
  const ny = wy - screenY / next;
  if (animate && motionOK()) {
    gsap.to(cam, { x: nx, y: ny, scale: next, duration: .28, ease: 'power3.out', overwrite: true, onUpdate: View.request });
  } else {
    cam.x = nx; cam.y = ny; cam.scale = next;
    View.request();
  }
};

View.setZoom = (scale, { animate = true, anchor = null } = {}) => {
  const a = anchor || { x: (View.w - RULER) / 2, y: (View.h - RULER) / 2 };
  const wx = a.x / View.cam.scale + View.cam.x;
  const wy = a.y / View.cam.scale + View.cam.y;
  const next = clamp(scale, 0.9, 220);
  const nx = wx - a.x / next;
  const ny = wy - a.y / next;
  if (animate && motionOK()) {
    gsap.to(View.cam, { x: nx, y: ny, scale: next, duration: .42, ease: 'power3.out', overwrite: true, onUpdate: View.request });
  } else {
    View.cam.x = nx; View.cam.y = ny; View.cam.scale = next;
    View.request();
  }
};

View.fit = (bounds = null, { padding = 48, animate = true, maxScale = 56 } = {}) => {
  const b = bounds || docBounds(Store.doc);
  if (!b) return;
  const availW = Math.max(120, View.w - RULER - padding * 2);
  const availH = Math.max(120, View.h - RULER - padding * 2);
  const scale = clamp(Math.min(availW / Math.max(b.w, .5), availH / Math.max(b.h, .5)), 0.9, maxScale);
  const x = b.x - (View.w / scale - b.w) / 2;
  const y = b.y - (View.h / scale - b.h) / 2;
  if (animate && motionOK()) {
    gsap.to(View.cam, { x, y, scale, duration: .55, ease: 'power3.inOut', overwrite: true, onUpdate: View.request });
  } else {
    View.cam.x = x; View.cam.y = y; View.cam.scale = scale;
    View.request();
  }
};

View.presentBounds = () => {
  let b = null;
  for (const el of Store.doc.elements) {
    if (el._del || el.hide || el.type === 'note') continue;
    const layer = Store.doc.layers.find(l => l.id === el.layer);
    if (layer?.visible === false) continue;
    const eb = elementBounds(el);
    b = b ? rectUnion(b, eb) : { ...eb };
  }
  return b || docBounds(Store.doc);
};

View.fitPresent = (animate = true) => {
  const b = View.presentBounds();
  const hud = $('#present-hud');
  const cardH = hud ? hud.offsetHeight : 260;
  const padTop = 40;
  const padBottom = Math.min(View.h * .55, cardH + 92);
  const padX = Math.max(28, Math.min(70, View.w * .05));
  const availW = Math.max(160, View.w - padX * 2);
  const availH = Math.max(140, View.h - padTop - padBottom);
  const scale = clamp(Math.min(availW / Math.max(b.w, 4), availH / Math.max(b.h, 4)), .9, 80);
  const x = b.x - (padX + (availW - b.w * scale) / 2) / scale;
  const y = b.y - (padTop + (availH - b.h * scale) / 2) / scale;
  if (animate && motionOK()) gsap.to(View.cam, { x, y, scale, duration: .65, ease: 'power3.inOut', overwrite: true, onUpdate: View.request });
  else { View.cam.x = x; View.cam.y = y; View.cam.scale = scale; View.request(); }
};

View.flyTo = (target, { duration = .6, padding = 120, maxScale = 34 } = {}) => {
  if (!target) return;
  const b = target.w != null ? target : { x: target.x - 10, y: target.y - 7, w: 20, h: 14 };
  const availW = Math.max(140, View.w - padding * 2);
  const availH = Math.max(140, View.h - padding * 2);
  const scale = clamp(Math.min(availW / Math.max(b.w, 2), availH / Math.max(b.h, 2)), 1.5, maxScale);
  const x = b.x + b.w / 2 - View.w / (2 * scale);
  const y = b.y + b.h / 2 - View.h / (2 * scale);
  if (motionOK()) gsap.to(View.cam, { x, y, scale, duration, ease: 'power3.inOut', overwrite: true, onUpdate: View.request });
  else { View.cam.x = x; View.cam.y = y; View.cam.scale = scale; View.request(); }
};

View.centerOnPoint = (p) => { View.flyTo({ x: p.x - 6, y: p.y - 4, w: 12, h: 8 }, { maxScale: 26 }); };

View.panBy = (dx, dy) => {
  View.cam.x -= dx / View.cam.scale;
  View.cam.y -= dy / View.cam.scale;
  View.request();
};

/* ---------------- canvas lifecycle ---------------- */
View.mount = (canvas) => {
  View.canvas = canvas;
  View.ctx = canvas.getContext('2d', { alpha: false });
  View.refreshTheme();
  View.resize();
  new ResizeObserver(() => View.resize()).observe($('#stage'));
  addEventListener('resize', () => View.resize());
  View.loop();
};

View.resize = () => {
  if (!View.canvas) return;
  const stage = $('#stage');
  const r = stage.getBoundingClientRect();
  const dpr = Math.min(devicePixelRatio || 1, 2);
  View.dpr = dpr;
  View.w = Math.max(1, r.width);
  View.h = Math.max(1, r.height);
  View.canvas.width = Math.round(View.w * dpr);
  View.canvas.height = Math.round(View.h * dpr);
  View.canvas.style.width = `${View.w}px`;
  View.canvas.style.height = `${View.h}px`;
  View.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  for (const id of ['ruler-x', 'ruler-y']) {
    const c = $('#' + id);
    if (!c) continue;
    const horizontal = id === 'ruler-x';
    const cw = horizontal ? View.w : RULER;
    const ch = horizontal ? RULER : View.h;
    c.width = Math.round(cw * dpr);
    c.height = Math.round(ch * dpr);
    c.style.width = `${cw}px`;
    c.style.height = `${ch}px`;
    const x = c.getContext('2d');
    x.setTransform(dpr, 0, 0, dpr, 0, 0);
  }
  View.drawRulers();
  View.request();
};

View.request = () => {
  View.dirty = true;
  if (!View._raf) View._raf = requestAnimationFrame(View.loop);
};

View.loop = (ts = 0) => {
  View._raf = 0;
  const dt = Math.min(64, ts - (View._lastFrame || ts - 16));
  View._lastFrame = ts;
  View.frameAvg = View.frameAvg * .9 + dt * .1;
  if (View.frameAvg > 30 && !View.lowPower) { View.lowPower = true; }
  else if (View.frameAvg < 20 && View.lowPower) View.lowPower = false;
  View.time = ts;
  const ambient = !document.hidden && (View._idle === false || View.peers.length > 0);
  if (View.dirty || ambient) {
    View.draw();
    View.dirty = false;
  }
  View._raf = requestAnimationFrame(View.loop);
};

View.markActive = () => { View._idle = false; clearTimeout(View._idleTimer); View._idleTimer = setTimeout(() => { View._idle = true; }, 2200); };

/* ---------------- draw ---------------- */
View.draw = () => {
  const { ctx, w, h, cam } = View;
  View.labelBoxes = [];
  if (!ctx) return;
  const p = View.palette || (View.palette = readTheme());

  // background
  const grad = ctx.createRadialGradient(w * .5, h * .38, 60, w * .5, h * .45, Math.max(w, h) * .85);
  grad.addColorStop(0, p.dark ? '#101116' : '#fafbfd');
  grad.addColorStop(1, p.bg);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);

  View.drawGrid(ctx);

  // elements
  const scene = View.sceneList();
  const vw = View.visibleWorld();
  const margin = 40 / cam.scale;
  const visible = { x: vw.x - margin, y: vw.y - margin, w: vw.w + margin * 2, h: vw.h + margin * 2 };

  for (const layer of [...Store.doc.layers].reverse()) {
    if (!layer.visible) continue;
    if (View.presentMode && (layer.id === 'notes' || layer.name === '标注')) continue;
    const els = scene.filter(e => e.layer === layer.id);
    if (!els.length) continue;
    ctx.save();
    ctx.globalAlpha = layer.opacity ?? 1;
    for (const el of els) {
      if (el.hide) continue;
      if (View.presentMode && el.type === 'note') continue;
      const b = elementBounds(el);
      if (!rectIntersect(b, visible)) continue;
      View.drawElement(ctx, el, b, p);
    }
    ctx.restore();
  }

  if (View.review) View.drawReviewMarks(ctx, p);
  if (!View.presentMode) {
    View.drawComments(ctx, p);
    View.drawPeerSelections(ctx, p);
    View.drawSelection(ctx, p);
    View.drawHover(ctx, p);
    View.drawGuides(ctx, p);
    View.drawMarquee(ctx, p);
    View.drawDraft(ctx, p);
    View.drawPeerCursors(ctx, p);
  }
  View.drawFrame(ctx, p);
  if (!View.presentMode) View.drawScaleBar(ctx, p);
  if (typeof UI !== 'undefined' && UI.onFrame) UI.onFrame();
};

View.sceneList = () => {
  const rank = new Map(Store.doc.layers.map((l, i) => [l.id, Store.doc.layers.length - i]));
  return Store.doc.elements
    .filter(e => !e._del)
    .slice()
    .sort((a, b) => {
      const ra = rank.get(a.layer) || 0, rb = rank.get(b.layer) || 0;
      if (ra !== rb) return ra - rb;
      return (a.z || 0) - (b.z || 0);
    });
};

View.drawGrid = (ctx) => {
  if (!View.showGrid) return;
  const p = View.palette;
  const { cam, w, h } = View;
  const step = 1;
  const s = cam.scale;
  if (s < 3.2) return;
  const x0 = Math.floor(cam.x / step) * step;
  const y0 = Math.floor(cam.y / step) * step;
  const x1 = cam.x + w / s;
  const y1 = cam.y + h / s;
  const cols = Math.ceil((x1 - x0) / step) + 1;
  const rows = Math.ceil((y1 - y0) / step) + 1;
  const count = cols * rows;

  // major grid lines (every 5)
  ctx.save();
  ctx.strokeStyle = p.gridLine;
  ctx.lineWidth = 1;
  ctx.beginPath();
  const major = 5;
  const mx0 = Math.floor(cam.x / major) * major;
  const my0 = Math.floor(cam.y / major) * major;
  for (let x = mx0; x <= x1; x += major) {
    const sx = Math.round((x - cam.x) * s) + .5;
    ctx.moveTo(sx, 0); ctx.lineTo(sx, h);
  }
  for (let y = my0; y <= y1; y += major) {
    const sy = Math.round((y - cam.y) * s) + .5;
    ctx.moveTo(0, sy); ctx.lineTo(w, sy);
  }
  ctx.stroke();

  // dots
  if (count < 5200 && s >= 6) {
    ctx.fillStyle = p.gridDot;
    const r = s > 26 ? 1.15 : .9;
    ctx.beginPath();
    for (let x = x0; x <= x1; x += step) {
      const sx = (x - cam.x) * s;
      for (let y = y0; y <= y1; y += step) {
        ctx.moveTo(sx + r, (y - cam.y) * s);
        ctx.arc(sx, (y - cam.y) * s, r, 0, Math.PI * 2);
      }
    }
    ctx.fill();
  }

  // axes
  ctx.strokeStyle = p.axis;
  ctx.lineWidth = 1;
  ctx.beginPath();
  const ax = (0 - cam.x) * s, ay = (0 - cam.y) * s;
  if (ax > -1 && ax < w) { ctx.moveTo(Math.round(ax) + .5, 0); ctx.lineTo(Math.round(ax) + .5, h); }
  if (ay > -1 && ay < h) { ctx.moveTo(0, Math.round(ay) + .5); ctx.lineTo(w, Math.round(ay) + .5); }
  ctx.stroke();
  ctx.restore();
};

View.drawFrame = (ctx, p) => {
  const b = docBounds(Store.doc, { includeHidden: true });
  if (!b || !Store.doc.elements.length) return;
  const { cam } = View;
  const x = (b.x - cam.x) * cam.scale, y = (b.y - cam.y) * cam.scale;
  const w = b.w * cam.scale, h = b.h * cam.scale;
  if (w < 20 || h < 20) return;
  if (x > View.w || y > View.h || x + w < 0 || y + h < 0) return;
  ctx.save();
  ctx.strokeStyle = p.bound;
  ctx.lineWidth = 1;
  ctx.setLineDash([]);
  const pad = 10;
  roundRect(ctx, x - pad, y - pad, w + pad * 2, h + pad * 2, 14);
  ctx.stroke();
  // corner ticks
  ctx.strokeStyle = p.axis;
  const L = 14;
  const corners = [[x - pad, y - pad, 1, 1], [x + w + pad, y - pad, -1, 1], [x - pad, y + h + pad, 1, -1], [x + w + pad, y + h + pad, -1, -1]];
  ctx.beginPath();
  for (const [cx, cy, sx, sy] of corners) {
    ctx.moveTo(cx, cy + sy * L); ctx.lineTo(cx, cy); ctx.lineTo(cx + sx * L, cy);
  }
  ctx.stroke();
  ctx.restore();
};

/* ---------------- elements ---------------- */
View.drawElement = (ctx, el, bounds, p) => {
  switch (el.type) {
    case 'region': return View.drawRegion(ctx, el, p);
    case 'platform': return View.drawPlatform(ctx, el, p);
    case 'ramp': return View.drawRamp(ctx, el, p);
    case 'route': return View.drawRoute(ctx, el, p);
    case 'marker': return View.drawMarker(ctx, el, p);
    case 'note': return View.drawNote(ctx, el, p);
  }
};

function worldRectToScreen(r, cam) {
  return { x: (r.x - cam.x) * cam.scale, y: (r.y - cam.y) * cam.scale, w: r.w * cam.scale, h: r.h * cam.scale };
}

View.drawRegion = (ctx, el, p) => {
  const r = worldRectToScreen(elementBounds(el), View.cam);
  if (r.w < 2 || r.h < 2) return;
  const tone = REGION_TONES[el.tone]?.color || '#8e8e98';
  const ink = p.dark ? tone : mix(tone, '#141a24', .52);
  const active = !View.exportMode && Store.selection.includes(el.id);
  const hover = !View.exportMode && View.hoverId === el.id;
  ctx.save();
  roundRect(ctx, r.x, r.y, r.w, r.h, Math.min(10, 4 + View.cam.scale * .12));
  const rg = ctx.createLinearGradient(0, r.y, 0, r.y + r.h);
  rg.addColorStop(0, rgba(ink, p.regionAlpha + (active ? .035 : .015)));
  rg.addColorStop(.55, rgba(ink, p.regionAlpha * .55));
  rg.addColorStop(1, rgba(ink, p.regionAlpha * .12));
  ctx.fillStyle = rg;
  ctx.fill();
  // topographic contours
  if (!View.lowPower && r.w > 60 && r.h > 40) {
    ctx.save();
    ctx.beginPath(); ctx.rect(r.x, r.y, r.w, r.h); ctx.clip();
    ctx.strokeStyle = rgba(ink, p.dark ? .075 : .085);
    ctx.lineWidth = 1;
    const lines = 4;
    for (let i = 1; i <= lines; i++) {
      const baseY = r.y + (r.h * i) / (lines + 1);
      ctx.beginPath();
      for (let x = r.x; x <= r.x + r.w; x += 6) {
        const y = baseY + Math.sin((x - r.x) / 46 + i * 1.7) * Math.min(12, r.h * .05);
        if (x === r.x) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      }
      ctx.stroke();
    }
    ctx.restore();
  }
  ctx.strokeStyle = rgba(ink, active ? .85 : hover ? .62 : .42);
  ctx.lineWidth = active ? 1.6 : 1.1;
  ctx.setLineDash([7, 5]);
  ctx.lineDashOffset = 0;
  ctx.stroke();
  ctx.setLineDash([]);

  // corner brackets
  const L = clamp(9, 6, r.w * .08);
  ctx.strokeStyle = rgba(ink, active ? .95 : .62);
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  ctx.moveTo(r.x, r.y + L); ctx.lineTo(r.x, r.y); ctx.lineTo(r.x + L, r.y);
  ctx.moveTo(r.x + r.w - L, r.y); ctx.lineTo(r.x + r.w, r.y); ctx.lineTo(r.x + r.w, r.y + L);
  ctx.moveTo(r.x, r.y + r.h - L); ctx.lineTo(r.x, r.y + r.h); ctx.lineTo(r.x + L, r.y + r.h);
  ctx.moveTo(r.x + r.w - L, r.y + r.h); ctx.lineTo(r.x + r.w, r.y + r.h); ctx.lineTo(r.x + r.w, r.y + r.h - L);
  ctx.stroke();

  // label
  if (View.cam.scale >= 5 || active) {
    const size = clamp(View.cam.scale * .38, 9.5, 12) * (View.exportMode ? (View.textMul || 1) : 1);
    ctx.font = `600 ${size}px ${cssFont()}`;
    const name = el.name || '区域';
    const tw = ctx.measureText(name).width;
    const padX = 6, chipH = size + 8;
    const cx = r.x + 8, cy = r.y + 8;
    if (r.w > tw + padX * 2 + 8 && r.h > chipH + 6) {
      roundRect(ctx, cx, cy, Math.min(tw + padX * 2, r.w - 12), chipH, 5);
      ctx.fillStyle = p.dark ? rgba(tone, .16) : rgba(ink, .12);
      ctx.fill();
      ctx.fillStyle = rgba(ink, .95);
      ctx.textBaseline = 'middle';
      ctx.textAlign = 'left';
      ctx.fillText(fitText(ctx, name, r.w - 24), cx + padX, cy + chipH / 2 + .5);
    } else if (r.w > 40) {
      ctx.save();
      ctx.beginPath(); ctx.rect(r.x, r.y, r.w, r.h); ctx.clip();
      ctx.fillStyle = rgba(ink, .9);
      ctx.textAlign = 'left'; ctx.textBaseline = 'top';
      ctx.fillText(name, r.x + 6, r.y + 5);
      ctx.restore();
    }
  }
  ctx.restore();
};

View.drawPlatform = (ctx, el, p) => {
  const r = worldRectToScreen({ x: el.x, y: el.y, w: el.w, h: el.h }, View.cam);
  if (r.w < 1 || r.h < 1) return;
  const mat = MATERIALS[el.material] || MATERIALS.snow;
  const radius = clamp(Math.min(r.h * .35, r.w * .5), 1.5, 7);
  const active = !View.exportMode && Store.selection.includes(el.id);
  const hover = !View.exportMode && View.hoverId === el.id;
  ctx.save();
  roundRect(ctx, r.x, r.y, r.w, r.h, radius);
  ctx.clip();

  const g = ctx.createLinearGradient(0, r.y, 0, r.y + Math.max(r.h, 2));
  if (p.dark) {
    g.addColorStop(0, mix(mat.base, '#ffffff', .18));
    g.addColorStop(.35, mat.base);
    g.addColorStop(1, mat.deep);
  } else {
    g.addColorStop(0, mix(mat.base, '#ffffff', .4));
    g.addColorStop(.42, mix(mat.base, mat.deep, .12));
    g.addColorStop(1, mix(mat.deep, mat.base, .28));
  }
  ctx.fillStyle = g;
  ctx.fillRect(r.x - 1, r.y - 1, r.w + 2, r.h + 2);

  // material details
  if (!View.lowPower && r.w > 12 && r.h > 4) {
    ctx.save();
    if (el.material === 'wood') {
      ctx.strokeStyle = rgba(mat.deep, .45);
      ctx.lineWidth = 1;
      const step = clamp(View.cam.scale * .9, 4, 14);
      ctx.beginPath();
      for (let y = r.y + step; y < r.y + r.h; y += step) { ctx.moveTo(r.x, y + .5); ctx.lineTo(r.x + r.w, y + .5); }
      ctx.stroke();
      // plank joints
      ctx.strokeStyle = rgba(mat.deep, .3);
      for (let x = r.x + step * 2; x < r.x + r.w; x += step * 3) {
        ctx.beginPath(); ctx.moveTo(x + .5, r.y); ctx.lineTo(x + .5, r.y + r.h); ctx.stroke();
      }
    } else if (el.material === 'rock') {
      ctx.strokeStyle = rgba(mat.deep, .45);
      ctx.lineWidth = 1;
      const step = clamp(View.cam.scale * .7, 5, 16);
      ctx.beginPath();
      for (let x = r.x + step; x < r.x + r.w; x += step) {
        ctx.moveTo(x, r.y + 1);
        ctx.lineTo(x + step * .25, r.y + r.h * .45);
        ctx.lineTo(x - step * .15, r.y + r.h - 1);
      }
      ctx.stroke();
    } else if (el.material === 'ice') {
      ctx.strokeStyle = 'rgba(255,255,255,.35)';
      ctx.lineWidth = 1.2;
      const step = clamp(View.cam.scale * 1.4, 8, 30);
      ctx.beginPath();
      for (let x = r.x - r.h; x < r.x + r.w; x += step) {
        ctx.moveTo(x, r.y + r.h);
        ctx.lineTo(x + r.h, r.y);
      }
      ctx.stroke();
    } else if (el.material === 'water') {
      ctx.strokeStyle = 'rgba(255,255,255,.28)';
      ctx.lineWidth = 1;
      const t = (View.time || 0) / 1000;
      const amp = Math.min(3, r.h * .12);
      const step = clamp(View.cam.scale * .9, 10, 26);
      for (let i = 0; i < 2; i++) {
        const yy = r.y + r.h * (i ? .62 : .32);
        ctx.beginPath();
        for (let x = r.x; x <= r.x + r.w; x += 4) {
          const y = yy + Math.sin((x / step) + t * 1.4 + i * 2) * amp;
          if (x === r.x) ctx.moveTo(x, y); else ctx.lineTo(x, y);
        }
        ctx.stroke();
      }
    } else if (el.material === 'lava') {
      ctx.strokeStyle = 'rgba(255,210,140,.55)';
      ctx.lineWidth = 1.2;
      const t = (View.time || 0) / 1400;
      ctx.beginPath();
      for (let i = 0; i < 3; i++) {
        const yy = r.y + r.h * (.25 + i * .25);
        for (let x = r.x; x <= r.x + r.w; x += 6) {
          const y = yy + Math.sin(x / 14 + t + i) * Math.min(3, r.h * .1);
          if (x === r.x) ctx.moveTo(x, y); else ctx.lineTo(x, y);
        }
      }
      ctx.stroke();
    } else if (el.material === 'metal') {
      ctx.fillStyle = 'rgba(255,255,255,.22)';
      const step = clamp(View.cam.scale * 1.2, 8, 22);
      for (let x = r.x + step / 2; x < r.x + r.w; x += step) {
        ctx.beginPath(); ctx.arc(x, r.y + r.h / 2, Math.min(1.6, r.h * .1), 0, Math.PI * 2); ctx.fill();
      }
    } else if (el.material === 'grass') {
      ctx.strokeStyle = 'rgba(220,255,220,.5)';
      ctx.lineWidth = 1;
      const step = clamp(View.cam.scale * .55, 4, 12);
      ctx.beginPath();
      for (let x = r.x + 2; x < r.x + r.w; x += step) {
        ctx.moveTo(x, r.y + 1); ctx.lineTo(x + 1.5, r.y - Math.min(4, r.h * .3));
      }
      ctx.stroke();
    }
    ctx.restore();
  }

  // top highlight
  const topH = clamp(r.h * .16, 1, 3);
  ctx.fillStyle = p.dark ? rgba(mat.edge, .9) : rgba('#ffffff', .72);
  ctx.fillRect(r.x, r.y, r.w, topH);
  if (el.material === 'snow' && r.h > 6 && !View.lowPower) {
    ctx.fillStyle = 'rgba(255,255,255,.75)';
    const step = clamp(View.cam.scale * .6, 6, 18);
    ctx.beginPath();
    for (let x = r.x + 3; x < r.x + r.w - 3; x += step) {
      const rr = Math.min(3.4, r.h * .16);
      ctx.moveTo(x + rr, r.y + .5);
      ctx.arc(x, r.y + .5, rr, 0, Math.PI, true);
    }
    ctx.fill();
  }
  // bottom shade
  ctx.fillStyle = p.dark ? 'rgba(0,0,0,.28)' : 'rgba(30,40,60,.14)';
  ctx.fillRect(r.x, r.y + r.h - Math.max(1, r.h * .1), r.w, Math.max(1, r.h * .1));

  // one-way marker
  if (el.oneWay) {
    ctx.strokeStyle = 'rgba(255,255,255,.55)';
    ctx.setLineDash([3, 4]);
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(r.x + 2, r.y + r.h - .5);
    ctx.lineTo(r.x + r.w - 2, r.y + r.h - .5);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  // name
  if (r.h > 12 && r.w > 44 && View.cam.scale >= 20) {
    const size = clamp(View.cam.scale * .3, 8.5, 11) * (View.exportMode ? (View.textMul || 1) : 1);
    ctx.font = `500 ${size}px ${cssFont()}`;
    ctx.fillStyle = rgba(mat.ink, p.dark ? .62 : .5);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(fitText(ctx, el.name, r.w - 10), r.x + r.w / 2, r.y + r.h / 2 + (el.material === 'water' ? 2 : 0));
  }
  ctx.restore();

  // rim keeps light platforms readable on the pale canvas
  ctx.save();
  roundRect(ctx, r.x + .5, r.y + .5, Math.max(0, r.w - 1), Math.max(0, r.h - 1), radius);
  ctx.strokeStyle = p.dark ? rgba(mat.edge, .16) : rgba(mat.deep, .42);
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.restore();

  if (active || hover) {
    ctx.save();
    roundRect(ctx, r.x - .5, r.y - .5, r.w + 1, r.h + 1, radius);
    ctx.strokeStyle = active ? p.accent : rgba(p.accent, .55);
    ctx.lineWidth = active ? 1.6 : 1;
    ctx.stroke();
    ctx.restore();
  }
};

View.drawRamp = (ctx, el, p) => {
  const cam = View.cam;
  const a = camToScreen(cam, el.a.x, el.a.y);
  const b = camToScreen(cam, el.b.x, el.b.y);
  const depth = el.depth * cam.scale;
  const mat = MATERIALS[el.material] || MATERIALS.snow;
  const active = !View.exportMode && Store.selection.includes(el.id);
  const hover = !View.exportMode && View.hoverId === el.id;
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(a.x, a.y);
  ctx.lineTo(b.x, b.y);
  ctx.lineTo(b.x, b.y + depth);
  ctx.lineTo(a.x, a.y + depth);
  ctx.closePath();
  ctx.clip();
  const g = ctx.createLinearGradient(a.x, a.y, b.x, b.y + depth);
  g.addColorStop(0, p.dark ? mix(mat.base, '#ffffff', .1) : mix(mat.base, '#ffffff', .45));
  g.addColorStop(.55, mat.base);
  g.addColorStop(1, mat.deep);
  ctx.fillStyle = g;
  ctx.fillRect(Math.min(a.x, b.x) - 2, Math.min(a.y, b.y) - 2, Math.abs(b.x - a.x) + 4, Math.abs(b.y - a.y) + depth + 4);

  // slope hatch
  if (!View.lowPower) {
    ctx.strokeStyle = rgba(mat.deep, .38);
    ctx.lineWidth = 1;
    const len = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    const nx = -(b.y - a.y) / len, ny = (b.x - a.x) / len;
    const count = Math.max(2, Math.floor(len / (cam.scale * .9)));
    ctx.beginPath();
    for (let i = 1; i < count; i++) {
      const t = i / count;
      const x = lerp(a.x, b.x, t), y = lerp(a.y, b.y, t);
      ctx.moveTo(x, y);
      ctx.lineTo(x + nx * depth, y + ny * depth);
    }
    ctx.stroke();
  }

  // top edge
  ctx.strokeStyle = p.dark ? rgba(mat.edge, .95) : 'rgba(255,255,255,.85)';
  ctx.lineWidth = Math.max(1.6, cam.scale * .12);
  ctx.beginPath();
  ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y);
  ctx.stroke();
  ctx.restore();

  // direction chevrons
  if (cam.scale > 7) {
    const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    const ang = Math.atan2(b.y - a.y, b.x - a.x);
    const size = clamp(cam.scale * .38, 4, 8);
    ctx.save();
    ctx.translate(mid.x, mid.y + depth * .42);
    ctx.rotate(ang);
    ctx.strokeStyle = 'rgba(255,255,255,.55)';
    ctx.lineWidth = 1.4;
    for (let i = -1; i <= 1; i++) {
      ctx.beginPath();
      ctx.moveTo(i * size * 1.5 - size * .4, -size * .55);
      ctx.lineTo(i * size * 1.5 + size * .5, 0);
      ctx.lineTo(i * size * 1.5 - size * .4, size * .55);
      ctx.stroke();
    }
    ctx.restore();
  }

  // label
  if (cam.scale >= 8 && el.name) {
    const size = clamp(cam.scale * .3, 8.5, 11) * (View.exportMode ? (View.textMul || 1) : 1);
    ctx.font = `500 ${size}px ${cssFont()}`;
    ctx.fillStyle = p.dark ? 'rgba(255,255,255,.72)' : 'rgba(20,30,45,.65)';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.fillText(el.name, (a.x + b.x) / 2, Math.max(a.y, b.y) + depth + 5);
  }

  if (active || hover) {
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.lineTo(b.x, b.y + depth); ctx.lineTo(a.x, a.y + depth); ctx.closePath();
    ctx.strokeStyle = active ? p.accent : rgba(p.accent, .55);
    ctx.lineWidth = 1.6;
    ctx.stroke();
    ctx.restore();
  }
};

View.drawRoute = (ctx, el, p) => {
  if (!el.points || el.points.length < 2) return;
  const cam = View.cam;
  const kind = ROUTE_KINDS[el.kind] || ROUTE_KINDS.main;
  const ink = p.dark ? kind.color : mix(kind.color, '#102030', .3);
  const pts = el.points.map(pt => camToScreen(cam, pt.x, pt.y));
  const active = !View.exportMode && Store.selection.includes(el.id);
  const hover = !View.exportMode && View.hoverId === el.id;
  const path = new Path2D();
  path.moveTo(pts[0].x, pts[0].y);
  for (const seg of smoothSegments(pts)) path.bezierCurveTo(seg.c1.x, seg.c1.y, seg.c2.x, seg.c2.y, seg.b.x, seg.b.y);

  ctx.save();
  if (active || hover) {
    ctx.strokeStyle = rgba(ink, .18);
    ctx.lineWidth = clamp(cam.scale * .55, 8, 16);
    ctx.lineCap = 'round';
    ctx.stroke(path);
  }
  ctx.strokeStyle = ink;
  ctx.lineWidth = active ? clamp(cam.scale * .13, 2.2, 3.6) : clamp(cam.scale * .11, 1.6, 3);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  if (kind.dash.length) {
    ctx.setLineDash(kind.dash.map(v => v * clamp(cam.scale / 24, .8, 1.5)));
    ctx.lineDashOffset = -((View.time || 0) / 90) % 40;
  }
  ctx.stroke(path);
  ctx.setLineDash([]);

  // arrow heads
  const total = polylineLength(pts);
  if (total > 40) {
    for (const t of el.twoWay ? [.08, .92] : [.62, .94]) {
      const pt = pointAlongPolyline(pts, t);
      drawArrowHead(ctx, pt.x, pt.y, pt.angle + (el.twoWay && t < .5 ? Math.PI : 0), clamp(cam.scale * .34, 4, 7), ink);
    }
  }

  // endpoints
  for (const pt of pts) {
    ctx.beginPath();
    ctx.arc(pt.x, pt.y, active ? 4 : 3, 0, Math.PI * 2);
    ctx.fillStyle = p.panel;
    ctx.fill();
    ctx.strokeStyle = ink;
    ctx.lineWidth = 1.6;
    ctx.stroke();
  }
  // anchor rings for marker-attached points
  el.points.forEach((pt, i) => {
    if (!pt.markerId) return;
    ctx.beginPath();
    ctx.arc(pts[i].x, pts[i].y, active ? 8 : 6, 0, Math.PI * 2);
    ctx.strokeStyle = rgba(ink, .35);
    ctx.lineWidth = 1;
    ctx.stroke();
  });

  // label
  if (cam.scale >= 16 && el.name) {
    const mid = pointAlongPolyline(pts, .45);
    const size = clamp(cam.scale * .3, 8.5, 11) * (View.exportMode ? (View.textMul || 1) : 1);
    ctx.font = `550 ${size}px ${cssFont()}`;
    const tw = ctx.measureText(el.name).width;
    const padX = 6, hgt = size + 8;
    const x = mid.x - tw / 2 - padX, y = mid.y - hgt / 2 - 10;
    roundRect(ctx, x, y, tw + padX * 2, hgt, hgt / 2);
    ctx.fillStyle = p.dark ? rgba('#0b0b0e', .82) : 'rgba(255,255,255,.92)';
    ctx.fill();
    ctx.strokeStyle = rgba(ink, .4);
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.fillStyle = ink;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(el.name, mid.x, y + hgt / 2 + .5);
  }
  ctx.restore();
};

function drawArrowHead(ctx, x, y, angle, size, color) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  ctx.beginPath();
  ctx.moveTo(size, 0);
  ctx.lineTo(-size * .8, size * .72);
  ctx.lineTo(-size * .35, 0);
  ctx.lineTo(-size * .8, -size * .72);
  ctx.closePath();
  ctx.fillStyle = color;
  ctx.fill();
  ctx.restore();
}

View.drawMarker = (ctx, el, p) => {
  const cam = View.cam;
  const s = camToScreen(cam, el.x, el.y);
  if (s.x < -40 || s.y < -40 || s.x > View.w + 40 || s.y > View.h + 40) return;
  const kind = MARKER_KINDS[el.kind] || MARKER_KINDS.checkpoint;
  const ink = p.dark ? kind.color : mix(kind.color, '#0f1a24', .3);
  const r = View.exportMode ? clamp(cam.scale * .62, 10, 30) : clamp(cam.scale * .58, 8, 16);
  const active = !View.exportMode && Store.selection.includes(el.id);
  const hover = !View.exportMode && View.hoverId === el.id;
  const pulse = !View.lowPower && (kind === 'start' || kind === 'goal')
    ? (Math.sin((View.time || 0) / 700) * .5 + .5) : 0;
  ctx.save();

  if (!View.lowPower) {
    ctx.beginPath();
    ctx.ellipse(s.x, s.y + r * .95, r * .8, r * .34, 0, 0, Math.PI * 2);
    ctx.fillStyle = p.dark ? 'rgba(0,0,0,.32)' : 'rgba(20,30,50,.14)';
    ctx.fill();
  }

  if (pulse > 0) {
    ctx.beginPath();
    ctx.arc(s.x, s.y, r + 4 + pulse * 5, 0, Math.PI * 2);
    ctx.strokeStyle = rgba(ink, .22 * (1 - pulse * .55));
    ctx.lineWidth = 1.4;
    ctx.stroke();
  }

  ctx.beginPath();
  ctx.arc(s.x, s.y, r, 0, Math.PI * 2);
  ctx.fillStyle = p.dark ? mix(p.panel, kind.color, .12) : '#ffffff';
  ctx.fill();
  ctx.strokeStyle = ink;
  ctx.lineWidth = active ? 2.6 : 2;
  ctx.stroke();
  if (active || hover) {
    ctx.beginPath();
    ctx.arc(s.x, s.y, r + 3.5, 0, Math.PI * 2);
    ctx.strokeStyle = rgba(p.accent, .8);
    ctx.lineWidth = 1.2;
    ctx.stroke();
  }

  // icon
  const iconPath = CANVAS_PATHS[kind.icon] || CANVAS_PATHS.bookmark;
  const is = r * 1.16;
  ctx.save();
  ctx.translate(s.x - is / 2, s.y - is / 2);
  ctx.scale(is / 24, is / 24);
  ctx.strokeStyle = ink;
  ctx.lineWidth = 2.1;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  if (kind.icon === 'play') {
    ctx.fillStyle = ink;
    ctx.fill(iconPath);
  } else ctx.stroke(iconPath);
  ctx.restore();

  if (el.lock) {
    ctx.beginPath();
    ctx.arc(s.x + r * .82, s.y - r * .82, 4.5, 0, Math.PI * 2);
    ctx.fillStyle = p.panel;
    ctx.fill();
    ctx.strokeStyle = p.text2;
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.fillStyle = p.text2;
    ctx.fillRect(s.x + r * .82 - 1.6, s.y - r * .82 - .4, 3.2, 2.6);
  }

  // label (with a small collision pass so dense levels stay readable)
  const showLabel = cam.scale >= 12 || active || hover;
  if (showLabel && el.name) {
    const size = clamp(cam.scale * .27, 8.5, 11) * (View.exportMode ? (View.textMul || 1) : 1);
    ctx.font = `550 ${size}px ${cssFont()}`;
    const tw = Math.min(ctx.measureText(el.name).width, 140 * (View.exportMode ? (View.textMul || 1) : 1));
    const padX = 6, hgt = size + 9;
    const wBox = tw + padX * 2;
    const candidates = [s.y + r + 6, s.y - r - 6 - hgt];
    let box = null;
    for (const y of candidates) {
      const cand = { x: s.x - wBox / 2, y, w: wBox, h: hgt };
      const hit = (View.labelBoxes || []).some(b => b.x < cand.x + cand.w && b.x + b.w > cand.x && b.y < cand.y + cand.h && b.y + b.h > cand.y);
      if (!hit) { box = cand; break; }
    }
    if (!box && (active || hover)) box = { x: s.x - wBox / 2, y: s.y + r + 6, w: wBox, h: hgt };
    if (box) {
      if (!View.labelBoxes) View.labelBoxes = [];
      View.labelBoxes.push(box);
      roundRect(ctx, box.x, box.y, box.w, box.h, 5);
      ctx.fillStyle = p.dark ? 'rgba(14,14,17,.86)' : 'rgba(255,255,255,.94)';
      ctx.fill();
      ctx.strokeStyle = rgba(ink, .3);
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.fillStyle = p.dark ? 'rgba(255,255,255,.9)' : 'rgba(20,20,26,.9)';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(fitText(ctx, el.name, 140), s.x, box.y + hgt / 2 + .5);
    }
  }
  ctx.restore();
};

View.drawNote = (ctx, el, p) => {
  const cam = View.cam;
  const r = worldRectToScreen({ x: el.x, y: el.y, w: el.w, h: el.h }, cam);
  if (r.w < 8 || r.h < 8) return;
  const tone = NOTE_TONES[el.tone]?.color || NOTE_TONES.amber.color;
  const active = !View.exportMode && Store.selection.includes(el.id);
  const hover = !View.exportMode && View.hoverId === el.id;
  ctx.save();
  if (!View.lowPower) {
    ctx.save();
    ctx.shadowColor = p.dark ? 'rgba(0,0,0,.5)' : 'rgba(20,30,50,.18)';
    ctx.shadowBlur = 12;
    ctx.shadowOffsetY = 4;
  }
  roundRect(ctx, r.x, r.y, r.w, r.h, 6);
  ctx.fillStyle = p.dark ? mix('#1b1b1e', tone, .1) : mix('#ffffff', tone, .14);
  ctx.fill();
  if (!View.lowPower) ctx.restore();
  ctx.strokeStyle = rgba(tone, active ? .9 : .34);
  ctx.lineWidth = active ? 1.6 : 1;
  ctx.stroke();

  // pin
  ctx.beginPath();
  ctx.arc(r.x + 10, r.y + 9, 2.6, 0, Math.PI * 2);
  ctx.fillStyle = rgba(tone, .85);
  ctx.fill();

  // fold
  const fold = Math.min(12, r.w * .12, r.h * .12);
  ctx.beginPath();
  ctx.moveTo(r.x + r.w - fold, r.y + r.h);
  ctx.lineTo(r.x + r.w, r.y + r.h - fold);
  ctx.lineTo(r.x + r.w, r.y + r.h);
  ctx.closePath();
  ctx.fillStyle = rgba(tone, p.dark ? .18 : .3);
  ctx.fill();

  if (r.w > 46 && r.h > 30) {
    const size = clamp(cam.scale * .28, 9.5, 12) * (View.exportMode ? (View.textMul || 1) : 1);
    ctx.font = `600 ${size}px ${cssFont()}`;
    ctx.fillStyle = p.dark ? 'rgba(255,255,255,.94)' : 'rgba(18,20,26,.95)';
    ctx.textBaseline = 'top';
    ctx.textAlign = 'left';
    const pad = 10;
    const title = fitText(ctx, el.name, r.w - pad * 2 - 6);
    ctx.fillText(title, r.x + pad, r.y + pad + 3);

    ctx.font = `400 ${Math.max(9, size * .84)}px ${cssFont()}`;
    ctx.fillStyle = p.dark ? 'rgba(255,255,255,.72)' : 'rgba(24,26,33,.84)';
    const lines = wrapText(ctx, el.text || '', r.w - pad * 2);
    const lh = size * 1.55;
    let y = r.y + pad + size + 8;
    const maxY = r.y + r.h - 8;
    for (const line of lines) {
      if (y + lh > maxY) break;
      ctx.fillText(line, r.x + pad, y);
      y += lh;
    }
  }
  ctx.restore();
};

View.drawScaleBar = (ctx, p) => {
  const units = [1, 2, 5, 10, 20, 50, 100];
  const target = 86;
  let u = units[0];
  for (const cand of units) if (cand * View.cam.scale <= target) u = cand;
  if (u * View.cam.scale < 28) u = units.find(c => c * View.cam.scale >= 28) || 100;
  const px = u * View.cam.scale;
  const x = 30;
  const y = View.h - 48;
  if (y < 80) return;
  ctx.save();
  ctx.strokeStyle = p.dark ? 'rgba(255,255,255,.35)' : 'rgba(0,0,0,.3)';
  ctx.fillStyle = p.dark ? 'rgba(255,255,255,.42)' : 'rgba(0,0,0,.38)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(x, y - 4); ctx.lineTo(x, y); ctx.lineTo(x + px, y); ctx.lineTo(x + px, y - 4);
  ctx.stroke();
  ctx.font = `500 9.5px ${cssFont()}`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'bottom';
  ctx.fillText(`${u} 格`, x, y - 6);
  ctx.restore();
};

/* ---------------- overlays ---------------- */
function selectionBBox() {
  let b = null;
  for (const el of Store.selected()) b = rectUnion(b, elementBounds(el));
  return b;
}

function handlePoints(b, cam) {
  const r = worldRectToScreen(b, cam);
  const mx = r.x + r.w / 2, my = r.y + r.h / 2;
  return {
    nw: { x: r.x, y: r.y, key: 'nw' }, n: { x: mx, y: r.y, key: 'n' }, ne: { x: r.x + r.w, y: r.y, key: 'ne' },
    e: { x: r.x + r.w, y: my, key: 'e' }, se: { x: r.x + r.w, y: r.y + r.h, key: 'se' },
    s: { x: mx, y: r.y + r.h, key: 's' }, sw: { x: r.x, y: r.y + r.h, key: 'sw' }, w: { x: r.x, y: my, key: 'w' }
  };
}

View.selectionHandles = () => {
  if (Store.selection.length !== 1) return null;
  const el = Store.selected()[0];
  if (!el || el.lock) return null;
  const cam = View.cam;
  if (el.type === 'region' || el.type === 'platform' || el.type === 'note') {
    return handlePoints(elementBounds(el), cam);
  }
  if (el.type === 'ramp') {
    const a = camToScreen(cam, el.a.x, el.a.y);
    const b = camToScreen(cam, el.b.x, el.b.y);
    const d = camToScreen(cam, (el.a.x + el.b.x) / 2, Math.max(el.a.y, el.b.y) + el.depth);
    return { a: { ...a, key: 'a' }, b: { ...b, key: 'b' }, d: { ...d, key: 'd' } };
  }
  return null;
};

View.drawSelection = (ctx, p) => {
  if (!Store.selection.length) return;
  const cam = View.cam;
  const els = Store.selected();
  const t = clamp((View.time - View.selAnimAt) / 180, 0, 1);
  const ease = 1 - (1 - t) ** 3;
  ctx.save();
  if (els.length > 1) {
    const b = selectionBBox();
    if (!b) return;
    const r = worldRectToScreen(b, cam);
    ctx.strokeStyle = rgba(p.accent, .9);
    ctx.lineWidth = 1;
    ctx.setLineDash([4, 3]);
    ctx.strokeRect(r.x - 3, r.y - 3, r.w + 6, r.h + 6);
    ctx.setLineDash([]);
    for (const el of els) {
      const er = worldRectToScreen(elementBounds(el), cam);
      ctx.strokeStyle = rgba(p.accent, .4);
      ctx.lineWidth = 1;
      ctx.strokeRect(er.x - 1, er.y - 1, er.w + 2, er.h + 2);
    }
  } else {
    const el = els[0];
    const b = elementBounds(el);
    const r = worldRectToScreen(b, cam);
    if (el.type !== 'route') {
      const grow = (1 - ease) * 6;
      ctx.strokeStyle = rgba(p.accent, .95);
      ctx.lineWidth = 1.5;
      ctx.strokeRect(r.x - 2 - grow, r.y - 2 - grow, r.w + 4 + grow * 2, r.h + 4 + grow * 2);
    }
  }

  const handles = View.selectionHandles();
  if (handles && Store.tool === 'select') {
    for (const key of Object.keys(handles)) {
      const h = handles[key];
      if (key === 'd') {
        ctx.beginPath();
        ctx.moveTo(h.x, h.y);
        ctx.lineTo(h.x - 5, h.y + 7);
        ctx.lineTo(h.x + 5, h.y + 7);
        ctx.closePath();
        ctx.fillStyle = p.panel;
        ctx.fill();
        ctx.strokeStyle = p.accent;
        ctx.lineWidth = 1.4;
        ctx.stroke();
        continue;
      }
      const size = key === 'a' || key === 'b' ? 7 : 6;
      roundRect(ctx, h.x - size / 2, h.y - size / 2, size, size, 1.5);
      ctx.fillStyle = p.panel;
      ctx.fill();
      ctx.strokeStyle = p.accent;
      ctx.lineWidth = 1.4;
      ctx.stroke();
    }
  }

  // size chip
  if (els.length === 1 && (els[0].type === 'region' || els[0].type === 'platform' || els[0].type === 'note')) {
    const el = els[0];
    const b = elementBounds(el);
    const r = worldRectToScreen(b, cam);
    const label = `${fmtNum(el.w, 1)} × ${fmtNum(el.h, 1)} 格`;
    chipLabel(ctx, label, r.x + r.w / 2, r.y + r.h + 14, p, { accent: true });
  } else if (els.length > 1) {
    const b = selectionBBox();
    if (b) {
      const r = worldRectToScreen(b, cam);
      chipLabel(ctx, `${els.length} 个元素 · ${fmtNum(b.w, 1)} × ${fmtNum(b.h, 1)}`, r.x + r.w / 2, r.y + r.h + 14, p, { accent: true });
    }
  }
  ctx.restore();
};

function chipLabel(ctx, text, cx, cy, p, { accent = false, bg = null, fg = null, size = 10 } = {}) {
  ctx.save();
  ctx.font = `500 ${size}px ${cssFont()}`;
  const tw = ctx.measureText(text).width;
  const padX = 6, h = size + 8;
  const x = cx - tw / 2 - padX, y = cy - h / 2;
  roundRect(ctx, x, y, tw + padX * 2, h, 4);
  ctx.fillStyle = bg || (p.dark ? 'rgba(10,10,13,.86)' : 'rgba(255,255,255,.95)');
  ctx.fill();
  ctx.strokeStyle = accent ? rgba(p.accent, .5) : p.separator;
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.fillStyle = fg || (accent ? p.accent : p.text2);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, cx, cy + .5);
  ctx.restore();
}

View.drawHover = (ctx, p) => {
  if (!View.hoverId || Store.selection.includes(View.hoverId)) return;
  const el = Store.index.get(View.hoverId);
  if (!el || el.hide) return;
  const r = worldRectToScreen(elementBounds(el), View.cam);
  if (el.type === 'route') {
    ctx.save();
    ctx.strokeStyle = rgba(p.accent, .5);
    ctx.lineWidth = clamp(View.cam.scale * .4, 8, 12);
    ctx.globalAlpha = .12;
    ctx.strokeRect(r.x, r.y, r.w, r.h);
    ctx.restore();
  }
  ctx.save();
  ctx.strokeStyle = rgba(p.accent, .6);
  ctx.lineWidth = 1;
  ctx.setLineDash(el.lock ? [3, 3] : []);
  ctx.strokeRect(r.x - 2, r.y - 2, r.w + 4, r.h + 4);
  ctx.setLineDash([]);
  if (el.lock) {
    ctx.fillStyle = p.text3;
    ctx.font = `500 9px ${cssFont()}`;
    ctx.fillText('已锁定', r.x, r.y - 6);
  }
  ctx.restore();
};

View.drawGuides = (ctx, p) => {
  if (!View.guides?.length) return;
  const cam = View.cam;
  ctx.save();
  ctx.strokeStyle = p.guide;
  ctx.lineWidth = 1;
  ctx.setLineDash([4, 3]);
  for (const g of View.guides) {
    ctx.beginPath();
    if (g.axis === 'x') {
      const x = (g.pos - cam.x) * cam.scale;
      ctx.moveTo(Math.round(x) + .5, 0);
      ctx.lineTo(Math.round(x) + .5, View.h);
    } else {
      const y = (g.pos - cam.y) * cam.scale;
      ctx.moveTo(0, Math.round(y) + .5);
      ctx.lineTo(View.w, Math.round(y) + .5);
    }
    ctx.stroke();
  }
  ctx.setLineDash([]);
  ctx.restore();
};

View.drawMarquee = (ctx, p) => {
  if (!View.marquee) return;
  const m = View.marquee;
  const r = worldRectToScreen({ x: Math.min(m.x1, m.x2), y: Math.min(m.y1, m.y2), w: Math.abs(m.x2 - m.x1), h: Math.abs(m.y2 - m.y1) }, View.cam);
  if (r.w < 1 || r.h < 1) return;
  ctx.save();
  ctx.fillStyle = rgba(p.accent, .08);
  ctx.fillRect(r.x, r.y, r.w, r.h);
  ctx.strokeStyle = rgba(p.accent, .8);
  ctx.lineWidth = 1;
  ctx.strokeRect(r.x + .5, r.y + .5, r.w, r.h);
  ctx.restore();
};

View.drawDraft = (ctx, p) => {
  const d = View.draft;
  if (d) {
    const cam = View.cam;
    if (d.type === 'box') {
      const r = worldRectToScreen({ x: Math.min(d.x1, d.x2), y: Math.min(d.y1, d.y2), w: Math.abs(d.x2 - d.x1), h: Math.abs(d.y2 - d.y1) }, cam);
      ctx.save();
      ctx.fillStyle = d.color ? rgba(d.color, .12) : rgba(p.accent, .1);
      ctx.fillRect(r.x, r.y, r.w, r.h);
      ctx.strokeStyle = d.color || p.accent;
      ctx.lineWidth = 1.4;
      ctx.setLineDash([5, 4]);
      ctx.strokeRect(r.x + .5, r.y + .5, r.w, r.h);
      ctx.setLineDash([]);
      chipLabel(ctx, `${fmtNum(Math.abs(d.x2 - d.x1), 1)} × ${fmtNum(Math.abs(d.y2 - d.y1), 1)}`, r.x + r.w / 2, r.y + r.h + 14, p, { accent: true });
      ctx.restore();
    } else if (d.type === 'line') {
      const a = camToScreen(cam, d.x1, d.y1), b = camToScreen(cam, d.x2, d.y2);
      ctx.save();
      ctx.strokeStyle = d.color || p.accent;
      ctx.lineWidth = 2;
      ctx.setLineDash([6, 4]);
      ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
      ctx.setLineDash([]);
      for (const pt of [a, b]) {
        ctx.beginPath(); ctx.arc(pt.x, pt.y, 4, 0, Math.PI * 2);
        ctx.fillStyle = p.panel; ctx.fill();
        ctx.strokeStyle = d.color || p.accent; ctx.lineWidth = 1.6; ctx.stroke();
      }
      ctx.restore();
    }
  }

  const rd = View.routeDraft;
  if (rd && rd.points.length) {
    const cam = View.cam;
    const pts = rd.points.map(pt => camToScreen(cam, pt.x, pt.y));
    const cursor = View.pointer;
    const all = [...pts];
    if (cursor.inside) all.push(camToScreen(cam, cursor.wx, cursor.wy));
    ctx.save();
    ctx.strokeStyle = rd.color || p.accent;
    ctx.lineWidth = 2;
    if (rd.kindDash) ctx.setLineDash(rd.kindDash);
    ctx.beginPath();
    ctx.moveTo(all[0].x, all[0].y);
    for (let i = 1; i < all.length; i++) {
      const prev = all[i - 1], cur = all[i];
      ctx.quadraticCurveTo(prev.x, prev.y, (prev.x + cur.x) / 2, (prev.y + cur.y) / 2);
    }
    if (all.length > 1) ctx.lineTo(all.at(-1).x, all.at(-1).y);
    ctx.globalAlpha = .75;
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.globalAlpha = 1;
    pts.forEach((pt, i) => {
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, i === 0 ? 5 : 4, 0, Math.PI * 2);
      ctx.fillStyle = p.panel;
      ctx.fill();
      ctx.strokeStyle = rd.color || p.accent;
      ctx.lineWidth = 1.6;
      ctx.stroke();
    });
    if (cursor.inside) {
      chipLabel(ctx, '点击添加锚点 · ↵ 完成 · esc 取消', cursor.x, cursor.y - 24, p, {});
    }
    ctx.restore();
  }
};

View.drawComments = (ctx, p) => {
  if (!View.commentsVisible) return;
  const list = (Store.doc.comments || []).filter(c => !c.resolved);
  if (!list.length) return;
  const cam = View.cam;
  ctx.save();
  list.forEach((c, i) => {
    const s = camToScreen(cam, c.x, c.y);
    if (s.x < -30 || s.y < -30 || s.x > View.w + 30 || s.y > View.h + 30) return;
    const active = (typeof UI !== 'undefined') && UI.activeThread === c.id;
    const r = active ? 12 : 10;
    ctx.save();
    if (!View.lowPower) {
      ctx.shadowColor = 'rgba(0,0,0,.4)';
      ctx.shadowBlur = 8;
      ctx.shadowOffsetY = 3;
    }
    ctx.beginPath();
    ctx.arc(s.x, s.y, r, 0, Math.PI * 2);
    ctx.fillStyle = active ? p.accent : (p.dark ? '#1c1c21' : '#fff');
    ctx.fill();
    if (!View.lowPower) ctx.restore();
    ctx.strokeStyle = p.accent;
    ctx.lineWidth = 1.6;
    ctx.stroke();
    ctx.fillStyle = active ? '#fff' : p.accent;
    ctx.font = `600 11px ${cssFont()}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(i + 1), s.x, s.y + .5);
    ctx.restore();
  });
  ctx.restore();
};

View.drawPeerSelections = (ctx, p) => {
  for (const peer of View.peers) {
    if (!peer.sel?.length) continue;
    const color = peer.color || '#ff9f0a';
    for (const id of peer.sel.slice(0, 30)) {
      const el = Store.index.get(id);
      if (!el) continue;
      const r = worldRectToScreen(elementBounds(el), View.cam);
      ctx.save();
      if (el.type === 'marker') {
        const s = camToScreen(View.cam, el.x, el.y);
        const rad = clamp(View.cam.scale * .78, 12, 21);
        ctx.beginPath();
        ctx.arc(s.x, s.y, rad, 0, Math.PI * 2);
        ctx.fillStyle = rgba(color, .10);
        ctx.fill();
        ctx.strokeStyle = rgba(color, .9);
        ctx.lineWidth = 1.6;
        ctx.stroke();
      } else {
        roundRect(ctx, r.x - 3, r.y - 3, r.w + 6, r.h + 6, 4);
        ctx.fillStyle = rgba(color, .07);
        ctx.fill();
        ctx.strokeStyle = rgba(color, .9);
        ctx.lineWidth = 1.4;
        ctx.setLineDash([5, 3]);
        ctx.stroke();
      }
      ctx.restore();
    }
    const first = Store.index.get(peer.sel[0]);
    if (first) {
      const r = worldRectToScreen(elementBounds(first), View.cam);
      chipLabel(ctx, peer.name, r.x, r.y - 12, p, { bg: rgba(color, .95), fg: '#fff', size: 9 });
    }
  }
};

View.drawPeerCursors = (ctx, p) => {
  for (const peer of View.peers) {
    if (peer.cx == null || !peer.visible) continue;
    const x = lerp(peer.cx, peer.tx ?? peer.cx, .18);
    const y = lerp(peer.cy, peer.ty ?? peer.cy, .18);
    peer.cx = x; peer.cy = y;
    const s = camToScreen(View.cam, x, y);
    const color = peer.color || '#ff9f0a';
    ctx.save();
    ctx.translate(s.x, s.y);
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(0, 17);
    ctx.lineTo(4.6, 12.6);
    ctx.lineTo(7.8, 19);
    ctx.lineTo(10.3, 17.8);
    ctx.lineTo(7.2, 11.7);
    ctx.lineTo(13, 11.4);
    ctx.closePath();
    ctx.fillStyle = color;
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,.9)';
    ctx.lineWidth = 1;
    ctx.stroke();

    ctx.font = `550 10px ${cssFont()}`;
    const label = peer.name || '协作者';
    const tw = Math.min(ctx.measureText(label).width, 90);
    const w = tw + 12, h = 17;
    let lx = 12, ly = 16;
    if (s.x + lx + w > View.w - 8) lx = -w - 12;
    if (s.y + ly + h > View.h - 8) ly = -h - 10;
    roundRect(ctx, lx, ly, w, h, 5);
    ctx.fillStyle = color;
    ctx.fill();
    ctx.fillStyle = '#fff';
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    ctx.fillText(label, lx + 6, ly + h / 2 + .5);
    if (peer.editing) {
      const label = peer.editing.label ? `正在编辑 ${peer.editing.label}` : '正在编辑';
      ctx.font = `500 9px ${cssFont()}`;
      const t = fitText(ctx, label, 130);
      const tw2 = ctx.measureText(t).width;
      roundRect(ctx, lx, ly + h + 3, tw2 + 10, 14, 4);
      ctx.fillStyle = p.dark ? 'rgba(10,10,13,.85)' : 'rgba(255,255,255,.92)';
      ctx.fill();
      ctx.fillStyle = rgba(color, .95);
      ctx.fillText(t, lx + 5, ly + h + 10.5);
    }
    ctx.restore();
  }
};

View.drawReviewMarks = (ctx, p) => {
  if (!View.review?.issues) return;
  const cam = View.cam;
  const seen = new Set();
  for (const issue of View.review.issues) {
    if (!issue.elementId || seen.has(issue.elementId)) continue;
    seen.add(issue.elementId);
    const el = Store.index.get(issue.elementId);
    if (!el) continue;
    const b = elementBounds(el);
    const r = worldRectToScreen(b, cam);
    const color = issue.sev === 'error' ? '#ff453a' : issue.sev === 'warn' ? '#ffd60a' : '#8e8e98';
    ctx.save();
    ctx.strokeStyle = rgba(color, .85);
    ctx.lineWidth = 1.4;
    ctx.setLineDash([4, 3]);
    ctx.strokeRect(r.x - 3, r.y - 3, r.w + 6, r.h + 6);
    ctx.setLineDash([]);
    const pulse = (Math.sin((View.time || 0) / 500) + 1) / 2;
    ctx.beginPath();
    ctx.arc(r.x - 3, r.y - 3, 3 + pulse * 1.6, 0, Math.PI * 2);
    ctx.fillStyle = color;
    ctx.fill();
    ctx.restore();
  }
};

/* ---------------- rulers ---------------- */
View.drawRulers = () => {
  const p = View.palette || (View.palette = readTheme());
  const cam = View.cam;
  const dpr = View.dpr;
  const cx = $('#ruler-x'), cy = $('#ruler-y');
  if (!cx || !cy) return;
  const x = cx.getContext('2d'), y = cy.getContext('2d');
  x.setTransform(dpr, 0, 0, dpr, 0, 0);
  y.setTransform(dpr, 0, 0, dpr, 0, 0);
  x.clearRect(0, 0, View.w, RULER);
  y.clearRect(0, 0, RULER, View.h);
  x.fillStyle = p.panel; x.fillRect(0, 0, View.w, RULER);
  y.fillStyle = p.panel; y.fillRect(0, 0, RULER, View.h);
  x.strokeStyle = p.separator; y.strokeStyle = p.separator;
  x.beginPath(); x.moveTo(0, RULER - .5); x.lineTo(View.w, RULER - .5); x.stroke();
  y.beginPath(); y.moveTo(RULER - .5, 0); y.lineTo(RULER - .5, View.h); y.stroke();

  const steps = [.25, .5, 1, 2, 5, 10, 20, 50, 100, 200];
  const step = steps.find(s => s * cam.scale >= 64) || 200;
  const minor = step / (step >= 1 ? 5 : 2);
  const drawAxis = (ctx2, horizontal) => {
    const start = horizontal ? cam.x : cam.y;
    const len = horizontal ? View.w : View.h;
    const px = v => (v - start) * cam.scale;
    ctx2.font = `400 9px ${cssFont()}`;
    ctx2.textBaseline = 'middle';
    ctx2.fillStyle = p.text3;
    ctx2.strokeStyle = p.dark ? 'rgba(255,255,255,.14)' : 'rgba(0,0,0,.14)';
    ctx2.lineWidth = 1;
    const v0 = Math.floor(start / minor) * minor;
    const v1 = start + len / cam.scale;
    ctx2.beginPath();
    for (let v = v0; v <= v1 + minor; v += minor) {
      const s = Math.round(px(v)) + .5;
      const major = Math.abs(v / step - Math.round(v / step)) < 1e-6;
      const tick = major ? 7 : 3.5;
      if (horizontal) { ctx2.moveTo(s, RULER); ctx2.lineTo(s, RULER - tick); }
      else { ctx2.moveTo(RULER, s); ctx2.lineTo(RULER - tick, s); }
    }
    ctx2.stroke();
    for (let v = Math.ceil(v0 / step) * step; v <= v1; v += step) {
      const s = px(v);
      if (s < -30 || s > len + 30) continue;
      const label = String(Math.round(v * 100) / 100);
      if (horizontal) {
        ctx2.textAlign = 'left';
        ctx2.fillText(label, s + 3, 7);
      } else {
        ctx2.save();
        ctx2.translate(7, s + 3);
        ctx2.rotate(-Math.PI / 2);
        ctx2.textAlign = 'left';
        ctx2.fillText(label, 0, 0);
        ctx2.restore();
      }
    }
    // cursor marker
    if (View.pointer.inside) {
      const v = horizontal ? View.pointer.wx : View.pointer.wy;
      const s = px(v);
      if (s >= 0 && s <= len) {
        ctx2.strokeStyle = p.accent;
        ctx2.beginPath();
        if (horizontal) { ctx2.moveTo(s + .5, 0); ctx2.lineTo(s + .5, RULER); }
        else { ctx2.moveTo(0, s + .5); ctx2.lineTo(RULER, s + .5); }
        ctx2.stroke();
      }
    }
  };
  drawAxis(x, true);
  drawAxis(y, false);
};

/* ---------------- minimap ---------------- */
View.drawMinimap = () => {
  const canvas = $('#minimap');
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  const dpr = Math.min(devicePixelRatio || 1, 2);
  const W = canvas.clientWidth || 188, H = canvas.clientHeight || 124;
  if (canvas.width !== Math.round(W * dpr) || canvas.height !== Math.round(H * dpr)) {
    canvas.width = Math.round(W * dpr);
    canvas.height = Math.round(H * dpr);
  }
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const p = View.palette || readTheme();
  ctx.fillStyle = p.panel;
  ctx.fillRect(0, 0, W, H);
  const pad = 8;
  const b = docBounds(Store.doc);
  const s = Math.min((W - pad * 2) / Math.max(b.w, 4), (H - pad * 2) / Math.max(b.h, 4));
  const ox = pad + (W - pad * 2 - b.w * s) / 2 - b.x * s;
  const oy = pad + (H - pad * 2 - b.h * s) / 2 - b.y * s;
  const mapX = x => x * s + ox;
  const mapY = y => y * s + oy;

  // regions
  for (const el of Store.doc.elements) {
    if (el._del || el.hide) continue;
    const layer = Store.doc.layers.find(l => l.id === el.layer);
    if (layer?.visible === false) continue;
    if (el.type === 'region') {
      ctx.fillStyle = rgba(REGION_TONES[el.tone]?.color || '#888', .12);
      ctx.fillRect(mapX(el.x), mapY(el.y), el.w * s, el.h * s);
    } else if (el.type === 'platform') {
      ctx.fillStyle = rgba(MATERIALS[el.material]?.base || '#999', .85);
      ctx.fillRect(mapX(el.x), mapY(el.y), Math.max(1, el.w * s), Math.max(1, el.h * s));
    } else if (el.type === 'route') {
      ctx.strokeStyle = rgba(ROUTE_KINDS[el.kind]?.color || '#5ac8fa', .8);
      ctx.lineWidth = 1;
      ctx.beginPath();
      el.points.forEach((pt, i) => i ? ctx.lineTo(mapX(pt.x), mapY(pt.y)) : ctx.moveTo(mapX(pt.x), mapY(pt.y)));
      ctx.stroke();
    } else if (el.type === 'marker') {
      ctx.beginPath();
      ctx.arc(mapX(el.x), mapY(el.y), 1.8, 0, Math.PI * 2);
      ctx.fillStyle = MARKER_KINDS[el.kind]?.color || '#fff';
      ctx.fill();
    } else if (el.type === 'ramp') {
      ctx.fillStyle = rgba(MATERIALS[el.material]?.base || '#999', .5);
      ctx.beginPath();
      ctx.moveTo(mapX(el.a.x), mapY(el.a.y));
      ctx.lineTo(mapX(el.b.x), mapY(el.b.y));
      ctx.lineTo(mapX(el.b.x), mapY(el.b.y + el.depth));
      ctx.lineTo(mapX(el.a.x), mapY(el.a.y + el.depth));
      ctx.closePath();
      ctx.fill();
    }
  }

  // viewport
  const vw = View.visibleWorld();
  const vx = mapX(vw.x), vy = mapY(vw.y);
  const vwid = vw.w * s, vhei = vw.h * s;
  ctx.fillStyle = rgba(p.accent, .08);
  ctx.fillRect(vx, vy, vwid, vhei);
  ctx.strokeStyle = rgba(p.accent, .9);
  ctx.lineWidth = 1.2;
  ctx.strokeRect(vx + .5, vy + .5, vwid, vhei);
  const label = $('#minimap-scale');
  if (label) label.textContent = Store.doc.elements.length ? `${fmtNum(Math.round(View.cam.scale * 100 / 24))}%` : '空地图';
};

/* ---------------- PNG export ---------------- */
View.renderExport = (opts = {}) => {
  const doc = Store.doc;
  const includeNotes = !!opts.includeNotes;
  const bounds = (() => {
    let out = null;
    for (const el of doc.elements) {
      if (el._del || el.hide) continue;
      const layer = doc.layers.find(l => l.id === el.layer);
      if (layer?.visible === false) continue;
      if (!includeNotes && (el.type === 'note' || el.layer === 'notes')) continue;
      out = out ? rectUnion(out, elementBounds(el)) : { ...elementBounds(el) };
    }
    return out || docBounds(doc);
  })();
  const b = bounds;
  const scale = opts.scale || clamp(2200 / Math.max(b.w, 30), 12, 44);
  const margin = 54;
  const titleH = 86;
  const legendH = 54;
  const w = Math.ceil(b.w * scale + margin * 2);
  const h = Math.ceil(b.h * scale + margin * 2 + titleH + legendH);
  const canvas = document.createElement('canvas');
  canvas.width = w; canvas.height = h;
  const ctx = canvas.getContext('2d');
  const dark = document.body.dataset.theme === 'dark';
  const p = View.palette || readTheme();
  const cam = { x: b.x - margin / scale, y: b.y - (margin + titleH) / scale, scale };
  ctx.fillStyle = dark ? '#0b0b0e' : '#ffffff';
  ctx.fillRect(0, 0, w, h);
  const grad = ctx.createLinearGradient(0, 0, w, h);
  grad.addColorStop(0, dark ? 'rgba(20,22,28,.9)' : 'rgba(245,248,255,.9)');
  grad.addColorStop(1, dark ? 'rgba(8,8,11,1)' : 'rgba(255,255,255,1)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);

  // grid (light)
  ctx.save();
  ctx.strokeStyle = dark ? 'rgba(255,255,255,.05)' : 'rgba(0,0,0,.05)';
  ctx.lineWidth = 1;
  const step = 5;
  for (let x = Math.floor(b.x / step) * step; x < b.x + b.w + step; x += step) {
    const sx = (x - cam.x) * scale;
    ctx.beginPath(); ctx.moveTo(sx, 0); ctx.lineTo(sx, h); ctx.stroke();
  }
  for (let y = Math.floor(b.y / step) * step; y < b.y + b.h + step; y += step) {
    const sy = (y - cam.y) * scale;
    ctx.beginPath(); ctx.moveTo(0, sy); ctx.lineTo(w, sy); ctx.stroke();
  }
  ctx.restore();

  const saved = { cam: View.cam, time: View.time, lowPower: View.lowPower, exportMode: View.exportMode, textMul: View.textMul };
  View.exportMode = true;
  View.textMul = clamp(scale / 26, 1, 2);
  View.cam = cam;
  View.time = 0;
  View.lowPower = false;
  for (const layer of [...doc.layers].reverse()) {
    if (!layer.visible) continue;
    if (!includeNotes && (layer.id === 'notes' || layer.name === '标注')) continue;
    for (const el of Store.doc.elements) {
      if (el.layer !== layer.id || el.hide || el._del) continue;
      if (!includeNotes && el.type === 'note') continue;
      View.drawElement(ctx, el, elementBounds(el), p);
    }
  }
  View.cam = saved.cam; View.time = saved.time; View.lowPower = saved.lowPower;

  // title
  ctx.fillStyle = dark ? '#f2f2f5' : '#15151a';
  ctx.font = `600 ${Math.round(30 * (View.textMul || 1) * 1.1)}px ${cssFont()}`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.fillText(doc.name, margin, 68);
  ctx.font = `400 ${Math.round(12 * (View.textMul || 1) * 1.15)}px ${cssFont()}`;
  ctx.fillStyle = dark ? 'rgba(255,255,255,.42)' : 'rgba(0,0,0,.45)';
  const stats = docStats(doc);
  const shownCount = doc.elements.filter(el => !el._del && (includeNotes || el.type !== 'note')).length;
  ctx.fillText(`${shownCount} 个元素 · ${stats.byType.marker} 个标记 · ${stats.byType.route} 条路线 · 预计 ${fmtDuration(stats.estSeconds)}`, margin, 94);

  // legend
  const kinds = Object.entries(MARKER_KINDS).filter(([k]) => doc.elements.some(e => e.type === 'marker' && e.kind === k));
  const routes = Object.entries(ROUTE_KINDS).filter(([k]) => doc.elements.some(e => e.type === 'route' && e.kind === k));
  let lx = margin;
  const ly = h - 26;
  ctx.font = `500 ${Math.round(10.5 * (View.textMul || 1) * 1.2)}px ${cssFont()}`;
  ctx.textBaseline = 'middle';
  for (const [k, def] of kinds) {
    ctx.beginPath();
    ctx.arc(lx + 4, ly, 4, 0, Math.PI * 2);
    ctx.strokeStyle = def.color;
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.fillStyle = dark ? 'rgba(255,255,255,.6)' : 'rgba(0,0,0,.55)';
    ctx.textAlign = 'left';
    ctx.fillText(def.label, lx + 12, ly + .5);
    lx += ctx.measureText(def.label).width + 34 * (View.textMul || 1);
    if (lx > w - 120) break;
  }
  for (const [k, def] of routes) {
    ctx.strokeStyle = def.color;
    ctx.lineWidth = 2;
    ctx.setLineDash(def.dash);
    ctx.beginPath(); ctx.moveTo(lx, ly); ctx.lineTo(lx + 16, ly); ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = dark ? 'rgba(255,255,255,.6)' : 'rgba(0,0,0,.55)';
    ctx.fillText(def.label, lx + 22, ly + .5);
    lx += ctx.measureText(def.label).width + 44 * (View.textMul || 1);
    if (lx > w - 100) break;
  }
  ctx.textAlign = 'right';
  ctx.fillStyle = dark ? 'rgba(255,255,255,.28)' : 'rgba(0,0,0,.32)';
  ctx.font = `400 ${Math.round(9.5 * (View.textMul || 1) * 1.2)}px ${cssFont()}`;
  ctx.fillText('Snowline Studio', w - margin, ly + .5);
  View.exportMode = saved.exportMode;
  View.textMul = saved.textMul;
  return canvas;
};

/* ---------------- helpers ---------------- */
function cssFont() {
  return '-apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif';
}

View.resetCursor = () => {
  const el = $('#scene');
  if (!el) return;
  delete el.dataset.cursor;
};
View.setCursor = kind => {
  const el = $('#scene');
  if (!el) return;
  if (kind) el.dataset.cursor = kind;
  else delete el.dataset.cursor;
};
