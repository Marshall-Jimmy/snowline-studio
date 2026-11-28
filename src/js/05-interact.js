/* =========================================================================
   05 · interact — pointer tools, snapping, keyboard, camera gestures
   ========================================================================= */

const BASE_SCALE = 24;

const Pointer = {
  id: null,
  down: false,
  start: { x: 0, y: 0 },
  last: { x: 0, y: 0 },
  lastT: 0,
  world: { x: 0, y: 0 },
  downWorld: { x: 0, y: 0 },
  drag: null,
  pointers: new Map(),
  pinch: null,
  space: false,
  alt: false,
  shift: false,
  meta: false,
  velocity: { x: 0, y: 0 },
  longPress: 0,
  moved: false
};

function localPoint(e) {
  const r = View.canvas.getBoundingClientRect();
  return { x: e.clientX - r.left, y: e.clientY - r.top };
}

function pointerWorld(sp) {
  return camToWorld(View.cam, sp.x, sp.y);
}

function isEditable(target) {
  const el = target?.closest?.('input, textarea, [contenteditable="true"], select');
  return !!el;
}

/* ---------------- hit testing ---------------- */
function layerOf(el) { return Store.doc.layers.find(l => l.id === el.layer); }
function isInteractive(el) {
  if (!el || el._del || el.hide) return false;
  const layer = layerOf(el);
  if (layer && layer.visible === false) return false;
  return true;
}

function hitTest(w, { ignoreLocked = false, tolerance = 0 } = {}) {
  const els = View.sceneList();
  const tol = (tolerance || 7) / View.cam.scale;
  for (let i = els.length - 1; i >= 0; i--) {
    const el = els[i];
    if (!isInteractive(el)) continue;
    if (!ignoreLocked && (el.lock || layerOf(el)?.locked)) continue;
    const b = elementBounds(el);
    if (el.type === 'marker') {
      if (Math.hypot(w.x - el.x, w.y - el.y) < Math.max(.8, 13 / View.cam.scale)) return el;
    } else if (el.type === 'route') {
      if (distToPolyline(w, el.points) < Math.max(.35, 9 / View.cam.scale)) return el;
    } else if (el.type === 'ramp') {
      const pts = [el.a, el.b, { x: el.b.x, y: el.b.y + el.depth }, { x: el.a.x, y: el.a.y + el.depth }];
      if (pointInPoly(w, pts)) return el;
    } else {
      if (rectContains({ x: b.x, y: b.y, w: b.w, h: b.h }, w, tol)) return el;
    }
  }
  return null;
}

function hitHandle(s, world) {
  const handles = View.selectionHandles();
  if (!handles) return null;
  for (const [key, h] of Object.entries(handles)) {
    const d = Math.hypot(s.x - h.x, s.y - h.y);
    if (d < (key === 'd' ? 10 : 8)) return key;
  }
  return null;
}

function routePointAt(el, world) {
  if (el?.type !== 'route') return -1;
  const tol = 10 / View.cam.scale;
  let idx = -1, best = tol;
  el.points.forEach((p, i) => {
    const d = Math.hypot(p.x - world.x, p.y - world.y);
    if (d < best) { best = d; idx = i; }
  });
  return idx;
}

function routeSegmentAt(el, world) {
  if (el?.type !== 'route') return -1;
  const tol = 10 / View.cam.scale;
  let idx = -1, best = tol;
  for (let i = 0; i < el.points.length - 1; i++) {
    const d = pointSegDist(world, el.points[i], el.points[i + 1]);
    if (d < best) { best = d; idx = i; }
  }
  return idx;
}

function nearestMarker(w, radius = 1.4) {
  let best = null, dist = radius;
  for (const el of Store.doc.elements) {
    if (el.type !== 'marker' || !isInteractive(el)) continue;
    const d = Math.hypot(el.x - w.x, el.y - w.y);
    if (d < dist) { dist = d; best = el; }
  }
  return best;
}

/* ---------------- snapping ---------------- */
function snapTargets(exclude = new Set()) {
  const xs = [], ys = [];
  for (const el of Store.doc.elements) {
    if (exclude.has(el.id) || !isInteractive(el)) continue;
    const b = elementBounds(el);
    xs.push(b.x, b.x + b.w / 2, b.x + b.w);
    ys.push(b.y, b.y + b.h / 2, b.y + b.h);
  }
  return { xs, ys };
}

function snapThreshold() { return 7 / View.cam.scale; }

function bestDelta(values, targets, threshold) {
  let best = 0, bestAbs = threshold, hit = null;
  for (const v of values) {
    for (const t of targets) {
      const d = t - v;
      const a = Math.abs(d);
      if (a < bestAbs) { bestAbs = a; best = d; hit = t; }
    }
  }
  return { d: best, hit, found: hit != null };
}

function computeMoveSnap(bbox, dx, dy, targets) {
  if (!Store.doc.settings.snap) return { dx, dy, guides: [] };
  const grid = Store.doc.settings.grid || 1;
  const th = snapThreshold();
  const b = { x: bbox.x + dx, y: bbox.y + dy, w: bbox.w, h: bbox.h };
  const xVals = [b.x, b.x + b.w / 2, b.x + b.w];
  const yVals = [b.y, b.y + b.h / 2, b.y + b.h];

  const xElem = bestDelta(xVals, targets.xs, th);
  const yElem = bestDelta(yVals, targets.ys, th);

  let snapX = xElem.found ? xElem.d : 0;
  let snapY = yElem.found ? yElem.d : 0;
  let gx = null, gy = null;
  const gridX = Math.round(b.x / grid) * grid - b.x;
  const gridY = Math.round(b.y / grid) * grid - b.y;
  if (!xElem.found && Math.abs(gridX) <= th) { snapX = gridX; gx = Math.round(b.x / grid) * grid; }
  if (!yElem.found && Math.abs(gridY) <= th) { snapY = gridY; gy = Math.round(b.y / grid) * grid; }

  const guides = [];
  if (xElem.found) guides.push({ axis: 'x', pos: xElem.hit });
  else if (gx != null) guides.push({ axis: 'x', pos: gx });
  if (yElem.found) guides.push({ axis: 'y', pos: yElem.hit });
  else if (gy != null) guides.push({ axis: 'y', pos: gy });
  return { dx: dx + snapX, dy: dy + snapY, guides };
}

function snapValue(v, targets, grid, axis) {
  const th = snapThreshold();
  const res = bestDelta([v], axis === 'x' ? targets.xs : targets.ys, th);
  if (res.found) return { v: v + res.d, guide: res.hit, snapped: true };
  const g = Math.round(v / grid) * grid;
  if (Math.abs(g - v) <= th) return { v: g, guide: g, snapped: true };
  return { v, guide: null, snapped: false };
}

/* ---------------- transactions for drag ---------------- */
function moveFieldsFrom(el, dx, dy) {
  if (el.type === 'route') return { points: el.points.map(p => ({ ...p, x: round(p.x + dx, 3), y: round(p.y + dy, 3) })) };
  if (el.type === 'ramp') return { a: { x: round(el.a.x + dx, 3), y: round(el.a.y + dy, 3) }, b: { x: round(el.b.x + dx, 3), y: round(el.b.y + dy, 3) } };
  if (el.type === 'marker') return { x: round(el.x + dx, 3), y: round(el.y + dy, 3) };
  return { x: round(el.x + dx, 3), y: round(el.y + dy, 3) };
}

/* ---------------- pointer handling ---------------- */
function onPointerDown(e) {
  if (e.button === 2) return;
  if (typeof Collab !== 'undefined') Collab.stopFollow();
  View.markActive();
  const s = localPoint(e);
  const w = pointerWorld(s);
  Pointer.pointers.set(e.pointerId, { x: s.x, y: s.y });
  Pointer.alt = e.altKey; Pointer.shift = e.shiftKey; Pointer.meta = e.metaKey || e.ctrlKey;

  if (Pointer.pointers.size === 2) {
    abortDrag();
    beginPinch();
    return;
  }
  if (Pointer.pointers.size > 2) return;

  Pointer.id = e.pointerId;
  Pointer.down = true;
  Pointer.start = s;
  Pointer.last = s;
  Pointer.lastT = nowMs();
  Pointer.downWorld = w;
  Pointer.moved = false;
  Pointer.velocity = { x: 0, y: 0 };

  try { View.canvas.setPointerCapture(e.pointerId); } catch { /* noop */ }
  UI.closeContextMenu();
  UI.closePalette();

  const touch = e.pointerType === 'touch';
  const wantPan = Store.tool === 'pan' || Pointer.space || e.button === 1;

  if (wantPan) { beginPan(s); return; }

  if (Store.tool === 'route') {
    addRoutePoint(w, e);
    return;
  }

  if (Store.tool === 'marker') { placeMarker(w); return; }
  if (Store.tool === 'note') { placeNote(w); return; }
  if (Store.tool === 'comment') { UI.openCommentComposer(w, s); return; }
  if (Store.tool === 'eyedropper') { pickAt(w); return; }
  if (Store.tool === 'region' || Store.tool === 'platform') { beginBoxDraw(w); return; }
  if (Store.tool === 'ramp') { beginRampDraw(w); return; }

  // select tool
  const selectedSingle = Store.selection.length === 1 ? Store.index.get(Store.selection[0]) : null;
  if (selectedSingle?.type === 'route') {
    const pi = routePointAt(selectedSingle, w);
    if (pi >= 0) {
      if (e.altKey) {
        if (selectedSingle.points.length > 2) {
          Store.updateElement(selectedSingle.id, { points: selectedSingle.points.filter((_, i) => i !== pi) }, '删除锚点');
          toast('已删除一个锚点');
        } else toast('路线至少保留两个点', 'warn');
        return;
      }
      beginRoutePointDrag(selectedSingle, pi, s);
      return;
    }
  }

  const handle = hitHandle(s, w);
  if (handle && selectedSingle) { beginResize(selectedSingle, handle, w); return; }

  const hit = hitTest(w, { ignoreLocked: false });
  if (hit) {
    if (e.shiftKey) {
      Store.select(hit.id, { toggle: true });
    } else if (!Store.selection.includes(hit.id)) {
      Store.select(hit.id);
    }
    if (hit.lock || layerOf(hit)?.locked) {
      toast('这个元素已锁定，按 ⌘L 解锁', 'warn');
      return;
    }
    beginMove(s, w);
    return;
  }

  // empty
  if (touch) { beginPan(s); return; }
  if (!e.shiftKey) Store.select([]);
  beginMarquee(w);
}

function beginPan(s) {
  Pointer.drag = { kind: 'pan', start: s, cam: { ...View.cam }, moved: false, last: s, lastT: nowMs() };
  View.setCursor('grabbing');
}

function beginMove(screen, world) {
  const selected = Store.selected();
  if (!selected.length) return;
  const originals = selected.map(el => ({ el, snap: deepClone(el) }));
  const bbox = originals.reduce((acc, { snap }) => rectUnion(acc, elementBounds(snap)), null);
  const exclude = new Set(selected.map(e => e.id));
  const targets = snapTargets(exclude);
  Store.begin(selected.length > 1 ? `移动 ${selected.length} 个元素` : '移动元素');
  Pointer.drag = {
    kind: 'move', start: world, screen, originals, bbox, targets,
    moved: false, altCopied: false, baseSelection: selected.map(e => e.id)
  };
  View.setCursor('move');
}

function beginResize(el, handle, world) {
  Store.begin('调整尺寸');
  Pointer.drag = {
    kind: 'resize', handle, el, start: world,
    bbox: elementBounds(el),
    original: deepClone(el),
    targets: snapTargets(new Set([el.id])),
    moved: false
  };
}

function beginRoutePointDrag(el, index, screen) {
  Store.begin('移动锚点');
  Pointer.drag = {
    kind: 'route-point', el, index, start: screen,
    original: deepClone(el.points), moved: false,
    targets: snapTargets(new Set([el.id]))
  };
}

function beginMarquee(world) {
  Pointer.drag = { kind: 'marquee', start: world, cur: world, additive: Pointer.shift, base: [...Store.selection], moved: false };
  View.marquee = { x1: world.x, y1: world.y, x2: world.x, y2: world.y };
}

function beginBoxDraw(world) {
  const p = Store.toolPresets;
  const color = Store.tool === 'region'
    ? (REGION_TONES[p.regionTone || 'blue']?.color)
    : (MATERIALS[p.platform]?.base);
  Pointer.drag = { kind: 'draw-box', start: world, cur: world, moved: false, type: Store.tool };
  View.draft = { type: 'box', x1: world.x, y1: world.y, x2: world.x, y2: world.y, color };
  View.setCursor('crosshair');
}

function beginRampDraw(world) {
  const color = MATERIALS[Store.toolPresets.ramp]?.base;
  Pointer.drag = { kind: 'draw-ramp', start: world, cur: world, moved: false };
  View.draft = { type: 'line', x1: world.x, y1: world.y, x2: world.x, y2: world.y, color };
  View.setCursor('crosshair');
}

/* draw helpers */
function placeMarker(world) {
  const kind = Store.toolPresets.marker || 'checkpoint';
  const existing = nearestMarker(world, .9);
  if (existing) {
    Store.select(existing.id);
    toast('这里已经有一个标记', 'warn');
    return;
  }
  const p = { x: Math.round(world.x * 2) / 2, y: Math.round(world.y * 2) / 2 };
  const count = Store.doc.elements.filter(e => e.type === 'marker' && e.kind === kind).length;
  const baseName = MARKER_KINDS[kind]?.label || '标记';
  const el = makeElement('marker', {
    x: p.x, y: p.y, kind,
    name: count ? `${baseName} ${count + 1}` : baseName,
    layer: 'markers',
    z: nextZ(Store.doc, 'markers')
  }, Store.doc);
  Store.addElement(el);
  View.markActive();
  View.request();
}

function placeNote(world) {
  const tone = Store.toolPresets.note || 'amber';
  const el = makeElement('note', {
    x: round(world.x), y: round(world.y), w: 10, h: 6, tone,
    name: '设计备注', text: '写下设计意图…', layer: 'notes',
    z: nextZ(Store.doc, 'notes')
  }, Store.doc);
  Store.addElement(el);
  setTimeout(() => UI.focusName(), 60);
}

function pickAt(world) {
  const hit = hitTest(world, { ignoreLocked: true });
  if (!hit) { toast('这里没有可拾取的元素', 'warn'); return; }
  if (hit.type === 'platform') { Store.toolPresets.platform = hit.material; UI.setTool('platform'); }
  else if (hit.type === 'ramp') { Store.toolPresets.ramp = hit.material; UI.setTool('ramp'); }
  else if (hit.type === 'region') { Store.toolPresets.regionTone = hit.tone; UI.setTool('region'); }
  else if (hit.type === 'marker') { Store.toolPresets.marker = hit.kind; UI.setTool('marker'); }
  else if (hit.type === 'note') { Store.toolPresets.note = hit.tone; UI.setTool('note'); }
  toast(`已拾取 ${TYPES[hit.type]} 的样式`, { duration: 1600 });
  View.setCursor('crosshair');
}

/* route drafting */
function addRoutePoint(world, e) {
  const rd = View.routeDraft;
  const pts = rd?.points || [];
  if (pts.length >= 2 && Math.hypot(pts[0].x - world.x, pts[0].y - world.y) < 10 / View.cam.scale) {
    finishRoute();
    return;
  }
  const marker = nearestMarker(world, 1.3);
  const point = marker
    ? { x: marker.x, y: marker.y, markerId: marker.id }
    : { x: round(world.x, 2), y: round(world.y, 2) };
  if (pts.length && Math.hypot(pts.at(-1).x - point.x, pts.at(-1).y - point.y) < .1) return;
  if (!rd) {
    const kind = Store.toolPresets.route || 'main';
    View.routeDraft = { points: [], color: ROUTE_KINDS[kind]?.color, kindDash: ROUTE_KINDS[kind]?.dash || [], kind };
  }
  View.routeDraft.points.push(point);
  View.setCursor('crosshair');
  View.request();
}

function finishRoute() {
  const rd = View.routeDraft;
  View.routeDraft = null;
  if (!rd || rd.points.length < 2) { toast('路线至少需要两个点', 'warn'); View.request(); return; }
  const kind = rd.kind || 'main';
  const count = Store.doc.elements.filter(e => e.type === 'route' && e.kind === kind).length;
  const el = makeElement('route', {
    points: rd.points, kind, twoWay: false,
    name: `${ROUTE_KINDS[kind].label}${count ? ' ' + (count + 1) : ''}`,
    layer: 'routes', z: nextZ(Store.doc, 'routes')
  }, Store.doc);
  Store.addElement(el);
  toast('路线已创建');
}

function cancelRoute() {
  View.routeDraft = null;
  View.request();
}

/* pointer move */
function onPointerMove(e) {
  const s = localPoint(e);
  const w = pointerWorld(s);
  View.pointer = { x: s.x, y: s.y, wx: w.x, wy: w.y, inside: true };
  if (Pointer.pointers.has(e.pointerId)) Pointer.pointers.set(e.pointerId, { x: s.x, y: s.y });
  View.markActive();

  if (Pointer.pinch) { updatePinch(); return; }

  const drag = Pointer.drag;
  if (drag) {
    const dxs = s.x - Pointer.start.x, dys = s.y - Pointer.start.y;
    if (!drag.moved && Math.hypot(dxs, dys) > 2.5) { drag.moved = true; Pointer.moved = true; }
    if (drag.kind === 'pan') {
      const now = nowMs();
      const dt = Math.max(1, now - (Pointer.lastT || now));
      Pointer.velocity = { x: (s.x - Pointer.last.x) / dt, y: (s.y - Pointer.last.y) / dt };
      Pointer.last = s; Pointer.lastT = now;
      View.cam.x = drag.cam.x - (s.x - drag.start.x) / View.cam.scale;
      View.cam.y = drag.cam.y - (s.y - drag.start.y) / View.cam.scale;
      View.request();
      View.drawRulers();
      return;
    }
    if (drag.kind === 'move') {
      updateMove(w);
      return;
    }
    if (drag.kind === 'resize') { updateResize(w); return; }
    if (drag.kind === 'route-point') { updateRoutePoint(w); return; }
    if (drag.kind === 'marquee') {
      drag.cur = w;
      View.marquee = { x1: drag.start.x, y1: drag.start.y, x2: w.x, y2: w.y };
      View.request();
      return;
    }
    if (drag.kind === 'draw-box' || drag.kind === 'draw-ramp') {
      drag.cur = w;
      let x2 = w.x, y2 = w.y;
      if (e.shiftKey && drag.kind === 'draw-box') {
        const size = Math.max(Math.abs(x2 - drag.start.x), Math.abs(y2 - drag.start.y));
        x2 = drag.start.x + Math.sign(x2 - drag.start.x || 1) * size;
        y2 = drag.start.y + Math.sign(y2 - drag.start.y || 1) * size;
      }
      View.draft = { type: drag.kind === 'draw-box' ? 'box' : 'line', x1: drag.start.x, y1: drag.start.y, x2, y2, color: View.draft?.color };
      View.request();
      return;
    }
  }

  if (View.routeDraft) { View.request(); updateHover(s, w); return; }
  updateHover(s, w);
}

function updateMove(w) {
  const drag = Pointer.drag;
  let dx = w.x - drag.start.x;
  let dy = w.y - drag.start.y;
  if (Pointer.shift) {
    if (Math.abs(dx) > Math.abs(dy)) dy = 0; else dx = 0;
  }
  let guides = [];
  if (!Pointer.alt) {
    const snap = computeMoveSnap(drag.bbox, dx, dy, drag.targets);
    dx = snap.dx; dy = snap.dy; guides = snap.guides;
  } else {
    const grid = Store.doc.settings.grid || 1;
    dx = Math.round(dx / grid) * grid;
    dy = Math.round(dy / grid) * grid;
  }
  View.guides = guides;
  for (const { el, snap } of drag.originals) {
    Store.txUpdate(el.id, moveFieldsFrom(snap, dx, dy));
  }
  UI.updateLiveSelectionInfo();
  View.request();
  View.drawRulers();
}

function updateResize(w) {
  const drag = Pointer.drag;
  const { handle, original } = drag;
  if (original.type === 'ramp') {
    if (handle === 'd') {
      const baseY = Math.max(original.a.y, original.b.y);
      const depth = clamp(round(w.y - baseY, 2), .4, 1000);
      Store.txUpdate(original.id, { depth });
    } else {
      const p = { x: round(w.x, 2), y: round(w.y, 2) };
      const patch = handle === 'a' ? { a: p } : { b: p };
      Store.txUpdate(original.id, patch);
    }
    View.request();
    return;
  }
  if (original.type === 'marker' || original.type === 'route') return;
  const b = drag.bbox;
  let x1 = b.x, y1 = b.y, x2 = b.x + b.w, y2 = b.y + b.h;
  if (handle.includes('w')) x1 = w.x;
  if (handle.includes('e')) x2 = w.x;
  if (handle.includes('n')) y1 = w.y;
  if (handle.includes('s')) y2 = w.y;
  if (Pointer.shift && handle.length === 2) {
    const ratio = b.w / Math.max(b.h, .001);
    const wd = Math.abs(x2 - x1), hd = Math.abs(y2 - y1);
    if (wd / Math.max(hd, .001) > ratio) {
      const nh = wd / ratio;
      y2 = y1 + Math.sign(y2 - y1 || 1) * nh;
    } else {
      const nw = hd * ratio;
      x2 = x1 + Math.sign(x2 - x1 || 1) * nw;
    }
  }
  const grid = Store.doc.settings.grid || 1;
  const targets = drag.targets;
  if (Store.doc.settings.snap) {
    if (handle.includes('w') || handle.includes('e')) {
      const sv = snapValue(handle.includes('w') ? x1 : x2, targets, grid, 'x');
      if (handle.includes('w')) x1 = sv.v; else x2 = sv.v;
      if (sv.snapped) View.guides = [{ axis: 'x', pos: sv.guide }];
    }
    if (handle.includes('n') || handle.includes('s')) {
      const sv = snapValue(handle.includes('n') ? y1 : y2, targets, grid, 'y');
      if (handle.includes('n')) y1 = sv.v; else y2 = sv.v;
      View.guides = [...View.guides.filter(g => g.axis !== 'y'), ...(sv.snapped ? [{ axis: 'y', pos: sv.guide }] : [])];
    }
  } else {
    x1 = Math.round(x1 / grid) * grid; x2 = Math.round(x2 / grid) * grid;
    y1 = Math.round(y1 / grid) * grid; y2 = Math.round(y2 / grid) * grid;
  }
  if (x2 < x1) [x1, x2] = [x2, x1];
  if (y2 < y1) [y1, y2] = [y2, y1];
  const minW = .5, minH = .4;
  if (x2 - x1 < minW) { if (handle.includes('w')) x1 = x2 - minW; else x2 = x1 + minW; }
  if (y2 - y1 < minH) { if (handle.includes('n')) y1 = y2 - minH; else y2 = y1 + minH; }
  Store.txUpdate(original.id, { x: round(x1, 2), y: round(y1, 2), w: round(x2 - x1, 2), h: round(y2 - y1, 2) });
  UI.updateLiveSelectionInfo();
  View.request();
  View.drawRulers();
}

function updateRoutePoint(w) {
  const drag = Pointer.drag;
  let p = { x: round(w.x, 2), y: round(w.y, 2) };
  if (Store.doc.settings.snap && !Pointer.alt) {
    const marker = nearestMarker(w, 1.2);
    if (marker) p = { x: marker.x, y: marker.y, markerId: marker.id };
    else {
      const sv = snapValue(p.x, drag.targets, Store.doc.settings.grid || 1, 'x');
      p.x = sv.v;
      View.guides = sv.snapped ? [{ axis: 'x', pos: sv.guide }] : [];
    }
  }
  const points = drag.original.map((pt, i) => i === drag.index ? { ...pt, ...p } : pt);
  Store.txUpdate(drag.el.id, { points });
  View.request();
}

function updateHover(s, w) {
  const handle = hitHandle(s, w);
  const selectedSingle = Store.selection.length === 1 ? Store.index.get(Store.selection[0]) : null;
  let cursor = '';
  let hoverId = null;

  if (handle) {
    cursor = handle.includes('w') || handle.includes('e') ? (handle.length === 1 ? 'ew-resize' : (handle === 'nw' || handle === 'se' ? 'nwse-resize' : 'nesw-resize'))
      : handle.includes('n') || handle.includes('s') ? 'ns-resize' : 'crosshair';
    if (handle === 'a' || handle === 'b' || handle === 'd') cursor = 'crosshair';
  } else if (Store.tool === 'select' && selectedSingle?.type === 'route' && routePointAt(selectedSingle, w) >= 0) {
    cursor = 'move';
  } else {
    const hit = hitTest(w);
    if (hit) hoverId = hit.id;
    if (Store.tool === 'select') cursor = hit ? (hit.lock || layerOf(hit)?.locked ? 'not-allowed' : 'move') : '';
    else if (Store.tool === 'pan' || Pointer.space) cursor = 'grab';
    else cursor = 'crosshair';
  }

  if (View.hoverId !== hoverId) {
    View.hoverId = hoverId;
    View.request();
  }
  View.setCursor(cursor || (Store.tool === 'select' ? '' : 'crosshair'));
  const coord = $('#status-coords');
  if (coord) coord.textContent = `X ${fmtNum(w.x, 2)}   Y ${fmtNum(w.y, 2)}`;
  View.drawRulers();
  if (hoverId) {
    const el = Store.index.get(hoverId);
    if (el) UI.setCrumb(null, el);
  } else UI.setCrumb(null, null);
}

/* pointer up */
function onPointerUp(e) {
  const s = localPoint(e);
  const w = pointerWorld(s);
  Pointer.pointers.delete(e.pointerId);
  if (Pointer.pinch) {
    if (Pointer.pointers.size < 2) { Pointer.pinch = null; }
    if (Pointer.pointers.size === 0) { Pointer.down = false; Pointer.drag = null; }
    return;
  }
  const drag = Pointer.drag;
  Pointer.drag = null;
  Pointer.down = false;

  if (drag?.kind === 'pan') {
    const v = Pointer.velocity;
    if (Math.hypot(v.x, v.y) > .25 && motionOK()) {
      const cam = View.cam;
      gsap.to(cam, {
        x: cam.x - v.x * 90 / cam.scale,
        y: cam.y - v.y * 90 / cam.scale,
        duration: .65, ease: 'power3.out', overwrite: true, onUpdate: () => { View.request(); View.drawRulers(); }
      });
    }
    View.setCursor(Store.tool === 'pan' || Pointer.space ? 'grab' : '');
    return;
  }
  if (!drag) return;

  if (drag.kind === 'move') {
    if (!drag.moved) { Store.cancel(); }
    else { Store.commit(); UI.afterCommit('移动元素'); }
    View.guides = [];
    View.request();
    View.setCursor('move');
    return;
  }
  if (drag.kind === 'resize' || drag.kind === 'route-point') {
    Store.commit();
    View.guides = [];
    UI.afterCommit('调整');
    View.request();
    return;
  }
  if (drag.kind === 'marquee') {
    View.marquee = null;
    const b = {
      x: Math.min(drag.start.x, drag.cur.x), y: Math.min(drag.start.y, drag.cur.y),
      w: Math.abs(drag.cur.x - drag.start.x), h: Math.abs(drag.cur.y - drag.start.y)
    };
    if (b.w > 2 / View.cam.scale && b.h > 2 / View.cam.scale) {
      const ids = [];
      for (const el of Store.doc.elements) {
        if (!isInteractive(el)) continue;
        if (layerOf(el)?.locked) continue;
        const eb = elementBounds(el);
        if (rectIntersect(eb, b)) ids.push(el.id);
      }
      const base = drag.additive ? drag.base : [];
      Store.select([...new Set([...base, ...ids])]);
    }
    View.request();
    return;
  }
  if (drag.kind === 'draw-box') {
    const color = View.draft?.color;
    View.draft = null;
    let x1 = Math.min(drag.start.x, drag.cur.x), y1 = Math.min(drag.start.y, drag.cur.y);
    let x2 = Math.max(drag.start.x, drag.cur.x), y2 = Math.max(drag.start.y, drag.cur.y);
    if (x2 - x1 < .4 || y2 - y1 < .4) { x1 = drag.start.x; y1 = drag.start.y; x2 = x1 + 6; y2 = y1 + 4; }
    const grid = Store.doc.settings.grid || 1;
    if (Store.doc.settings.snap) {
      x1 = Math.round(x1 / grid) * grid; y1 = Math.round(y1 / grid) * grid;
      x2 = Math.round(x2 / grid) * grid; y2 = Math.round(y2 / grid) * grid;
    }
    const type = drag.type;
    const patch = {
      x: round(x1, 2), y: round(y1, 2), w: round(Math.max(.5, x2 - x1), 2), h: round(Math.max(.4, y2 - y1), 2),
      layer: 'terrain'
    };
    if (type === 'region') {
      patch.tone = Store.toolPresets.regionTone || 'blue';
      patch.name = '新区域';
    } else {
      patch.material = Store.toolPresets.platform || 'snow';
      patch.name = MATERIALS[patch.material].label + '平台';
    }
    const el = makeElement(type, { ...patch, z: nextZ(Store.doc, 'terrain') }, Store.doc);
    Store.addElement(el);
    View.request();
    return;
  }
  if (drag.kind === 'draw-ramp') {
    View.draft = null;
    let a = { x: round(drag.start.x, 2), y: round(drag.start.y, 2) };
    let b = { x: round(drag.cur.x, 2), y: round(drag.cur.y, 2) };
    if (Math.abs(b.x - a.x) < .5) b.x = a.x + 5;
    if (Math.hypot(b.x - a.x, b.y - a.y) < 1) { a = { x: drag.start.x, y: drag.start.y }; b = { x: a.x + 6, y: a.y + 3 }; }
    const el = makeElement('ramp', {
      a, b, depth: 2.4, material: Store.toolPresets.ramp || 'snow', layer: 'terrain',
      name: '新坡面', z: nextZ(Store.doc, 'terrain')
    }, Store.doc);
    Store.addElement(el);
    View.request();
  }
}

function onPointerCancel(e) {
  Pointer.pointers.delete(e.pointerId);
  if (Pointer.pinch) { Pointer.pinch = null; }
  abortDrag();
}

function abortDrag() {
  if (Store.tx) Store.cancel();
  Pointer.drag = null;
  View.marquee = null;
  View.draft = null;
  View.guides = [];
  View.request();
}

/* pinch */
function beginPinch() {
  const pts = [...Pointer.pointers.values()];
  if (pts.length < 2) return;
  const mid = { x: (pts[0].x + pts[1].x) / 2, y: (pts[0].y + pts[1].y) / 2 };
  const dist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
  Pointer.pinch = {
    dist: Math.max(1, dist), mid, scale: View.cam.scale, cam: { ...View.cam },
    worldMid: camToWorld(View.cam, mid.x, mid.y)
  };
  View.setCursor('grabbing');
}

function updatePinch() {
  const pts = [...Pointer.pointers.values()];
  if (pts.length < 2 || !Pointer.pinch) return;
  const mid = { x: (pts[0].x + pts[1].x) / 2, y: (pts[0].y + pts[1].y) / 2 };
  const dist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
  const p = Pointer.pinch;
  const next = clamp(p.scale * (dist / p.dist), .9, 220);
  View.cam.scale = next;
  View.cam.x = p.worldMid.x - mid.x / next;
  View.cam.y = p.worldMid.y - mid.y / next;
  View.pointer = { x: mid.x, y: mid.y, wx: p.worldMid.x, wy: p.worldMid.y, inside: true };
  View.request();
  View.drawRulers();
}

/* wheel */
function onWheel(e) {
  e.preventDefault();
  if (typeof Collab !== 'undefined') Collab.stopFollow();
  View.markActive();
  const s = localPoint(e);
  if (e.shiftKey && !e.ctrlKey) {
    View.panBy(-e.deltaY, 0);
    return;
  }
  if (e.altKey) {
    View.panBy(0, -e.deltaY);
    return;
  }
  const factor = Math.exp(-e.deltaY * .0017);
  View.zoomAt(s.x, s.y, factor);
  View.drawRulers();
}

/* double click */
function onDoubleClick(e) {
  if (Store.tool === 'route') { finishRoute(); return; }
  if (Store.tool !== 'select') return;
  const s = localPoint(e);
  const w = pointerWorld(s);
  const hit = hitTest(w, { ignoreLocked: true });
  if (!hit) {
    const b = docBounds(Store.doc);
    View.fit(b);
    return;
  }
  if (hit.type === 'route') {
    const seg = routeSegmentAt(hit, w);
    if (seg >= 0) {
      const p = { x: round(w.x, 2), y: round(w.y, 2) };
      const marker = nearestMarker(w, 1.1);
      const point = marker ? { x: marker.x, y: marker.y, markerId: marker.id } : p;
      const points = [...hit.points.slice(0, seg + 1), point, ...hit.points.slice(seg + 1)];
      Store.updateElement(hit.id, { points }, '添加锚点');
      toast('已添加锚点');
      return;
    }
  }
  Store.select(hit.id);
  UI.focusName();
}

/* context menu */
function onContextMenu(e) {
  e.preventDefault();
  const s = localPoint(e);
  const w = pointerWorld(s);
  const hit = hitTest(w, { ignoreLocked: true });
  if (hit && !Store.selection.includes(hit.id)) Store.select(hit.id);
  UI.openContextMenu(e.clientX, e.clientY, hit?.id || null);
}

/* ---------------- bind ---------------- */
const InteractionAPI = {
  bind() {
    const c = View.canvas;
    c.addEventListener('pointerdown', onPointerDown);
    c.addEventListener('pointermove', onPointerMove);
    c.addEventListener('pointerup', onPointerUp);
    c.addEventListener('pointercancel', onPointerCancel);
    c.addEventListener('lostpointercapture', onPointerCancel);
    c.addEventListener('pointerleave', () => {
      View.pointer.inside = false;
      View.request();
      View.drawRulers();
      const coord = $('#status-coords');
      if (coord) coord.textContent = 'X —   Y —';
    });
    c.addEventListener('wheel', onWheel, { passive: false });
    c.addEventListener('dblclick', onDoubleClick);
    c.addEventListener('contextmenu', onContextMenu);
    c.addEventListener('pointermove', e => {
      if (e.pointerType === 'touch') return;
      clearTimeout(Pointer.longPress);
    });

    addEventListener('keydown', onKeyDown, { capture: true });
    addEventListener('keyup', onKeyUp, { capture: true });
    addEventListener('blur', () => { Pointer.space = false; View.setCursor(''); });
  },
  hitTest,
  nearestMarker,
  cancelRoute,
  finishRoute,
  beginPan,
  setSpace(v) { Pointer.space = v; if (v) View.setCursor('grab'); else View.setCursor(''); }
};

/* ---------------- keyboard ---------------- */
function onKeyDown(e) {
  if (e.key === ' ' && !isEditable(e.target)) {
    if (!Pointer.space) { Pointer.space = true; View.setCursor('grab'); }
    e.preventDefault();
    return;
  }
  const editable = isEditable(e.target);
  const modal = !$('#modal-root')?.hidden;
  const palette = !$('#palette-layer')?.hidden;
  if (modal) {
    if (e.key === 'Escape') UI.closeModal();
    return;
  }

  if (e.key === 'Escape') {
    if (palette) { UI.closePalette(); return; }
    if (View.routeDraft) { cancelRoute(); toast('已取消路线'); return; }
    if (Store.tx) { Store.cancel(); return; }
    if (!UI.collabPanelHidden()) { UI.closeCollab(); return; }
    if (Store.selection.length) { Store.select([]); return; }
    UI.closeContextMenu();
    return;
  }
  if (editable) return;

  const mod = e.metaKey || e.ctrlKey;
  const key = e.key.toLowerCase();

  if (mod && key === 'k') { e.preventDefault(); UI.openPalette(); return; }
  if (mod && key === 'f') { e.preventDefault(); UI.focusSearch(); return; }
  if (mod && key === 's') { e.preventDefault(); Store.saveNow(); toast('已保存到本机'); return; }
  if (mod && key === 'z') { e.preventDefault(); e.shiftKey ? Store.redo() : Store.undo(); return; }
  if (mod && key === 'y') { e.preventDefault(); Store.redo(); return; }
  if (mod && key === 'a') { e.preventDefault(); Store.select(Store.doc.elements.filter(isInteractive).map(el => el.id)); return; }
  if (mod && key === 'd') { e.preventDefault(); Store.duplicateSelection(); return; }
  if (mod && key === 'c') { Store.copy(); return; }
  if (mod && key === 'x') { Store.cut(); return; }
  if (mod && key === 'v') { Store.paste(); return; }
  if (mod && key === 'l') { e.preventDefault(); Store.toggleLock(); return; }
  if (mod && key === ']') { e.preventDefault(); Store.reorder(e.shiftKey ? 'front' : 'forward'); return; }
  if (mod && key === '[') { e.preventDefault(); Store.reorder(e.shiftKey ? 'back' : 'backward'); return; }
  if (mod && (key === '=' || key === '+')) { e.preventDefault(); View.zoomAt(View.w / 2, View.h / 2, 1.25); return; }
  if (mod && key === '-') { e.preventDefault(); View.zoomAt(View.w / 2, View.h / 2, .8); return; }
  if (mod && key === '0') { e.preventDefault(); View.fit(docBounds(Store.doc)); return; }
  if (mod && key === '1') { e.preventDefault(); View.setZoom(BASE_SCALE); return; }
  if (mod && key === '\\') { e.preventDefault(); UI.togglePanels(); return; }

  if (key === '?' || (e.shiftKey && key === '/')) { e.preventDefault(); UI.openShortcuts(); return; }
  if (key === 't' && !e.shiftKey && !mod) { UI.toggleTheme(); return; }
  if (e.key === 'Enter') {
    if (View.routeDraft) { finishRoute(); e.preventDefault(); return; }
    if (Store.selection.length === 1) { UI.focusName(); e.preventDefault(); }
    return;
  }
  if (e.key === 'Backspace' || e.key === 'Delete') {
    if (View.routeDraft) {
      View.routeDraft.points.pop();
      if (!View.routeDraft.points.length) View.routeDraft = null;
      View.request();
      e.preventDefault();
      return;
    }
    Store.removeSelection();
    e.preventDefault();
    return;
  }
  if (e.key.startsWith('Arrow')) {
    if (!Store.selection.length) return;
    e.preventDefault();
    const step = e.shiftKey ? 10 : e.altKey ? .5 : 1;
    const dx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0;
    const dy = e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0;
    Store.moveSelectionBy(dx, dy);
    return;
  }
  if (e.key === 'Tab') {
    e.preventDefault();
    const els = Store.doc.elements.filter(isInteractive);
    if (!els.length) return;
    const cur = Store.selection.at(-1);
    let i = els.findIndex(el => el.id === cur);
    i = e.shiftKey ? (i <= 0 ? els.length - 1 : i - 1) : (i + 1) % els.length;
    Store.select(els[i].id);
    View.flyTo(elementBounds(els[i]), { padding: 260, maxScale: 30, duration: .3 });
    return;
  }
  if (e.shiftKey && key === '1') { e.preventDefault(); View.fit(docBounds(Store.doc)); return; }
  if (e.shiftKey && key === '2') {
    if (!Store.selection.length) return;
    e.preventDefault();
    View.flyTo(selectionBBox(), { padding: 120, maxScale: 40 });
    return;
  }

  const toolKeys = { v: 'select', h: 'pan', r: 'region', p: 'platform', s: 'ramp', m: 'marker', l: 'route', n: 'note', c: 'comment', i: 'eyedropper' };
  if (!mod && toolKeys[key] && !e.altKey) {
    UI.setTool(toolKeys[key]);
    e.preventDefault();
  }
}

function onKeyUp(e) {
  if (e.key === ' ') {
    Pointer.space = false;
    if (Store.tool !== 'pan') View.setCursor('');
  }
}
