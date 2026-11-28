/* =========================================================================
   03 · store — local-first document state, field-level LWW ops, undo/redo,
        autosave, snapshots, activity
   ========================================================================= */

const DRAFT_PREFIX = 'snowline:draft:';
const LAST_DOC_KEY = 'snowline:last-doc';
const SNAP_PREFIX = 'snowline:snapshots:';
const HISTORY_LIMIT = 80;

const Store = {
  doc: null,
  actor: 'local',
  selection: [],
  activeLayer: 'terrain',
  tool: 'select',
  toolPresets: { platform: 'snow', ramp: 'snow', marker: 'checkpoint', route: 'main', note: 'amber' },
  past: [],
  future: [],
  clipboard: [],
  index: new Map(),
  dirty: false,
  saveState: 'saved',
  lastSavedAt: 0,
  tx: null,
  listeners: new Map(),
  opSink: null,
  stats: null,
  _snapTimer: 0,
  _commitsSinceSnap: 0,
  _loadWarnings: []
};

/* ---------------- events ---------------- */
Store.on = (event, fn) => {
  if (!Store.listeners.has(event)) Store.listeners.set(event, new Set());
  Store.listeners.get(event).add(fn);
  return () => Store.listeners.get(event)?.delete(fn);
};
Store.emit = (event, payload) => {
  const set = Store.listeners.get(event);
  if (!set) return;
  for (const fn of set) {
    try { fn(payload); } catch (err) { console.error('[store]', event, err); }
  }
};

/* ---------------- init ---------------- */
Store.init = (doc, { warnings = [] } = {}) => {
  Store.doc = doc;
  Store._loadWarnings = warnings;
  Store.reindex();
  Store.selection = [];
  Store.past = [];
  Store.future = [];
  Store.activeLayer = doc.layers[3]?.id || doc.layers[doc.layers.length - 1]?.id || 'terrain';
  Store.stats = docStats(doc);
  Store.dirty = false;
  Store.saveState = 'saved';
  Store.lastSavedAt = Date.now();
  Store.emit('init');
  Store.emit('change', { ops: [], local: true, label: '载入' });
};

Store.reindex = () => {
  Store.index = new Map();
  for (const el of Store.doc.elements) {
    if (!el._del) Store.index.set(el.id, el);
  }
};

/* ---------------- timestamps / CRDT ---------------- */
function cmpTs(a, b) {
  if (!a && !b) return 0;
  if (!a) return -1;
  if (!b) return 1;
  if (a[0] !== b[0]) return a[0] - b[0];
  return a[1] === b[1] ? 0 : (a[1] > b[1] ? 1 : -1);
}
Store.nextStamp = () => {
  Store.doc.lamport = (Store.doc.lamport || 0) + 1;
  return [Store.doc.lamport, Store.actor];
};

function fieldsOf(el) {
  const out = {};
  for (const k of Object.keys(el)) {
    if (k === '_s' || k === '_del' || k === 'id') continue;
    out[k] = el[k];
  }
  return out;
}

Store.op = {
  put(id, fields, t) { return { k: 'put', id, f: fields, t }; },
  del(id, t) { return { k: 'del', id, t }; },
  meta(fields, t) { return { k: 'meta', f: fields, t }; },
  layer(fields, t) { return { k: 'layer', f: fields, t }; },
  layerDel(id, t) { return { k: 'layerDel', id, t }; },
  comment(c, t) { return { k: 'comment', c, t }; },
  commentMsg(id, m, t) { return { k: 'cmsg', id, m, t }; },
  commentResolve(id, resolved, t) { return { k: 'cres', id, resolved, t }; },
  commentDelete(id, t) { return { k: 'cdel', id, t }; }
};

/* apply an op to the local doc (used both for local and remote ops) */
Store.applyOp = (op, { remote = false } = {}) => {
  if (!op || !op.k || !op.t) return false;
  const doc = Store.doc;
  if (op.t[0] > (doc.lamport || 0)) doc.lamport = op.t[0];

  if (op.k === 'put') {
    let el = Store.index.get(op.id);
    if (!el) {
      const tomb = doc.deleted?.[op.id];
      if (tomb && cmpTs(op.t, tomb) <= 0) return false;
      const f = op.f || {};
      if (!f.type) return false;
      el = { id: op.id, ...f };
      el._s = {};
      for (const k of Object.keys(f)) el._s[k] = op.t;
      delete doc.deleted?.[op.id];
      doc.elements.push(el);
      Store.index.set(el.id, el);
    } else {
      const f = op.f || {};
      el._s = el._s || {};
      for (const k of Object.keys(f)) {
        if (cmpTs(op.t, el._s[k]) > 0) {
          el[k] = f[k];
          el._s[k] = op.t;
        }
      }
      if (el._del && cmpTs(op.t, el._del) > 0) delete el._del;
    }
    doc.updatedAt = Date.now();
    return true;
  }

  if (op.k === 'del') {
    const el = Store.index.get(op.id) || doc.elements.find(e => e.id === op.id);
    if (!el) return false;
    const delTs = doc.deleted?.[op.id];
    if (delTs && cmpTs(op.t, delTs) <= 0) return false;
    doc.deleted = doc.deleted || {};
    doc.deleted[op.id] = op.t;
    doc.elements = doc.elements.filter(e => e.id !== op.id);
    Store.index.delete(op.id);
    doc.updatedAt = Date.now();
    return true;
  }

  if (op.k === 'meta') {
    doc.stamps = doc.stamps || {};
    doc.stamps.__meta = doc.stamps.__meta || {};
    for (const k of Object.keys(op.f || {})) {
      if (cmpTs(op.t, doc.stamps.__meta[k]) > 0) {
        if (k === 'name' || k === 'notes') doc[k] = op.f[k];
        else {
          doc.settings = doc.settings || {};
          doc.settings[k] = op.f[k];
        }
        doc.stamps.__meta[k] = op.t;
      }
    }
    doc.updatedAt = Date.now();
    return true;
  }

  if (op.k === 'layer') {
    doc.stamps = doc.stamps || {};
    const key = `__layer:${op.f.id}`;
    const st = doc.stamps[key] || {};
    let layer = doc.layers.find(l => l.id === op.f.id);
    if (!layer) {
      if (cmpTs(op.t, doc.stamps[`__layerDel:${op.f.id}`]) <= 0) return false;
      layer = { id: op.f.id, name: '新图层', color: LAYER_COLORS[doc.layers.length % LAYER_COLORS.length], visible: true, locked: false, opacity: 1 };
      doc.layers.unshift(layer);
    }
    for (const k of Object.keys(op.f)) {
      if (k === 'id') continue;
      if (cmpTs(op.t, st[k]) > 0) { layer[k] = op.f[k]; st[k] = op.t; }
    }
    doc.stamps[key] = st;
    return true;
  }

  if (op.k === 'layerDel') {
    doc.stamps = doc.stamps || {};
    if (cmpTs(op.t, doc.stamps[`__layerDel:${op.id}`]) <= 0) return false;
    doc.stamps[`__layerDel:${op.id}`] = op.t;
    if (doc.layers.length <= 1) return false;
    doc.layers = doc.layers.filter(l => l.id !== op.id);
    const fallback = doc.layers[doc.layers.length - 1].id;
    for (const el of doc.elements) if (el.layer === op.id) { el.layer = fallback; el._s = el._s || {}; el._s.layer = op.t; }
    return true;
  }

  if (op.k === 'comment') {
    const c = op.c;
    if (!c || !c.id) return false;
    doc.comments = doc.comments || [];
    if (!doc.comments.some(x => x.id === c.id)) doc.comments.push({ ...c, messages: [...(c.messages || [])] });
    return true;
  }
  if (op.k === 'cmsg') {
    const c = (doc.comments || []).find(x => x.id === op.id);
    if (!c || !op.m || !op.m.id) return false;
    if (c.messages.some(m => m.id === op.m.id)) return false;
    c.messages.push(op.m);
    c.updatedAt = Date.now();
    return true;
  }
  if (op.k === 'cres') {
    const c = (doc.comments || []).find(x => x.id === op.id);
    if (!c) return false;
    doc.stamps = doc.stamps || {};
    const key = `__comment:${op.id}`;
    if (cmpTs(op.t, doc.stamps[key]) <= 0) return false;
    doc.stamps[key] = op.t;
    c.resolved = !!op.resolved;
    return true;
  }
  if (op.k === 'cdel') {
    doc.stamps = doc.stamps || {};
    const key = `__commentDel:${op.id}`;
    if (cmpTs(op.t, doc.stamps[key]) <= 0) return false;
    doc.stamps[key] = op.t;
    doc.comments = (doc.comments || []).filter(x => x.id !== op.id);
    return true;
  }
  return false;
};

Store.applyRemoteOps = (ops, meta = {}) => {
  if (!Array.isArray(ops) || !ops.length) return;
  let applied = 0;
  const changedIds = new Set();
  for (const op of ops) {
    try {
      if (Store.applyOp(op, { remote: true })) {
        applied++;
        if (op.id) changedIds.add(op.id);
        if (op.k === 'comment' || op.k === 'cmsg') changedIds.add('__comments');
      }
    } catch (err) { console.warn('bad op', err, op); }
  }
  if (!applied) return;
  Store.stats = docStats(Store.doc);
  Store.reindex();
  Store.markDirty();
  Store.emit('remote', { ops, meta, changedIds: [...changedIds] });
  Store.emit('change', { ops, local: false, label: meta.label || '同步' });
};

/* ---------------- transactions ---------------- */
Store.begin = label => {
  if (Store.tx) Store.commit();
  Store.tx = { label, entries: new Map(), selBefore: [...Store.selection] };
  return Store.tx;
};

Store.txUpdate = (id, patch) => {
  const el = Store.index.get(id);
  if (!el) return;
  const tx = Store.tx;
  if (!tx) return;
  let e = tx.entries.get(id);
  if (!e) { e = { id, before: {}, after: null, added: false, removed: false }; tx.entries.set(id, e); }
  for (const k of Object.keys(patch)) {
    if (!(k in e.before)) e.before[k] = el[k];
    el[k] = patch[k];
  }
  Store.markDirty(false);
  Store.emit('preview');
};

Store.txAdd = el => {
  const tx = Store.tx;
  if (!tx) return;
  const full = deepClone(el);
  Store.doc.elements.push(el);
  Store.index.set(el.id, el);
  const e = { id: el.id, before: {}, after: full, added: true, removed: false };
  tx.entries.set(el.id, e);
  Store.markDirty(false);
  Store.emit('preview');
};

Store.txRemove = id => {
  const tx = Store.tx;
  if (!tx) return;
  const el = Store.index.get(id);
  if (!el) return;
  const snapshot = deepClone(el);
  Store.doc.elements = Store.doc.elements.filter(e => e.id !== id);
  Store.index.delete(id);
  tx.entries.set(id, { id, before: snapshot, after: null, added: false, removed: true });
  Store.markDirty(false);
  Store.emit('preview');
};

Store.commit = () => {
  const tx = Store.tx;
  if (!tx) return;
  Store.tx = null;
  const ops = [];
  const historyEntries = [];
  for (const e of tx.entries.values()) {
    const el = Store.index.get(e.id);
    if (e.added) {
      const t = Store.nextStamp();
      const f = fieldsOf(el);
      el._s = {};
      for (const k of Object.keys(f)) el._s[k] = t;
      ops.push(Store.op.put(e.id, f, t));
      historyEntries.push({ id: e.id, before: null, after: f, added: true, removed: false });
    } else if (e.removed) {
      const t = Store.nextStamp();
      ops.push(Store.op.del(e.id, t));
      historyEntries.push({ id: e.id, before: fieldsOf(e.before), after: null, added: false, removed: true });
    } else if (el) {
      const after = {};
      for (const k of Object.keys(e.before)) {
        if (JSON.stringify(el[k]) !== JSON.stringify(e.before[k])) after[k] = el[k];
      }
      if (!Object.keys(after).length) continue;
      const t = Store.nextStamp();
      el._s = el._s || {};
      for (const k of Object.keys(after)) el._s[k] = t;
      ops.push(Store.op.put(e.id, after, t));
      historyEntries.push({ id: e.id, before: e.before, after, added: false, removed: false });
    }
  }
  if (!ops.length) { Store.emit('preview'); return; }
  if (historyEntries.length) {
    Store.past.push({ label: tx.label, entries: historyEntries, selBefore: tx.selBefore, selAfter: [...Store.selection], at: Date.now() });
    if (Store.past.length > HISTORY_LIMIT) Store.past.shift();
    Store.future = [];
    Store._commitsSinceSnap++;
  }
  Store.stats = docStats(Store.doc);
  Store.markDirty();
  Store.emit('ops', ops);
  Store.emit('change', { ops, local: true, label: tx.label });
  Store.emit('history');
  Store.maybeSnapshot();
};

Store.cancel = () => {
  const tx = Store.tx;
  if (!tx) return;
  Store.tx = null;
  for (const e of tx.entries.values()) {
    if (e.added) {
      Store.doc.elements = Store.doc.elements.filter(x => x.id !== e.id);
      Store.index.delete(e.id);
    } else if (e.removed) {
      Store.doc.elements.push(e.before);
      Store.index.set(e.id, e.before);
    } else {
      const el = Store.index.get(e.id);
      if (el) Object.assign(el, e.before);
    }
  }
  Store.emit('change', { ops: [], local: true, label: '取消' });
};

/* ---------------- high-level mutations ---------------- */
Store.livePatch = (id, patch, label = '编辑') => {
  const el = Store.index.get(id);
  if (!el) return;
  if (Store.tx && !Store.tx.live) Store.commit();
  if (!Store.tx) { Store.begin(label); Store.tx.live = true; }
  Store.txUpdate(id, patch);
  clearTimeout(Store._liveTimer);
  Store._liveTimer = setTimeout(() => Store.commitLive(), 620);
};
Store.commitLive = () => {
  clearTimeout(Store._liveTimer);
  if (Store.tx?.live) { Store.commit(); }
};
Store.select = (ids, { add = false, toggle = false } = {}) => {
  Store.commitLive();
  const list = Array.isArray(ids) ? ids.filter(Boolean) : (ids ? [ids] : []);
  let next;
  if (toggle) {
    next = [...Store.selection];
    for (const id of list) {
      const i = next.indexOf(id);
      if (i >= 0) next.splice(i, 1);
      else next.push(id);
    }
  } else if (add) {
    next = [...new Set([...Store.selection, ...list])];
  } else next = [...new Set(list)];
  next = next.filter(id => Store.index.has(id));
  const changed = next.length !== Store.selection.length || next.some((id, i) => Store.selection[i] !== id);
  Store.selection = next;
  if (next.length) {
    const el = Store.index.get(next[0]);
    if (el && el.layer) Store.activeLayer = el.layer;
  }
  if (changed) {
    Store.emit('select', { selection: next });
    Store.emit('preview');
  }
};

Store.selected = () => Store.selection.map(id => Store.index.get(id)).filter(Boolean);

Store.addElement = (el, { select = true } = {}) => {
  Store.begin('添加' + TYPES[el.type]);
  Store.txAdd(el);
  if (select) Store.select(el.id);
  Store.commit();
  return el;
};

Store.updateElement = (id, patch, label = '修改属性') => {
  Store.begin(label);
  Store.txUpdate(id, patch);
  Store.commit();
};

Store.updateSelection = (patch, label = '修改属性') => {
  if (!Store.selection.length) return;
  Store.begin(label);
  for (const id of Store.selection) Store.txUpdate(id, patch);
  Store.commit();
};

Store.removeSelection = ({ toastIt = true } = {}) => {
  if (!Store.selection.length) return;
  const count = Store.selection.length;
  Store.begin('删除元素');
  for (const id of Store.selection) Store.txRemove(id);
  Store.select([]);
  Store.commit();
  if (toastIt) toast(`已删除 ${count} 个元素`, { action: { label: '撤销', run: () => Store.undo() } });
};

Store.duplicateSelection = () => {
  const els = Store.selected();
  if (!els.length) return;
  Store.begin('复制元素');
  const newIds = [];
  for (const el of els) {
    const copy = deepClone(el);
    copy.id = uid(el.type[0]);
    copy.z = nextZ(Store.doc, el.layer);
    if (copy.type === 'marker') { copy.x += 1.5; copy.y += 1.5; }
    else if (copy.type === 'route') copy.points = copy.points.map(p => ({ ...p, x: p.x + 1.5, y: p.y + 1.5 }));
    else if (copy.type === 'ramp') { copy.a = { x: copy.a.x + 1.5, y: copy.a.y + 1.5 }; copy.b = { x: copy.b.x + 1.5, y: copy.b.y + 1.5 }; }
    else { copy.x += 1.5; copy.y += 1.5; }
    delete copy._s;
    Store.txAdd(copy);
    newIds.push(copy.id);
  }
  Store.select(newIds);
  Store.commit();
};

Store.copy = () => {
  Store.clipboard = Store.selected().map(el => deepClone(el));
  if (Store.clipboard.length) toast(`已复制 ${Store.clipboard.length} 个元素`);
};
Store.cut = () => { Store.copy(); Store.removeSelection({ toastIt: false }); };
Store.paste = () => {
  if (!Store.clipboard.length) return;
  Store.begin('粘贴');
  const ids = [];
  for (const source of Store.clipboard) {
    const el = deepClone(source);
    el.id = uid(el.type[0]);
    el.z = nextZ(Store.doc, el.layer);
    if (el.type === 'marker') { el.x += 2; el.y += 2; }
    else if (el.type === 'route') el.points = el.points.map(p => ({ ...p, x: p.x + 2, y: p.y + 2 }));
    else if (el.type === 'ramp') { el.a = { x: el.a.x + 2, y: el.a.y + 2 }; el.b = { x: el.b.x + 2, y: el.b.y + 2 }; }
    else { el.x += 2; el.y += 2; }
    delete el._s;
    Store.txAdd(el);
    ids.push(el.id);
  }
  Store.select(ids);
  Store.commit();
};

Store.reorder = (dir) => {
  const els = Store.selected();
  if (!els.length) return;
  const layers = Store.doc.layers;
  Store.begin('调整层级');
  for (const el of els) {
    const siblings = Store.doc.elements.filter(e => e.layer === el.layer && e.id !== el.id).sort((a, b) => a.z - b.z);
    let z = el.z;
    if (dir === 'front') z = (siblings.at(-1)?.z || 0) + 1;
    else if (dir === 'back') z = (siblings[0]?.z || 1) - 1;
    else if (dir === 'forward') z = Math.min((siblings.at(-1)?.z || 0) + 1, el.z + 1.01);
    else if (dir === 'backward') z = Math.max((siblings[0]?.z || 1) - 1, el.z - 1.01);
    Store.txUpdate(el.id, { z });
  }
  Store.commit();
};

Store.moveSelectionBy = (dx, dy) => {
  if (!Store.selection.length) return;
  Store.begin('移动元素');
  for (const el of Store.selected()) {
    if (el.lock) continue;
    const b = elementBounds(el);
    const patch = {};
    if (el.type === 'marker') { patch.x = el.x + dx; patch.y = el.y + dy; }
    else if (el.type === 'route') patch.points = el.points.map(p => ({ ...p, x: p.x + dx, y: p.y + dy }));
    else if (el.type === 'ramp') { patch.a = { x: el.a.x + dx, y: el.a.y + dy }; patch.b = { x: el.b.x + dx, y: el.b.y + dy }; }
    else { patch.x = el.x + dx; patch.y = el.y + dy; }
    Store.txUpdate(el.id, patch);
  }
  Store.commit();
};

Store.align = (mode) => {
  const els = Store.selected();
  if (els.length < 2) return;
  const boxes = els.map(el => ({ el, b: elementBounds(el) }));
  const union = boxes.reduce((acc, { b }) => rectUnion(acc, b), null);
  Store.begin('对齐');
  for (const { el, b } of boxes) {
    let dx = 0, dy = 0;
    if (mode === 'left') dx = union.x - b.x;
    if (mode === 'hcenter') dx = (union.x + union.w / 2) - (b.x + b.w / 2);
    if (mode === 'right') dx = (union.x + union.w) - (b.x + b.w);
    if (mode === 'top') dy = union.y - b.y;
    if (mode === 'vcenter') dy = (union.y + union.h / 2) - (b.y + b.h / 2);
    if (mode === 'bottom') dy = (union.y + union.h) - (b.y + b.h);
    if (!dx && !dy) continue;
    const patch = {};
    if (el.type === 'marker') { patch.x = el.x + dx; patch.y = el.y + dy; }
    else if (el.type === 'route') patch.points = el.points.map(p => ({ ...p, x: p.x + dx, y: p.y + dy }));
    else if (el.type === 'ramp') { patch.a = { x: el.a.x + dx, y: el.a.y + dy }; patch.b = { x: el.b.x + dx, y: el.b.y + dy }; }
    else { patch.x = el.x + dx; patch.y = el.y + dy; }
    Store.txUpdate(el.id, patch);
  }
  Store.commit();
};

Store.distribute = (axis) => {
  const els = Store.selected();
  if (els.length < 3) return;
  const boxes = els.map(el => ({ el, b: elementBounds(el) })).sort((a, b) => axis === 'h' ? a.b.x - b.b.x : a.b.y - b.b.y);
  const first = boxes[0].b, last = boxes.at(-1).b;
  const total = axis === 'h'
    ? (last.x + last.w) - first.x
    : (last.y + last.h) - first.y;
  const sumSize = boxes.reduce((s, { b }) => s + (axis === 'h' ? b.w : b.h), 0);
  const gap = (total - sumSize) / (boxes.length - 1);
  Store.begin('分布');
  let cursor = axis === 'h' ? first.x : first.y;
  for (const { el, b } of boxes) {
    const d = cursor - (axis === 'h' ? b.x : b.y);
    if (Math.abs(d) > .001) {
      const patch = {};
      if (el.type === 'marker') { if (axis === 'h') patch.x = el.x + d; else patch.y = el.y + d; }
      else if (el.type === 'route') patch.points = el.points.map(p => axis === 'h' ? { ...p, x: p.x + d } : { ...p, y: p.y + d });
      else if (el.type === 'ramp') {
        if (axis === 'h') { patch.a = { ...el.a, x: el.a.x + d }; patch.b = { ...el.b, x: el.b.x + d }; }
        else { patch.a = { ...el.a, y: el.a.y + d }; patch.b = { ...el.b, y: el.b.y + d }; }
      } else if (axis === 'h') patch.x = el.x + d; else patch.y = el.y + d;
      Store.txUpdate(el.id, patch);
    }
    cursor += (axis === 'h' ? b.w : b.h) + gap;
  }
  Store.commit();
};

Store.toggleLock = () => {
  const els = Store.selected();
  if (!els.length) return;
  const lock = !els.every(e => e.lock);
  Store.updateSelection({ lock }, lock ? '锁定元素' : '解锁元素');
};

Store.toggleHide = () => {
  const els = Store.selected();
  if (!els.length) return;
  const hide = !els.every(e => e.hide);
  Store.updateSelection({ hide }, hide ? '隐藏元素' : '显示元素');
};

Store.setLayer = (layerId) => {
  Store.activeLayer = layerId;
  if (Store.selection.length) {
    Store.updateSelection({ layer: layerId }, '移动到图层');
  }
  Store.emit('layer-active', layerId);
};

/* ---------------- undo / redo ---------------- */
function inverseOps(entries, dir) {
  const ops = [];
  for (const it of entries) {
    if (dir === 'undo') {
      if (it.added) ops.push({ k: 'del', id: it.id, t: null });
      else if (it.removed) ops.push({ k: 'put', id: it.id, f: it.before, t: null });
      else ops.push({ k: 'put', id: it.id, f: it.before, t: null });
    } else {
      if (it.removed) ops.push({ k: 'del', id: it.id, t: null });
      else if (it.added) ops.push({ k: 'put', id: it.id, f: it.after, t: null });
      else ops.push({ k: 'put', id: it.id, f: it.after, t: null });
    }
  }
  return ops;
}

Store.applyHistory = (entry, dir) => {
  const raw = inverseOps(entry.entries, dir);
  const ops = [];
  for (const op of raw) {
    const t = Store.nextStamp();
    ops.push({ ...op, t });
  }
  // clear tombstones when re-adding
  for (const op of ops) if (op.k === 'put' && Store.doc.deleted?.[op.id]) delete Store.doc.deleted[op.id];
  for (const op of ops) Store.applyOp(op);
  Store.stats = docStats(Store.doc);
  Store.markDirty();
  Store.emit('ops', ops);
  Store.emit('change', { ops, local: true, label: dir === 'undo' ? '撤销' : '重做' });
  Store.emit('history');
};

Store.undo = () => {
  if (!Store.past.length) return false;
  const entry = Store.past.pop();
  Store.applyHistory(entry, 'undo');
  Store.future.push(entry);
  Store.select(entry.selBefore.filter(id => Store.index.has(id)));
  toast(`撤销：${entry.label}`, { duration: 1500 });
  return true;
};
Store.redo = () => {
  if (!Store.future.length) return false;
  const entry = Store.future.pop();
  Store.applyHistory(entry, 'redo');
  Store.past.push(entry);
  Store.select(entry.selAfter.filter(id => Store.index.has(id)));
  toast(`重做：${entry.label}`, { duration: 1500 });
  return true;
};

/* ---------------- meta / layers / comments ---------------- */
Store.setMeta = (key, value, { silent = false } = {}) => {
  if (key === 'name' || key === 'notes') {
    if (Store.doc[key] === value) return;
    Store.doc[key] = value;
  } else {
    Store.doc.settings[key] = value;
  }
  Store.markDirty();
  if (!silent) Store.emit('meta', { key, value });
  Store.scheduleMetaFlush(key, value);
};

Store._metaPending = new Map();
Store.scheduleMetaFlush = (key, value) => {
  clearTimeout(Store._metaTimer);
  Store._metaPending.set(key, value);
  Store._metaTimer = setTimeout(() => {
    const f = {};
    for (const [k, v] of Store._metaPending) f[k] = v;
    Store._metaPending.clear();
    const t = Store.nextStamp();
    Store.doc.stamps = Store.doc.stamps || {};
    Store.doc.stamps.__meta = Store.doc.stamps.__meta || {};
    for (const k of Object.keys(f)) Store.doc.stamps.__meta[k] = t;
    const op = Store.op.meta(f, t);
    Store.emit('ops', [op]);
    Store.emit('change', { ops: [op], local: true, label: '修改地图信息' });
    Store.saveNow();
  }, 380);
};

Store.addLayer = () => {
  const t = Store.nextStamp();
  const id = uid('layer');
  const layer = { id, name: `图层 ${Store.doc.layers.length + 1}`, color: LAYER_COLORS[Store.doc.layers.length % LAYER_COLORS.length], visible: true, locked: false, opacity: 1 };
  Store.doc.layers.unshift(layer);
  Store.doc.stamps = Store.doc.stamps || {};
  Store.doc.stamps[`__layer:${id}`] = { name: t, color: t, visible: t, locked: t, opacity: t, id: t };
  const op = Store.op.layer({ ...layer }, t);
  Store.emit('ops', [op]);
  Store.activeLayer = id;
  Store.markDirty();
  Store.emit('change', { ops: [op], local: true, label: '新建图层' });
  Store.emit('layers');
  return layer;
};

Store.updateLayer = (id, patch, { silent = false } = {}) => {
  const layer = Store.doc.layers.find(l => l.id === id);
  if (!layer) return;
  Object.assign(layer, patch);
  const t = Store.nextStamp();
  Store.doc.stamps = Store.doc.stamps || {};
  const st = Store.doc.stamps[`__layer:${id}`] || (Store.doc.stamps[`__layer:${id}`] = {});
  for (const k of Object.keys(patch)) st[k] = t;
  const op = Store.op.layer({ id, ...patch }, t);
  Store.emit('ops', [op]);
  Store.markDirty();
  if (!silent) Store.emit('change', { ops: [op], local: true, label: '图层设置' });
  Store.emit('layers');
};

Store.deleteLayer = (id) => {
  if (Store.doc.layers.length <= 1) { toast('至少保留一个图层', 'warn'); return; }
  const layer = Store.doc.layers.find(l => l.id === id);
  if (!layer) return;
  const count = Store.doc.elements.filter(e => e.layer === id).length;
  const t = Store.nextStamp();
  Store.doc.layers = Store.doc.layers.filter(l => l.id !== id);
  const fallback = Store.doc.layers.at(-1).id;
  for (const el of Store.doc.elements) if (el.layer === id) el.layer = fallback;
  Store.doc.stamps[`__layerDel:${id}`] = t;
  const op = Store.op.layerDel(id, t);
  Store.emit('ops', [op]);
  if (Store.activeLayer === id) Store.activeLayer = fallback;
  Store.markDirty();
  Store.emit('change', { ops: [op], local: true, label: '删除图层' });
  Store.emit('layers');
  toast(`已删除图层「${layer.name}」${count ? `，${count} 个元素移到「${Store.doc.layers.at(-1).name}」` : ''}`);
};

Store.addComment = ({ x, y, elementId = null, text, author, name, color }) => {
  const id = uid('c');
  const msg = { id: uid('m'), author, name, color, text: String(text).slice(0, 1200), at: Date.now() };
  const c = { id, x, y, elementId, resolved: false, createdAt: Date.now(), messages: [msg] };
  const t = Store.nextStamp();
  const op = Store.op.comment(c, t);
  Store.applyOp(op);
  Store.emit('ops', [op]);
  Store.emit('change', { ops: [op], local: true, label: '添加评论' });
  Store.emit('comments');
  return c;
};

Store.replyComment = (id, { text, author, name, color }) => {
  const c = (Store.doc.comments || []).find(x => x.id === id);
  if (!c) return;
  const m = { id: uid('m'), author, name, color, text: String(text).slice(0, 1200), at: Date.now() };
  const t = Store.nextStamp();
  const op = Store.op.commentMsg(id, m, t);
  Store.applyOp(op);
  Store.emit('ops', [op]);
  Store.emit('change', { ops: [op], local: true, label: '回复评论' });
  Store.emit('comments');
};

Store.resolveComment = (id, resolved) => {
  const t = Store.nextStamp();
  const op = Store.op.commentResolve(id, resolved, t);
  Store.applyOp(op);
  Store.emit('ops', [op]);
  Store.emit('change', { ops: [op], local: true, label: resolved ? '解决评论' : '重新打开评论' });
  Store.emit('comments');
};

Store.deleteComment = (id) => {
  const t = Store.nextStamp();
  const op = Store.op.commentDelete(id, t);
  Store.applyOp(op);
  Store.emit('ops', [op]);
  Store.markDirty();
  Store.emit('change', { ops: [op], local: true, label: '删除评论' });
  Store.emit('comments');
};

/* ---------------- persistence ---------------- */
Store.markDirty = (updateState = true) => {
  Store.dirty = true;
  if (updateState) {
    Store.saveState = 'dirty';
    Store.emit('save', { state: 'dirty' });
  }
  Store.saveDebounced();
};

Store.saveDebounced = debounce(() => Store.saveNow(), 900);
Store.saveNow = () => {
  if (!Store.doc) return;
  const payload = JSON.stringify({ doc: Store.doc, at: Date.now() });
  const ok = storage.setRaw(DRAFT_PREFIX + Store.doc.id, payload);
  storage.setRaw(LAST_DOC_KEY, Store.doc.id);
  Store.dirty = false;
  Store.saveState = ok ? 'saved' : 'error';
  Store.lastSavedAt = Date.now();
  Store.emit('save', { state: Store.saveState });
  return ok;
};

Store.loadDraft = (docId) => {
  const raw = storage.raw(DRAFT_PREFIX + docId);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    return normalizeDoc(parsed.doc).doc;
  } catch { return null; }
};

Store.listDrafts = () => {
  const out = [];
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (!key?.startsWith(DRAFT_PREFIX)) continue;
      const id = key.slice(DRAFT_PREFIX.length);
      const parsed = storage.get(key, null);
      if (parsed?.doc) out.push({ id, name: parsed.doc.name, at: parsed.at || 0, count: parsed.doc.elements?.length || 0 });
    }
  } catch { /* noop */ }
  return out.sort((a, b) => b.at - a.at);
};

Store.maybeSnapshot = () => {
  const now = Date.now();
  if (Store._commitsSinceSnap < 24 && now - Store._snapTimer < 180000) return;
  Store._commitsSinceSnap = 0;
  Store._snapTimer = now;
  Store.pushSnapshot('自动存档');
};

Store.pushSnapshot = (label = '手动存档') => {
  if (!Store.doc) return;
  try {
    const list = storage.get(SNAP_PREFIX + Store.doc.id, []);
    const snapshot = {
      at: Date.now(),
      label,
      name: Store.doc.name,
      count: Store.doc.elements.length,
      doc: JSON.parse(JSON.stringify(docToJSON(Store.doc)))
    };
    const last = list[0];
    if (last && JSON.stringify(last.doc.elements) === JSON.stringify(snapshot.doc.elements) && last.doc.name === snapshot.doc.name) return;
    list.unshift(snapshot);
    storage.set(SNAP_PREFIX + Store.doc.id, list.slice(0, 14));
    Store.emit('snapshots');
  } catch { /* noop */ }
};

Store.listSnapshots = () => storage.get(SNAP_PREFIX + Store.doc?.id, []);
Store.restoreSnapshot = (at) => {
  const snap = Store.listSnapshots().find(s => s.at === at);
  if (!snap) return;
  Store.pushSnapshot('恢复前');
  const { doc } = normalizeDoc(snap.doc);
  doc.id = Store.doc.id;
  doc.stamps = {};
  doc.deleted = {};
  doc.lamport = (Store.doc.lamport || 0) + 1;
  const previousIds = Store.doc.elements.map(e => e.id);
  const nextIds = new Set(doc.elements.map(e => e.id));
  const t = Store.nextStamp();
  const ops = [];
  for (const el of doc.elements) ops.push(Store.op.put(el.id, fieldsOf(el), t));
  for (const id of previousIds) if (!nextIds.has(id)) ops.push(Store.op.del(id, t));
  ops.push(Store.op.meta({ name: doc.name, notes: doc.notes, grid: doc.settings.grid, snap: doc.settings.snap }, t));
  for (const layer of doc.layers) ops.push(Store.op.layer({ ...layer }, t));
  Store.init(doc);
  Store.emit('layers');
  Store.emit('select');
  Store.emit('ops', ops);
  Store.saveNow();
  toast('已恢复到所选版本');
};

/* ---------------- boot data ---------------- */
Store.bootstrap = () => {
  const hash = location.hash.match(/#\/d\/([a-z0-9-]{4,40})/i);
  const urlDocId = hash?.[1] || null;
  const lastId = storage.raw(LAST_DOC_KEY);
  const docId = urlDocId || lastId || newDocId();
  let doc = Store.loadDraft(docId);
  let warnings = [];
  if (!doc && !urlDocId && !lastId) {
    doc = exampleDoc();
    warnings = ['已载入示例关卡，可随时新建空白地图'];
  }
  if (!doc) {
    doc = newDoc();
    doc.id = docId;
  }
  if (doc.id !== docId) doc.id = docId;
  if (!location.hash.includes('/d/')) history.replaceState(null, '', `#/d/${doc.id}`);
  Store.init(doc, { warnings });
  storage.setRaw(LAST_DOC_KEY, doc.id);
  Store.saveNow();
  return { doc, warnings, fresh: !Store.loadDraft(docId) };
};
