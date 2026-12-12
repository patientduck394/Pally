/* Pally live room (Unlicense / CC0): one Durable Object per shared design. It keeps the design (split into small pieces in its own storage),
   applies each person's changes (element by element, last write wins), tells everyone else, and shows who is here and where their pointer is. */
const MAX_IMG_TOTAL = 24000000;
const MAX_MSG = 2500000;
const COLORS = ['#ff7a1a', '#22d3ee', '#a78bfa', '#34d399', '#f472b6', '#facc15', '#60a5fa', '#fb7185'];

export class Room {
  constructor(state, env) { this.state = state; this.env = env; this.doc = null; this.imgs = null; this.keys = null; this.dirty = new Set(); this.saveT = 0; }

  async load() {
    if (this.doc) return true;
    const s = this.state.storage, meta = await s.get('meta'); if (!meta) return false;
    const n = meta.pageCount, pages = [];
    for (let i = 0; i < n; i++) pages.push(await s.get('pg:' + i) || { els: [] });
    this.doc = Object.assign({}, meta.doc, { pages });
    this.keys = { edit: meta.edit, view: meta.view };
    this.imgs = {}; const list = await s.list({ prefix: 'img:' }); for (const [k, v] of list) this.imgs[k.slice(4)] = v;
    return true;
  }
  imgBytes() { let n = 0; for (const k in this.imgs) n += this.imgs[k].length; return n; }

  async fetch(req) {
    const url = new URL(req.url);
    if (url.pathname === '/init' && req.method === 'POST') {
      if (await this.state.storage.get('meta')) return new Response('Already exists', { status: 409 });
      const b = await req.json(); const doc = b.doc, imgs = b.IMG || {};
      let tot = 0; for (const k in imgs) { if (typeof imgs[k] !== 'string' || !/^data:image\//.test(imgs[k])) delete imgs[k]; else tot += imgs[k].length; }
      if (tot > MAX_IMG_TOTAL) return new Response('The pictures in this design are too big to share.', { status: 413 });
      const pages = doc.pages; const rest = Object.assign({}, doc); delete rest.pages; delete rest.cur;
      const put = { meta: { doc: rest, pageCount: pages.length, edit: b.edit, view: b.view } };
      pages.forEach((p, i) => { put['pg:' + i] = p; }); for (const k in imgs) put['img:' + k] = imgs[k];
      for (const k of Object.keys(put)) await this.state.storage.put(k, put[k]);
      return new Response('ok');
    }
    if (url.pathname === '/peek' && req.method === 'GET') {
      if (!(await this.load())) return new Response('That design does not exist (anymore).', { status: 404 });
      const k = url.searchParams.get('k') || '';
      if (k !== this.keys.view && k !== this.keys.edit) return new Response('That link is not right.', { status: 403 });
      return new Response(JSON.stringify({ doc: this.doc, IMG: this.imgs }), { headers: { 'content-type': 'application/json' } });
    }
    if (url.pathname === '/stop' && req.method === 'POST') {
      if (!(await this.load())) return new Response('Gone', { status: 404 });
      let b = {}; try { b = await req.json(); } catch (e) { /* no body */ }
      if (b.key !== this.keys.edit) return new Response('No', { status: 403 });
      this.broadcast({ t: 'stopped' });
      for (const w of this.state.getWebSockets()) { try { w.close(1000, 'stopped'); } catch (e) { /* closed */ } }
      try { await this.state.storage.deleteAlarm(); } catch (e) { /* none */ }
      await this.state.storage.deleteAll(); this.doc = null; this.imgs = null; this.keys = null; this.dirty.clear(); this.saveT = 0;
      return new Response('ok');
    }
    if (req.headers.get('upgrade') === 'websocket') {
      const u = new URL(req.url); const key = u.searchParams.get('k') || '';
      if (!(await this.load())) return new Response('That design does not exist (anymore).', { status: 404 });
      const role = key === this.keys.edit ? 'edit' : key === this.keys.view ? 'view' : '';
      if (!role) return new Response('That link is not right.', { status: 403 });
      const pair = new WebSocketPair(); const [client, server] = Object.values(pair);
      this.state.acceptWebSocket(server);
      const tab = Math.random().toString(36).slice(2, 9);
      const name = (u.searchParams.get('name') || 'Guest').replace(/[<>&"]/g, '').slice(0, 24) || 'Guest';
      const used = new Set(this.state.getWebSockets().map((w) => (w.deserializeAttachment() || {}).color));
      const color = COLORS.find((c) => !used.has(c)) || COLORS[Math.floor(Math.random() * COLORS.length)];
      server.serializeAttachment({ tab, name, color, role, page: 0 });
      server.send(JSON.stringify({ t: 'init', you: tab, role, doc: this.doc, IMG: this.imgs, people: this.people() }));
      this.broadcast({ t: 'people', people: this.people() }, server);
      return new Response(null, { status: 101, webSocket: client });
    }
    return new Response('Not found', { status: 404 });
  }

  people() { return this.state.getWebSockets().map((w) => { const a = w.deserializeAttachment() || {}; return { tab: a.tab, name: a.name, color: a.color, role: a.role, page: a.page }; }); }
  broadcast(msg, except) { const s = JSON.stringify(msg); for (const w of this.state.getWebSockets()) { if (w === except) continue; try { w.send(s); } catch (e) { /* closed */ } } }

  async webSocketMessage(ws, data) {
    if (typeof data !== 'string' || data.length > MAX_MSG) return;
    let m; try { m = JSON.parse(data); } catch (e) { return; }
    const a = ws.deserializeAttachment() || {}; if (!(await this.load())) return;
    if (m.t === 'name') { a.name = String(m.name || 'Guest').replace(/[<>&"]/g, '').slice(0, 24) || 'Guest'; ws.serializeAttachment(a); this.broadcast({ t: 'people', people: this.people() }); return; }
    if (m.t === 'cur') { a.page = m.i | 0; ws.serializeAttachment(a); this.broadcast({ t: 'cur', tab: a.tab, name: a.name, color: a.color, x: +m.x || 0, y: +m.y || 0, i: m.i | 0 }, ws); return; }
    if (m.t === 'sel') { this.broadcast({ t: 'sel', tab: a.tab, color: a.color, i: m.i | 0, ids: Array.isArray(m.ids) ? m.ids.slice(0, 60).map(String) : [] }, ws); return; }
    if (m.t !== 'ops' || a.role !== 'edit' || !Array.isArray(m.ops)) return;
    const ok = [];
    for (const op of m.ops.slice(0, 400)) if (this.apply(op)) ok.push(op);
    if (ok.length) { this.broadcast({ t: 'ops', ops: ok, by: a.tab }, ws); this.queueSave(); }
  }

  apply(op) {
    const d = this.doc;
    if (op.k === 'img') { if (typeof op.id !== 'string' || !/^data:image\//.test(String(op.src)) || op.id.length > 60) return false; if (this.imgBytes() + op.src.length > MAX_IMG_TOTAL) return false; this.imgs[op.id] = op.src; this.dirty.add('img:' + op.id); return true; }
    if (op.k === 'meta') { if (!op.v || typeof op.v !== 'object') return false; for (const k of Object.keys(d)) if (k !== 'pages') delete d[k]; Object.assign(d, op.v); this.dirty.add('meta'); return true; }
    if (op.k === 'pages') { if (!Array.isArray(op.pages) || !op.pages.length || op.pages.length > 200) return false; d.pages = op.pages; this.dirty.add('all'); return true; }
    const p = d.pages[op.i | 0]; if (!p) return false; const pi = op.i | 0;
    if (op.k === 'pp') { if (!op.v || typeof op.v !== 'object') return false; for (const k of Object.keys(p)) if (k !== 'els') delete p[k]; Object.assign(p, op.v); this.dirty.add('pg:' + pi); return true; }
    if (op.k === 'el') { if (!op.e || typeof op.e.id !== 'string') return false; const at = p.els.findIndex((e) => e.id === op.e.id); if (at >= 0) p.els[at] = op.e; else p.els.push(op.e); this.dirty.add('pg:' + pi); return true; }
    if (op.k === 'del') { p.els = p.els.filter((e) => e.id !== op.id); this.dirty.add('pg:' + pi); return true; }
    if (op.k === 'ord') { if (!Array.isArray(op.ids)) return false; const by = new Map(p.els.map((e) => [e.id, e])); const out = []; for (const id of op.ids) if (by.has(id)) { out.push(by.get(id)); by.delete(id); } for (const e of by.values()) out.push(e); p.els = out; this.dirty.add('pg:' + pi); return true; }
    return false;
  }

  queueSave() { if (this.saveT) return; this.saveT = 1; this.state.storage.setAlarm(Date.now() + 1500); }
  async alarm() {
    this.saveT = 0; if (!this.doc) return; const s = this.state.storage, d = this.doc;
    const all = this.dirty.has('all'); const dirty = [...this.dirty]; this.dirty.clear();
    if (all || dirty.includes('meta')) { const rest = Object.assign({}, d); delete rest.pages; delete rest.cur; await s.put('meta', { doc: rest, pageCount: d.pages.length, edit: this.keys.edit, view: this.keys.view }); }
    if (all) { for (let i = 0; i < d.pages.length; i++) await s.put('pg:' + i, d.pages[i]); await s.delete('pg:' + d.pages.length); }
    for (const k of dirty) { if (k.startsWith('pg:') && !all) { const i = +k.slice(3); if (d.pages[i]) await s.put(k, d.pages[i]); } else if (k.startsWith('img:')) await s.put(k, this.imgs[k.slice(4)]); }
  }
  async webSocketClose(ws) { try { ws.close(); } catch (e) { /* done */ } this.broadcast({ t: 'people', people: this.people().filter((p) => p.tab !== (ws.deserializeAttachment() || {}).tab) }); }
  async webSocketError(ws) { await this.webSocketClose(ws); }
}
