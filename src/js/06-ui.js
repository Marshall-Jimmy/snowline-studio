/* =========================================================================
   06 · ui — panels, inspector, palette, modals, export, view modes
   ========================================================================= */

const UI = {
  view: 'design',
  prevTool: 'select',
  search: '',
  activeFilter: 'all',
  collapsedLayers: new Set(),
  activeThread: null,
  collabOpen: false,
  collabTab: 'comments',
  paletteOpen: false,
  paletteIndex: 0,
  paletteItems: [],
  health: null,
  _renderQueued: false,
  _lastZoomLabel: '',
  _lastMinimap: 0,
  _minimapDrag: false,
  _renamingLayer: null,
  _context: null,
  _modalOpen: false,
  _lastPeerSig: '',
  _lastSaveSig: ''
};

/* ---------------- helpers ---------------- */
const TYPE_ICON = { region: 'region', platform: 'platform', ramp: 'ramp', marker: 'marker', route: 'route', note: 'note' };

function typeColor(el) {
  if (el.type === 'marker') return MARKER_KINDS[el.kind]?.color || '#8e8e98';
  if (el.type === 'route') return ROUTE_KINDS[el.kind]?.color || '#5ac8fa';
  if (el.type === 'region') return REGION_TONES[el.tone]?.color || '#8e8e98';
  if (el.type === 'note') return NOTE_TONES[el.tone]?.color || '#ffd66b';
  return MATERIALS[el.material]?.base || '#a1a1aa';
}

function subtypeLabel(el) {
  if (el.type === 'marker') return MARKER_KINDS[el.kind]?.label || '标记';
  if (el.type === 'route') return ROUTE_KINDS[el.kind]?.label || '路线';
  if (el.type === 'platform') return MATERIALS[el.material]?.label || '平台';
  if (el.type === 'ramp') return '坡面 · ' + (MATERIALS[el.material]?.short || '');
  if (el.type === 'region') return REGION_TONES[el.tone]?.label || '区域';
  if (el.type === 'note') return NOTE_TONES[el.tone]?.label || '便签';
  return TYPES[el.type];
}

function row(label, control, sub = '') {
  return `<div class="row"><span class="row-label">${label}${sub ? `<span class="sub">${sub}</span>` : ''}</span><span class="row-value">${control}</span></div>`;
}
function stackRow(label, control) {
  return `<div class="row is-stack"><span class="row-label">${label}</span>${control}</div>`;
}
function card(rows) { return `<div class="card">${rows.join('')}</div>`; }
function group(title, body, action = '') {
  return `<div class="group"><div class="group-head"><span class="group-title">${title}</span>${action}</div>${body}</div>`;
}
function numCell(id, field, value, unit = '') {
  return `<label class="num-cell"><span class="unit">${unit}</span><input class="num" data-id="${id}" data-num="${field}" value="${fmtNum(value, 3)}" inputmode="decimal" spellcheck="false"></label>`;
}
function pair(id, f1, v1, f2, v2, u1 = 'X', u2 = 'Y') {
  return `<span class="pair">${numCell(id, f1, v1, u1)}${numCell(id, f2, v2, u2)}</span>`;
}
function toggle(field, on, id = '') {
  return `<button class="toggle ${on ? 'is-on' : ''}" data-toggle="${field}" ${id ? `data-id="${id}"` : ''} role="switch" aria-checked="${on}"></button>`;
}
function segInline(options, value, field, id = '') {
  return `<span class="seg-inline">${options.map(([v, label]) => `<button class="${v == value ? 'is-on' : ''}" data-seg="${field}" data-value="${v}" ${id ? `data-id="${id}"` : ''}>${label}</button>`).join('')}</span>`;
}
function swatches(list, current, field) {
  return `<span class="swatches">${list.map(([v, def]) => `<button class="swatch ${v === current ? 'is-on' : ''}" data-set="${field}" data-value="${v}" title="${def.label}" style="background:${def.color || def.base}"></button>`).join('')}</span>`;
}
function kbd(text) { return `<kbd>${keyLabel(text)}</kbd>`; }

/* ---------------- init ---------------- */
UI.init = () => {
  hydrateIcons();
  UI.localizeShortcuts();
  $('#brand-mark').innerHTML = icon('logo');
  $('#boot-mark').innerHTML = icon('logo');
  const savedTheme = storage.get('snowline:theme', null) || Store.doc.settings.theme || 'dark';
  UI.applyTheme(savedTheme, { save: false, animate: false });
  UI.bindTitlebar();
  UI.bindLeftPanel();
  UI.bindToolbar();
  UI.bindInspector();
  UI.bindCollab();
  UI.bindPalette();
  UI.bindGlobal();

  Store.on('change', () => UI.scheduleRender());
  Store.on('select', () => { UI.renderAll(); if (Collab?.ready) Collab.broadcastPresence(); });
  Store.on('save', () => UI.renderSaveState());
  Store.on('history', () => UI.renderHistoryButtons());
  Store.on('layers', () => { UI.renderLayers(); UI.renderInspector(); });
  Store.on('comments', () => UI.renderCollab());
  Store.on('remote', ({ ops }) => { UI.onRemote(ops); });
  Store.on('meta', () => UI.renderDocName());
  Store.on('init', () => { UI.search = ''; UI.activeFilter = 'all'; UI.activeThread = null; UI.renderAll(); });

  if (innerWidth <= 940) {
    $('#app').classList.add('left-collapsed', 'right-collapsed');
  }
  UI.renderAll();
  UI.renderDocName();
  UI.renderSaveState();
  UI.renderHistoryButtons();
  UI.renderPeers();
  UI.updateViewSwitch(false);
  setTimeout(() => UI.maybeWelcome(), 1200);
};

UI.localizeShortcuts = () => {
  const set = (sel, text) => { const n = $(sel); if (n) n.setAttribute('data-tip', text); };
  set('#undo-btn', `撤销  ${MOD}Z`);
  set('#redo-btn', `重做  ⇧${MOD}Z`);
  set('#cmd-btn', `命令面板  ${MOD}K`);
  set('#collapse-left', `收起面板  ${MOD}\\`);
  set('#zoom-in', `放大  ${MOD}=`);
  set('#zoom-out', `缩小  ${MOD}−`);
  const hint = $('.status-hint kbd');
  if (hint) hint.textContent = `${MOD}K`;
  const shareTip = $('#share-btn');
  if (shareTip) shareTip.removeAttribute('data-tip');
};

UI.maybeWelcome = () => {
  if (storage.get('snowline:welcomed')) return;
  storage.set('snowline:welcomed', true);
  const touch = matchMedia('(pointer: coarse)').matches;
  if (touch) toast('双指缩放 · 单指拖动画布 · 点按元素查看属性', { duration: 4200 });
  else toast(`按 ${MOD}K 打开命令面板，按 ? 查看全部快捷键`, { duration: 3800, action: { label: '快捷键', run: () => UI.openShortcuts() } });
};

/* ---------------- scheduling ---------------- */
UI.scheduleRender = () => {
  if (UI._renderQueued) return;
  UI._renderQueued = true;
  requestAnimationFrame(() => {
    UI._renderQueued = false;
    UI.renderAll();
  });
};

UI.renderAll = () => {
  if (UI.view === 'review') {
    UI.health = healthCheck(Store.doc);
    View.review = { issues: UI.health.issues };
  }
  UI.renderLayers();
  UI.renderFilterChips();
  UI.renderStats();
  UI.renderDocName();
  UI.renderHistoryButtons();
  UI.renderSyncState();
  UI.renderCrumb();
  UI.renderEmpty();
  UI.renderToolOptions();
  UI.renderReviewBanner();
  if (!UI.isEditingInspector()) UI.renderInspector();
  UI.renderCollab();
  View.request();
};

UI.isEditingInspector = () => {
  const a = document.activeElement;
  return a && $('#inspector')?.contains(a) && (a.tagName === 'INPUT' || a.tagName === 'TEXTAREA' || a.isContentEditable);
};

/* ---------------- titlebar ---------------- */
UI.bindTitlebar = () => {
  const name = $('#doc-name');
  name.addEventListener('input', () => {
    Store.setMeta('name', name.value);
    UI.renderCrumb();
  });
  name.addEventListener('blur', () => {
    if (!name.value.trim()) { name.value = '未命名关卡'; Store.setMeta('name', name.value); }
    Store.saveNow();
  });
  name.addEventListener('keydown', e => { if (e.key === 'Enter') name.blur(); });

  $('#view-switch').addEventListener('click', e => {
    const btn = e.target.closest('[data-view]');
    if (!btn) return;
    UI.setView(btn.dataset.view);
  });

  $('#theme-btn').addEventListener('click', () => UI.toggleTheme());
  $('#menu-btn').addEventListener('click', () => UI.openMenu());
  $('#share-btn').addEventListener('click', () => UI.openShare());
  $('#peers').addEventListener('click', () => { UI.openCollab('people'); });

  $('#left-toggle').addEventListener('click', () => {
    if (innerWidth <= 940) {
      $('#app').classList.toggle('left-open');
      if ($('#app').classList.contains('left-open')) $('#app').classList.add('right-collapsed');
      UI.syncDrawer();
    } else $('#app').classList.toggle('left-collapsed');
  });
  $('#right-toggle').addEventListener('click', () => {
    if (innerWidth <= 940) {
      $('#app').classList.remove('left-open');
      $('#app').classList.toggle('right-collapsed');
      UI.syncDrawer();
    } else $('#app').classList.toggle('right-collapsed');
  });
  $('#drawer-scrim').addEventListener('click', () => {
    $('#app').classList.remove('left-open');
    $('#app').classList.add('right-collapsed');
    UI.syncDrawer();
  });
};

UI.updateViewSwitch = (animate = true) => {
  const wrap = $('#view-switch');
  const active = wrap.querySelector('.seg.is-active');
  const pill = $('#seg-pill');
  if (!active || !pill) return;
  const wr = wrap.getBoundingClientRect();
  const r = active.getBoundingClientRect();
  pill.style.width = `${r.width}px`;
  pill.style.transform = `translateX(${r.left - wr.left - 2}px)`;
  if (animate) gsap.fromTo(pill, { scaleX: .92 }, { scaleX: 1, duration: .3, ease: 'back.out(1.6)' });
};

UI.setView = (view) => {
  if (!['design', 'review', 'present'].includes(view)) view = 'design';
  UI.view = view;
  $('#app').dataset.view = view;
  for (const b of $$('#view-switch .seg')) {
    const on = b.dataset.view === view;
    b.classList.toggle('is-active', on);
    b.setAttribute('aria-selected', String(on));
  }
  UI.updateViewSwitch();

  if (view === 'present') {
    UI._camBeforePresent = { ...View.cam };
    UI.prevTool = Store.tool;
    UI.setTool('pan', { silent: true });
    $('#present-hud').hidden = false;
    UI.renderPresentHUD();
    $('#review-banner').hidden = true;
    View.resize();
    View.fitPresent(true);
    setTimeout(() => { if (UI.view === 'present') { View.resize(); View.fitPresent(true); } }, 120);
    $('#present-hud').style.opacity = 0;
    gsap.to('#present-hud', { opacity: 1, duration: .6, delay: .25 });
    toast('演示模式 · 拖动平移，滚轮缩放，Esc 退出', { duration: 2200 });
  } else {
    $('#present-hud').hidden = true;
    if (UI._camBeforePresent) {
      const c = UI._camBeforePresent;
      UI._camBeforePresent = null;
      if (motionOK()) gsap.to(View.cam, { ...c, duration: .5, ease: 'power3.inOut', overwrite: true, onUpdate: View.request });
      else Object.assign(View.cam, c);
    }
    if (view === 'design') {
      UI.setTool(UI.prevTool || 'select', { silent: true });
      $('#review-banner').hidden = true;
      View.review = null;
      View.request();
    }
    if (view === 'review') {
      UI.health = healthCheck(Store.doc);
      const issues = UI.health.issues.map(i => ({ ...i, elementId: i.elementId }));
      View.review = { issues };
      $('#review-banner').hidden = false;
      UI.renderReviewBanner();
      UI.renderInspector();
      View.request();
    }
  }
  if (view !== 'review') { View.review = null; }
  View.presentMode = view === 'present';
  UI.renderInspector();
  View.request();
};

UI.renderPresentHUD = () => {
  $('#present-title').textContent = Store.doc.name;
  $('#present-notes').textContent = Store.doc.notes || '';
  const kinds = Object.entries(MARKER_KINDS).filter(([k]) => Store.doc.elements.some(e => e.type === 'marker' && e.kind === k));
  const routes = Object.entries(ROUTE_KINDS).filter(([k]) => Store.doc.elements.some(e => e.type === 'route' && e.kind === k));
  $('#present-legend').innerHTML = [
    ...kinds.map(([k, v]) => `<span><i style="background:${v.color}"></i>${v.label}</span>`),
    ...routes.map(([k, v]) => `<span><i style="background:${v.color}"></i>${v.label}</span>`)
  ].join('');
};

/* ---------------- theme ---------------- */
UI.applyTheme = (theme, { save = true, animate = true } = {}) => {
  let resolved = theme;
  if (theme === 'system') resolved = matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  const apply = () => {
    document.body.dataset.theme = resolved;
    View.refreshTheme?.();
    document.querySelector('meta[name="theme-color"]').setAttribute('content', resolved === 'dark' ? '#0a0a0c' : '#f6f6f8');
    const btn = $('#theme-btn');
    if (btn) btn.innerHTML = icon(resolved === 'dark' ? 'sun' : 'moon');
    if (btn) btn.setAttribute('data-tip', resolved === 'dark' ? '切换为浅色' : '切换为深色');
    View.request?.();
  };
  if (animate && document.startViewTransition && motionOK()) {
    document.startViewTransition(apply);
  } else apply();
  if (save) {
    storage.setRaw('snowline:theme', theme);
    Store.doc.settings.theme = theme;
  }
};

UI.toggleTheme = () => {
  const next = document.body.dataset.theme === 'dark' ? 'light' : 'dark';
  UI.applyTheme(next);
  toast(next === 'dark' ? '深色外观' : '浅色外观', { duration: 1200 });
};

/* ---------------- name / save / sync ---------------- */
UI.renderDocName = () => {
  const input = $('#doc-name');
  if (input && document.activeElement !== input) {
    input.value = Store.doc.name;
    document.title = `${Store.doc.name} · Snowline Studio`;
  }
  UI.renderCrumb();
};

UI.renderSaveState = () => {
  const state = Store.saveState;
  const text = $('#save-text');
  const dot = $('#save-dot');
  if (!text || !dot) return;
  const sig = state;
  if (sig === UI._lastSaveSig) return;
  UI._lastSaveSig = sig;
  dot.classList.toggle('is-dirty', state === 'dirty');
  dot.classList.toggle('is-offline', state === 'error');
  text.textContent = state === 'dirty' ? '正在保存' : state === 'error' ? '仅内存草稿' : '已保存';
  if (state === 'saved') gsap.fromTo(dot, { scale: 1.5 }, { scale: 1, duration: .35, ease: 'back.out(2)' });
};

UI.renderSyncState = () => {
  const el = $('#sync-text');
  if (!el) return;
  const c = typeof Collab !== 'undefined' ? Collab : null;
  if (!c || !c.ready) { el.textContent = '仅本机'; return; }
  const peers = c.peers.size;
  const mode = c.mode;
  if (c.status === 'offline') { el.textContent = mode === 'server' ? '同步离线 · 本机继续' : '仅本机'; return; }
  if (mode === 'server') {
    el.innerHTML = `实时同步${peers ? ` · ${peers} 位协作者` : ''}${c.latency ? ` <span class="lat">${c.latency}ms</span>` : ''}`;
  } else {
    el.innerHTML = peers ? `本机协作 · ${peers} 个标签页` : '仅本机';
  }
};

UI.renderHistoryButtons = () => {
  const u = $('#undo-btn'), r = $('#redo-btn');
  if (u) u.disabled = !Store.past.length;
  if (r) r.disabled = !Store.future.length;
  if (u) u.setAttribute('data-tip', Store.past.length ? `撤销：${Store.past.at(-1).label}  ⌘Z` : '撤销  ⌘Z');
  if (r) r.setAttribute('data-tip', Store.future.length ? `重做：${Store.future.at(-1).label}  ⇧⌘Z` : '重做  ⇧⌘Z');
};

UI.renderCrumb = () => {
  const layer = Store.doc.layers.find(l => l.id === Store.activeLayer) || Store.doc.layers[0];
  const pill = $('#crumb-layer');
  if (pill) {
    pill.querySelector('i').style.background = layer?.color || 'var(--accent)';
    pill.querySelector('span').textContent = layer?.name || '图层';
  }
  const sel = Store.selection.length;
  const el = $('#crumb-selected');
  if (el) el.textContent = sel ? (sel === 1 ? (Store.index.get(Store.selection[0])?.name || '已选择') : `${sel} 个元素`) : '未选择';
  const status = $('#status-sel');
  if (status) {
    if (!sel) status.textContent = '未选择';
    else if (sel === 1) {
      const e = Store.index.get(Store.selection[0]);
      const b = e ? elementBounds(e) : null;
      status.textContent = b ? `${TYPES[e.type]} · ${fmtNum(b.w, 1)} × ${fmtNum(b.h, 1)}` : '已选择';
    } else status.textContent = `${sel} 个元素`;
  }
};

UI.setCrumb = (layer, el) => {
  UI.renderCrumb();
};

/* ---------------- left panel ---------------- */
UI.bindLeftPanel = () => {
  const search = $('#search');
  search.addEventListener('input', () => {
    UI.search = search.value.trim();
    $('#search-clear').hidden = !UI.search;
    UI.renderLayers();
  });
  search.addEventListener('keydown', e => {
    if (e.key === 'Escape') { search.value = ''; UI.search = ''; search.blur(); $('#search-clear').hidden = true; UI.renderLayers(); }
  });
  $('#search-clear').addEventListener('click', () => {
    search.value = ''; UI.search = ''; $('#search-clear').hidden = true; UI.renderLayers(); search.focus();
  });
  $('#add-layer').addEventListener('click', () => {
    const layer = Store.addLayer();
    UI.renderLayers();
    setTimeout(() => UI.beginRenameLayer(layer.id), 60);
  });
  $('#collapse-left').addEventListener('click', () => {
    if (innerWidth <= 940) { $('#app').classList.remove('left-open'); UI.syncDrawer(); }
    else $('#app').classList.toggle('left-collapsed');
  });
  $('#type-filter').addEventListener('click', e => {
    const chip = e.target.closest('[data-filter]');
    if (!chip) return;
    UI.activeFilter = chip.dataset.filter;
    UI.renderFilterChips();
    UI.renderLayers();
  });
  $('#layer-list').addEventListener('click', e => {
    const eye = e.target.closest('[data-layer-eye]');
    if (eye) {
      e.stopPropagation();
      const id = eye.closest('[data-layer]').dataset.layer;
      const layer = Store.doc.layers.find(l => l.id === id);
      Store.updateLayer(id, { visible: !layer.visible });
      return;
    }
    const lock = e.target.closest('[data-layer-lock]');
    if (lock) {
      e.stopPropagation();
      const id = lock.closest('[data-layer]').dataset.layer;
      const layer = Store.doc.layers.find(l => l.id === id);
      Store.updateLayer(id, { locked: !layer.locked });
      if (layer.locked && Store.selection.some(sid => Store.index.get(sid)?.layer === id)) Store.select([]);
      return;
    }
    const caret = e.target.closest('[data-caret]');
    if (caret) {
      const block = caret.closest('[data-layer-block]');
      const id = block.dataset.layerBlock;
      if (UI.collapsedLayers.has(id)) UI.collapsedLayers.delete(id); else UI.collapsedLayers.add(id);
      UI.renderLayers();
      return;
    }
    const elRow = e.target.closest('[data-el]');
    if (elRow) {
      const id = elRow.dataset.el;
      if (e.shiftKey || e.metaKey || e.ctrlKey) Store.select(id, { toggle: true });
      else Store.select(id);
      return;
    }
    const layerRow = e.target.closest('[data-layer]');
    if (layerRow) {
      const id = layerRow.dataset.layer;
      Store.activeLayer = id;
      Store.emit('layer-active', id);
      UI.renderLayers();
      UI.renderCrumb();
      UI.renderInspector();
    }
  });
  $('#layer-list').addEventListener('dblclick', e => {
    const elRow = e.target.closest('[data-el]');
    if (elRow) {
      const el = Store.index.get(elRow.dataset.el);
      if (el) View.flyTo(elementBounds(el), { padding: 200, maxScale: 34, duration: .45 });
      return;
    }
    const layerRow = e.target.closest('[data-layer]');
    if (layerRow && !e.target.closest('[data-layer-eye],[data-layer-lock]')) UI.beginRenameLayer(layerRow.dataset.layer);
  });
  $('#layer-list').addEventListener('contextmenu', e => {
    const layerRow = e.target.closest('[data-layer]');
    if (!layerRow) return;
    e.preventDefault();
    const id = layerRow.dataset.layer;
    UI.openLayerMenu(e.clientX, e.clientY, id);
  });
};

UI.renderFilterChips = () => {
  const wrap = $('#type-filter');
  if (!wrap) return;
  const counts = { all: 0 };
  for (const el of Store.doc.elements) {
    if (el._del) continue;
    counts[el.type] = (counts[el.type] || 0) + 1;
    counts.all++;
  }
  const items = [['all', '全部'], ['region', '区域'], ['platform', '平台'], ['ramp', '坡面'], ['marker', '标记'], ['route', '路线'], ['note', '便签']];
  wrap.innerHTML = items.map(([k, label]) => `<button class="chip ${UI.activeFilter === k ? 'is-on' : ''}" data-filter="${k}">${label}${counts[k] ? `<span class="count">${counts[k]}</span>` : ''}</button>`).join('');
};

UI.renderLayers = () => {
  const wrap = $('#layer-list');
  if (!wrap) return;
  if (UI._renamingLayer) return;
  const q = UI.search.toLowerCase();
  const filter = UI.activeFilter;
  const openIds = new Set(Store.doc.layers.map(l => l.id));
  const html = [];
  for (const layer of Store.doc.layers) {
    const all = Store.doc.elements.filter(el => el.layer === layer.id && !el._del);
    const filtered = all.filter(el => {
      if (filter !== 'all' && el.type !== filter) return false;
      if (!q) return true;
      if (el.name.toLowerCase().includes(q)) return true;
      if ((el.notes || '').toLowerCase().includes(q)) return true;
      if (el.type === 'marker' && (MARKER_KINDS[el.kind]?.label || '').includes(q)) return true;
      if (el.type === 'route' && (ROUTE_KINDS[el.kind]?.label || '').includes(q)) return true;
      return false;
    }).sort((a, b) => (a.z || 0) - (b.z || 0));
    if ((q || filter !== 'all') && !filtered.length) continue;
    const open = !UI.collapsedLayers.has(layer.id) || !!q || filter !== 'all';
    html.push(`<div class="layer-block ${open ? 'is-open' : ''}" data-layer-block="${layer.id}">
      <div class="layer-row ${Store.activeLayer === layer.id ? 'is-target' : ''}" data-layer="${layer.id}">
        <span class="layer-caret" data-caret="1">${icon('chevron')}</span>
        <span class="layer-swatch" style="background:${layer.color}"></span>
        <span class="layer-name" data-layer-name="${layer.id}">${escapeHtml(layer.name)}</span>
        <span class="layer-count">${all.length}</span>
        <span class="layer-actions">
          <button class="mini icon-only ${layer.visible ? '' : 'is-off'}" data-layer-eye="1" aria-label="显示图层">${icon(layer.visible ? 'eye' : 'eye-off')}</button>
          <button class="mini icon-only ${layer.locked ? '' : 'is-off'}" data-layer-lock="1" aria-label="锁定图层">${icon(layer.locked ? 'lock' : 'unlock')}</button>
        </span>
      </div>
      <div class="layer-elements">${filtered.map(el => `
        <div class="el-row ${Store.selection.includes(el.id) ? 'is-selected' : ''} ${el.hide ? 'is-hidden' : ''}" data-el="${el.id}" style="--el-c:${typeColor(el)}">
          ${icon(TYPE_ICON[el.type] || 'marker', 'el-icon')}
          <span class="el-name">${escapeHtml(el.name || '未命名')}</span>
          <span class="el-kind">${subtypeLabel(el)}</span>
          ${el.lock ? icon('lock', 'el-lock') : ''}
        </div>`).join('') || `<div class="el-empty">${q ? '没有匹配的元素' : '图层还是空的'}</div>`}</div>
    </div>`);
  }
  wrap.innerHTML = html.join('') || `<div class="el-empty" style="padding:18px 10px">没有图层</div>`;
};

UI.beginRenameLayer = (id) => {
  const node = $(`[data-layer-name="${id}"]`);
  if (!node) return;
  UI._renamingLayer = id;
  node.setAttribute('contenteditable', 'true');
  node.focus();
  const sel = getSelection(); const range = document.createRange();
  range.selectNodeContents(node); sel.removeAllRanges(); sel.addRange(range);
  let done = false;
  const finish = (commit) => {
    if (done) return;
    done = true;
    node.removeAttribute('contenteditable');
    UI._renamingLayer = null;
    if (commit) {
      const name = node.textContent.trim().slice(0, 32) || '未命名图层';
      Store.updateLayer(id, { name });
    }
    UI.renderLayers();
  };
  const onKey = e => {
    if (e.key === 'Enter') { e.preventDefault(); node.blur(); }
    else if (e.key === 'Escape') { e.preventDefault(); finish(false); }
  };
  node.addEventListener('keydown', onKey);
  node.addEventListener('blur', () => finish(true), { once: true });
};

UI.renderStats = () => {
  const s = docStats(Store.doc);
  const wrap = $('#stats');
  if (!wrap) return;
  const lengthUnits = Math.round(s.mainLen);
  wrap.innerHTML = `<span><b>${s.total}</b> 元素</span><span><b>${s.byType.marker || 0}</b> 标记</span><span>动线 <b>${lengthUnits}</b> 格</span>`;
};

UI.renderEmpty = () => {
  const empty = $('#empty-state');
  if (!empty) return;
  empty.hidden = Store.doc.elements.filter(e => !e._del).length > 0;
};

/* ---------------- toolbar ---------------- */
UI.bindToolbar = () => {
  $('#toolbar').addEventListener('click', e => {
    const btn = e.target.closest('[data-tool]');
    if (btn) UI.setTool(btn.dataset.tool);
  });
  $('#tool-options').addEventListener('click', e => {
    const opt = e.target.closest('[data-opt]');
    if (!opt) return;
    const groupName = opt.dataset.opt;
    const value = opt.dataset.value;
    Store.toolPresets[groupName] = value;
    const selected = Store.selected();
    if (selected.length === 1) {
      const el = selected[0];
      if (groupName === 'platform' && el.type === 'platform') Store.updateElement(el.id, { material: value }, '修改材质');
      if (groupName === 'ramp' && el.type === 'ramp') Store.updateElement(el.id, { material: value }, '修改材质');
      if (groupName === 'marker' && el.type === 'marker') Store.updateElement(el.id, { kind: value }, '修改类型');
      if (groupName === 'route' && el.type === 'route') Store.updateElement(el.id, { kind: value }, '修改类型');
      if (groupName === 'regionTone' && el.type === 'region') Store.updateElement(el.id, { tone: value }, '修改色调');
      if (groupName === 'note' && el.type === 'note') Store.updateElement(el.id, { tone: value }, '修改颜色');
    }
    UI.renderToolOptions();
  });
  $('#tool-options').addEventListener('click', e => {
    const t = e.target.closest('[data-opt-toggle="oneWay"]');
    if (!t) return;
    Store.toolPresets.oneWay = !Store.toolPresets.oneWay;
    UI.renderToolOptions();
  });
};

UI.setTool = (tool, { silent = false } = {}) => {
  if (!tool) return;
  const prev = Store.tool;
  Store.tool = tool;
  if (prev === 'route' && tool !== 'route' && View.routeDraft) InteractionAPI.cancelRoute();
  for (const btn of $$('#toolbar .tool')) btn.classList.toggle('is-active', btn.dataset.tool === tool);
  const active = $(`#toolbar .tool[data-tool="${tool}"]`);
  if (active && !silent && motionOK()) gsap.fromTo(active, { scale: .82 }, { scale: 1, duration: .34, ease: 'back.out(2.4)' });
  UI.renderToolOptions();
  View.setCursor(tool === 'select' ? '' : tool === 'pan' ? 'grab' : 'crosshair');
  if (tool === 'comment' && !UI.collabOpen) UI.openCollab('comments');
  if (tool === 'route') {
    // starting a new draft
  } else if (View.routeDraft) InteractionAPI.finishRoute();
};

UI.renderToolOptions = () => {
  const wrap = $('#tool-options');
  if (!wrap) return;
  const tool = Store.tool;
  let html = '';
  if (tool === 'region') {
    html = `<span class="opt-label">色调</span>` + Object.entries(REGION_TONES).map(([k, v]) =>
      `<button class="opt ${(Store.toolPresets.regionTone || 'blue') === k ? 'is-on' : ''}" data-opt="regionTone" data-value="${k}"><i class="opt-swatch" style="background:${v.color}"></i>${v.label}</button>`).join('');
  } else if (tool === 'platform') {
    html = `<span class="opt-label">材质</span>` + PLATFORM_MATERIALS.map(m =>
      `<button class="opt ${(Store.toolPresets.platform || 'snow') === m ? 'is-on' : ''}" data-opt="platform" data-value="${m}"><i class="opt-swatch" style="background:${MATERIALS[m].base}"></i>${MATERIALS[m].label}</button>`).join('');
    html += `<span class="opt-sep"></span><button class="opt ${Store.toolPresets.oneWay ? 'is-on' : ''}" data-opt-toggle="oneWay">单向平台</button>`;
    html += `<span class="opt-sep"></span><span class="opt-label">拖出矩形</span>`;
  } else if (tool === 'ramp') {
    html = `<span class="opt-label">材质</span>` + RAMP_MATERIALS.map(m =>
      `<button class="opt ${(Store.toolPresets.ramp || 'snow') === m ? 'is-on' : ''}" data-opt="ramp" data-value="${m}"><i class="opt-swatch" style="background:${MATERIALS[m].base}"></i>${MATERIALS[m].label}</button>`).join('');
    html += `<span class="opt-sep"></span><span class="opt-label">从高处拖向低处</span>`;
  } else if (tool === 'marker') {
    html = Object.entries(MARKER_KINDS).map(([k, v]) =>
      `<button class="opt ${(Store.toolPresets.marker || 'checkpoint') === k ? 'is-on' : ''}" data-opt="marker" data-value="${k}">${icon(v.icon)}${v.label}</button>`).join('');
  } else if (tool === 'route') {
    html = `<span class="opt-label">类型</span>` + Object.entries(ROUTE_KINDS).map(([k, v]) =>
      `<button class="opt ${(Store.toolPresets.route || 'main') === k ? 'is-on' : ''}" data-opt="route" data-value="${k}"><i class="opt-swatch" style="background:${v.color}"></i>${v.label}</button>`).join('');
    html += `<span class="opt-sep"></span><span class="opt-label">逐点点击 · ↵ 完成 · 双击结束</span>`;
  } else if (tool === 'note') {
    html = `<span class="opt-label">颜色</span>` + Object.entries(NOTE_TONES).map(([k, v]) =>
      `<button class="opt ${(Store.toolPresets.note || 'amber') === k ? 'is-on' : ''}" data-opt="note" data-value="${k}"><i class="opt-swatch" style="background:${v.color}"></i>${v.label}</button>`).join('');
  } else if (tool === 'comment') {
    html = `<span class="opt-label">点击画布任意位置留下评论，评论会实时同步给协作者</span>`;
  } else if (tool === 'eyedropper') {
    html = `<span class="opt-label">点击元素拾取其材质、色调或标记类型</span>`;
  }
  wrap.hidden = !html;
  wrap.innerHTML = html;
  if (!wrap.hidden && !wrap.dataset.shown) {
    wrap.dataset.shown = '1';
    if (motionOK()) gsap.fromTo(wrap, { opacity: 0, y: 6 }, { opacity: 1, y: 0, duration: .28, ease: 'power3.out' });
  }
  if (wrap.hidden) delete wrap.dataset.shown;
};

/* ---------------- inspector ---------------- */
UI.bindInspector = () => {
  const root = $('#inspector');
  root.addEventListener('click', e => {
    const act = e.target.closest('[data-action]');
    if (act) { UI.runAction(act.dataset.action); return; }
    const set = e.target.closest('[data-set]');
    if (set) {
      const el = Store.selected()[0];
      if (!el) return;
      const groupName = set.dataset.set, value = set.dataset.value;
      if (groupName === 'material') Store.updateElement(el.id, { material: value }, '修改材质');
      else if (groupName === 'tone') Store.updateElement(el.id, { tone: value }, '修改色调');
      else if (groupName === 'kind') Store.updateElement(el.id, { kind: value }, '修改类型');
      else if (groupName === 'routeKind') Store.updateElement(el.id, { kind: value }, '修改类型');
      else if (groupName === 'noteTone') Store.updateElement(el.id, { tone: value }, '修改颜色');
      return;
    }
    const seg = e.target.closest('[data-seg]');
    if (seg) {
      const field = seg.dataset.seg, value = seg.dataset.value;
      if (field === 'grid') {
        Store.setMeta('grid', Number(value));
        Store.emit('change', { ops: [], local: true, label: '网格' });
        UI.renderInspector();
      } else if (field === 'viewGrid') {
        View.showGrid = value === '1';
        View.request();
        UI.renderInspector();
      } else if (field === 'theme') {
        UI.applyTheme(value);
        UI.renderInspector();
      }
      return;
    }
    const tg = e.target.closest('[data-toggle]');
    if (tg) {
      const field = tg.dataset.toggle;
      const el = Store.selected()[0];
      if (field === 'snap') { Store.setMeta('snap', !Store.doc.settings.snap); UI.renderInspector(); return; }
      if (!el) return;
      if (field === 'oneWay') Store.updateElement(el.id, { oneWay: !el.oneWay }, '切换单向平台');
      else if (field === 'twoWay') Store.updateElement(el.id, { twoWay: !el.twoWay }, '切换双向');
      else if (field === 'lock') Store.updateElement(el.id, { lock: !el.lock }, el.lock ? '解锁' : '锁定');
      else if (field === 'hide') Store.updateElement(el.id, { hide: !el.hide }, el.hide ? '显示' : '隐藏');
      else if (field === 'gridShow') { View.showGrid = !View.showGrid; View.request(); UI.renderInspector(); }
      return;
    }
    const issue = e.target.closest('[data-issue]');
    if (issue) {
      const idx = Number(issue.dataset.issue);
      UI.focusIssue(UI.health?.issues?.[idx]);
      return;
    }
  });

  root.addEventListener('input', e => {
    const input = e.target.closest('[data-input]');
    if (!input) return;
    const field = input.dataset.input;
    const value = input.value;
    if (field === 'doc-notes') { Store.setMeta('notes', value); return; }
    if (field === 'doc-name') { Store.setMeta('name', value); return; }
    const id = input.dataset.id || Store.selection[0];
    if (!id) return;
    const patch = {};
    if (field === 'name') patch.name = value;
    else if (field === 'notes') patch.notes = value;
    else if (field === 'text') patch.text = value;
    else patch[field] = value;
    Store.livePatch(id, patch, '编辑' + (field === 'name' ? '名称' : field === 'text' ? '便签' : '备注'));
    if (field === 'name') UI.renderCrumb();
  });

  root.addEventListener('change', e => {
    const num = e.target.closest('[data-num]');
    if (num && !UI._scrubbing) {
      UI.commitNum(num);
      return;
    }
    const sel = e.target.closest('[data-layer-select]');
    if (sel) {
      const id = sel.dataset.id;
      Store.updateElement(id, { layer: sel.value }, '移动到图层');
      Store.activeLayer = sel.value;
      return;
    }
    if (e.target.matches('[data-input]')) {
      Store.commitLive();
    }
  });

  root.addEventListener('blur', e => {
    if (e.target.matches('[data-input]')) Store.commitLive();
  }, true);

  root.addEventListener('pointerdown', e => {
    const num = e.target.closest('.num');
    if (!num) return;
    UI.startNumScrub(e, num);
  });

  root.addEventListener('focusin', e => {
    const el = Store.selected()[0];
    const field = e.target.dataset?.num || e.target.dataset?.input;
    if (el && field && typeof Collab !== 'undefined') Collab.setEditing(el.id, field);
  });
  root.addEventListener('focusout', () => {
    if (typeof Collab !== 'undefined') Collab.setEditing(null, null);
  });
};

UI.startNumScrub = (e, input) => {
  if (e.button !== 0) return;
  const id = input.dataset.id;
  const field = input.dataset.num;
  const el = id ? Store.index.get(id) : null;
  if (!el) return;
  e.preventDefault();
  const startX = e.clientX;
  const startVal = Number(input.value) || 0;
  const step = ['x', 'y', 'w', 'h', 'depth', 'ax', 'ay', 'bx', 'by'].includes(field) ? .1 : 1;
  let moved = false;
  UI._scrubbing = true;
  Store.begin('调整数值');
  input.classList.add('is-scrubbing');
  const onMove = ev => {
    const delta = ev.clientX - startX;
    if (Math.abs(delta) > 2) moved = true;
    const k = ev.shiftKey ? 10 : ev.altKey ? .1 : 1;
    const value = round(startVal + delta * step * k, 3);
    input.value = fmtNum(value, 3);
    const patch = {};
    if (field === 'ax') patch.a = { ...el.a, x: value };
    else if (field === 'ay') patch.a = { ...el.a, y: value };
    else if (field === 'bx') patch.b = { ...el.b, x: value };
    else if (field === 'by') patch.b = { ...el.b, y: value };
    else if (field === 'depth') patch.depth = Math.max(.2, value);
    else patch[field] = value;
    Store.txUpdate(el.id, patch);
    View.request();
  };
  const onUp = () => {
    document.removeEventListener('pointermove', onMove);
    document.removeEventListener('pointerup', onUp);
    input.classList.remove('is-scrubbing');
    UI._scrubbing = false;
    Store.commit();
    UI.afterCommit('调整数值');
    if (!moved) { input.focus(); input.select(); }
  };
  document.addEventListener('pointermove', onMove);
  document.addEventListener('pointerup', onUp);
};

UI.commitNum = (input) => {
  const id = input.dataset.id;
  const field = input.dataset.num;
  const el = id ? Store.index.get(id) : null;
  if (!el) return;
  const value = Number(input.value);
  if (!Number.isFinite(value)) { UI.renderInspector(); return; }
  const patch = {};
  if (field === 'ax') patch.a = { ...el.a, x: value };
  else if (field === 'ay') patch.a = { ...el.a, y: value };
  else if (field === 'bx') patch.b = { ...el.b, x: value };
  else if (field === 'by') patch.b = { ...el.b, y: value };
  else if (field === 'depth') patch.depth = Math.max(.2, value);
  else if (field === 'w' || field === 'h') patch[field] = Math.max(.2, value);
  else patch[field] = value;
  Store.updateElement(el.id, patch, '修改数值');
};

UI.afterCommit = () => {
  UI.renderStats();
  UI.renderHistoryButtons();
  UI.renderCrumb();
};

UI.runAction = (action) => {
  const el = Store.selected()[0];
  switch (action) {
    case 'delete': Store.removeSelection(); break;
    case 'duplicate': Store.duplicateSelection(); break;
    case 'copy': Store.copy(); break;
    case 'lock': Store.toggleLock(); break;
    case 'hide': Store.toggleHide(); break;
    case 'front': case 'forward': case 'backward': case 'back': Store.reorder(action); break;
    case 'align-left': case 'align-hcenter': case 'align-right':
    case 'align-top': case 'align-vcenter': case 'align-bottom':
      Store.align(action.replace('align-', '')); break;
    case 'distribute-h': Store.distribute('h'); break;
    case 'distribute-v': Store.distribute('v'); break;
    case 'fit': View.fit(docBounds(Store.doc)); break;
    case 'focus-selection': if (Store.selection.length) View.flyTo(selectionBBox(), { padding: 120, maxScale: 40 }); break;
    case 'review': UI.health = healthCheck(Store.doc); UI.setView('review'); break;
    case 'history': UI.openHistory(); break;
    case 'shortcuts': UI.openShortcuts(); break;
    case 'add-comment': if (el) UI.openCommentComposerAtElement(el); break;
    case 'select-all': Store.select(Store.doc.elements.filter(isInteractive).map(e => e.id)); break;
    case 'paste': Store.paste(); break;
    case 'deselect': Store.select([]); break;
    case 'export': UI.openExport(); break;
    case 'new': UI.newMap(); break;
    case 'import': UI.importFlow(); break;
  }
};

UI.renderInspector = () => {
  const body = $('#inspector-body');
  if (!body) return;
  const scroll = body.scrollTop;
  const title = $('#inspector-title');
  const sub = $('#inspector-sub');
  let html = '';

  if (UI.view === 'review') {
    title.textContent = '关卡体检';
    sub.textContent = UI.health ? `${UI.health.score} 分` : '';
    html = UI.inspectorHealth();
  } else if (!Store.selection.length) {
    title.textContent = '地图属性';
    sub.textContent = '';
    html = UI.inspectorMap();
  } else if (Store.selection.length === 1) {
    const el = Store.index.get(Store.selection[0]);
    if (!el) { title.textContent = '属性'; html = ''; }
    else {
      title.textContent = TYPES[el.type] || '属性';
      sub.textContent = subtypeLabel(el);
      html = UI.inspectorElement(el);
    }
  } else {
    title.textContent = '多选';
    sub.textContent = `${Store.selection.length} 个元素`;
    html = UI.inspectorMulti();
  }

  body.innerHTML = html;
  body.scrollTop = scroll;
  UI.renderInspectorFoot();
};

UI.renderInspectorFoot = () => {
  const foot = $('#inspector-foot');
  if (!foot) return;
  const n = Store.selection.length;
  if (n === 1) {
    const el = Store.index.get(Store.selection[0]);
    if (!el) { foot.innerHTML = ''; return; }
    foot.innerHTML = `
      <button class="mini-btn" data-action="lock">${icon(el.lock ? 'lock' : 'unlock')}${el.lock ? '已锁定' : '锁定'}</button>
      <button class="mini-btn" data-action="hide">${icon(el.hide ? 'eye-off' : 'eye')}${el.hide ? '已隐藏' : '隐藏'}</button>
      <span style="flex:1"></span>
      <button class="mini-btn" data-action="duplicate">${icon('duplicate')}</button>
      <button class="mini-btn" data-action="delete" style="color:var(--danger)">${icon('trash')}</button>`;
  } else if (n > 1) {
    foot.innerHTML = `<span style="font-size:11px;color:var(--text-3)">已选择 ${n} 个元素</span><span style="flex:1"></span>
      <button class="mini-btn" data-action="duplicate">${icon('duplicate')} 复制</button>
      <button class="mini-btn" data-action="delete" style="color:var(--danger)">${icon('trash')} 删除</button>`;
  } else {
    foot.innerHTML = `<button class="mini-btn" data-action="review">${icon('sparkle')} 关卡体检</button>
      <button class="mini-btn" data-action="history">${icon('history')} 版本</button>
      <span style="flex:1"></span>
      <button class="mini-btn" data-action="export">${icon('download')} 导出</button>`;
  }
};

UI.inspectorMap = () => {
  const d = Store.doc;
  const s = docStats(d);
  const bars = TYPE_ORDER.map(t => {
    const count = s.byType[t] || 0;
    const pct = s.total ? Math.round(count / s.total * 100) : 0;
    const colors = { region: '#8e8e98', platform: '#5ac8fa', ramp: '#ff9f0a', marker: '#30d158', route: '#bf5af2', note: '#ffd60a' };
    return `<div style="display:flex;align-items:center;gap:7px;padding:3px 0">
      <span style="width:26px;font-size:10px;color:var(--text-3)">${TYPES[t]}</span>
      <span style="flex:1;height:4px;border-radius:2px;background:var(--panel-3);overflow:hidden"><i style="display:block;height:100%;width:${pct}%;background:${colors[t]};border-radius:2px"></i></span>
      <span style="width:20px;text-align:right;font-size:10px;color:var(--text-2);font-variant-numeric:tabular-nums">${count}</span>
    </div>`;
  }).join('');

  return `
    ${group('说明', card([stackRow('设计意图', `<textarea class="input" data-input="doc-notes" rows="4" placeholder="写给未来的自己：这张地图想让玩家经历什么？">${escapeHtml(d.notes || '')}</textarea>`)]))}
    ${group('网格', card([
      row('网格尺寸', segInline([[.5, '½'], [1, '1'], [2, '2'], [4, '4']], d.settings.grid, 'grid')),
      row('吸附对齐', toggle('snap', d.settings.snap)),
      row('显示网格', toggle('gridShow', View.showGrid))
    ]))}
    ${group('概览', `<div class="stat-grid">
      <div class="stat-cell"><div class="k">元素</div><div class="v">${s.total}</div></div>
      <div class="stat-cell"><div class="k">预计时长</div><div class="v">${fmtDuration(s.estSeconds).replace(' ', '')}</div></div>
      <div class="stat-cell"><div class="k">动线总长</div><div class="v">${Math.round(s.routeLen)}<small>格</small></div></div>
      <div class="stat-cell"><div class="k">平台面积</div><div class="v">${Math.round(s.area)}<small>格²</small></div></div>
    </div>`)}
    ${group('构成', `<div class="card" style="padding:6px 10px">${bars}</div>`)}
    ${group('工具', `<div class="mini-grid">
      <button class="mini-btn" data-action="review">${icon('sparkle')} 关卡体检</button>
      <button class="mini-btn" data-action="history">${icon('history')} 版本历史</button>
      <button class="mini-btn" data-action="export">${icon('download')} 导出</button>
      <button class="mini-btn" data-action="shortcuts">${icon('command')} 快捷键</button>
    </div>`)}
    <div class="hint-card" style="margin-top:4px">${icon('info')}<span>提示：按住 <kbd>空格</kbd> 拖动平移，滚轮缩放。<b>${MOD}+K</b> 打开命令面板。</span></div>
  `;
};

UI.inspectorElement = (el) => {
  const id = el.id;
  const layerOptions = Store.doc.layers.map(l => `<option value="${l.id}" ${l.id === el.layer ? 'selected' : ''}>${escapeHtml(l.name)}</option>`).join('');
  const nameRow = `<div class="card"><div class="row"><input class="input" style="font-weight:600" data-input="name" data-id="${id}" value="${escapeHtml(el.name)}" placeholder="元素名称" maxlength="72"></div>
    <div class="row"><span class="row-label">图层</span><span class="row-value"><span class="select-wrap"><select class="input" data-layer-select data-id="${id}">${layerOptions}</select></span></span></div>
  </div>`;

  let geom = '';
  if (['region', 'platform', 'note'].includes(el.type)) {
    geom = card([
      row('位置', pair(id, 'x', el.x, 'y', el.y, 'X', 'Y')),
      row('尺寸', pair(id, 'w', el.w, 'h', el.h, 'W', 'H'))
    ]);
  } else if (el.type === 'marker') {
    geom = card([row('位置', pair(id, 'x', el.x, 'y', el.y, 'X', 'Y'))]);
  } else if (el.type === 'ramp') {
    geom = card([
      row('起点 A', pair(id, 'ax', el.a.x, 'ay', el.a.y, 'X', 'Y')),
      row('终点 B', pair(id, 'bx', el.b.x, 'by', el.b.y, 'X', 'Y')),
      row('厚度', numCell(id, 'depth', el.depth, '格'))
    ]);
  } else if (el.type === 'route') {
    const len = polylineLength(el.points);
    geom = card([
      row('锚点', `<span style="font-size:12px;color:var(--text-2)">${el.points.length} 个</span>`),
      row('长度', `<span style="font-size:12px;color:var(--text-2)">${fmtNum(len, 1)} 格</span>`),
      row('方向', segInline([['one', '单向'], ['two', '双向']], el.twoWay ? 'two' : 'one', 'twoWayMode', id))
    ]);
  }

  let look = '';
  if (el.type === 'region') {
    look = group('色调', `<div class="card" style="padding:10px">${swatches(Object.entries(REGION_TONES).map(([k, v]) => [k, { ...v, color: v.color }]), el.tone, 'tone')}</div>`);
  } else if (el.type === 'platform') {
    look = group('材质', `<div class="card" style="padding:10px">
      <div class="swatches" style="margin-bottom:10px">${PLATFORM_MATERIALS.map(m => `<button class="swatch ${el.material === m ? 'is-on' : ''}" data-set="material" data-value="${m}" title="${MATERIALS[m].label}" style="background:${MATERIALS[m].base}"></button>`).join('')}</div>
      <div style="font-size:11px;color:var(--text-3)">当前：<b style="color:var(--text-2)">${MATERIALS[el.material]?.label || '—'}</b></div>
    </div>`) + card([row('单向平台', toggle('oneWay', el.oneWay))]);
  } else if (el.type === 'ramp') {
    look = group('材质', `<div class="card" style="padding:10px"><div class="swatches">${RAMP_MATERIALS.map(m => `<button class="swatch ${el.material === m ? 'is-on' : ''}" data-set="material" data-value="${m}" title="${MATERIALS[m].label}" style="background:${MATERIALS[m].base}"></button>`).join('')}</div></div>`);
  } else if (el.type === 'marker') {
    look = group('类型', `<div class="marker-grid">${Object.entries(MARKER_KINDS).map(([k, v]) => `<button class="marker-opt ${el.kind === k ? 'is-on' : ''}" data-set="kind" data-value="${k}" title="${v.hint}">${icon(v.icon)}<span>${v.label}</span></button>`).join('')}</div>`);
  } else if (el.type === 'route') {
    look = group('类型', `<div class="card" style="padding:8px">${segInline(Object.entries(ROUTE_KINDS).map(([k, v]) => [k, v.label]), el.kind, 'routeKind', id)}</div>`);
  } else if (el.type === 'note') {
    look = group('外观', `<div class="card" style="padding:10px"><div class="swatches">${Object.entries(NOTE_TONES).map(([k, v]) => `<button class="swatch ${el.tone === k ? 'is-on' : ''}" data-set="noteTone" data-value="${k}" title="${v.label}" style="background:${v.color}"></button>`).join('')}</div></div>`);
  }

  const contentArea = el.type === 'note'
    ? group('正文', card([stackRow('内容', `<textarea class="input" data-input="text" data-id="${id}" rows="4">${escapeHtml(el.text || '')}</textarea>`), stackRow('设计备注', `<textarea class="input" data-input="notes" data-id="${id}" rows="2" placeholder="为什么这样设计？">${escapeHtml(el.notes || '')}</textarea>`)]))
    : group('设计备注', card([stackRow('备注', `<textarea class="input" data-input="notes" data-id="${id}" rows="3" placeholder="记录节奏、难度或实现细节…">${escapeHtml(el.notes || '')}</textarea>`)]));

  const order = group('层级', `<div class="mini-grid">
    <button class="mini-btn" data-action="front">${icon('front')} 置顶</button>
    <button class="mini-btn" data-action="forward">${icon('forward')} 上移</button>
    <button class="mini-btn" data-action="backward">${icon('backward')} 下移</button>
    <button class="mini-btn" data-action="back">${icon('back')} 置底</button>
  </div>`);

  return `${group('基本', nameRow)}
    ${geom ? group(el.type === 'route' ? '路线' : '位置与尺寸', geom) : ''}
    ${look}
    ${contentArea}
    ${order}
    <div class="hint-card">${icon('info')}<span>${UI.elementHint(el)}</span></div>`;
};

UI.elementHint = (el) => {
  if (el.type === 'marker') return `<b>${MARKER_KINDS[el.kind]?.label}</b>：${MARKER_KINDS[el.kind]?.hint || ''}。路线端点靠近标记会自动吸附并保持联动。`;
  if (el.type === 'route') return '拖动锚点调整动线；双击线段添加锚点，⌥ 点击锚点删除。端点靠近标记会自动锚定。';
  if (el.type === 'platform') return `拖动手柄调整尺寸。单向平台允许玩家从下方穿过。${el.material === 'ice' ? ' 冰面摩擦低，适合做滑行段。' : ''}`;
  if (el.type === 'ramp') return '坡面从 A 端向 B 端倾斜，厚度决定下方是否有实体。拖动 A/B 手柄改变坡度。';
  if (el.type === 'region') return '区域用于划分关卡段落，不参与碰撞。名字会显示在地图上。';
  if (el.type === 'note') return '便签只用于设计沟通，导出 JSON 时会保留，但不会出现在最终关卡里。';
  return '';
};

UI.inspectorMulti = () => {
  const els = Store.selected();
  const types = [...new Set(els.map(e => e.type))];
  const layerOptions = Store.doc.layers.map(l => `<option value="${l.id}" ${els.every(e => e.layer === l.id) ? 'selected' : ''}>${escapeHtml(l.name)}</option>`).join('');
  const allPlatforms = els.every(e => e.type === 'platform');
  const allMarkers = els.every(e => e.type === 'marker');
  const b = selectionBBox();

  return `
    <div class="card" style="padding:12px">
      <div style="display:flex;align-items:center;justify-content:space-between">
        <div><div style="font-size:20px;font-weight:600;letter-spacing:-.02em">${els.length} 个元素</div>
        <div style="font-size:11px;color:var(--text-3);margin-top:2px">${types.map(t => TYPES[t]).join(' · ')}${b ? ` · ${fmtNum(b.w, 1)} × ${fmtNum(b.h, 1)}` : ''}</div></div>
        <div style="display:flex;gap:4px">
          <button class="mini icon-only" data-action="lock" title="锁定">${icon(els.every(e => e.lock) ? 'lock' : 'unlock')}</button>
          <button class="mini icon-only" data-action="hide" title="隐藏">${icon('eye')}</button>
        </div>
      </div>
    </div>

    ${group('对齐', `<div class="align-grid">
      <button class="mini-btn" data-action="align-left" data-tip="左对齐">${icon('align-left')}左对齐</button>
      <button class="mini-btn" data-action="align-hcenter" data-tip="水平居中">${icon('align-center')}居中</button>
      <button class="mini-btn" data-action="align-right" data-tip="右对齐">${icon('align-right')}右对齐</button>
      <button class="mini-btn" data-action="align-top" data-tip="顶对齐">${icon('align-top')}顶对齐</button>
      <button class="mini-btn" data-action="align-vcenter" data-tip="垂直居中">${icon('align-middle')}垂直居中</button>
      <button class="mini-btn" data-action="align-bottom" data-tip="底对齐">${icon('align-bottom')}底对齐</button>
    </div>
    <div class="mini-grid" style="margin-top:4px">
      <button class="mini-btn" data-action="distribute-h">${icon('distribute-h')} 水平分布</button>
      <button class="mini-btn" data-action="distribute-v">${icon('distribute-v')} 垂直分布</button>
    </div>`)}

    ${group('图层', card([row('移动到', `<span class="select-wrap"><select class="input" data-bulk-layer>${layerOptions}</select></span>`)]))}

    ${allPlatforms ? group('材质', `<div class="card" style="padding:10px"><div class="swatches">${PLATFORM_MATERIALS.map(m => `<button class="swatch ${els.every(e => e.material === m) ? 'is-on' : ''}" data-bulk-material="${m}" title="${MATERIALS[m].label}" style="background:${MATERIALS[m].base}"></button>`).join('')}</div></div>`) : ''}
    ${allMarkers ? group('标记类型', `<div class="card" style="padding:10px"><div class="swatches">${Object.entries(MARKER_KINDS).map(([k, v]) => `<button class="swatch ${els.every(e => e.kind === k) ? 'is-on' : ''}" data-bulk-kind="${k}" title="${v.label}" style="background:${v.color}"></button>`).join('')}</div></div>`) : ''}

    ${group('层级', `<div class="mini-grid">
      <button class="mini-btn" data-action="front">${icon('front')} 置顶</button>
      <button class="mini-btn" data-action="forward">${icon('forward')} 上移</button>
      <button class="mini-btn" data-action="backward">${icon('backward')} 下移</button>
      <button class="mini-btn" data-action="back">${icon('back')} 置底</button>
    </div>`)}
  `;
};

UI.inspectorHealth = () => {
  const h = UI.health || (UI.health = healthCheck(Store.doc));
  const grouped = { error: [], warn: [], info: [] };
  h.issues.forEach((issue, i) => grouped[issue.sev].push({ ...issue, i }));
  const sevLabel = { error: '阻断', warn: '注意', info: '建议' };
  const sections = ['error', 'warn', 'info'].filter(k => grouped[k].length).map(k => `
    <div class="group-head" style="padding-top:4px"><span class="group-title">${sevLabel[k]} · ${grouped[k].length}</span></div>
    <div class="card">${grouped[k].map(issue => `
      <div class="issue-row" data-issue="${issue.i}">
        <span class="issue-sev ${k}"></span>
        <span class="issue-copy"><strong>${escapeHtml(issue.title)}</strong><span>${escapeHtml(issue.detail)}</span></span>
      </div>`).join('')}</div>
  `).join('');

  return `
    <div class="card" style="padding:14px;display:flex;align-items:center;gap:12px;margin-bottom:14px">
      <div class="review-score ${h.errors || h.warns ? 'has-issues' : ''}" style="width:48px;height:48px;font-size:18px">${h.score}</div>
      <div style="flex:1">
        <div style="font-size:13px;font-weight:600">${h.errors ? '有关卡被卡住的风险' : h.warns ? '整体不错，仍有细节' : '关卡体检通过'}</div>
        <div style="font-size:11px;color:var(--text-3);margin-top:2px">${h.errors} 个阻断 · ${h.warns} 个注意 · ${h.infos} 个建议</div>
      </div>
    </div>
    ${h.issues.length ? sections : `<div class="hint-card">${icon('check')}<span>没有发现任何问题。干得漂亮。</span></div>`}
    <button class="btn" style="width:100%;margin-top:14px" data-action="review">${icon('refresh')} 重新检查</button>
  `;
};

UI.focusIssue = (issue) => {
  if (!issue) return;
  if (issue.elementId) {
    const el = Store.index.get(issue.elementId);
    if (el) {
      Store.select(el.id);
      View.flyTo(elementBounds(el), { padding: 220, maxScale: 34 });
      toast(issue.title, issue.sev === 'error' ? 'error' : issue.sev === 'warn' ? 'warn' : 'info', 2200);
      return;
    }
  }
  if (issue.focus?.tool) { UI.setTool(issue.focus.tool); toast('已切换到对应工具'); }
  else toast(issue.detail, 'info');
};

UI.renderReviewBanner = () => {
  const banner = $('#review-banner');
  if (!banner || UI.view !== 'review') return;
  const h = UI.health || (UI.health = healthCheck(Store.doc));
  banner.hidden = false;
  $('#review-score').textContent = h.score;
  $('#review-score').classList.toggle('has-issues', h.errors > 0 || h.warns > 0);
  $('#review-title').textContent = h.errors ? '发现阻断性问题' : h.warns ? '有几处值得注意' : '关卡体检通过';
  $('#review-desc').textContent = h.errors ? `${h.errors} 个阻断 · ${h.warns} 个注意 · ${h.infos} 个建议` : h.warns ? `${h.warns} 个注意 · ${h.infos} 个建议` : '没有发现阻断性问题，可以导出了。';
};

/* ---------------- extra inspector handlers ---------------- */
UI.bindInspectorExtra = () => {};
document.addEventListener('click', e => {
  const bulkLayer = e.target.closest('[data-bulk-layer]');
  if (bulkLayer) { /* handled on change */ }
  const bulkMat = e.target.closest('[data-bulk-material]');
  if (bulkMat) Store.updateSelection({ material: bulkMat.dataset.bulkMaterial }, '批量修改材质');
  const bulkKind = e.target.closest('[data-bulk-kind]');
  if (bulkKind) Store.updateSelection({ kind: bulkKind.dataset.bulkKind }, '批量修改类型');
});
// route kind / two-way segmented controls live inside the inspector
document.addEventListener('click', e => {
  const seg = e.target.closest('[data-seg="routeKind"], [data-seg="twoWayMode"]');
  if (!seg) return;
  const el = Store.index.get(seg.dataset.id || Store.selection[0]);
  if (!el) return;
  if (seg.dataset.seg === 'routeKind') Store.updateElement(el.id, { kind: seg.dataset.value }, '修改路线类型');
  else Store.updateElement(el.id, { twoWay: seg.dataset.value === 'two' }, '切换方向');
});
document.addEventListener('change', e => {
  const sel = e.target.closest('[data-bulk-layer]');
  if (!sel) return;
  Store.updateSelection({ layer: sel.value }, '批量移动到图层');
  Store.activeLayer = sel.value;
});

/* ---------------- context menu ---------------- */
UI.openContextMenu = (x, y, id) => {
  const menu = $('#context-menu');
  if (!menu) return;
  const el = id ? Store.index.get(id) : null;
  const items = el ? [
    ['rename', 'pencil', '重命名', '↵'],
    ['duplicate', 'duplicate', '创建副本', `${MOD}D`],
    ['copy', 'copy', '复制', `${MOD}C`],
    ['sep'],
    ['front', 'front', '置顶', `${MOD}⇧]`],
    ['forward', 'forward', '上移一层', `${MOD}]`],
    ['backward', 'backward', '下移一层', `${MOD}[`],
    ['back', 'back', '置底', `${MOD}⇧[`],
    ['sep'],
    ['lock', el.lock ? 'unlock' : 'lock', el.lock ? '解锁' : '锁定', `${MOD}L`],
    ['hide', 'eye-off', '隐藏', ''],
    ['comment', 'comment', '添加评论', ''],
    ['sep'],
    ['delete', 'trash', '删除', '⌫', 'danger']
  ] : [
    ['paste', 'copy', '粘贴', `${MOD}V`],
    ['select-all', 'select', '全选', `${MOD}A`],
    ['sep'],
    ['fit', 'fit', '适配全图', '⇧1'],
    ['review', 'sparkle', '关卡体检', ''],
    ['sep'],
    ['import', 'upload', '导入地图', ''],
    ['export', 'download', '导出…', '']
  ];
  menu.innerHTML = items.map(it => it[0] === 'sep' ? '<div class="cm-sep"></div>' :
    `<button class="cm-item ${it[4] || ''}" data-cm="${it[0]}">${icon(it[1])}<span>${it[2]}</span>${it[3] ? `<span class="cm-key">${it[3]}</span>` : ''}</button>`).join('');
  menu.hidden = false;
  const r = menu.getBoundingClientRect();
  menu.style.left = `${clamp(x, 8, innerWidth - r.width - 8)}px`;
  menu.style.top = `${clamp(y, 8, innerHeight - r.height - 8)}px`;
  gsap.fromTo(menu, { opacity: 0, scale: .96, y: -2 }, { opacity: 1, scale: 1, y: 0, duration: .16, ease: 'power2.out' });
  menu.onclick = ev => {
    const btn = ev.target.closest('[data-cm]');
    if (!btn) return;
    UI.closeContextMenu();
    UI.runContextAction(btn.dataset.cm, el);
  };
};

UI.closeContextMenu = () => {
  const menu = $('#context-menu');
  if (menu) { menu.hidden = true; menu.innerHTML = ''; }
};

UI.runContextAction = (action, el) => {
  switch (action) {
    case 'rename': Store.select(el.id); setTimeout(() => UI.focusName(), 40); break;
    case 'duplicate': Store.duplicateSelection(); break;
    case 'copy': Store.copy(); break;
    case 'front': case 'forward': case 'backward': case 'back': Store.reorder(action); break;
    case 'lock': Store.toggleLock(); break;
    case 'hide': Store.toggleHide(); break;
    case 'comment': if (el) UI.openCommentComposerAtElement(el); break;
    case 'delete': Store.removeSelection(); break;
    case 'paste': Store.paste(); break;
    case 'select-all': Store.select(Store.doc.elements.filter(isInteractive).map(e => e.id)); break;
    case 'fit': View.fit(docBounds(Store.doc)); break;
    case 'review': UI.health = healthCheck(Store.doc); UI.setView('review'); break;
    case 'import': UI.importFlow(); break;
    case 'export': UI.openExport(); break;
  }
};

UI.openLayerMenu = (x, y, id) => {
  const menu = $('#context-menu');
  if (!menu) return;
  const layer = Store.doc.layers.find(l => l.id === id);
  if (!layer) return;
  menu.innerHTML = `
    <button class="cm-item" data-lm="rename">${icon('pencil')}<span>重命名</span></button>
    <button class="cm-item" data-lm="up">${icon('forward')}<span>上移图层</span></button>
    <button class="cm-item" data-lm="down">${icon('backward')}<span>下移图层</span></button>
    <div class="cm-sep"></div>
    ${LAYER_COLORS.map(c => `<button class="cm-item" data-lm="color" data-color="${c}"><i style="width:12px;height:12px;border-radius:3px;background:${c}"></i><span>${c.toUpperCase()}</span></button>`).join('')}
    <div class="cm-sep"></div>
    <button class="cm-item danger" data-lm="delete">${icon('trash')}<span>删除图层</span></button>`;
  menu.hidden = false;
  const r = menu.getBoundingClientRect();
  menu.style.left = `${clamp(x, 8, innerWidth - r.width - 8)}px`;
  menu.style.top = `${clamp(y, 8, innerHeight - r.height - 8)}px`;
  menu.onclick = ev => {
    const btn = ev.target.closest('[data-lm]');
    if (!btn) return;
    const act = btn.dataset.lm;
    UI.closeContextMenu();
    if (act === 'rename') UI.beginRenameLayer(id);
    if (act === 'delete') Store.deleteLayer(id);
    if (act === 'color') Store.updateLayer(id, { color: btn.dataset.color });
    if (act === 'up' || act === 'down') {
      const idx = Store.doc.layers.findIndex(l => l.id === id);
      const next = act === 'up' ? idx - 1 : idx + 1;
      if (next < 0 || next >= Store.doc.layers.length) return;
      const arr = [...Store.doc.layers];
      [arr[idx], arr[next]] = [arr[next], arr[idx]];
      Store.doc.layers = arr;
      Store.emit('layers');
      Store.emit('change', { ops: [], local: true, label: '调整图层顺序' });
    }
  };
};

/* ---------------- palette ---------------- */
UI.commands = () => {
  const c = [];
  const add = (group, label, iconName, key, run, keywords = '') => c.push({ group, label, icon: iconName, key, run, keywords });
  add('工具', '选择', 'cursor', 'V', () => UI.setTool('select'));
  add('工具', '平移', 'hand', 'H', () => UI.setTool('pan'));
  add('工具', '画区域', 'region', 'R', () => UI.setTool('region'));
  add('工具', '画平台', 'platform', 'P', () => UI.setTool('platform'));
  add('工具', '画坡面', 'ramp', 'S', () => UI.setTool('ramp'));
  add('工具', '放标记', 'marker', 'M', () => UI.setTool('marker'));
  add('工具', '画路线', 'route', 'L', () => UI.setTool('route'));
  add('工具', '写便签', 'note', 'N', () => UI.setTool('note'));
  add('工具', '留评论', 'comment', 'C', () => UI.setTool('comment'));
  add('视图', '适配全图', 'fit', '⇧1', () => View.fit(docBounds(Store.doc)));
  add('视图', '缩放到 100%', 'zoom-in', `${MOD}1`, () => View.setZoom(BASE_SCALE));
  add('视图', '缩放到选区', 'expand', '⇧2', () => { if (Store.selection.length) View.flyTo(selectionBBox(), { padding: 120, maxScale: 40 }); });
  add('视图', '切换网格', 'grid', '', () => { View.showGrid = !View.showGrid; View.request(); UI.renderInspector(); });
  add('视图', '切换深浅外观', 'moon', 'T', () => UI.toggleTheme());
  add('视图', '收起/展开面板', 'compress', `${MOD}\\`, () => UI.togglePanels());
  add('视图', '演示模式', 'play', '', () => UI.setView('present'));
  add('协作', '分享与邀请', 'share', '', () => UI.openShare());
  add('协作', '评论与动态', 'comment', '', () => UI.openCollab('comments'));
  add('协作', '查看成员', 'users', '', () => UI.openCollab('people'));
  add('关卡', '关卡体检', 'sparkle', '', () => { UI.health = healthCheck(Store.doc); UI.setView('review'); });
  add('关卡', '版本历史', 'history', '', () => UI.openHistory());
  add('关卡', '新建地图', 'add', '', () => UI.newMap());
  add('关卡', '导入地图', 'upload', '', () => UI.importFlow());
  add('关卡', '导出地图', 'download', '', () => UI.openExport());
  add('关卡', '清空画布', 'trash', '', () => UI.clearCanvas());
  add('帮助', '快捷键', 'command', '?', () => UI.openShortcuts());
  add('编辑', '撤销', 'undo', `${MOD}Z`, () => Store.undo());
  add('编辑', '重做', 'redo', `⇧${MOD}Z`, () => Store.redo());
  add('编辑', '全选', 'select', `${MOD}A`, () => Store.select(Store.doc.elements.filter(isInteractive).map(e => e.id)));
  add('编辑', '删除所选', 'trash', '⌫', () => Store.removeSelection());
  add('编辑', '创建副本', 'duplicate', `${MOD}D`, () => Store.duplicateSelection());
  add('图层', '新建图层', 'layers', '', () => { const l = Store.addLayer(); setTimeout(() => UI.beginRenameLayer(l.id), 80); });
  return c;
};

UI.openPalette = () => {
  const layer = $('#palette-layer');
  if (!layer) return;
  UI.paletteOpen = true;
  layer.hidden = false;
  const input = $('#palette-input');
  input.value = '';
  UI.paletteIndex = 0;
  UI.renderPalette('');
  setTimeout(() => input.focus(), 30);
  if (motionOK()) gsap.fromTo('#palette', { opacity: 0, y: -12, scale: .98 }, { opacity: 1, y: 0, scale: 1, duration: .26, ease: 'power3.out' });
  gsap.fromTo(layer, { opacity: 0 }, { opacity: 1, duration: .18 });
};
UI.closePalette = () => {
  const layer = $('#palette-layer');
  if (!layer || layer.hidden) return;
  UI.paletteOpen = false;
  layer.hidden = true;
};
UI.renderPalette = (query) => {
  const q = query.trim();
  const cmds = UI.commands();
  const items = [];
  if (q) {
    for (const el of Store.doc.elements) {
      const score = Math.max(fuzzyScore(q, el.name || ''), fuzzyScore(q, TYPES[el.type] || ''), fuzzyScore(q, subtypeLabel(el)));
      if (score > 0) items.push({ group: '元素', label: el.name, sub: subtypeLabel(el), icon: TYPE_ICON[el.type], score, run: () => { Store.select(el.id); View.flyTo(elementBounds(el), { padding: 200, maxScale: 34 }); } });
    }
  }
  for (const cmd of cmds) {
    const score = q ? Math.max(fuzzyScore(q, cmd.label), fuzzyScore(q, cmd.group), fuzzyScore(q, cmd.keywords)) : 1;
    if (score > 0) items.push({ ...cmd, score: score + 2 });
  }
  items.sort((a, b) => b.score - a.score);
  UI.paletteItems = items.slice(0, 48);
  UI.paletteIndex = 0;
  const list = $('#palette-list');
  if (!UI.paletteItems.length) { list.innerHTML = `<div class="pal-empty">没有匹配的命令</div>`; return; }
  let lastGroup = '';
  const html = UI.paletteItems.map((it, i) => {
    const group = it.group !== lastGroup ? `<div class="pal-group">${it.group}</div>` : '';
    lastGroup = it.group;
    return `${group}<div class="pal-item ${i === 0 ? 'is-active' : ''}" data-pal="${i}">${icon(it.icon || 'map')}<span>${escapeHtml(it.label)}</span>${it.key ? `<span class="pal-sub">${keyLabel(it.key)}</span>` : it.sub ? `<span class="pal-sub">${escapeHtml(it.sub)}</span>` : ''}</div>`;
  }).join('');
  list.innerHTML = html;
  list.querySelectorAll('[data-pal]').forEach(node => {
    node.addEventListener('click', () => UI.runPaletteItem(Number(node.dataset.pal)));
    node.addEventListener('pointermove', () => UI.paletteActive(Number(node.dataset.pal)));
  });
};
UI.paletteActive = (index) => {
  const nodes = $$('#palette-list .pal-item');
  if (!nodes.length) return;
  UI.paletteIndex = clamp(index, 0, nodes.length - 1);
  nodes.forEach((n, i) => n.classList.toggle('is-active', i === UI.paletteIndex));
  nodes[UI.paletteIndex]?.scrollIntoView({ block: 'nearest' });
};
UI.runPaletteItem = (index) => {
  const item = UI.paletteItems[index];
  if (!item) return;
  UI.closePalette();
  setTimeout(() => item.run(), 10);
};
UI.bindPalette = () => {
  const input = $('#palette-input');
  input.addEventListener('input', () => UI.renderPalette(input.value));
  input.addEventListener('keydown', e => {
    if (e.key === 'ArrowDown') { e.preventDefault(); UI.paletteActive(UI.paletteIndex + 1); }
    if (e.key === 'ArrowUp') { e.preventDefault(); UI.paletteActive(UI.paletteIndex - 1); }
    if (e.key === 'Enter') { e.preventDefault(); UI.runPaletteItem(UI.paletteIndex); }
    if (e.key === 'Escape') { e.preventDefault(); UI.closePalette(); }
  });
  $('#palette-layer').addEventListener('pointerdown', e => {
    if (e.target.id === 'palette-layer') UI.closePalette();
  });
};

/* ---------------- modal ---------------- */
UI.openModal = ({ title, sub = '', body = '', foot = '', wide = false, onMount }) => {
  const root = $('#modal-root');
  UI._modalToken = (UI._modalToken || 0) + 1;
  if (window.gsap) gsap.killTweensOf(root);
  root.hidden = false;
  root.innerHTML = `<div class="modal ${wide ? 'wide' : ''}" role="dialog" aria-modal="true" aria-label="${escapeHtml(title)}">
    <div class="modal-head"><div><div class="modal-title">${escapeHtml(title)}</div>${sub ? `<div class="modal-sub">${sub}</div>` : ''}</div>
      <button class="icon-btn" data-close aria-label="关闭">${icon('close')}</button></div>
    <div class="modal-body">${body}</div>
    ${foot ? `<div class="modal-foot">${foot}</div>` : ''}
  </div>`;
  const modal = root.firstElementChild;
  root.onpointerdown = e => { if (e.target === root) UI.closeModal(); };
  root.querySelectorAll('[data-close]').forEach(b => b.onclick = UI.closeModal);
  UI._modalOpen = true;
  if (motionOK()) {
    gsap.fromTo(root, { opacity: 0 }, { opacity: 1, duration: .2 });
    gsap.fromTo(modal, { opacity: 0, y: 14, scale: .97 }, { opacity: 1, y: 0, scale: 1, duration: .32, ease: 'back.out(1.4)' });
  }
  if (onMount) onMount(modal);
  return modal;
};
UI.closeModal = () => {
  const root = $('#modal-root');
  if (!root || root.hidden) return;
  const modal = root.firstElementChild;
  const token = (UI._modalToken = (UI._modalToken || 0) + 1);
  UI._modalOpen = false;
  if (motionOK() && modal) {
    gsap.to(modal, { opacity: 0, y: 10, scale: .985, duration: .18, ease: 'power2.in' });
    gsap.to(root, { opacity: 0, duration: .2, delay: .04, onComplete: () => {
      if (UI._modalToken !== token) return;
      root.hidden = true; root.innerHTML = '';
    } });
  } else { root.hidden = true; root.innerHTML = ''; }
};

/* ---------------- menu ---------------- */
UI.openMenu = () => {
  const docs = Store.listDrafts().filter(d => d.id !== Store.doc.id).slice(0, 3);
  const body = `<div class="menu-list">
    <button class="menu-item" data-menu="new">${icon('add')}新建地图</button>
    <button class="menu-item" data-menu="import">${icon('upload')}导入 JSON</button>
    <button class="menu-item" data-menu="export">${icon('download')}导出地图<span class="menu-sub">${MOD}⇧E</span></button>
    <div class="menu-sep"></div>
    <button class="menu-item" data-menu="history">${icon('history')}版本历史</button>
    <button class="menu-item" data-menu="shortcuts">${icon('command')}快捷键</button>
    <button class="menu-item" data-menu="share">${icon('share')}分享与协作</button>
    <div class="menu-sep"></div>
    <button class="menu-item" data-menu="theme">${icon('moon')}切换深浅外观<span class="menu-sub">T</span></button>
    <button class="menu-item danger" data-menu="clear">${icon('trash')}清空画布</button>
  </div>
  ${docs.length ? `<div class="menu-note">本机其他草稿</div><div class="menu-list">${docs.map(d => `<button class="menu-item" data-open-doc="${d.id}">${icon('map')}${escapeHtml(d.name || '未命名')}<span class="menu-sub">${timeAgo(d.at)}</span></button>`).join('')}</div>` : ''}
  <div class="menu-note" style="padding-top:12px">Snowline Studio · 本地优先的关卡地图工作台<br>数据保存在这台设备上；打开同步服务后即可多端协作。<br>
    <a class="repo-link" href="https://github.com/Marshall-Jimmy/snowline-studio" target="_blank" rel="noopener">${icon('link')}GitHub 仓库 · 在线试用</a>
  </div>`;
  UI.openModal({ title: 'Snowline', sub: '版本 2.0 · 单文件运行', body });
  $('#modal-root').onclick = e => {
    const item = e.target.closest('[data-menu]');
    if (item) {
      UI.closeModal();
      const act = item.dataset.menu;
      if (act === 'new') UI.newMap();
      if (act === 'import') UI.importFlow();
      if (act === 'export') UI.openExport();
      if (act === 'history') UI.openHistory();
      if (act === 'shortcuts') UI.openShortcuts();
      if (act === 'share') UI.openShare();
      if (act === 'theme') UI.toggleTheme();
      if (act === 'clear') UI.clearCanvas();
      return;
    }
    const doc = e.target.closest('[data-open-doc]');
    if (doc) { UI.closeModal(); UI.openDoc(doc.dataset.openDoc); }
  };
};

/* ---------------- new / open / clear / import ---------------- */
UI.newMap = () => {
  UI.openModal({
    title: '新建地图',
    sub: '当前地图会自动保存在本机，可随时从草稿中找回。',
    body: `<div class="card" style="padding:14px">
      <label class="field" style="display:grid;gap:6px;font-size:12px;color:var(--text-2)">关卡名称
        <input class="input" id="new-map-name" value="未命名关卡" maxlength="72" style="height:32px">
      </label>
      <div style="display:flex;gap:8px;margin-top:12px">
        <button class="btn" data-new="blank" style="flex:1">空白画布</button>
        <button class="btn" data-new="example" style="flex:1">示例关卡</button>
      </div>
    </div>`,
    foot: `<button class="btn quiet" data-close>取消</button><button class="btn primary" data-new-confirm>创建</button>`
  });
  const modal = $('#modal-root .modal');
  modal.querySelector('[data-new-confirm]').onclick = () => {
    const name = modal.querySelector('#new-map-name').value.trim() || '未命名关卡';
    UI.createNew(name, false);
  };
  modal.querySelectorAll('[data-new]').forEach(b => b.onclick = () => {
    const name = modal.querySelector('#new-map-name').value.trim() || '未命名关卡';
    UI.createNew(name, b.dataset.new === 'example');
  });
};

UI.createNew = (name, withExample) => {
  Store.saveNow();
  const doc = withExample ? exampleDoc() : newDoc(name);
  doc.id = newDocId();
  doc.name = name;
  history.replaceState(null, '', `#/d/${doc.id}`);
  Store.init(doc);
  Store.saveNow();
  UI.closeModal();
  View.fit(docBounds(doc), { padding: 80 });
  toast(withExample ? '已创建示例关卡' : '已创建空白地图');
};

UI.openDoc = (docId) => {
  const doc = Store.loadDraft(docId);
  if (!doc) { toast('找不到这份草稿', 'warn'); return; }
  Store.saveNow();
  history.replaceState(null, '', `#/d/${doc.id}`);
  Store.init(doc);
  View.fit(docBounds(doc), { padding: 80 });
  toast('已载入草稿');
};

UI.clearCanvas = () => {
  UI.openModal({
    title: '清空画布？',
    sub: `将删除全部 ${Store.doc.elements.length} 个元素，图层与设置会保留。可以立即撤销。`,
    body: '',
    foot: `<button class="btn quiet" data-close>取消</button><button class="btn danger" data-clear-confirm>清空</button>`
  });
  $('#modal-root .modal').querySelector('[data-clear-confirm]').onclick = () => {
    Store.begin('清空画布');
    for (const el of [...Store.selected(), ...Store.doc.elements]) {
      if (Store.index.has(el.id)) Store.txRemove(el.id);
    }
    Store.select([]);
    Store.commit();
    UI.closeModal();
    toast('画布已清空', { action: { label: '撤销', run: () => Store.undo() } });
  };
};

UI.importFlow = async () => {
  const file = await pickFile('.json,application/json');
  if (!file) return;
  const text = await file.text();
  UI.importText(text, file.name);
};

UI.importText = (text, filename = 'map.json') => {
  let parsed;
  try { parsed = JSON.parse(text); } catch { toast('文件不是有效的 JSON', 'error'); return; }
  let result;
  try { result = normalizeDoc(parsed); } catch (err) { toast(err.message || '无法读取这张地图', 'error'); return; }
  const { doc, warnings } = result;
  UI.openModal({
    title: '导入地图',
    sub: `${escapeHtml(filename)} · ${doc.elements.length} 个元素${warnings.length ? ` · ${warnings.length} 条修正` : ''}`,
    body: `<div class="hint-card" style="margin-bottom:10px">${icon('info')}<span>导入会替换当前画布。当前地图已自动保存到本机草稿。</span></div>
      ${warnings.length ? `<div class="menu-note">${warnings.map(w => escapeHtml(w)).join('<br>')}</div>` : ''}`,
    foot: `<button class="btn quiet" data-close>取消</button><button class="btn primary" data-import-confirm>导入</button>`
  });
  $('#modal-root .modal').querySelector('[data-import-confirm]').onclick = () => {
    Store.saveNow();
    doc.id = newDocId();
    history.replaceState(null, '', `#/d/${doc.id}`);
    Store.init(doc, { warnings });
    Store.saveNow();
    UI.closeModal();
    View.fit(docBounds(doc), { padding: 80 });
    toast('地图已导入');
  };
};

/* ---------------- export ---------------- */
UI.exportNotes = false;
UI.openExport = () => {
  const s = docStats(Store.doc);
  UI.openModal({
    title: '导出地图',
    sub: `${Store.doc.name} · ${s.total} 个元素 · 预计 ${fmtDuration(s.estSeconds)}`,
    body: `<div class="export-grid">
      <button class="export-card" data-export="svg">${icon('image')}<strong>矢量预览</strong><span>可缩放的全图 SVG，适合放进设计文档或 PPT。</span></button>
      <button class="export-card" data-export="png">${icon('image')}<strong>全图 PNG</strong><span>含标题、统计与图例，适合直接分享。</span></button>
      <button class="export-card" data-export="json">${icon('code')}<strong>地图数据</strong><span>v2 完整格式，含图层、备注与评论。</span></button>
      <button class="export-card" data-export="v1">${icon('map')}<strong>兼容旧版</strong><span>导出为雪人关卡地图 v1，交给旧工具或 AI。</span></button>
    </div>
    <label class="row" style="margin-top:8px;padding:8px 10px;border-radius:8px;background:var(--panel-2);cursor:pointer">
      <span class="row-label">包含设计便签<span class="sub">便签是给团队看的批注，默认不出现在成品图里</span></span>
      <button class="toggle ${UI.exportNotes ? 'is-on' : ''}" data-export-notes role="switch" aria-checked="${UI.exportNotes}"></button>
    </label>
    <div class="hint-card" style="margin-top:10px">${icon('info')}<span>地图会自动保存在本机。把 JSON 发给 AI 时，它包含完整的坐标、材质与设计备注。</span></div>`,
    foot: `<button class="btn quiet" data-close>关闭</button><button class="btn" data-export="copy">${icon('link')} 复制分享链接</button>`
  });
  $('#modal-root .modal').onclick = e => {
    const notes = e.target.closest('[data-export-notes]');
    if (notes) { UI.exportNotes = !UI.exportNotes; notes.classList.toggle('is-on', UI.exportNotes); notes.setAttribute('aria-checked', String(UI.exportNotes)); return; }
    const b = e.target.closest('[data-export]');
    if (!b) return;
    const kind = b.dataset.export;
    if (kind === 'copy') { UI.copyInvite(); return; }
    UI.doExport(kind);
  };
};

UI.doExport = async (kind) => {
  const name = Store.doc.name;
  if (kind === 'json') {
    downloadText(JSON.stringify(docToJSON(Store.doc), null, 2), safeFilename(name, 'json'));
    toast('已导出 JSON');
  } else if (kind === 'v1') {
    downloadText(JSON.stringify(docToV1(Store.doc), null, 2), safeFilename(name + '-v1', 'json'));
    toast('已导出 v1 兼容格式');
  } else if (kind === 'png') {
    toast('正在渲染全图…', { duration: 1200 });
    await sleep(80);
    const canvas = View.renderExport({ includeNotes: UI.exportNotes });
    canvas.toBlob(blob => {
      if (!blob) { toast('渲染失败', 'error'); return; }
      downloadBlob(blob, safeFilename(name, 'png'));
      toast('PNG 已导出');
    }, 'image/png');
  } else if (kind === 'svg') {
    const svg = UI.buildSVG(UI.exportNotes);
    downloadText(svg, safeFilename(name, 'svg'), 'image/svg+xml');
    toast('SVG 已导出');
  }
};

UI.buildSVG = (includeNotes = false) => {
  const doc = Store.doc;
  const b = (() => { let o=null; for (const el of doc.elements) { if (el._del || el.hide) continue; if (!includeNotes && el.type === 'note') continue; const l = doc.layers.find(x=>x.id===el.layer); if (l?.visible === false) continue; o = o ? rectUnion(o, elementBounds(el)) : {...elementBounds(el)}; } return o || docBounds(doc); })();
  const pad = 6;
  const W = b.w + pad * 2, H = b.h + pad * 2;
  const dark = document.body.dataset.theme === 'dark';
  const bg = dark ? '#0b0b0e' : '#ffffff';
  const ink = dark ? '#f2f2f5' : '#15151a';
  const sub = dark ? 'rgba(255,255,255,.45)' : 'rgba(0,0,0,.45)';
  const parts = [];
  const esc = escapeHtml;
  parts.push(`<svg xmlns="http://www.w3.org/2000/svg" width="${Math.round(W * 28)}" height="${Math.round(H * 28)}" viewBox="0 0 ${W} ${H}">`);
  parts.push(`<rect width="${W}" height="${H}" fill="${bg}"/>`);
  parts.push(`<g transform="translate(${pad - b.x},${pad - b.y})">`);
  // grid
  parts.push(`<g stroke="${dark ? 'rgba(255,255,255,.05)' : 'rgba(0,0,0,.05)'}" stroke-width=".06">`);
  for (let x = Math.floor(b.x / 5) * 5; x <= b.x + b.w + 5; x += 5) parts.push(`<line x1="${x}" y1="${b.y - 2}" x2="${x}" y2="${b.y + b.h + 2}"/>`);
  for (let y = Math.floor(b.y / 5) * 5; y <= b.y + b.h + 5; y += 5) parts.push(`<line x1="${b.x - 2}" y1="${y}" x2="${b.x + b.w + 2}" y2="${y}"/>`);
  parts.push('</g>');

  for (const layer of [...doc.layers].reverse()) {
    if (!layer.visible) continue;
    for (const el of doc.elements) {
      if (el._del || el.hide || el.layer !== layer.id) continue;
      if (!includeNotes && el.type === 'note') continue;
      if (el.type === 'region') {
        const c = REGION_TONES[el.tone]?.color || '#888';
        parts.push(`<rect x="${el.x}" y="${el.y}" width="${el.w}" height="${el.h}" rx=".6" fill="${c}" fill-opacity=".07" stroke="${c}" stroke-opacity=".4" stroke-width=".12" stroke-dasharray=".5 .4"/>`);
        parts.push(`<text x="${el.x + .6}" y="${el.y + 1.4}" font-size="1.05" font-weight="600" fill="${c}" font-family="-apple-system,PingFang SC,sans-serif">${esc(el.name)}</text>`);
      } else if (el.type === 'platform') {
        const m = MATERIALS[el.material] || MATERIALS.snow;
        parts.push(`<defs><linearGradient id="g-${el.id}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${mix(m.base, '#ffffff', .2)}"/><stop offset="1" stop-color="${m.deep}"/></linearGradient></defs>`);
        parts.push(`<rect x="${el.x}" y="${el.y}" width="${el.w}" height="${el.h}" rx=".25" fill="url(#g-${el.id})"/>`);
        parts.push(`<rect x="${el.x}" y="${el.y}" width="${el.w}" height="${Math.min(.25, el.h * .2)}" fill="${m.edge}" opacity=".85"/>`);
        if (el.w > 3 && el.h > .8) parts.push(`<text x="${el.x + el.w / 2}" y="${el.y + el.h / 2 + .22}" font-size=".78" text-anchor="middle" fill="${m.ink}" opacity=".6" font-family="-apple-system,PingFang SC,sans-serif">${esc(el.name)}</text>`);
      } else if (el.type === 'ramp') {
        const m = MATERIALS[el.material] || MATERIALS.snow;
        parts.push(`<polygon points="${el.a.x},${el.a.y} ${el.b.x},${el.b.y} ${el.b.x},${el.b.y + el.depth} ${el.a.x},${el.a.y + el.depth}" fill="${m.base}" stroke="${m.deep}" stroke-width=".1"/>`);
        parts.push(`<line x1="${el.a.x}" y1="${el.a.y}" x2="${el.b.x}" y2="${el.b.y}" stroke="${m.edge}" stroke-width=".2"/>`);
        parts.push(`<text x="${(el.a.x + el.b.x) / 2}" y="${Math.max(el.a.y, el.b.y) + el.depth + .9}" font-size=".78" text-anchor="middle" fill="${ink}" opacity=".55" font-family="-apple-system,PingFang SC,sans-serif">${esc(el.name)}</text>`);
      } else if (el.type === 'route') {
        const k = ROUTE_KINDS[el.kind] || ROUTE_KINDS.main;
        const segs = smoothSegments(el.points);
        let d = `M ${el.points[0].x} ${el.points[0].y}`;
        for (const s of segs) d += ` C ${s.c1.x} ${s.c1.y} ${s.c2.x} ${s.c2.y} ${s.b.x} ${s.b.y}`;
        parts.push(`<path d="${d}" fill="none" stroke="${k.color}" stroke-width=".18" stroke-linecap="round" ${k.dash.length ? `stroke-dasharray="${k.dash.map(v => v * .08).join(' ')}"` : ''} opacity=".95"/>`);
        for (const p of el.points) parts.push(`<circle cx="${p.x}" cy="${p.y}" r=".14" fill="${bg}" stroke="${k.color}" stroke-width=".08"/>`);
      } else if (el.type === 'marker') {
        const k = MARKER_KINDS[el.kind] || MARKER_KINDS.checkpoint;
        parts.push(`<circle cx="${el.x}" cy="${el.y}" r=".55" fill="${bg}" stroke="${k.color}" stroke-width=".16"/>`);
        parts.push(`<circle cx="${el.x}" cy="${el.y}" r=".2" fill="${k.color}"/>`);
        parts.push(`<text x="${el.x}" y="${el.y + 1.25}" font-size=".78" text-anchor="middle" fill="${ink}" opacity=".8" font-family="-apple-system,PingFang SC,sans-serif">${esc(el.name)}</text>`);
      } else if (el.type === 'note') {
        const c = NOTE_TONES[el.tone]?.color || '#ffd66b';
        parts.push(`<rect x="${el.x}" y="${el.y}" width="${el.w}" height="${el.h}" rx=".4" fill="${c}" fill-opacity=".12" stroke="${c}" stroke-opacity=".45" stroke-width=".1"/>`);
        parts.push(`<text x="${el.x + .5}" y="${el.y + 1.2}" font-size=".78" font-weight="600" fill="${ink}" opacity=".9" font-family="-apple-system,PingFang SC,sans-serif">${esc(el.name)}</text>`);
      }
    }
  }
  parts.push('</g>');
  parts.push(`<text x="${pad}" y="${pad + .9}" font-size="1.7" font-weight="600" fill="${ink}" font-family="-apple-system,PingFang SC,sans-serif">${esc(doc.name)}</text>`);
  parts.push(`<text x="${pad}" y="${pad + 2.1}" font-size=".85" fill="${sub}" font-family="-apple-system,PingFang SC,sans-serif">${doc.elements.length} 个元素 · Snowline Studio</text>`);
  parts.push('</svg>');
  return parts.join('\n');
};

/* ---------------- share ---------------- */
UI.copyInvite = async () => {
  const url = typeof Collab !== 'undefined' ? Collab.inviteURL() : location.href;
  try {
    await navigator.clipboard.writeText(url);
    toast('邀请链接已复制');
  } catch {
    const ta = document.createElement('textarea');
    ta.value = url; document.body.appendChild(ta); ta.select();
    document.execCommand('copy'); ta.remove();
    toast('邀请链接已复制');
  }
};

UI.openShare = () => {
  const c = typeof Collab !== 'undefined' ? Collab : null;
  const url = c ? c.inviteURL() : location.href;
  const online = c?.mode === 'server' && c?.status === 'online';
  const peers = c ? [...c.peers.values()] : [];
  const self = c?.identity;
  const canQR = /^https?:/.test(url);
  let qr = '';
  if (canQR) {
    try {
      const q = qrcode(0, 'M');
      q.addData(url);
      q.make();
      qr = `<div class="qr-wrap">${q.createSvgTag({ cellSize: 4, margin: 4, scalable: true })}<div class="qr-caption">用手机扫码打开同一张地图</div></div>`;
    } catch (err) { qr = ''; }
  }
  const body = `<div class="share-cols">
    ${qr ? `<div>${qr}</div>` : ''}
    <div class="share-info">
      <div class="share-status ${online ? 'is-live' : ''}"><i></i>${online ? `实时同步已开启 · ${peers.length + 1} 人在线` : '当前为单机模式'}</div>
      <div class="invite-box"><span class="invite-link">${escapeHtml(url)}</span><button class="btn sm" data-copy>复制</button></div>
      <div class="people-share">
        ${self ? `<span class="avatar" style="background:${self.color};margin:0">${escapeHtml(initialsOf(self.name))}</span><span style="font-size:11px;color:var(--text-2)">${escapeHtml(self.name)}（你）</span>` : ''}
        ${peers.map(p => `<span class="avatar" style="background:${p.color};margin-left:2px" title="${escapeHtml(p.name)}">${escapeHtml(initialsOf(p.name))}</span>`).join('')}
      </div>
      <div class="hint-card">${icon(online ? 'wifi' : 'info')}<span>${online
        ? '把链接发给同伴，或扫码在手机上继续编辑。所有人的光标、选择与修改都会实时同步。'
        : '这是本地模式：同一浏览器的多个标签页会自动同步。运行附带的 server.mjs 后，同一网络内的设备也能实时协作。'}</span></div>
    </div>
  </div>`;
  UI.openModal({
    title: '分享这张地图',
    sub: '无需注册，打开链接即可一起编辑。',
    body,
    wide: true,
    foot: `<button class="btn quiet" data-close>关闭</button><button class="btn primary" data-copy>${icon('link')} 复制邀请链接</button>`
  });
  $('#modal-root .modal').querySelectorAll('[data-copy]').forEach(b => b.onclick = UI.copyInvite);
};

/* ---------------- history ---------------- */
UI.openHistory = () => {
  const list = Store.listSnapshots();
  const body = `<div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:10px">
      <span style="font-size:11px;color:var(--text-3)">自动存档在编辑过程中生成，保存在本机。</span>
      <button class="btn sm" data-snap-now>${icon('save')} 立即存档</button>
    </div>
    ${list.length ? list.map(s => `<div class="version-row">
      <span style="width:6px;height:6px;border-radius:50%;background:var(--accent)"></span>
      <span class="v-time">${new Date(s.at).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })}<span style="display:block;font-size:10px;color:var(--text-3)">${escapeHtml(s.label || '自动存档')}</span></span>
      <span class="v-meta">${s.count} 元素</span>
      <button class="btn sm" data-restore="${s.at}">恢复</button>
    </div>`).join('') : `<div class="activity-empty">还没有存档。编辑一会儿就会自动生成。</div>`}`;
  UI.openModal({ title: '版本历史', sub: '恢复到任意一个自动存档点。', body, wide: false });
  const modal = $('#modal-root .modal');
  modal.querySelector('[data-snap-now]').onclick = () => { Store.pushSnapshot('手动存档'); UI.openHistory(); toast('已创建存档'); };
  modal.querySelectorAll('[data-restore]').forEach(b => b.onclick = () => {
    UI.closeModal();
    UI.openModal({
      title: '恢复这个版本？',
      sub: '当前进度会先被存为一个新版本，然后恢复所选快照。',
      foot: `<button class="btn quiet" data-close>取消</button><button class="btn primary" data-restore-confirm>恢复</button>`,
      body: ''
    });
    $('#modal-root .modal').querySelector('[data-restore-confirm]').onclick = () => {
      Store.restoreSnapshot(Number(b.dataset.restore));
      UI.closeModal();
      View.fit(docBounds(Store.doc), { padding: 80 });
      toast('已恢复版本');
    };
  });
};

/* ---------------- shortcuts ---------------- */
UI.openShortcuts = () => {
  const rows = [
    ['选择 / 平移', 'V / H'], ['区域 / 平台 / 坡面', 'R / P / S'], ['标记 / 路线 / 便签', 'M / L / N'],
    ['评论 / 取色', 'C / I'], ['临时平移', '空格 + 拖动'], ['缩放', '滚轮'], ['适配全图', '⇧1'],
    ['缩放到选区', '⇧2'], ['撤销 / 重做', `${MOD}Z / ⇧${MOD}Z`], ['复制 / 粘贴 / 剪切', `${MOD}C / ${MOD}V / ${MOD}X`],
    ['创建副本', `${MOD}D`], ['全选', `${MOD}A`], ['删除', '⌫'], ['锁定 / 隐藏', `${MOD}L / ${MOD}⇧H`],
    ['层级', `${MOD}] / ${MOD}[`], ['命令面板', `${MOD}K`], ['搜索元素', `${MOD}F`], ['微调 1 格 / 10 格', '方向键 / ⇧方向键'],
    ['取消 / 完成路线', 'Esc / ↵'], ['切换面板', `${MOD}\\`], ['切换外观', 'T']
  ];
  UI.openModal({
    title: '快捷键',
    sub: '像专业工具一样操作。',
    body: `<div class="kbd-grid">${rows.map(([label, keys]) => `<div class="kbd-row"><span>${label}</span><span class="keys">${keys.split(' / ').map(k => `<kbd>${keyLabel(k)}</kbd>`).join('')}</span></div>`).join('')}</div>`,
    wide: true
  });
};

/* ---------------- comment composer ---------------- */
UI.openCommentComposer = (world, screen) => {
  UI.openCommentComposerAt({ x: world.x, y: world.y, screen });
};
UI.openCommentComposerAtElement = (el) => {
  const b = elementBounds(el);
  UI.openCommentComposerAt({ x: b.x + b.w / 2, y: b.y, elementId: el.id });
};
UI.openCommentComposerAt = ({ x, y, elementId = null }) => {
  const c = typeof Collab !== 'undefined' ? Collab : null;
  const me = c?.identity || { name: '我' };
  UI.openModal({
    title: '添加评论',
    sub: elementId ? '评论会附着在这个元素附近。' : '评论会钉在画布的这个位置。',
    body: `<div class="composer"><textarea id="new-comment" placeholder="写下你的想法…  ⌘↵ 发送" rows="3" style="min-height:76px"></textarea></div>
      <div class="people-share" style="margin-top:10px"><span class="avatar" style="background:${me.color || '#0a84ff'};margin:0">${escapeHtml(initialsOf(me.name))}</span><span style="font-size:11px;color:var(--text-3)">以 ${escapeHtml(me.name)} 的身份评论</span></div>`,
    foot: `<button class="btn quiet" data-close>取消</button><button class="btn primary" data-comment-send>发送</button>`
  });
  const modal = $('#modal-root .modal');
  const ta = modal.querySelector('#new-comment');
  setTimeout(() => ta.focus(), 50);
  const send = () => {
    const text = ta.value.trim();
    if (!text) { ta.focus(); return; }
    const comment = Store.addComment({
      x, y, elementId, text,
      author: c?.identity?.id || 'local',
      name: c?.identity?.name || '我',
      color: c?.identity?.color || '#0a84ff'
    });
    UI.closeModal();
    UI.setTool('select', { silent: true });
    UI.activeThread = comment?.id || null;
    UI.openCollab('comments');
    toast('评论已发布');
  };
  modal.querySelector('[data-comment-send]').onclick = send;
  ta.addEventListener('keydown', e => {
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); send(); }
  });
};
