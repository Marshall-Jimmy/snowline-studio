/* =========================================================================
   02 · model — document schema, palettes, example level, validation,
        statistics and the level health check
   ========================================================================= */

const FORMAT = 'snowline-map';
const FORMAT_V1 = 'snowman-level-map';
const DOC_VERSION = 2;
const LIMIT = 100000;
const NAME_LIMIT = 72;
const NOTE_LIMIT = 2000;

const LAYER_COLORS = ['#5AC8FA', '#30D158', '#FF9F0A', '#BF5AF2', '#FF375F', '#64D2FF', '#FFD60A', '#A1A1AA'];

const MATERIALS = {
  snow:  { label: '积雪', short: '雪', base: '#dce8f5', deep: '#93a9bf', edge: '#ffffff', ink: '#1f2b38' },
  rock:  { label: '岩石', short: '岩', base: '#5b6775', deep: '#39424d', edge: '#9aa8b8', ink: '#eef4fa' },
  wood:  { label: '木质', short: '木', base: '#9a7047', deep: '#65482c', edge: '#c99f6f', ink: '#241708' },
  ice:   { label: '冰面', short: '冰', base: '#8ad6ef', deep: '#4797bb', edge: '#e2fbff', ink: '#0b3344' },
  water: { label: '水体', short: '水', base: '#2f7fb5', deep: '#1a5078', edge: '#7cc6ec', ink: '#eaf7ff' },
  lava:  { label: '熔岩', short: '熔', base: '#cf5733', deep: '#8a2d11', edge: '#ffb079', ink: '#2a0d03' },
  metal: { label: '金属', short: '铁', base: '#7e8792', deep: '#495059', edge: '#c7ced7', ink: '#11161b' },
  grass: { label: '草地', short: '草', base: '#5b9e63', deep: '#396b40', edge: '#a9d9ad', ink: '#0e220e' }
};
const PLATFORM_MATERIALS = ['snow', 'rock', 'wood', 'ice', 'water', 'lava', 'metal', 'grass'];
const RAMP_MATERIALS = ['snow', 'rock', 'wood', 'ice', 'metal', 'grass'];

const REGION_TONES = {
  slate:  { label: '石板', color: '#8E8E98' },
  blue:   { label: '冰蓝', color: '#5AC8FA' },
  green:  { label: '松绿', color: '#30D158' },
  purple: { label: '暮紫', color: '#BF5AF2' },
  amber:  { label: '暖金', color: '#FF9F0A' },
  rose:   { label: '霜粉', color: '#FF6482' },
  teal:   { label: '青碧', color: '#40C8C0' }
};

const MARKER_KINDS = {
  start:       { label: '起点', color: '#30D158', icon: 'play', hint: '玩家进入关卡的初始位置' },
  goal:        { label: '终点', color: '#64D2FF', icon: 'flag', hint: '关卡通关条件所在' },
  checkpoint:  { label: '存档点', color: '#5E9CFF', icon: 'bookmark', hint: '重生与进度记录' },
  transition:  { label: '场景入口', color: '#0A84FF', icon: 'door', hint: '连接另一个场景或区域' },
  ability:     { label: '能力点', color: '#BF5AF2', icon: 'bolt', hint: '解锁新动作或道具' },
  gate:        { label: '机关', color: '#FF9F0A', icon: 'lock', hint: '门、桥、开关等条件物' },
  collectible: { label: '收集物', color: '#FFD60A', icon: 'gem', hint: '可选收集要素' },
  secret:      { label: '隐藏点', color: '#64D2FF', icon: 'eye', hint: '隐藏房间或彩蛋' },
  hazard:      { label: '危险点', color: '#FF453A', icon: 'warning', hint: '伤害、坠落或环境危险' },
  enemy:       { label: '敌人', color: '#FF6B6B', icon: 'skull', hint: '巡逻或驻守的敌人' },
  boss:        { label: '首领', color: '#FF375F', icon: 'star', hint: '关卡首领战位置' },
  npc:         { label: 'NPC', color: '#A1A1AA', icon: 'user', hint: '对话或任务角色' }
};

const ROUTE_KINDS = {
  main:    { label: '主路线', color: '#5AC8FA', dash: [] },
  branch:  { label: '支路', color: '#BF5AF2', dash: [6, 5] },
  gated:   { label: '条件路线', color: '#FF9F0A', dash: [9, 5] },
  secret:  { label: '隐藏捷径', color: '#30D158', dash: [2, 5] }
};

const NOTE_TONES = {
  amber: { label: '提示', color: '#FFD66B' },
  blue:  { label: '设计', color: '#8FD3FF' },
  green: { label: '平衡', color: '#9BE8B6' },
  pink:  { label: '待办', color: '#FFA8C0' }
};

const TYPES = { region: '区域', platform: '平台', ramp: '坡面', marker: '标记', route: '路线', note: '便签' };
const TYPE_ORDER = ['region', 'platform', 'ramp', 'marker', 'route', 'note'];

const DEFAULT_LAYERS = () => ([
  { id: 'notes', name: '标注', color: '#FFD60A', visible: true, locked: false },
  { id: 'routes', name: '动线', color: '#5AC8FA', visible: true, locked: false },
  { id: 'markers', name: '交互', color: '#30D158', visible: true, locked: false },
  { id: 'terrain', name: '地形', color: '#8E8E98', visible: true, locked: false }
]);

const LAYER_FOR_TYPE = { region: 'terrain', platform: 'terrain', ramp: 'terrain', marker: 'markers', route: 'routes', note: 'notes' };

/* ---------------- ids ---------------- */
function newDocId() { return shortId(10); }

function defaultNameFor(type) {
  return { region: '新区域', platform: '新平台', ramp: '新坡面', marker: '新标记', route: '新路线', note: '设计备注' }[type] || '元素';
}

/* ---------------- bounds ---------------- */
function elementBounds(el) {
  switch (el.type) {
    case 'region':
    case 'platform':
    case 'note':
      return { x: el.x, y: el.y, w: el.w, h: el.h };
    case 'marker':
      return { x: el.x - 0.7, y: el.y - 0.7, w: 1.4, h: 1.6 };
    case 'ramp': {
      const x1 = Math.min(el.a.x, el.b.x), x2 = Math.max(el.a.x, el.b.x);
      const y1 = Math.min(el.a.y, el.b.y), y2 = Math.max(el.a.y, el.b.y) + (el.depth || 2);
      return { x: x1, y: y1, w: x2 - x1, h: y2 - y1 };
    }
    case 'route': {
      if (!el.points?.length) return { x: 0, y: 0, w: 0, h: 0 };
      const b = polyBounds(el.points);
      return { x: b.x - .4, y: b.y - .4, w: b.w + .8, h: b.h + .8 };
    }
    default: return { x: 0, y: 0, w: 0, h: 0 };
  }
}

function elementCenter(el) {
  const b = elementBounds(el);
  return { x: b.x + b.w / 2, y: b.y + b.h / 2 };
}

function docBounds(doc, opts = {}) {
  const { includeHidden = false, onlyLayers = null } = opts;
  const layerMap = new Map(doc.layers.map((l, i) => [l.id, { ...l, index: i }]));
  let b = null;
  for (const el of doc.elements) {
    if (!includeHidden) {
      const layer = layerMap.get(el.layer);
      if (layer?.visible === false || el.hide) continue;
    }
    if (onlyLayers && !onlyLayers.includes(el.layer)) continue;
    const eb = elementBounds(el);
    if (!Number.isFinite(eb.x) || !Number.isFinite(eb.y)) continue;
    b = b ? rectUnion(b, eb) : { ...eb };
  }
  if (!b) b = { x: 0, y: 0, w: 24, h: 14 };
  if (b.w < 1) b.w = 1;
  if (b.h < 1) b.h = 1;
  return b;
}

/* ---------------- create ---------------- */
function newDoc(name = '未命名关卡') {
  const t = Date.now();
  return {
    format: FORMAT,
    v: DOC_VERSION,
    id: newDocId(),
    name,
    notes: '',
    settings: { grid: 1, snap: true, theme: 'dark', background: 'alpine' },
    layers: DEFAULT_LAYERS(),
    elements: [],
    comments: [],
    stamps: {},
    deleted: {},
    lamport: 0,
    createdAt: t,
    updatedAt: t
  };
}

function baseElement(type, patch = {}) {
  return {
    id: patch.id || uid(type[0]),
    type,
    layer: patch.layer || LAYER_FOR_TYPE[type] || 'terrain',
    name: patch.name ?? defaultNameFor(type),
    notes: patch.notes || '',
    lock: false,
    hide: false,
    z: patch.z ?? 1,
    ...patch
  };
}

function makeElement(type, patch = {}, doc = null) {
  const layer = patch.layer || LAYER_FOR_TYPE[type] || 'terrain';
  const z = patch.z ?? nextZ(doc, layer);
  const base = { id: uid(type[0]), layer, z, name: defaultNameFor(type), notes: '', lock: false, hide: false };
  if (type === 'region') return { ...base, type, x: 0, y: 0, w: 8, h: 5, tone: 'blue', ...patch };
  if (type === 'platform') return { ...base, type, x: 0, y: 0, w: 8, h: 1, material: 'snow', oneWay: false, ...patch };
  if (type === 'ramp') return { ...base, type, a: { x: 0, y: 0 }, b: { x: 6, y: 3 }, depth: 2.4, material: 'snow', ...patch };
  if (type === 'marker') return { ...base, type, x: 0, y: 0, kind: 'checkpoint', ...patch };
  if (type === 'route') return { ...base, type, kind: 'main', points: [{ x: 0, y: 0 }, { x: 6, y: 2 }], twoWay: false, ...patch };
  if (type === 'note') return { ...base, type, x: 0, y: 0, w: 9, h: 5, text: '写下设计意图…', tone: 'amber', ...patch };
  return { ...base, type, ...patch };
}

function nextZ(doc, layerId) {
  if (!doc) return 1;
  let max = 0;
  for (const el of doc.elements) if (el.layer === layerId) max = Math.max(max, el.z || 0);
  return max + 1;
}

/* ---------------- example ---------------- */
function exampleDoc() {
  const doc = newDoc('霜岭古道 · 示例关卡');
  doc.notes = '从山脚木屋出发，沿雪坡上行穿过松林，击打机关展开冰桥跨过峡谷，再攀上三层岩阶抵达山顶祭坛。峡底洞窟是一条可选的化石支线。';
  doc.id = 'demo-snowline';

  const E = list => doc.elements.push(...list);
  const at = (id, dx = 0, dy = 0) => {
    const m = doc.elements.find(e => e.id === id);
    return m ? { x: m.x + dx, y: m.y + dy, markerId: id } : { x: dx, y: dy };
  };
  const region = (id, name, x, y, w, h, tone) => ({ id, type: 'region', layer: 'terrain', name, notes: '', x, y, w, h, tone, z: 1, lock: false, hide: false });
  const platform = (id, name, x, y, w, h, material, extra = {}) => ({ id, type: 'platform', layer: 'terrain', name, notes: '', x, y, w, h, material, oneWay: false, z: 2, lock: false, hide: false, ...extra });
  const marker = (id, name, kind, x, y, notes = '') => ({ id, type: 'marker', layer: 'markers', name, notes, x, y, kind, z: 1, lock: false, hide: false });
  const route = (id, name, kind, points, notes = '') => ({ id, type: 'route', layer: 'routes', name, notes, kind, points, twoWay: false, z: 1, lock: false, hide: false });
  const note = (id, name, text, x, y, w, h, tone) => ({ id, type: 'note', layer: 'notes', name, notes: '', text, x, y, w, h, tone, z: 1, lock: false, hide: false });

  E([
    region('cabin-area', '守山木屋', 2, 18, 14, 14, 'amber'),
    region('slope-area', '积雪长坡', 16, 13, 12, 17, 'blue'),
    region('forest-area', '雾松林', 28, 12, 10, 11, 'green'),
    region('canyon-area', '回声峡谷', 38, 7, 7, 22, 'slate'),
    region('east-area', '东岸崖台', 45, 7, 6, 15, 'teal'),
    region('summit-area', '白顶祭坛', 46, 2, 8, 9, 'rose'),
    region('cave-area', '冰下洞窟', 24, 31, 16, 7, 'purple'),

    platform('cabin-floor', '木屋地板', 2, 30, 14, 1.4, 'wood'),
    platform('cabin-loft', '阁楼', 3, 24, 5, .9, 'wood'),
    platform('cabin-table', '木桌', 8, 27.4, 2.4, .8, 'wood'),
    platform('cabin-crate', '木箱', 11.8, 28.2, 1.4, 1.2, 'wood'),
    platform('cabin-hearth', '壁炉', 13, 26.6, 1.5, 2.6, 'rock'),
    platform('forest-ground', '松林冻土', 27, 21.4, 9, 1.4, 'snow'),
    platform('pine-branch', '松枝', 30, 17.4, 3, .7, 'wood'),
    platform('pine-branch-2', '高枝', 34, 14.2, 3, .7, 'wood'),
    platform('ice-bridge', '折叠冰桥', 38, 21.2, 7, .8, 'ice', { oneWay: true, notes: '机关触发后展开，维持 8 秒。' }),
    platform('east-bank', '东岸岩台', 45, 21.2, 6, 1.4, 'rock'),
    platform('ledge-1', '岩阶 · 一', 47, 17, 4, .9, 'rock'),
    platform('ledge-2', '岩阶 · 二', 47, 13, 4, .9, 'rock'),
    platform('summit-floor', '祭坛石台', 46, 10, 8, 1.2, 'snow'),
    { id: 'snow-slope', type: 'ramp', layer: 'terrain', name: '雪坡', notes: '坡度约 12°，玩家会自然加速。', a: { x: 16, y: 29 }, b: { x: 27, y: 22.6 }, depth: 3, material: 'snow', z: 3, lock: false, hide: false },
    platform('cave-water', '峡底暗流', 38, 26, 7, 3, 'water'),
    platform('cave-floor', '洞窟冰面', 24, 36, 16, .9, 'ice'),
    platform('cave-ledge', '化石岩架', 32, 31, 5, .8, 'rock'),
    platform('cave-step', '冰阶', 27.5, 33.4, 3, .7, 'ice'),
    platform('canyon-west', '西壁岩点', 38.2, 23.8, 1.3, .7, 'rock'),
    platform('canyon-east', '东壁岩点', 43.6, 23.8, 1.3, .7, 'rock')
  ]);

  E([
    marker('start', '雪人起点', 'start', 4, 30),
    marker('exit-cabin', '木屋出口', 'transition', 14.5, 30, '镜头在这里拉远，开始爬坡。'),
    marker('ability', '冲刺符文', 'ability', 21, 25.6),
    marker('checkpoint', '松林篝火', 'checkpoint', 31, 21.4),
    marker('gate', '冰桥机关', 'gate', 38, 21.2, '击打后冰桥展开 8 秒。'),
    marker('fossil', '植物化石', 'collectible', 40, 26.2),
    marker('secret-cave', '冰下洞窟', 'secret', 36, 36.4),
    marker('crystal', '洞窟冰晶', 'collectible', 33, 31),
    marker('rockfall', '落石区', 'hazard', 39, 16),
    marker('wolf', '雪狼巡逻', 'enemy', 48, 21.2),
    marker('goal', '山顶祭坛', 'goal', 50, 10)
  ]);

  E([
    route('route-main', '主路线', 'main', [
      at('start'), { x: 8, y: 26.4 }, { x: 12, y: 26.6 }, at('exit-cabin'),
      { x: 19, y: 27 }, { x: 20.5, y: 25.8 }, at('ability'), { x: 26, y: 23.2 },
      { x: 29, y: 21.8 }, at('checkpoint'), { x: 35, y: 21.4 }, at('gate'),
      { x: 42, y: 21.2 }, { x: 45, y: 21.3 }, at('wolf'), { x: 47.6, y: 19.6 },
      { x: 49, y: 17.2 }, { x: 49, y: 13.2 }, { x: 49.4, y: 10.2 }, at('goal')
    ], '全程约 60 格，预计 1 分 20 秒。'),
    route('route-cave', '化石支线', 'branch', [
      at('checkpoint'), { x: 32, y: 25.2 }, { x: 34, y: 29 }, at('crystal'),
      { x: 35, y: 33.6 }, at('secret-cave')
    ], '从篝火向下，沿洞窟冰面深入。'),
    route('route-gated', '冰桥下的暗流', 'gated', [
      at('gate'), { x: 39, y: 23.4 }, { x: 39.8, y: 25.8 }, at('fossil')
    ], '需要冰桥展开后才能安全落水。'),
    route('route-hazard', '落石捷径', 'secret', [
      at('checkpoint'), { x: 33.6, y: 18.4 }, at('rockfall'), { x: 43, y: 15 }, { x: 47, y: 17.2 }
    ], '风险高，但可以跳过冰桥。')
  ]);

  E([
    note('note-slope', '坡度节奏', '下坡不要放障碍。让速度在坡底建立起来。', 3, 2, 11, 4.6, 'blue'),
    note('note-bridge', '限时机关', '冰桥只维持 8 秒。停下来打雪狼，就会被留在西侧。', 17, 2, 11, 4.6, 'amber'),
    note('note-ledge', '跳跃间距', '三层岩阶相差 4 格，正好是一次蓄力跳。', 31, 2, 10.5, 4.6, 'green')
  ]);

  return doc;
}

/* ---------------- normalize / import ---------------- */
function num(v, fallback = 0) {
  const n = typeof v === 'number' ? v : parseFloat(v);
  return Number.isFinite(n) ? n : fallback;
}
function clampCoord(v, min = -LIMIT, max = LIMIT) { return clamp(num(v), min, max); }
function cleanText(v, limit) { return typeof v === 'string' ? v.slice(0, limit) : ''; }

function normalizePoint(p, fallback = { x: 0, y: 0 }) {
  if (!p || typeof p !== 'object') return { ...fallback };
  const out = { x: clampCoord(p.x, -LIMIT, LIMIT), y: clampCoord(p.y, -LIMIT, LIMIT) };
  if (typeof p.markerId === 'string' && p.markerId) out.markerId = p.markerId.slice(0, 100);
  return out;
}

function normalizeElement(raw, layers, warnings) {
  if (!raw || typeof raw !== 'object') return null;
  const type = TYPES[raw.type] ? raw.type : null;
  if (!type) { warnings.push('跳过了一个未知类型的元素'); return null; }
  const layerOk = layers.some(l => l.id === raw.layer);
  const layer = layerOk ? raw.layer : (LAYER_FOR_TYPE[type] || layers[0]?.id || 'terrain');
  if (!layerOk && raw.layer) warnings.push('有元素的图层不存在，已归入默认图层');
  const base = {
    id: typeof raw.id === 'string' && raw.id ? raw.id.slice(0, 100) : uid(type[0]),
    type,
    layer,
    name: cleanText(raw.name, NAME_LIMIT) || defaultNameFor(type),
    notes: cleanText(raw.notes, NOTE_LIMIT),
    lock: !!raw.lock,
    hide: !!raw.hide,
    z: clamp(num(raw.z, 1), -1e6, 1e6)
  };
  if (type === 'region') {
    return {
      ...base,
      x: clampCoord(raw.x), y: clampCoord(raw.y),
      w: clamp(num(raw.w, 8), 0.2, LIMIT), h: clamp(num(raw.h, 5), 0.2, LIMIT),
      tone: REGION_TONES[raw.tone] ? raw.tone : 'slate'
    };
  }
  if (type === 'platform') {
    return {
      ...base,
      x: clampCoord(raw.x), y: clampCoord(raw.y),
      w: clamp(num(raw.w, 8), 0.2, LIMIT), h: clamp(num(raw.h, 1), 0.1, LIMIT),
      material: PLATFORM_MATERIALS.includes(raw.material) ? raw.material : 'snow',
      oneWay: !!raw.oneWay
    };
  }
  if (type === 'ramp') {
    const a = normalizePoint(raw.a, { x: 0, y: 0 });
    const b = normalizePoint(raw.b, { x: 6, y: 3 });
    if (Math.abs(a.x - b.x) < 0.001) b.x = a.x + 4;
    return {
      ...base, a, b,
      depth: clamp(num(raw.depth, 2.4), 0.2, LIMIT),
      material: RAMP_MATERIALS.includes(raw.material) ? raw.material : 'snow'
    };
  }
  if (type === 'marker') {
    return {
      ...base,
      x: clampCoord(raw.x), y: clampCoord(raw.y),
      kind: MARKER_KINDS[raw.kind] ? raw.kind : 'checkpoint'
    };
  }
  if (type === 'route') {
    let pts = Array.isArray(raw.points) ? raw.points.map(p => normalizePoint(p)).filter(Boolean) : [];
    if (pts.length < 2) pts = [{ x: 0, y: 0 }, { x: 4, y: 2 }];
    if (pts.length > 400) pts = pts.slice(0, 400);
    return {
      ...base, points: pts,
      kind: ROUTE_KINDS[raw.kind] ? raw.kind : 'main',
      twoWay: !!raw.twoWay
    };
  }
  if (type === 'note') {
    return {
      ...base,
      x: clampCoord(raw.x), y: clampCoord(raw.y),
      w: clamp(num(raw.w, 9), 2, 100), h: clamp(num(raw.h, 5), 1.5, 100),
      text: cleanText(raw.text, 600) || '写下设计意图…',
      tone: NOTE_TONES[raw.tone] ? raw.tone : 'amber'
    };
  }
  return null;
}

function normalizeLayer(raw, i, warnings) {
  if (!raw || typeof raw !== 'object') return null;
  const id = typeof raw.id === 'string' && raw.id ? raw.id.slice(0, 60) : `layer-${i}`;
  return {
    id,
    name: cleanText(raw.name, 32) || `图层 ${i + 1}`,
    color: /^#[0-9a-f]{6}$/i.test(raw.color) ? raw.color : LAYER_COLORS[i % LAYER_COLORS.length],
    visible: raw.visible !== false,
    locked: !!raw.locked,
    opacity: clamp(num(raw.opacity, 1), 0, 1)
  };
}

function normalizeComment(raw) {
  if (!raw || typeof raw !== 'object' || typeof raw.id !== 'string') return null;
  const messages = Array.isArray(raw.messages) ? raw.messages.filter(m => m && typeof m.text === 'string').map(m => ({
    id: typeof m.id === 'string' ? m.id : uid('m'),
    author: m.author || 'unknown',
    name: cleanText(m.name, 24) || '匿名',
    color: /^#[0-9a-f]{6}$/i.test(m.color) ? m.color : '#0A84FF',
    text: cleanText(m.text, 1200),
    at: num(m.at, Date.now())
  })) : [];
  if (!messages.length) return null;
  return {
    id: raw.id,
    x: clampCoord(raw.x), y: clampCoord(raw.y),
    elementId: typeof raw.elementId === 'string' ? raw.elementId : null,
    resolved: !!raw.resolved,
    createdAt: num(raw.createdAt, Date.now()),
    messages
  };
}

function normalizeDoc(raw, opts = {}) {
  const warnings = [];
  if (!raw || typeof raw !== 'object') throw new Error('文件不是有效的 JSON 对象。');
  if (raw.format === FORMAT_V1 || (raw.version === 1 && Array.isArray(raw.elements) && raw.format !== FORMAT)) {
    return migrateV1(raw);
  }
  if (raw.format !== FORMAT) throw new Error('这不是 Snowline 关卡文件（format 不匹配）。');
  if (!Array.isArray(raw.elements)) throw new Error('文件缺少 elements 数组。');

  const layersRaw = Array.isArray(raw.layers) && raw.layers.length ? raw.layers : DEFAULT_LAYERS();
  const layers = layersRaw.map((l, i) => normalizeLayer(l, i, warnings)).filter(Boolean);
  const seenLayers = new Set();
  const uniqLayers = layers.filter(l => { if (seenLayers.has(l.id)) return false; seenLayers.add(l.id); return true; });
  if (!uniqLayers.length) uniqLayers.push(...DEFAULT_LAYERS());

  const seen = new Set();
  const elements = [];
  for (const re of raw.elements.slice(0, 4000)) {
    const el = normalizeElement(re, uniqLayers, warnings);
    if (!el) continue;
    if (seen.has(el.id)) { el.id = uid(el.type[0]); warnings.push('修正了重复的元素 ID'); }
    seen.add(el.id);
    elements.push(el);
  }

  const id = typeof raw.id === 'string' && raw.id ? raw.id : newDocId();
  const doc = {
    format: FORMAT,
    v: DOC_VERSION,
    id,
    name: cleanText(raw.name, NAME_LIMIT) || '未命名关卡',
    notes: cleanText(raw.notes, NOTE_LIMIT),
    settings: {
      grid: clamp(num(raw.settings?.grid, 1), 0.25, 16),
      snap: raw.settings?.snap !== false,
      theme: ['dark', 'light', 'system'].includes(raw.settings?.theme) ? raw.settings.theme : 'dark',
      background: raw.settings?.background || 'alpine'
    },
    layers: uniqLayers,
    elements,
    comments: (Array.isArray(raw.comments) ? raw.comments : []).map(normalizeComment).filter(Boolean).slice(0, 200),
    stamps: raw.stamps && typeof raw.stamps === 'object' ? raw.stamps : {},
    deleted: raw.deleted && typeof raw.deleted === 'object' ? raw.deleted : {},
    lamport: Math.max(0, num(raw.lamport, 0)),
    createdAt: num(raw.createdAt, Date.now()),
    updatedAt: num(raw.updatedAt, Date.now())
  };
  if (!doc.settings.snap) doc.settings.snap = true;
  return { doc, warnings };
}

function migrateV1(raw) {
  const warnings = ['已将旧版「雪人关卡地图」转换为 v2 格式'];
  const layers = DEFAULT_LAYERS();
  const elements = [];
  for (const src of Array.isArray(raw.elements) ? raw.elements : []) {
    if (!src || !src.type) continue;
    const common = {
      id: typeof src.id === 'string' ? src.id : uid('e'),
      layer: LAYER_FOR_TYPE[src.type] || 'terrain',
      name: cleanText(src.name, NAME_LIMIT) || defaultNameFor(src.type),
      notes: cleanText(src.notes, NOTE_LIMIT),
      z: elements.length + 1
    };
    if (src.type === 'region') elements.push({ ...common, type: 'region', x: num(src.x), y: num(src.y), w: Math.max(1, num(src.w, 6)), h: Math.max(1, num(src.h, 4)), tone: 'blue' });
    else if (src.type === 'platform') elements.push({ ...common, type: 'platform', x: num(src.x), y: num(src.y), w: Math.max(1, num(src.w, 6)), h: Math.max(0.5, num(src.h, 1)), material: PLATFORM_MATERIALS.includes(src.material) ? src.material : 'snow', oneWay: false });
    else if (src.type === 'ramp') elements.push({ ...common, type: 'ramp', a: normalizePoint(src.a), b: normalizePoint(src.b), depth: Math.max(.5, num(src.depth, 2)), material: RAMP_MATERIALS.includes(src.material) ? src.material : 'snow' });
    else if (src.type === 'marker') elements.push({ ...common, type: 'marker', x: num(src.x), y: num(src.y), kind: MARKER_KINDS[src.kind] ? src.kind : 'checkpoint' });
    else if (src.type === 'route') elements.push({ ...common, type: 'route', kind: ROUTE_KINDS[src.kind] ? src.kind : 'main', points: (src.points || []).map(p => normalizePoint(p)), twoWay: !!src.twoWay });
  }
  const doc = {
    ...newDoc(cleanText(raw.name, NAME_LIMIT) || '未命名关卡'),
    notes: cleanText(raw.notes, NOTE_LIMIT),
    layers,
    elements,
    settings: { grid: 1, snap: true, theme: 'dark', background: 'alpine' }
  };
  return { doc, warnings };
}

/* ---------------- export ---------------- */
function docToJSON(doc) {
  const strip = el => {
    const { _s, _del, ...rest } = el;
    return rest;
  };
  return {
    format: FORMAT,
    v: DOC_VERSION,
    name: doc.name,
    notes: doc.notes,
    settings: { ...doc.settings },
    layers: doc.layers.map(l => ({ ...l })),
    elements: doc.elements.filter(e => !e._del).map(strip),
    comments: (doc.comments || []).map(c => ({ ...c, messages: c.messages.map(m => ({ ...m })) })),
    updatedAt: Date.now()
  };
}

function docToV1(doc) {
  return {
    format: FORMAT_V1,
    version: 1,
    name: doc.name,
    notes: doc.notes,
    elements: doc.elements.filter(e => !e._del && e.type !== 'note').map(el => {
      const base = { id: el.id, type: el.type, name: el.name, notes: el.notes || '' };
      if (el.type === 'region' || el.type === 'platform') return { ...base, x: Math.round(el.x), y: Math.round(el.y), w: Math.max(1, Math.round(el.w)), h: Math.max(1, Math.round(el.h)), ...(el.type === 'platform' ? { material: el.material } : {}) };
      if (el.type === 'ramp') return { ...base, a: { x: Math.round(el.a.x), y: Math.round(el.a.y) }, b: { x: Math.round(el.b.x), y: Math.round(el.b.y) }, depth: Math.max(1, Math.round(el.depth)), material: el.material };
      if (el.type === 'marker') return { ...base, kind: el.kind, x: Math.round(el.x), y: Math.round(el.y) };
      if (el.type === 'route') return { ...base, kind: el.kind, twoWay: !!el.twoWay, points: el.points.map(p => ({ x: Math.round(p.x), y: Math.round(p.y), ...(p.markerId ? { markerId: p.markerId } : {}) })) };
      return base;
    })
  };
}

/* ---------------- stats ---------------- */
function docStats(doc) {
  const byType = { region: 0, platform: 0, ramp: 0, marker: 0, route: 0, note: 0 };
  let area = 0, routeLen = 0, mainLen = 0;
  const markerKinds = {};
  for (const el of doc.elements) {
    if (el._del) continue;
    byType[el.type] = (byType[el.type] || 0) + 1;
    if (el.type === 'platform') area += Math.abs(el.w * el.h);
    if (el.type === 'route') {
      const L = polylineLength(el.points);
      routeLen += L;
      if (el.kind === 'main') mainLen += L;
      else mainLen += L * .35;
    }
    if (el.type === 'marker') markerKinds[el.kind] = (markerKinds[el.kind] || 0) + 1;
  }
  const total = doc.elements.filter(e => !e._del).length;
  const estSeconds = mainLen / 7.2 + (markerKinds.collectible || 0) * 6 + Object.keys(markerKinds).length * 4 + 12;
  return { total, byType, area, routeLen, mainLen, markerKinds, estSeconds, layers: doc.layers.length };
}

/* ---------------- health ---------------- */
function healthCheck(doc) {
  const issues = [];
  const elements = doc.elements.filter(e => !e._del);
  const markers = elements.filter(e => e.type === 'marker');
  const routes = elements.filter(e => e.type === 'route');
  const platforms = elements.filter(e => e.type === 'platform');

  const add = (sev, title, detail, elementId = null, focus = null) =>
    issues.push({ id: uid('i'), sev, title, detail, elementId, focus });

  if (!markers.some(m => m.kind === 'start')) add('error', '缺少起点', '关卡还没有标记玩家出生的位置。', null, { type: 'tool', tool: 'marker' });
  if (!markers.some(m => m.kind === 'goal')) add('error', '缺少终点', '没有终点，玩家无法完成关卡。');
  if (!routes.some(r => r.kind === 'main')) add('warn', '没有主路线', '用路线工具画一条主干动线，方便检查节奏。');

  for (const el of elements) {
    if (!el.name || !el.name.trim()) add('info', '未命名元素', `${TYPES[el.type]} 还没有名字，导出后难以辨认。`, el.id);
    if (el.type === 'ramp') {
      if (Math.hypot(el.b.x - el.a.x, el.b.y - el.a.y) < 1) add('warn', '坡面过短', '坡面的两端几乎重合。', el.id);
      if (el.depth < .6) add('info', '坡面很薄', '坡面厚度小于 0.6 格，视觉上可能不成立。', el.id);
    }
    if (el.type === 'platform' && (el.w < .6 || el.h < .4)) add('info', '平台尺寸过小', '这个平台小到几乎无法站立。', el.id);
  }

  // route points / anchors
  for (const r of routes) {
    if (!r.points || r.points.length < 2) { add('error', '路线点不足', '路线至少需要两个点。', r.id); continue; }
    const first = r.points[0], last = r.points[r.points.length - 1];
    for (const p of [first, last]) {
      if (p.markerId) continue;
      const nearest = markers.reduce((acc, m) => Math.min(acc, Math.hypot(m.x - p.x, m.y - p.y)), Infinity);
      if (nearest > 4) { add('info', '路线端点未锚定', '端点在离标记较远的位置，拖动标记时路线不会跟随。', r.id); break; }
    }
    for (const p of r.points) {
      if (p.markerId && !markers.some(m => m.id === p.markerId)) {
        add('warn', '路线引用了已删除的标记', '端点的锚定已失效，但仍保留了坐标。', r.id);
        break;
      }
    }
    if (r.kind === 'gated') {
      const g = markers.filter(m => m.kind === 'gate');
      const p0 = r.points[0];
      if (!g.length) add('info', '条件路线缺少机关', '条件路线建议从一个「机关」标记开始。', r.id);
      else if (!g.some(m => Math.hypot(m.x - p0.x, m.y - p0.y) < 6)) add('info', '条件路线离机关较远', '这条条件路线附近没有机关标记。', r.id);
    }
  }

  // marker connectivity
  for (const m of markers) {
    if (m.kind === 'start' || m.kind === 'goal') continue;
    const linked = routes.some(r => r.points.some(p =>
      p.markerId === m.id || Math.hypot(p.x - m.x, p.y - m.y) < 1.2
    ));
    if (!linked) add('info', '标记未接入动线', `「${m.name}」不在任何路线上，可能被玩家错过。`, m.id);
  }

  // platform overlaps
  for (let i = 0; i < platforms.length; i++) {
    for (let j = i + 1; j < platforms.length; j++) {
      const a = platforms[i], b = platforms[j];
      if (a.layer !== b.layer) continue;
      const ab = { x: a.x, y: a.y, w: a.w, h: a.h };
      const bb = { x: b.x, y: b.y, w: b.w, h: b.h };
      const overlap = rectsOverlapArea(ab, bb);
      const minArea = Math.min(rectArea(ab), rectArea(bb));
      if (minArea > 0 && overlap / minArea > .55 && !near(a.y, b.y, .01)) {
        add('warn', '平台重叠', `「${a.name}」与「${b.name}」重叠了 ${Math.round(overlap / minArea * 100)}%，可能造成碰撞问题。`, a.id);
      }
    }
  }

  // water vs floor
  for (const w of platforms.filter(p => p.material === 'water')) {
    for (const f of platforms.filter(p => p.material !== 'water')) {
      if (rectsOverlapArea({ x: w.x, y: w.y, w: w.w, h: w.h }, { x: f.x, y: f.y, w: f.w, h: f.h }) > 0.1) {
        add('info', '水体与实体相交', `「${w.name}」与「${f.name}」有交叠，确认是有意为之。`, w.id);
      }
    }
  }

  // disconnected regions (regions with nothing inside)
  for (const rg of elements.filter(e => e.type === 'region')) {
    const inside = elements.some(e => e.id !== rg.id && e.type !== 'region' && e.type !== 'route' &&
      rectIntersect({ x: rg.x, y: rg.y, w: rg.w, h: rg.h }, elementBounds(e)));
    if (!inside) add('info', '区域是空房间', `「${rg.name}」里还没有任何平台或标记。`, rg.id);
  }

  // duplicate names
  const nameCount = new Map();
  for (const el of elements) {
    const k = `${el.type}:${el.name.trim()}`;
    nameCount.set(k, (nameCount.get(k) || 0) + 1);
  }
  for (const [k, n] of nameCount) {
    if (n > 1 && n < 6) {
      const name = k.split(':')[1];
      if (name) add('info', '重名元素', `有 ${n} 个同名元素「${name}」，建议区分。`, null);
    }
  }

  const errors = issues.filter(i => i.sev === 'error').length;
  const warns = issues.filter(i => i.sev === 'warn').length;
  const infos = issues.filter(i => i.sev === 'info').length;
  const score = clamp(100 - errors * 16 - warns * 6 - infos * 1.5, 30, 100);
  return { issues, errors, warns, infos, score: Math.round(score) };
}
