/* =========================================================================
   01 · util — tiny helpers, icons, geometry, motion
   ========================================================================= */
'use strict';

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerp = (a, b, t) => a + (b - a) * t;
const inv = (a, b, v) => b === a ? 0 : (v - a) / (b - a);
const round = (v, p = 2) => Math.round(v * 10 ** p) / 10 ** p;
const near = (a, b, e = 1e-6) => Math.abs(a - b) < e;
const EPS = 1e-6;
const isMac = /Mac|iPhone|iPad/.test(navigator.platform);
const MOD = isMac ? '⌘' : 'Ctrl+';
const nowMs = () => performance.now();
const sleep = ms => new Promise(r => setTimeout(r, ms));
const deepClone = v => (typeof structuredClone === 'function' ? structuredClone(v) : JSON.parse(JSON.stringify(v)));
const escapeHtml = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const prefersReduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

let __uidCounter = 0;
function uid(prefix = 'e') {
  const rand = crypto.getRandomValues(new Uint32Array(2));
  return `${prefix}_${rand[0].toString(36)}${rand[1].toString(36)}${(__uidCounter++).toString(36)}`;
}
function shortId(n = 8) {
  const chars = 'abcdefghijklmnopqrstuvwxyz0123456789';
  const arr = crypto.getRandomValues(new Uint8Array(n));
  return [...arr].map(v => chars[v % chars.length]).join('');
}

function debounce(fn, ms = 200) {
  let t;
  const wrapped = (...args) => { clearTimeout(t); t = setTimeout(() => fn(...args), ms); };
  wrapped.flush = (...args) => { clearTimeout(t); fn(...args); };
  wrapped.cancel = () => clearTimeout(t);
  return wrapped;
}
function throttle(fn, ms = 60) {
  let last = 0, timer = null, pending = null;
  return (...args) => {
    pending = args;
    const wait = ms - (nowMs() - last);
    if (wait <= 0) { last = nowMs(); fn(...pending); }
    else if (!timer) {
      timer = setTimeout(() => { timer = null; last = nowMs(); fn(...pending); }, wait);
    }
  };
}
function rafThrottle(fn) {
  let queued = false;
  return (...args) => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => { queued = false; fn(...args); });
  };
}

const storage = {
  get(key, fallback = null) {
    try { const v = localStorage.getItem(key); return v == null ? fallback : JSON.parse(v); }
    catch { return fallback; }
  },
  set(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); return true; }
    catch { return false; }
  },
  del(key) { try { localStorage.removeItem(key); } catch { /* noop */ } },
  raw(key, fallback = null) { try { return localStorage.getItem(key) ?? fallback; } catch { return fallback; } },
  setRaw(key, value) { try { localStorage.setItem(key, value); return true; } catch { return false; } }
};

/* ---------- numbers / format ---------- */
function fmtNum(v, digits = 0) {
  if (!Number.isFinite(v)) return '—';
  const n = digits ? Number(v.toFixed(digits)) : Math.round(v);
  return n.toLocaleString('zh-CN');
}
function fmtUnit(v, unit = '格') {
  const s = Number.isInteger(v) ? String(v) : v.toFixed(1);
  return unit ? `${s}${unit}` : s;
}
function fmtDuration(seconds) {
  if (!Number.isFinite(seconds) || seconds <= 0) return '—';
  if (seconds < 60) return `${Math.round(seconds)} 秒`;
  const m = Math.floor(seconds / 60), s = Math.round(seconds % 60);
  return s ? `${m} 分 ${s} 秒` : `${m} 分钟`;
}
function timeAgo(ts) {
  const d = Math.max(0, Date.now() - ts);
  if (d < 5000) return '刚刚';
  if (d < 60000) return `${Math.floor(d / 1000)} 秒前`;
  if (d < 3600000) return `${Math.floor(d / 60000)} 分钟前`;
  if (d < 86400000) return `${Math.floor(d / 3600000)} 小时前`;
  return `${Math.floor(d / 86400000)} 天前`;
}
function clockTime(ts) {
  const d = new Date(ts);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

/* ---------- color ---------- */
function hexToRgb(hex) {
  let h = String(hex).replace('#', '');
  if (h.length === 3) h = h.split('').map(c => c + c).join('');
  const n = parseInt(h, 16);
  return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
}
function rgba(hex, a = 1) {
  const { r, g, b } = hexToRgb(hex);
  return `rgba(${r}, ${g}, ${b}, ${a})`;
}
function mix(a, b, t) {
  const A = hexToRgb(a), B = hexToRgb(b);
  const to = n => Math.round(n).toString(16).padStart(2, '0');
  return `#${to(lerp(A.r, B.r, t))}${to(lerp(A.g, B.g, t))}${to(lerp(A.b, B.b, t))}`;
}
function luminance(hex) {
  const { r, g, b } = hexToRgb(hex);
  return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
}
function contrastInk(hex) { return luminance(hex) > 0.62 ? '#0b0b0d' : '#ffffff'; }
function hashHue(str) {
  let h = 0;
  for (let i = 0; i < str.length; i++) h = (h * 31 + str.charCodeAt(i)) >>> 0;
  return h % 360;
}

/* ---------- geometry ---------- */
const rectOf = (x, y, w, h) => ({ x, y, w, h });
const rectRight = r => r.x + r.w;
const rectBottom = r => r.y + r.h;
const rectCenter = r => ({ x: r.x + r.w / 2, y: r.y + r.h / 2 });
const rectArea = r => Math.abs(r.w * r.h);
function rectUnion(a, b) {
  if (!a) return { ...b };
  if (!b) return { ...a };
  const x = Math.min(a.x, b.x), y = Math.min(a.y, b.y);
  return { x, y, w: Math.max(rectRight(a), rectRight(b)) - x, h: Math.max(rectBottom(a), rectBottom(b)) - y };
}
function rectIntersect(a, b) {
  const x = Math.max(a.x, b.x), y = Math.max(a.y, b.y);
  const r = Math.min(rectRight(a), rectRight(b)), bt = Math.min(rectBottom(a), rectBottom(b));
  if (r <= x || bt <= y) return null;
  return { x, y, w: r - x, h: bt - y };
}
function rectContains(r, p, pad = 0) {
  return p.x >= r.x - pad && p.x <= rectRight(r) + pad && p.y >= r.y - pad && p.y <= rectBottom(r) + pad;
}
function rectsOverlapArea(a, b) {
  const i = rectIntersect(a, b);
  return i ? rectArea(i) : 0;
}
function pointSegDist(p, a, b) {
  const dx = b.x - a.x, dy = b.y - a.y;
  const len2 = dx * dx + dy * dy;
  let t = len2 ? ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2 : 0;
  t = clamp(t, 0, 1);
  const x = a.x + t * dx, y = a.y + t * dy;
  return Math.hypot(p.x - x, p.y - y);
}
function pointInPoly(p, pts) {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const xi = pts[i].x, yi = pts[i].y, xj = pts[j].x, yj = pts[j].y;
    if ((yi > p.y) !== (yj > p.y) && p.x < ((xj - xi) * (p.y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
function polylineLength(pts) {
  let L = 0;
  for (let i = 1; i < pts.length; i++) L += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
  return L;
}
function distToPolyline(p, pts, closed = false) {
  let d = Infinity;
  for (let i = 1; i < pts.length; i++) d = Math.min(d, pointSegDist(p, pts[i - 1], pts[i]));
  if (closed && pts.length > 2) d = Math.min(d, pointSegDist(p, pts[pts.length - 1], pts[0]));
  return d;
}
function pointAlongPolyline(pts, t) {
  const total = polylineLength(pts);
  if (!total) return { ...pts[0], angle: 0 };
  let target = clamp(t, 0, 1) * total, acc = 0;
  for (let i = 1; i < pts.length; i++) {
    const seg = Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
    if (acc + seg >= target) {
      const k = seg ? (target - acc) / seg : 0;
      return {
        x: lerp(pts[i - 1].x, pts[i].x, k),
        y: lerp(pts[i - 1].y, pts[i].y, k),
        angle: Math.atan2(pts[i].y - pts[i - 1].y, pts[i].x - pts[i - 1].x)
      };
    }
    acc += seg;
  }
  const last = pts.length - 1;
  return { ...pts[last], angle: Math.atan2(pts[last].y - pts[last - 1].y, pts[last].x - pts[last - 1].x) };
}

/* Catmull-Rom → cubic bezier path. Returns array of segments for canvas + svg */
function smoothSegments(pts, tension = 0.5) {
  if (pts.length < 2) return [];
  const out = [];
  const p = pts;
  for (let i = 0; i < p.length - 1; i++) {
    const p0 = p[i - 1] || p[i];
    const p1 = p[i];
    const p2 = p[i + 1];
    const p3 = p[i + 2] || p2;
    const k = tension / 3;
    out.push({
      a: p1,
      c1: { x: p1.x + (p2.x - p0.x) * k, y: p1.y + (p2.y - p0.y) * k },
      c2: { x: p2.x - (p3.x - p1.x) * k, y: p2.y - (p3.y - p1.y) * k },
      b: p2
    });
  }
  return out;
}
function roundedPolylinePath(ctx, pts, radius = 0) {
  if (!pts.length) return;
  ctx.moveTo(pts[0].x, pts[0].y);
  for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
}
function polyBounds(pts) {
  let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
  for (const p of pts) { x1 = Math.min(x1, p.x); y1 = Math.min(y1, p.y); x2 = Math.max(x2, p.x); y2 = Math.max(y2, p.y); }
  return { x: x1, y: y1, w: x2 - x1, h: y2 - y1 };
}

/* ---------- text ---------- */
function wrapText(ctx, text, maxWidth) {
  const paragraphs = String(text).split('\n');
  const lines = [];
  for (const para of paragraphs) {
    if (!para) { lines.push(''); continue; }
    let line = '';
    for (const ch of para) {
      const test = line + ch;
      if (ctx.measureText(test).width > maxWidth && line) {
        lines.push(line);
        line = ch;
      } else line = test;
    }
    if (line) lines.push(line);
  }
  return lines;
}
function fitText(ctx, text, maxWidth) {
  if (ctx.measureText(text).width <= maxWidth) return text;
  let s = String(text);
  while (s.length > 1 && ctx.measureText(s + '…').width > maxWidth) s = s.slice(0, -1);
  return s + '…';
}

/* ---------- dom ---------- */
function setStyle(node, styles) { for (const k in styles) node.style[k] = styles[k]; }
function icon(name, cls = '') {
  const def = ICONS[name];
  if (!def) return '';
  const fill = ICON_FILL.has(name);
  return `<svg class="icon ${cls}" viewBox="0 0 24 24" fill="${fill ? 'currentColor' : 'none'}" stroke="${fill ? 'none' : 'currentColor'}" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${def}</svg>`;
}
function hydrateIcons(root = document) {
  for (const node of $$('[data-icon]', root)) {
    const name = node.getAttribute('data-icon');
    if (!name) continue;
    const markup = icon(name);
    if (markup) node.innerHTML = markup;
    node.removeAttribute('data-icon');
  }
}
function svgEl(name) {
  const wrap = document.createElement('span');
  wrap.innerHTML = icon(name);
  return wrap.firstElementChild;
}

function toast(message, opts = {}) {
  const { kind = 'ok', action = null, duration = 2600 } = typeof opts === 'string' ? { kind: opts } : opts;
  const host = $('#toasts');
  if (!host) return;
  const iconName = kind === 'error' ? 'warning' : kind === 'warn' ? 'warning' : kind === 'info' ? 'info' : 'check';
  const el = document.createElement('div');
  el.className = `toast ${kind}`;
  el.innerHTML = `${icon(iconName)}<span>${escapeHtml(message)}</span>${action ? `<button class="toast-action">${escapeHtml(action.label)}</button>` : ''}`;
  if (action) el.querySelector('.toast-action').addEventListener('click', () => { action.run(); dismiss(); });
  while (host.children.length >= 3) host.firstElementChild.remove();
  host.appendChild(el);
  gsap.fromTo(el, { opacity: 0, y: 10, scale: .97 }, { opacity: 1, y: 0, scale: 1, duration: .34, ease: 'back.out(1.7)' });
  const dismiss = () => {
    el.classList.add('is-leaving');
    gsap.to(el, { opacity: 0, y: 8, duration: .2, onComplete: () => el.remove() });
  };
  setTimeout(dismiss, duration);
  return dismiss;
}

function announce(text) {
  const live = $('#live-region');
  if (live) live.textContent = text;
}

/* ---------- tooltip ---------- */
let tooltipTimer = null;
function initTooltips() {
  const tip = $('#tooltip');
  let current = null;
  const show = target => {
    const text = target.getAttribute('data-tip');
    if (!text) return;
    tip.textContent = text;
    tip.hidden = false;
    const r = target.getBoundingClientRect();
    tip.style.left = '0px'; tip.style.top = '0px';
    const tw = tip.offsetWidth, th = tip.offsetHeight;
    let x = r.left + r.width / 2 - tw / 2;
    let y = r.top - th - 7;
    if (y < 6) y = r.bottom + 7;
    tip.style.left = `${clamp(x, 6, innerWidth - tw - 6)}px`;
    tip.style.top = `${y}px`;
    gsap.fromTo(tip, { opacity: 0, y: 3 }, { opacity: 1, y: 0, duration: .16 });
  };
  const hide = () => { clearTimeout(tooltipTimer); tip.hidden = true; current = null; };
  document.addEventListener('pointerover', e => {
    const t = e.target.closest('[data-tip]');
    if (!t || t === current) return;
    hide();
    current = t;
    tooltipTimer = setTimeout(() => show(t), 420);
  });
  document.addEventListener('pointerout', e => {
    const t = e.target.closest('[data-tip]');
    if (t && t === current) hide();
  });
  document.addEventListener('pointerdown', hide, true);
  addEventListener('scroll', hide, true);
}

/* ---------- motion ---------- */
const motionOK = () => !prefersReduced() && window.gsap;
function tweenTo(obj, vars, dur = .5, ease = 'power3.out') {
  if (!motionOK()) { Object.assign(obj, vars); return { kill() {} }; }
  return gsap.to(obj, { ...vars, duration: dur, ease, overwrite: 'auto' });
}
function springIn(el, from = { opacity: 0, y: 8, scale: .98 }, dur = .4) {
  if (!motionOK()) return;
  gsap.fromTo(el, from, { opacity: 1, y: 0, scale: 1, duration: dur, ease: 'back.out(1.6)', overwrite: 'auto' });
}
function countTo(el, to, dur = .45, format = v => Math.round(v)) {
  if (!el) return;
  const from = Number(el.dataset.value ?? 0);
  el.dataset.value = to;
  if (!motionOK()) { el.textContent = format(to); return; }
  const o = { v: from };
  gsap.to(o, {
    v: to, duration: dur, ease: 'power2.out', overwrite: 'auto',
    onUpdate: () => { el.textContent = format(o.v); }
  });
}

/* ---------- file ---------- */
function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = filename;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}
function downloadText(text, filename, type = 'application/json') {
  downloadBlob(new Blob([text], { type }), filename);
}
function safeFilename(name, ext) {
  const base = String(name).trim().replace(/[\\/:*?"<>|]+/g, '_').slice(0, 60) || 'untitled';
  return `${base}.${ext}`;
}
function pickFile(accept = '.json') {
  return new Promise(resolve => {
    const input = $('#file-input');
    input.accept = accept;
    input.value = '';
    const onChange = () => {
      input.removeEventListener('change', onChange);
      resolve(input.files?.[0] || null);
    };
    input.addEventListener('change', onChange);
    input.click();
  });
}

/* ---------- fuzzy ---------- */
function fuzzyScore(query, text) {
  const q = query.toLowerCase().trim(), t = String(text).toLowerCase();
  if (!q) return 1;
  if (t.includes(q)) return 100 - t.indexOf(q) + q.length;
  let qi = 0, score = 0, streak = 0;
  for (let i = 0; i < t.length && qi < q.length; i++) {
    if (t[i] === q[qi]) { qi++; streak++; score += streak * 2; }
    else streak = 0;
  }
  return qi === q.length ? score : 0;
}

/* ---------- shortcut label ---------- */
function keyLabel(s) {
  return String(s)
    .replace(/Mod\+/g, MOD)
    .replace(/Mod/g, MOD)
    .replace(/Shift\+/g, isMac ? '⇧' : 'Shift+')
    .replace(/Alt\+/g, isMac ? '⌥' : 'Alt+')
    .replace(/Shift/g, isMac ? '⇧' : 'Shift')
    .replace(/Enter/g, '↵');
}

/* ---------- icons ---------- */
const ICON_FILL = new Set(['play', 'cursor', 'cursor-tiny']);
const ICONS = {
  logo: '<path d="M3 18.5L9.6 5.2a.9.9 0 0 1 1.6 0L13 8.9l1.5-2.8a.9.9 0 0 1 1.6 0L21 18.5" stroke-width="1.7"/><path d="M6.7 12.4l3-2.1 2.5 2.4 3.4-2.6" stroke-width="1.2" opacity=".55"/><circle cx="17.8" cy="6.2" r="1.5" fill="currentColor" stroke="none" opacity=".9"/>',
  cursor: '<path d="M5.4 3.3l13.2 8.1-5.9.8-2.9 5.7z"/>',
  hand: '<path d="M8 11.2V6.6a1.4 1.4 0 0 1 2.8 0v3.9-6a1.4 1.4 0 0 1 2.8 0v5.4-1.3a1.4 1.4 0 0 1 2.8 0v5.8c0 3.9-2.3 6.1-5.6 6.1-2.8 0-3.6-1.7-6-4.5-.9-1.1.5-2.4 1.5-1.7L8 14.6z"/>',
  region: '<path d="M4 8.5V4h4.5M15.5 4H20v4.5M20 15.5V20h-4.5M8.5 20H4v-4.5M10 4h4M4 10v4M20 10v4M10 20h4"/>',
  platform: '<rect x="3.5" y="8" width="17" height="8" rx="1.6"/><path d="M3.5 8h17" opacity=".45"/>',
  ramp: '<path d="M3.5 18.5V6.8L20.5 15v3.5z"/>',
  marker: '<path d="M12 21c0-0 6-6.4 6-11.2A6 6 0 1 0 6 9.8C6 14.6 12 21 12 21z"/><circle cx="12" cy="9.6" r="2.1"/>',
  route: '<path d="M3 17.5h6.2L14.5 7h6.5"/><path d="M18.2 4.2L21 7l-2.8 2.8"/>',
  note: '<path d="M5 4h10.5L19 7.5V20H5z"/><path d="M15.5 4v3.5H19" opacity=".6"/><path d="M8 12h8M8 15.5h5" opacity=".6"/>',
  comment: '<path d="M4 5h16v11.5H9.5L4 20z"/>',
  eyedropper: '<path d="M19.2 4.8a2.7 2.7 0 0 0-3.8 0l-1 1-1-1-2 2 1 1-8 8.1V20h3.1l8-8.1 1 1 2-2-1-1 1-1a2.7 2.7 0 0 0 0-3.8z" opacity=".95"/><path d="M5.4 18.6l-.4.4"/>',
  search: '<circle cx="11" cy="11" r="6.2"/><path d="M15.6 15.6L20 20"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  minus: '<path d="M5 12h14"/>',
  close: '<path d="M6 6l12 12M18 6L6 18"/>',
  check: '<path d="M5 12.5l4.5 4.5L19 6.5"/>',
  fit: '<path d="M8 3.5H3.5V8M16 3.5h4.5V8M20.5 16v4.5H16M8 20.5H3.5V16"/><rect x="8" y="8" width="8" height="8" rx="1" opacity=".45"/>',
  undo: '<path d="M8 6L3.5 10.5 8 15"/><path d="M3.5 10.5H14a5.2 5.2 0 0 1 0 10.4h-2"/>',
  redo: '<path d="M16 6l4.5 4.5L16 15"/><path d="M20.5 10.5H10a5.2 5.2 0 0 0 0 10.4h2"/>',
  command: '<path d="M8.8 6.2a2.4 2.4 0 1 0-2.4 2.4h2.4V6.2zM8.8 17.8a2.4 2.4 0 1 0-2.4-2.4h2.4v2.4zM15.2 6.2a2.4 2.4 0 1 1 2.4 2.4h-2.4V6.2zM15.2 17.8a2.4 2.4 0 1 1 2.4-2.4h-2.4v2.4z"/><path d="M8.8 8.6h6.4v6.8H8.8z" opacity=".35"/>',
  chevron: '<path d="M9 5.5l6.5 6.5L9 18.5"/>',
  'chevron-down': '<path d="M5.5 9L12 15.5 18.5 9"/>',
  eye: '<path d="M2.5 12s3.6-5.8 9.5-5.8S21.5 12 21.5 12s-3.6 5.8-9.5 5.8S2.5 12 2.5 12z"/><circle cx="12" cy="12" r="2.4"/>',
  'eye-off': '<path d="M4 4l16 16"/><path d="M9.6 6.5A10.6 10.6 0 0 1 12 6.2c5.9 0 9.5 5.8 9.5 5.8a17 17 0 0 1-3 3.5M6.3 8.2A17.4 17.4 0 0 0 2.5 12s3.6 5.8 9.5 5.8c1.5 0 2.9-.4 4.1-.9"/><path d="M9.9 9.9a2.9 2.9 0 0 0 4.1 4.1"/>',
  lock: '<rect x="4.5" y="10" width="15" height="10" rx="2"/><path d="M8 10V7.4a4 4 0 0 1 8 0V10"/>',
  unlock: '<rect x="4.5" y="10" width="15" height="10" rx="2"/><path d="M8 10V7.4a4 4 0 0 1 7.6-1.6"/>',
  trash: '<path d="M4 7h16M9 7V4.5h6V7M6.5 7l1 13.5h9L17.5 7"/><path d="M10 11v6M14 11v6" opacity=".5"/>',
  copy: '<rect x="8.5" y="8.5" width="11" height="11" rx="2"/><path d="M15.5 8.5v-3a2 2 0 0 0-2-2h-7a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h3"/>',
  duplicate: '<rect x="3.5" y="3.5" width="10" height="10" rx="2"/><path d="M7 20.5h10a2 2 0 0 0 2-2v-10"/><path d="M16 12.5v5M13.5 15h5" opacity=".7"/>',
  layers: '<path d="M12 3.2l9 4.8-9 4.8L3 8z"/><path d="M3 12.4l9 4.8 9-4.8" opacity=".65"/><path d="M3 16.8l9 4.8 9-4.8" opacity=".35"/>',
  grid: '<rect x="4" y="4" width="16" height="16" rx="2"/><path d="M4 10h16M4 15h16M10 4v16M15 4v16" opacity=".5"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M18.7 5.3l-1.4 1.4M6.7 17.3l-1.4 1.4"/>',
  moon: '<path d="M20 14.6A8.4 8.4 0 1 1 9.4 4 6.8 6.8 0 0 0 20 14.6z"/>',
  warning: '<path d="M12 3.5l9 15.5H3z"/><path d="M12 9v4.5M12 16.5v.3"/>',
  info: '<circle cx="12" cy="12" r="8.5"/><path d="M12 11v5.5M12 7.8v.3"/>',
  sparkle: '<path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z"/><path d="M18.5 15l.8 2.2 2.2.8-2.2.8-.8 2.2-.8-2.2-2.2-.8 2.2-.8z" opacity=".55"/>',
  download: '<path d="M12 3.5v11M7.8 10.5L12 14.7l4.2-4.2"/><path d="M4 16.5v3a1.5 1.5 0 0 0 1.5 1.5h13a1.5 1.5 0 0 0 1.5-1.5v-3"/>',
  upload: '<path d="M12 15V4M7.8 8.2L12 4l4.2 4.2"/><path d="M4 16.5v3A1.5 1.5 0 0 0 5.5 21h13a1.5 1.5 0 0 0 1.5-1.5v-3"/>',
  image: '<rect x="3.5" y="4" width="17" height="16" rx="2"/><circle cx="9" cy="9.2" r="1.5"/><path d="M4.5 17l5-5 3.5 3.5 2.5-2.5 4 4"/>',
  code: '<path d="M8.5 7L3.5 12l5 5M15.5 7l5 5-5 5M13.5 4.5l-3 15"/>',
  qr: '<rect x="3.5" y="3.5" width="6.5" height="6.5" rx="1"/><rect x="14" y="3.5" width="6.5" height="6.5" rx="1"/><rect x="3.5" y="14" width="6.5" height="6.5" rx="1"/><path d="M14 14h2.5v2.5H14zM18 14h2.5M20.5 16.5V20H18M14 18v2.5"/>',
  users: '<circle cx="9" cy="8" r="3.2"/><path d="M3 20c0-3.3 2.7-5.5 6-5.5s6 2.2 6 5.5"/><path d="M16 5.4a3.2 3.2 0 0 1 0 6.2M17.5 14.8c2.2.6 3.5 2.4 3.5 5.2" opacity=".6"/>',
  clock: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3.2 2"/>',
  more: '<circle cx="5.5" cy="12" r="1.2" fill="currentColor" stroke="none"/><circle cx="12" cy="12" r="1.2" fill="currentColor" stroke="none"/><circle cx="18.5" cy="12" r="1.2" fill="currentColor" stroke="none"/>',
  'align-left': '<path d="M4 5h16M4 10h9M4 15h13M4 20h7"/>',
  'align-center': '<path d="M4 5h16M7.5 10h9M5.5 15h13M8.5 20h7"/>',
  'align-right': '<path d="M4 5h16M11 10h9M7 15h13M13 20h7"/>',
  'align-top': '<path d="M5 4v16M10 4v9M15 4v13M20 4v7"/>',
  'align-middle': '<path d="M5 4v16M10 7.5v9M15 5.5v13M20 8.5v7"/>',
  'align-bottom': '<path d="M5 4v16M10 11v9M15 7v13M20 13v7"/>',
  'distribute-h': '<path d="M4 4v16M20 4v16M9 7h6v10H9z"/>',
  'distribute-v': '<path d="M4 4h16M4 20h16M7 9v6h10V9z"/>',
  front: '<path d="M12 3.5l8 4.3-8 4.3-8-4.3z"/><path d="M4 12.2l8 4.3 8-4.3M4 16.4l8 4.3 8-4.3" opacity=".5"/>',
  forward: '<path d="M12 4v10M8.5 10.5L12 14l3.5-3.5"/><path d="M5 18h14" opacity=".5"/>',
  backward: '<path d="M12 20V10M8.5 13.5L12 10l3.5 3.5"/><path d="M5 6h14" opacity=".5"/>',
  back: '<path d="M12 20.5l-8-4.3 8-4.3 8 4.3z"/><path d="M4 11.8l8-4.3 8 4.3M4 7.6l8-4.3 8 4.3" opacity=".5"/>',
  link: '<path d="M9.5 14.5l5-5"/><path d="M7.2 16.8l-1.4 1.4a3.6 3.6 0 0 1-5-5l3-3a3.6 3.6 0 0 1 5 0"/><path d="M16.8 7.2l1.4-1.4a3.6 3.6 0 0 1 5 5l-3 3a3.6 3.6 0 0 1-5 0"/>',
  settings: '<circle cx="12" cy="12" r="3"/><path d="M19.4 14.5l1.4 1-.9 2.5-1.8-.2a7.5 7.5 0 0 1-2.2 1.3l-.5 1.7h-2.6l-.5-1.7a7.5 7.5 0 0 1-2.2-1.3l-1.8.2-.9-2.5 1.4-1a7.3 7.3 0 0 1 0-2.6l-1.4-1 .9-2.5 1.8.2a7.5 7.5 0 0 1 2.2-1.3l.5-1.7h2.6l.5 1.7a7.5 7.5 0 0 1 2.2 1.3l1.8-.2.9 2.5-1.4 1a7.3 7.3 0 0 1 0 2.6z" opacity=".9"/>',
  map: '<path d="M3 6.5l6-2.5 6 2.5 6-2.5v13l-6 2.5-6-2.5-6 2.5z"/><path d="M9 4v13M15 6.5v13" opacity=".5"/>',
  play: '<path d="M7.5 4.5l12 7.5-12 7.5z"/>',
  flag: '<path d="M6 21V3.5"/><path d="M6 4.5h11l-2 3.6 2 3.6H6"/>',
  door: '<path d="M3.5 20.5h17M6.5 20.5V3.5h11v17"/><path d="M13.8 12h.4"/>',
  bolt: '<path d="M13.2 2.5L4.5 13h6l-1 8.5L19 10.5h-6z"/>',
  gem: '<path d="M12 3l7 8-7 10-7-10z"/><path d="M5 11h14M9 5.5L12 11l3-5.5" opacity=".5"/>',
  key: '<circle cx="8" cy="8" r="4.2"/><path d="M11 11l9 9M16 16l2.2-2.2M18.5 18.5l2-2"/>',
  skull: '<path d="M5 11a7 7 0 1 1 14 0c0 2.4-1 3.6-2 4.4v3.1a1 1 0 0 1-1 1h-1.5v-2h-2v2h-2v-2H8.5v2H7a1 1 0 0 1-1-1v-3.1C5 13.6 5 13.4 5 11z"/><circle cx="9.5" cy="10.5" r="1.4" fill="currentColor" stroke="none"/><circle cx="14.5" cy="10.5" r="1.4" fill="currentColor" stroke="none"/>',
  star: '<path d="M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1L3.2 9.5l6.1-.9z"/>',
  bookmark: '<path d="M6.5 3.5h11v17L12 16l-5.5 4.5z"/>',
  save: '<path d="M4 4h12l4 4v12H4z"/><path d="M8 4v6h7V4M8 20v-5h8v5"/>',
  history: '<path d="M3.5 12a8.5 8.5 0 1 0 2.6-6.1L3.5 8"/><path d="M3.5 3.5V8H8"/><path d="M12 8v4.5l3 1.8"/>',
  wifi: '<path d="M3.5 9.5a13 13 0 0 1 17 0M6.5 13a8.5 8.5 0 0 1 11 0M9.5 16.5a4 4 0 0 1 5 0"/><circle cx="12" cy="19.5" r="1.1" fill="currentColor" stroke="none"/>',
  'wifi-off': '<path d="M4 4l16 16"/><path d="M9 16.5a4 4 0 0 1 5 0"/><path d="M6.5 13a8.5 8.5 0 0 1 6-2.4M3.5 9.5a13 13 0 0 1 4-2.6M16 7.4a13 13 0 0 1 4.5 2.1"/><circle cx="12" cy="19.5" r="1.1" fill="currentColor" stroke="none"/>',
  magnet: '<path d="M5 4v8a7 7 0 0 0 14 0V4h-4v8a3 3 0 0 1-6 0V4z"/><path d="M5 8h4M15 8h4"/>',
  share: '<path d="M12 3.5v11M8 7.5L12 3.5l4 4"/><path d="M5 12.5v6a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-6"/>',
  palette: '<path d="M12 21a9 9 0 1 1 9-9c0 2.4-1.8 3.4-3.4 3.4h-1.5a1.9 1.9 0 0 0-1.4 3.2c.6.7.2 2.4-1.7 2.4z"/><circle cx="7.8" cy="11" r="1.1" fill="currentColor" stroke="none"/><circle cx="10.5" cy="7.5" r="1.1" fill="currentColor" stroke="none"/><circle cx="15" cy="8" r="1.1" fill="currentColor" stroke="none"/>',
  crosshair: '<circle cx="12" cy="12" r="7"/><path d="M12 2v4M12 18v4M2 12h4M18 12h4"/>',
  pencil: '<path d="M4 20l1-4.5L16.5 4a2.1 2.1 0 0 1 3 3L8 18.5z"/><path d="M14.5 6L18 9.5"/>',
  drag: '<circle cx="9" cy="7" r="1" fill="currentColor" stroke="none"/><circle cx="15" cy="7" r="1" fill="currentColor" stroke="none"/><circle cx="9" cy="12" r="1" fill="currentColor" stroke="none"/><circle cx="15" cy="12" r="1" fill="currentColor" stroke="none"/><circle cx="9" cy="17" r="1" fill="currentColor" stroke="none"/><circle cx="15" cy="17" r="1" fill="currentColor" stroke="none"/>',
  'zoom-in': '<circle cx="11" cy="11" r="6.5"/><path d="M16 16l4.5 4.5M8.5 11h5M11 8.5v5"/>',
  'arrow-right': '<path d="M4 12h16M14 6l6 6-6 6"/>',
  refresh: '<path d="M20 5v5h-5"/><path d="M19.3 10a8 8 0 1 0 .4 6"/>',
  compress: '<path d="M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5"/>',
  expand: '<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>'
};

/* canvas icon paths (24×24 coordinate space) */
const CANVAS_ICONS = {
  play: 'M7.5 4.5l12 7.5-12 7.5z',
  flag: 'M6 21V3.5 M6 4.5h11l-2 3.6 2 3.6H6',
  door: 'M3.5 20.5h17M6.5 20.5V3.5h11v17M13.8 12h.4',
  bolt: 'M13.2 2.5L4.5 13h6l-1 8.5L19 10.5h-6z',
  lock: 'M5 10h14v10H5z M8 10V7.4a4 4 0 0 1 8 0V10',
  gem: 'M12 3l7 8-7 10-7-10z M5 11h14',
  eye: 'M2.5 12s3.6-5.8 9.5-5.8S21.5 12 21.5 12s-3.6 5.8-9.5 5.8S2.5 12 2.5 12z M14.4 12a2.4 2.4 0 1 1-4.8 0 2.4 2.4 0 0 1 4.8 0z',
  warning: 'M12 3.5l9 15.5H3z M12 9v4.5M12 16.5v.3',
  skull: 'M5 11a7 7 0 1 1 14 0c0 2.4-1 3.6-2 4.4v3.1h-3v-2h-2v2H8v-2H7v-3.1c-1-.8-2-2-2-4.4z M9.5 10.5h.1M14.5 10.5h.1',
  star: 'M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1L3.2 9.5l6.1-.9z',
  bookmark: 'M6.5 3.5h11v17L12 16l-5.5 4.5z',
  key: 'M8 3.8a4.2 4.2 0 1 0 0 8.4 4.2 4.2 0 0 0 0-8.4z M11 11l9 9M16 16l2.2-2.2',
  user: 'M9 4.8a3.2 3.2 0 1 0 0 6.4 3.2 3.2 0 0 0 0-6.4z M3 20c0-3.3 2.7-5.5 6-5.5s6 2.2 6 5.5'
};
const CANVAS_PATHS = Object.fromEntries(Object.entries(CANVAS_ICONS).map(([k, v]) => [k, new Path2D(v)]));
