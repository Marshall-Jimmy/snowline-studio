/* =========================================================================
   07 · collab — identity, presence, local-first op sync, SSE transport,
        comments / activity / people panel
   ========================================================================= */

const NAME_A = ['雪原', '冰川', '极光', '松林', '岩谷', '云岭', '白桦', '冻湖', '风脊', '星轨'];
const NAME_B = ['狐', '鹿', '鹰', '狼', '兔', '鹤', '獾', '貂', '隼', '熊'];
const PEER_COLORS = ['#FF9F0A', '#BF5AF2', '#30D158', '#FF375F', '#64D2FF', '#FFD60A', '#5E9CFF', '#FF6482'];

function initialsOf(name) {
  if (!name) return '·';
  const clean = String(name).trim();
  if (/^[\u4e00-\u9fa5]/.test(clean)) return clean.slice(-1);
  return clean.split(/\s+/).map(s => s[0]).join('').slice(0, 2).toUpperCase();
}

const Collab = {
  identity: null,
  docId: null,
  peers: new Map(),
  activity: [],
  mode: 'local',
  status: 'offline',
  ready: false,
  server: null,
  seq: 0,
  latency: 0,
  bc: null,
  es: null,
  outbox: [],
  seen: new Set(),
  oid: 0,
  followId: null,
  editing: null,
  _cursorSent: 0,
  _presenceAt: 0,
  _lastCursor: null,
  _flushTimer: 0,
  _retry: 0,
  _tick: 0,
  _lastSent: 0,
  _reconnectTimer: 0,

  init() {
    const saved = storage.get('snowline:identity', null);
    const base = saved || this.makeIdentity();
    let tabId = null;
    try { tabId = sessionStorage.getItem('snowline:actor'); } catch { /* noop */ }
    if (!tabId) {
      tabId = shortId(8);
      try { sessionStorage.setItem('snowline:actor', tabId); } catch { /* noop */ }
    }
    this.identity = { name: base.name, color: base.color, id: tabId };
    storage.set('snowline:identity', { name: base.name, color: base.color });
    this.docId = Store.doc.id;
    this.ready = true;
    this.bind();
    this.openChannel();
    this.detectAndConnect();
    this.startPresenceLoop();
    UI.renderPeers();
    UI.renderSyncState();
    setTimeout(() => this.broadcastPresence(true), 400);
  },

  makeIdentity() {
    const name = NAME_A[Math.floor(Math.random() * NAME_A.length)] + NAME_B[Math.floor(Math.random() * NAME_B.length)];
    return {
      id: shortId(8),
      name,
      color: PEER_COLORS[Math.floor(Math.random() * PEER_COLORS.length)]
    };
  },

  bind() {
    Store.on('ops', ops => this.outOps(ops));
    Store.on('change', ({ local, label, ops }) => {
      if (local && ops?.length && label && !['撤销', '重做', '载入'].includes(label)) {
        this.addActivity({ ...this.identity, text: label, kind: 'self' });
      }
    });
    addEventListener('online', () => { if (this.mode === 'server') this.reconnect(); });
    addEventListener('offline', () => { this.status = 'offline'; UI.renderSyncState(); });
    addEventListener('hashchange', () => location.reload());
    addEventListener('beforeunload', () => this.leave());
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) this.broadcastPresence(true);
    });
  },

  /* ---------- transports ---------- */
  openChannel() {
    try {
      this.bc = new BroadcastChannel(`snowline:${this.docId}`);
      this.bc.onmessage = e => this.onMessage(e.data);
      this.bc.postMessage({ type: 'hello', from: this.identity.id, name: this.identity.name, color: this.identity.color });
    } catch { this.bc = null; }
  },

  async detectAndConnect() {
    if (!/^https?:$/.test(location.protocol)) { this.mode = 'local'; UI.renderSyncState(); return; }
    // Static hosts have no relay: skip the probe so the console stays clean.
    if (/(^|\.)(github\.io|gitlab\.io|netlify\.app|vercel\.app|pages\.dev)$/.test(location.hostname)) {
      this.mode = 'local';
      this.staticHost = true;
      UI.renderSyncState();
      return;
    }
    const info = await this.pingServer();
    if (!info) { this.mode = 'local'; UI.renderSyncState(); return; }
    this.mode = 'server';
    this.server = info;
    this.status = 'connecting';
    UI.renderSyncState();
    try {
      const res = await fetch(`/api/doc/${encodeURIComponent(this.docId)}?since=0`, { cache: 'no-store' });
      if (res.ok) {
        const data = await res.json();
        if (data.seq > 0 && Array.isArray(data.ops)) {
          this.applyOps(data.ops, { seq: data.seq });
          this.seq = data.seq;
        } else if (data.seq === 0) {
          await this.pushSnapshot();
        }
      }
    } catch { /* stay local */ }
    this.connectStream();
    this.broadcastPresence(true);
  },

  async pingServer() {
    try {
      const ctl = new AbortController();
      const t = setTimeout(() => ctl.abort(), 1500);
      const started = performance.now();
      const res = await fetch('/api/health', { signal: ctl.signal, cache: 'no-store' });
      clearTimeout(t);
      if (!res.ok) return null;
      const data = await res.json();
      if (!data.ok) return null;
      this.latency = Math.round(performance.now() - started);
      return data;
    } catch { return null; }
  },

  connectStream() {
    if (this.mode !== 'server') return;
    try { this.es?.close(); } catch { /* noop */ }
    clearTimeout(this._reconnectTimer);
    const url = `/api/doc/${encodeURIComponent(this.docId)}/stream?since=${this.seq}&actor=${encodeURIComponent(this.identity.id)}`;
    const es = new EventSource(url);
    this.es = es;
    es.onopen = () => {
      this.status = 'online';
      this._retry = 0;
      UI.renderSyncState();
    };
    es.onmessage = ev => {
      let msg;
      try { msg = JSON.parse(ev.data); } catch { return; }
      if (msg.type === 'ops') {
        this.applyOps(msg.ops, { seq: msg.seq });
      } else if (msg.type === 'presence') {
        this.onPresence(msg.peer);
      } else if (msg.type === 'bye') {
        this.peers.delete(msg.actor);
        this.refreshPeers();
      } else if (msg.type === 'hello') {
        this.seq = Math.max(this.seq, msg.seq || 0);
      }
    };
    es.onerror = () => {
      es.close();
      if (this.status !== 'offline') {
        this.status = 'offline';
        UI.renderSyncState();
      }
      const delay = Math.min(8000, 900 * 2 ** this._retry++);
      this._reconnectTimer = setTimeout(() => this.connectStream(), delay);
    };
  },

  reconnect() {
    if (this.mode !== 'server') return;
    this.status = 'connecting';
    UI.renderSyncState();
    this.connectStream();
  },

  /* ---------- outbound ---------- */
  outOps(ops) {
    if (!ops?.length) return;
    for (const op of ops) {
      if (!op._oid) op._oid = `${this.identity.id}:${++this.oid}`;
      this.seen.add(op._oid);
    }
    try { this.bc?.postMessage({ type: 'ops', ops, from: this.identity.id }); } catch { /* noop */ }
    if (this.mode === 'server') {
      this.outbox.push(...ops);
      clearTimeout(this._flushTimer);
      this._flushTimer = setTimeout(() => this.flush(), 60);
    }
  },

  async flush() {
    if (this.mode !== 'server' || !this.outbox.length) return;
    const batch = this.outbox.splice(0, 120);
    try {
      const res = await fetch(`/api/doc/${encodeURIComponent(this.docId)}/ops`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ops: batch, actor: this.identity.id })
      });
      if (!res.ok) throw new Error('bad status');
      const data = await res.json();
      if (data.seq) this.seq = Math.max(this.seq, data.seq);
      if (this.status !== 'online') { this.status = 'online'; UI.renderSyncState(); }
    } catch {
      this.outbox.unshift(...batch);
      if (this.status !== 'offline') { this.status = 'offline'; UI.renderSyncState(); }
      clearTimeout(this._flushTimer);
      this._flushTimer = setTimeout(() => this.flush(), 1600);
    }
  },

  async pushSnapshot() {
    const ops = [];
    const t = Store.nextStamp();
    for (const el of Store.doc.elements) {
      if (el._del) continue;
      const f = {};
      for (const k of Object.keys(el)) if (k !== '_s' && k !== '_del' && k !== 'id') f[k] = el[k];
      ops.push(Store.op.put(el.id, f, t));
      el._s = el._s || {};
      for (const k of Object.keys(f)) el._s[k] = t;
    }
    ops.push(Store.op.meta({ name: Store.doc.name, notes: Store.doc.notes, grid: Store.doc.settings.grid, snap: Store.doc.settings.snap }, t));
    for (const layer of Store.doc.layers) ops.push(Store.op.layer({ ...layer }, t));
    for (const op of ops) op._oid = `${this.identity.id}:${++this.oid}`;
    if (!ops.length) return;
    try {
      const res = await fetch(`/api/doc/${encodeURIComponent(this.docId)}/ops`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ops, actor: this.identity.id })
      });
      if (res.ok) { const data = await res.json(); this.seq = data.seq || 0; }
    } catch { /* offline; will retry on next op */ }
  },

  /* ---------- inbound ---------- */
  onMessage(msg) {
    if (!msg || msg.from === this.identity.id) return;
    if (msg.type === 'ops') {
      this.applyOps(msg.ops, { from: msg.from, peer: { id: msg.from, name: msg.name, color: msg.color } });
    } else if (msg.type === 'presence') {
      this.onPresence(msg.peer);
    } else if (msg.type === 'hello') {
      this.onPresence({
        actor: msg.from, name: msg.name, color: msg.color,
        cursor: null, sel: [], tool: 'select', at: Date.now()
      });
      this.broadcastPresence(true);
    } else if (msg.type === 'leave') {
      this.peers.delete(msg.from);
      this.refreshPeers();
    } else if (msg.type === 'request-snapshot') {
      this.pushSnapshot();
    }
  },

  applyOps(ops, meta = {}) {
    if (!Array.isArray(ops) || !ops.length) return;
    if (meta.seq) this.seq = Math.max(this.seq, meta.seq);
    const fresh = [];
    for (const raw of ops) {
      const op = raw && raw.op ? raw.op : raw;
      if (!op || !op.k || !op.t) continue;
      if (op._oid) {
        if (this.seen.has(op._oid)) continue;
        this.seen.add(op._oid);
        if (this.seen.size > 4000) this.seen = new Set([...this.seen].slice(-2000));
      }
      fresh.push(op);
    }
    if (!fresh.length) return;
    const peer = meta.peer || this.peers.get(meta.from) || null;
    Store.applyRemoteOps(fresh, { peer, label: '同步' });
    this.logRemoteActivity(fresh, peer);
    this.refreshPeers();
  },

  logRemoteActivity(ops, peer) {
    const name = peer?.name || '协作者';
    let text = '';
    const put = ops.find(o => o.k === 'put');
    const del = ops.find(o => o.k === 'del');
    const cmt = ops.find(o => o.k === 'comment' || o.k === 'cmsg');
    if (cmt) text = ops.find(o => o.k === 'comment') ? '添加了评论' : '回复了评论';
    else if (del) text = '删除了元素';
    else if (put) {
      const el = Store.index.get(put.id);
      text = el ? `更新了「${el.name}」` : '更新了地图';
    } else if (ops.some(o => o.k === 'layer' || o.k === 'layerDel')) text = '调整了图层';
    else if (ops.some(o => o.k === 'meta')) text = '编辑了地图信息';
    if (text) this.addActivity({ id: peer?.id || 'peer', name, color: peer?.color || '#5E9CFF', text, kind: 'remote' });
  },

  addActivity(entry) {
    const last = this.activity[0];
    if (last && last.id === entry.id && last.text === entry.text && Date.now() - last.at < 2600) { last.at = Date.now(); return; }
    this.activity.unshift({ ...entry, at: Date.now() });
    if (this.activity.length > 120) this.activity.length = 120;
    UI.renderCollab();
  },

  /* ---------- presence ---------- */
  startPresenceLoop() {
    clearInterval(this._tick);
    this._tick = setInterval(() => this.presenceTick(), 100);
  },

  presenceTick() {
    const now = Date.now();
    // expire peers
    let changed = false;
    for (const [id, p] of this.peers) {
      if (now - p.at > 14000) { this.peers.delete(id); changed = true; continue; }
      const visible = now - p.at < 9000;
      if (visible !== p.visible) { p.visible = visible; changed = true; }
      if (p.cursor) {
        if (p.cx == null || Math.hypot(p.tx - p.cursor.x, p.ty - p.cursor.y) > 40) {
          p.cx = p.cursor.x; p.cy = p.cursor.y;
        }
        p.tx = p.cursor.x; p.ty = p.cursor.y;
      }
    }
    if (changed) this.refreshPeers();

    // cursor ping
    if (View.pointer.inside && !document.hidden) {
      const cur = { x: View.pointer.wx, y: View.pointer.wy };
      const moved = !this._lastCursor || Math.hypot(cur.x - this._lastCursor.x, cur.y - this._lastCursor.y) > .02;
      if (moved && now - this._cursorSent > 70) {
        this._cursorSent = now;
        this._lastCursor = cur;
        this.broadcastPresence();
      }
    }
    if (now - this._presenceAt > 2600) this.broadcastPresence(true);

    // follow peer
    if (this.followId) {
      const p = this.peers.get(this.followId);
      if (p?.cursor) {
        const targetX = p.cursor.x - View.w / (2 * View.cam.scale);
        const targetY = p.cursor.y - View.h / (2 * View.cam.scale);
        View.cam.x = lerp(View.cam.x, targetX, .08);
        View.cam.y = lerp(View.cam.y, targetY, .08);
        View.request();
        View.drawRulers();
      } else if (!p) {
        this.followId = null;
      }
    }

    if (this.peers.size) View.request();
  },

  broadcastPresence(force = false) {
    if (!this.ready) return;
    const now = Date.now();
    if (!force && now - this._lastSent < 55) return;
    this._lastSent = now;
    const p = {
      actor: this.identity.id,
      name: this.identity.name,
      color: this.identity.color,
      cursor: View.pointer.inside ? { x: round(View.pointer.wx, 2), y: round(View.pointer.wy, 2) } : null,
      sel: Store.selection.slice(0, 40),
      tool: Store.tool,
      editing: this.editing,
      at: now
    };
    this._presenceAt = now;
    try { this.bc?.postMessage({ type: 'presence', peer: p }); } catch { /* noop */ }
    if (this.mode === 'server' && this.status !== 'offline' && (force || now - (this._lastPost || 0) > 650)) {
      this._lastPost = now;
      fetch(`/api/doc/${encodeURIComponent(this.docId)}/presence`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ peer: p, actor: this.identity.id }),
        keepalive: true
      }).catch(() => {});
    }
  },

  onPresence(p) {
    if (!p || p.actor === this.identity.id) return;
    const prev = this.peers.get(p.actor);
    const peer = {
      ...(prev || {}),
      ...p,
      at: Date.now(),
      sentAt: p.at,
      id: p.actor,
      cx: prev?.cx ?? p.cursor?.x ?? null,
      cy: prev?.cy ?? p.cursor?.y ?? null,
      tx: p.cursor?.x ?? prev?.tx ?? null,
      ty: p.cursor?.y ?? prev?.ty ?? null,
      visible: Date.now() - p.at < 9000
    };
    if (p.cursor && (peer.cx == null)) { peer.cx = p.cursor.x; peer.cy = p.cursor.y; }
    this.peers.set(p.actor, peer);
    this.refreshPeers();
  },

  refreshPeers() {
    const list = [...this.peers.values()].filter(p => p.visible);
    View.peers = list;
    View.request();
    const sig = [...this.peers.values()].map(p => `${p.id}:${p.name}:${p.color}:${p.editing?.id || ''}:${(p.sel || []).join('.')}`).join('|');
    if (sig !== this._peerUiSig) {
      this._peerUiSig = sig;
      UI.renderPeers();
      if (UI.collabOpen) UI.renderCollab();
    }
    UI.renderSyncState();
  },

  setEditing(id, field) {
    const sig = id ? `${id}:${field}` : null;
    const prev = this.editing ? `${this.editing.id}:${this.editing.field}` : null;
    if (sig === prev) return;
    if (!id) this.editing = null;
    else {
      const el = Store.index.get(id);
      this.editing = { id, field, label: el ? el.name : '元素' };
    }
    this.broadcastPresence(true);
  },

  startFollow(id) {
    const p = this.peers.get(id);
    if (!p) return;
    this.followId = id;
    UI.renderCollab();
    toast(`正在跟随 ${p.name} · 拖动或滚轮即可退出`, { duration: 2400 });
  },
  stopFollow() {
    if (!this.followId) return;
    this.followId = null;
    UI.renderCollab();
  },

  leave() {
    try { this.bc?.postMessage({ type: 'leave', from: this.identity.id }); } catch { /* noop */ }
    try { this.es?.close(); } catch { /* noop */ }
  },

  inviteURL() {
    const path = `${location.pathname}#/d/${this.docId}`;
    if (this.mode === 'server' && this.server?.lan?.length && /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname)) {
      return this.server.lan[0].replace(/\/$/, '') + path;
    }
    if (location.protocol === 'file:') return `${location.href.split('#')[0]}#/d/${this.docId}`;
    return `${location.origin}${path}`;
  }
};

/* ---------------- collab panel ---------------- */
UI.bindCollab = () => {
  $('#collab-close').addEventListener('click', () => UI.closeCollab());
  $('#collab-panel').addEventListener('click', e => {
    const tab = e.target.closest('[data-tab]');
    if (tab) { UI.collabTab = tab.dataset.tab; UI.renderCollab(); return; }
    const thread = e.target.closest('[data-thread]');
    if (thread) {
      UI.activeThread = thread.dataset.thread;
      UI.renderCollab();
      const c = (Store.doc.comments || []).find(x => x.id === UI.activeThread);
      if (c) View.flyTo({ x: c.x - 8, y: c.y - 6, w: 16, h: 12 }, { padding: 220, maxScale: 30, duration: .5 });
      return;
    }
    const resolve = e.target.closest('[data-resolve]');
    if (resolve) {
      const c = (Store.doc.comments || []).find(x => x.id === resolve.dataset.resolve);
      if (c) { Store.resolveComment(c.id, !c.resolved); toast(c.resolved ? '已重新打开评论' : '评论已解决'); }
      return;
    }
    const del = e.target.closest('[data-del-comment]');
    if (del) { Store.deleteComment(del.dataset.delComment); return; }
    const follow = e.target.closest('[data-follow]');
    if (follow) {
      const id = follow.dataset.follow;
      if (Collab.followId === id) Collab.stopFollow();
      else Collab.startFollow(id);
      return;
    }
    const sendReply = e.target.closest('[data-send-reply]');
    if (sendReply) {
      const ta = $('#reply-text');
      const text = ta?.value.trim();
      if (text && UI.activeThread) {
        Store.replyComment(UI.activeThread, {
          text,
          author: Collab.identity.id,
          name: Collab.identity.name,
          color: Collab.identity.color
        });
        if (ta) { ta.value = ''; ta.blur(); }
        UI.renderCollab();
      }
      return;
    }
    const newComment = e.target.closest('[data-new-comment]');
    if (newComment) { UI.setTool('comment'); UI.closeCollab(); toast('点击画布任意位置放置评论'); return; }
    const share = e.target.closest('[data-share-panel]');
    if (share) { UI.openShare(); return; }
    const copy = e.target.closest('[data-copy-panel]');
    if (copy) { UI.copyInvite(); return; }
  });
  $('#collab-panel').addEventListener('keydown', e => {
    if (e.target.id === 'reply-text' && e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
      e.preventDefault();
      $('#collab-panel').querySelector('[data-send-reply]')?.click();
    }
  });
};

UI.collabPanelHidden = () => !UI.collabOpen;

UI.openCollab = (tab = 'comments') => {
  UI.collabOpen = true;
  UI.collabTab = tab;
  const panel = $('#collab-panel');
  panel.hidden = false;
  UI.renderCollab();
  if (motionOK()) gsap.fromTo(panel, { opacity: 0, y: -8, scale: .985 }, { opacity: 1, y: 0, scale: 1, duration: .3, ease: 'power3.out' });
};
UI.closeCollab = () => {
  UI.collabOpen = false;
  const panel = $('#collab-panel');
  if (!panel || panel.hidden) return;
  if (motionOK()) gsap.to(panel, { opacity: 0, y: -6, duration: .18, onComplete: () => { panel.hidden = true; } });
  else panel.hidden = true;
};

UI.isEditingCollab = () => {
  const a = document.activeElement;
  return a && $('#collab-panel')?.contains(a) && (a.tagName === 'TEXTAREA' || a.tagName === 'INPUT');
};

UI.renderCollab = () => {
  const comments = (Store.doc.comments || []).slice().sort((a, b) => (a.resolved - b.resolved) || (b.createdAt - a.createdAt));
  const openCount = comments.filter(c => !c.resolved).length;
  const cc = $('#comment-count'); if (cc) cc.textContent = openCount;
  const pc = $('#people-count'); if (pc) pc.textContent = Collab.peers.size + 1;
  if (!UI.collabOpen) return;
  for (const t of $$('#collab-panel .ftab')) {
    t.classList.toggle('is-active', t.dataset.tab === UI.collabTab);
    if (t.dataset.tab === 'comments') t.innerHTML = `评论 <span id="comment-count">${openCount}</span>`;
    if (t.dataset.tab === 'people') t.innerHTML = `成员 <span id="people-count">${Collab.peers.size + 1}</span>`;
  }
  if (UI.isEditingCollab()) return;

  const body = $('#collab-body');
  const foot = $('#collab-foot');

  if (UI.collabTab === 'comments') {
    const active = comments.find(c => c.id === UI.activeThread);
    body.innerHTML = `
      ${active ? UI.threadDetail(active) : ''}
      <div style="padding:${active ? '4px 0 0' : '0'}">
        ${comments.filter(c => c.id !== active?.id).map(c => UI.threadRow(c, active?.id)).join('') || (active ? '' : `<div class="activity-empty">还没有评论。选中元素或按 <kbd>C</kbd> 在画布上留一句。</div>`)}
      </div>`;
    foot.innerHTML = `<div style="display:flex;gap:6px">
      <button class="btn" style="flex:1" data-new-comment>${icon('comment')} 在画布上评论</button>
      <button class="btn quiet" data-share-panel>${icon('share')}</button>
    </div>`;
  } else if (UI.collabTab === 'activity') {
    body.innerHTML = Collab.activity.length ? Collab.activity.map(a => `
      <div class="activity-item">
        <span class="avatar" style="background:${a.color || '#0a84ff'}">${escapeHtml(initialsOf(a.name))}</span>
        <div class="activity-copy"><b>${escapeHtml(a.name || '协作者')}</b> ${escapeHtml(a.text)}<time>${timeAgo(a.at)}</time></div>
      </div>`).join('') : `<div class="activity-empty">还没有动态。改动会实时出现在这里。</div>`;
    foot.innerHTML = `<div style="display:flex;gap:6px;justify-content:flex-end">
      <button class="btn quiet" data-share-panel>${icon('link')} 邀请</button></div>`;
  } else {
    const me = Collab.identity;
    const people = [...Collab.peers.values()];
    body.innerHTML = `
      <div class="people-row">
        <span class="avatar" style="background:${me.color}">${escapeHtml(initialsOf(me.name))}</span>
        <div class="people-main"><b>${escapeHtml(me.name)}</b><span>你 · ${Collab.mode === 'server' ? '实时同步' : '本机'}</span></div>
        <span class="badge-count">在线</span>
      </div>
      ${people.map(p => `<div class="people-row">
        <span class="avatar" style="background:${p.color}">${escapeHtml(initialsOf(p.name))}</span>
        <div class="people-main"><b>${escapeHtml(p.name)}</b><span>${p.editing ? '正在编辑 ' + escapeHtml(p.editing.label || '元素') : p.cursor ? '正在浏览地图' : '空闲'}</span></div>
        <button class="follow-btn" data-follow="${p.id}">${Collab.followId === p.id ? '停止跟随' : '跟随'}</button>
      </div>`).join('')}
      <div class="people-note">${Collab.mode === 'server' ? '所有人的光标、选择与修改都会实时同步。用邀请链接把同伴拉进来。' : '当前是单机模式。运行附带的 server.mjs 后，同一网络内的设备可以实时协作。'}</div>`;
    foot.innerHTML = `<div style="display:flex;gap:6px">
      <button class="btn primary" style="flex:1" data-share-panel>${icon('users')} 邀请协作者</button>
      <button class="btn quiet" data-copy-panel>${icon('link')}</button></div>`;
  }
};

UI.threadRow = (c, activeId) => {
  const first = c.messages[0];
  const replies = c.messages.length - 1;
  const last = c.messages.at(-1);
  return `<div class="thread ${c.id === activeId ? 'is-active' : ''} ${c.resolved ? 'thread-resolved' : ''}" data-thread="${c.id}">
    <div class="thread-head">
      <span class="avatar" style="width:17px;height:17px;font-size:8px;background:${first.color};border-width:0;margin:0">${escapeHtml(initialsOf(first.name))}</span>
      <b>${escapeHtml(first.name)}</b>
      <span style="margin-left:auto">${timeAgo(c.createdAt)}</span>
      ${c.resolved ? `<span style="color:var(--ok)">✓ 已解决</span>` : replies ? `<span class="badge-count">${c.messages.length}</span>` : ''}
    </div>
    <div class="thread-body">${escapeHtml((c.resolved ? last.text : first.text).slice(0, 220))}</div>
    ${replies && !c.resolved ? `<div class="thread-meta">${replies} 条回复 · ${escapeHtml(last.name)}</div>` : ''}
  </div>`;
};

UI.threadDetail = (c) => {
  const me = Collab.identity;
  return `<div style="border-bottom:1px solid var(--sep);background:var(--panel-2)">
    <div style="display:flex;align-items:center;gap:6px;padding:8px 12px 2px;font-size:10.5px;color:var(--text-3)">
      <span style="font-weight:600;color:var(--text-2)">评论串</span>
      <span>· ${c.messages.length} 条</span>
      <span style="flex:1"></span>
      <button class="mini" data-resolve="${c.id}" style="font-size:10.5px;color:${c.resolved ? 'var(--ok)' : 'var(--text-3)'}">${c.resolved ? '重新打开' : '标记解决'}</button>
      <button class="mini" data-del-comment="${c.id}" title="删除">${icon('trash')}</button>
    </div>
    ${c.messages.map(m => `<div class="msg">
      <span class="avatar" style="width:22px;height:22px;font-size:9px;background:${m.color};border-width:0;margin:0">${escapeHtml(initialsOf(m.name))}</span>
      <div class="msg-body"><div class="msg-head"><b>${escapeHtml(m.name)}</b><span>${clockTime(m.at)}</span></div><div class="msg-text">${escapeHtml(m.text)}</div></div>
    </div>`).join('')}
    <div style="padding:8px 12px 10px">
      <div class="composer">
        <textarea id="reply-text" placeholder="回复…  ⌘↵ 发送" rows="1"></textarea>
        <button class="btn primary" data-send-reply>回复</button>
      </div>
    </div>
  </div>`;
};

UI.renderPeers = () => {
  const wrap = $('#peers');
  if (!wrap) return;
  if (typeof Collab === 'undefined' || !Collab.identity) { wrap.innerHTML = ''; return; }
  const me = Collab.identity;
  const peers = [...Collab.peers.values()];
  const sig = `${me.id}:${peers.map(p => p.id + p.name + p.color).join('|')}`;
  if (sig === UI._lastPeerSig) return;
  UI._lastPeerSig = sig;
  const shown = peers.slice(0, 3);
  wrap.innerHTML = `
    <span class="avatar is-you" style="background:${me.color}" title="${escapeHtml(me.name)}（你）">${escapeHtml(initialsOf(me.name))}</span>
    ${shown.map(p => `<span class="avatar" style="background:${p.color}" title="${escapeHtml(p.name)}">${escapeHtml(initialsOf(p.name))}<i class="presence-dot"></i></span>`).join('')}
    ${peers.length > 3 ? `<span class="avatar" style="background:var(--panel-3);color:var(--text-2)">+${peers.length - 3}</span>` : ''}
    <span class="peer-count">${peers.length + 1}</span>`;
};

/* ---------------- misc UI that depends on collab ---------------- */
UI.onRemote = () => {
  UI.renderPeers();
  UI.renderSyncState();
};

UI.onFrame = () => {
  const zl = `${Math.round(View.cam.scale / BASE_SCALE * 100)}%`;
  if (zl !== UI._lastZoomLabel) {
    UI._lastZoomLabel = zl;
    const node = $('#zoom-level');
    if (node) node.textContent = zl;
  }
  const now = performance.now();
  if (now - UI._lastMinimap > 180) {
    UI._lastMinimap = now;
    View.drawMinimap();
  }
};

UI.focusName = () => {
  if (Store.selection.length !== 1) return;
  UI.renderInspector();
  const input = $('#inspector-body [data-input="name"]');
  if (input) {
    input.focus();
    input.select();
  }
};

UI.focusSearch = () => {
  if (innerWidth <= 940) $('#app').classList.add('left-open');
  $('#app').classList.remove('left-collapsed');
  setTimeout(() => { $('#search')?.focus(); $('#search')?.select(); }, 60);
};

UI.togglePanels = () => {
  const app = $('#app');
  const collapsed = app.classList.contains('left-collapsed') && app.classList.contains('right-collapsed');
  app.classList.toggle('left-collapsed', !collapsed);
  app.classList.toggle('right-collapsed', !collapsed);
};

UI.loadExample = () => {
  const doc = exampleDoc();
  doc.id = newDocId();
  Store.saveNow();
  history.replaceState(null, '', `#/d/${doc.id}`);
  Store.init(doc);
  Store.saveNow();
  View.fit(docBounds(doc), { padding: 80 });
  toast('已载入示例关卡');
};

/* global bindings */
UI.bindGlobal = () => {
  $('#undo-btn').addEventListener('click', () => Store.undo());
  $('#redo-btn').addEventListener('click', () => Store.redo());
  $('#cmd-btn').addEventListener('click', () => UI.openPalette());
  $('#zoom-in').addEventListener('click', () => View.zoomAt(View.w / 2, View.h / 2, 1.25));
  $('#zoom-out').addEventListener('click', () => View.zoomAt(View.w / 2, View.h / 2, .8));
  $('#zoom-fit').addEventListener('click', () => View.fit(docBounds(Store.doc)));
  $('#zoom-level').addEventListener('click', () => View.setZoom(BASE_SCALE));

  $('#collapse-right').addEventListener('click', () => {
    if (innerWidth <= 940) $('#app').classList.add('right-collapsed');
    else $('#app').classList.toggle('right-collapsed');
  });
  $('#inspector-more').addEventListener('click', (e) => {
    const r = e.currentTarget.getBoundingClientRect();
    UI.openContextMenu(r.left - 140, r.bottom + 4, Store.selection[0] || null);
  });

  $('#status-snap').addEventListener('click', () => {
    Store.setMeta('snap', !Store.doc.settings.snap);
    UI.renderSnap();
    toast(Store.doc.settings.snap ? '吸附已开启' : '吸附已关闭', { duration: 1200 });
  });
  UI.renderSnap();

  $('#load-example').addEventListener('click', () => UI.loadExample());
  $('#empty-shortcuts').addEventListener('click', () => UI.openShortcuts());
  $('#review-close').addEventListener('click', () => UI.setView('design'));
  $('#review-banner').querySelector('button')?.addEventListener('click', () => UI.setView('design'));

  // minimap navigation
  const mini = $('#minimap');
  const jump = (e) => {
    const r = mini.getBoundingClientRect();
    const b = docBounds(Store.doc);
    const pad = 8;
    const s = Math.min((r.width - pad * 2) / Math.max(b.w, 4), (r.height - pad * 2) / Math.max(b.h, 4));
    const ox = pad + (r.width - pad * 2 - b.w * s) / 2 - b.x * s;
    const oy = pad + (r.height - pad * 2 - b.h * s) / 2 - b.y * s;
    const wx = (e.clientX - r.left - ox) / s;
    const wy = (e.clientY - r.top - oy) / s;
    View.flyTo({ x: wx - View.w / (2 * View.cam.scale), y: wy - View.h / (2 * View.cam.scale), w: View.w / View.cam.scale, h: View.h / View.cam.scale }, { duration: .35, padding: 0, maxScale: View.cam.scale * 2 });
  };
  mini.addEventListener('pointerdown', e => {
    UI._minimapDrag = true;
    mini.setPointerCapture(e.pointerId);
    jump(e);
  });
  mini.addEventListener('pointermove', e => { if (UI._minimapDrag) jump(e); });
  mini.addEventListener('pointerup', () => { UI._minimapDrag = false; });

  // clicks outside close context menu
  document.addEventListener('pointerdown', e => {
    if (!e.target.closest('#context-menu') && !e.target.closest('#inspector-more')) UI.closeContextMenu();
  }, true);

  // drag & drop
  let dragDepth = 0;
  addEventListener('dragenter', e => {
    if (![...(e.dataTransfer?.types || [])].includes('Files')) return;
    e.preventDefault(); dragDepth++;
    $('#app').classList.add('is-dragging-file');
  });
  addEventListener('dragover', e => { e.preventDefault(); });
  addEventListener('dragleave', () => {
    dragDepth = Math.max(0, dragDepth - 1);
    if (!dragDepth) $('#app').classList.remove('is-dragging-file');
  });
  addEventListener('drop', async e => {
    e.preventDefault();
    dragDepth = 0;
    $('#app').classList.remove('is-dragging-file');
    const file = e.dataTransfer?.files?.[0];
    if (!file) return;
    const text = await file.text();
    if (/\.json$/i.test(file.name) || text.trim().startsWith('{')) UI.importText(text, file.name);
    else toast('只能导入 JSON 地图文件', 'warn');
  });

  addEventListener('resize', () => UI.updateViewSwitch(false));
  addEventListener('keydown', e => {
    if (e.key === 'Escape' && UI.view !== 'design') {
      if (UI._modalOpen) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      UI.setView('design');
      return;
    }
    if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key.toLowerCase() === 'e') {
      e.preventDefault();
      UI.openExport();
    }
  }, { capture: true });

  document.addEventListener('keydown', e => {
    if (e.key === 'Escape') {
      if (UI._modalOpen) { UI.closeModal(); return; }
      if (UI.paletteOpen) { UI.closePalette(); return; }
      if (UI.collabOpen) { UI.closeCollab(); return; }
    }
  });
};

UI.syncDrawer = () => {
  const app = $('#app');
  if (!app) return;
  const show = innerWidth <= 940 && (app.classList.contains('left-open') || !app.classList.contains('right-collapsed'));
  const scrim = $('#drawer-scrim');
  if (scrim) scrim.hidden = !show;
};

UI.renderSnap = () => {
  const btn = $('#status-snap');
  if (!btn) return;
  const on = Store.doc.settings.snap;
  btn.classList.toggle('is-on', on);
  btn.textContent = on ? '吸附 开' : '吸附 关';
};

UI.updateLiveSelectionInfo = () => {
  const b = selectionBBox();
  const node = $('#status-sel');
  if (!node || !b) return;
  node.textContent = Store.selection.length === 1
    ? `${TYPES[Store.index.get(Store.selection[0])?.type] || ''} · ${fmtNum(b.w, 1)} × ${fmtNum(b.h, 1)}`
    : `${Store.selection.length} 个元素 · ${fmtNum(b.w, 1)} × ${fmtNum(b.h, 1)}`;
};
