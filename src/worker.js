/* Pally Cloud (Unlicense / CC0): live shared designs. A design lives in one Durable Object. Whoever has its link can open it; the "edit" link
   changes it, the "view" link only watches. Links hold 128 bits of random secret, uploads are size limited and every change request must come from a
   Radii Office address. Nothing is tied to an account. */
export { Room } from './room.js';

const ORIGINS = new Set(['https://pally.radii-office.com', 'https://radii-office.com', 'https://www.radii-office.com', 'https://radii-office.pages.dev']);
const MAX_BODY = 9000000;
const rand = (n) => [...crypto.getRandomValues(new Uint8Array(n))].map((b) => b.toString(16).padStart(2, '0')).join('');
const okOrigin = (o, env) => !!o && (ORIGINS.has(o) || (env && env.DEV && /^http:\/\/(localhost(:\d+)?|pally\.radii-office\.com)$/.test(o)));
const cors = (req, env) => { const o = req.headers.get('origin'); return okOrigin(o, env) ? { 'access-control-allow-origin': o, 'access-control-allow-headers': 'content-type, x-requested-with', 'access-control-allow-methods': 'POST, OPTIONS', vary: 'origin' } : {}; };
const json = (o, status, req, env) => new Response(JSON.stringify(o), { status: status || 200, headers: Object.assign({ 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }, req ? cors(req, env) : {}) });
const limits = new Map();
function limited(ip, max) { const t = Date.now(), r = limits.get(ip); if (!r || r.reset < t) { limits.set(ip, { n: 1, reset: t + 3600000 }); return false; } r.n++; if (limits.size > 5000) limits.clear(); return r.n > max; }

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (url.pathname === '/api/new') {
      if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors(req, env) });
      if (req.method !== 'POST') return json({ error: 'Use POST.' }, 405, req, env);
      const o = req.headers.get('origin'); if (!okOrigin(o, env) || req.headers.get('x-requested-with') !== 'pally') return json({ error: 'Not from Pally.' }, 403, req, env);
      if (limited(req.headers.get('cf-connecting-ip') || 'local', 30)) return json({ error: 'That is a lot of new designs. Try again in an hour!' }, 429, req, env);
      const text = await req.text(); if (text.length > MAX_BODY) return json({ error: 'That design is too big to share (the limit is 9 MB). Try smaller pictures!' }, 413, req, env);
      let body; try { body = JSON.parse(text); } catch (e) { return json({ error: 'That was not a design.' }, 400, req, env); }
      if (!body || !body.doc || !Array.isArray(body.doc.pages) || !body.doc.pages.length) return json({ error: 'That was not a design.' }, 400, req, env);
      const id = rand(8), edit = rand(16), view = rand(16);
      const res = await env.ROOM.get(env.ROOM.idFromName(id)).fetch('https://room/init', { method: 'POST', body: JSON.stringify({ doc: body.doc, IMG: body.IMG || {}, edit, view }) });
      if (!res.ok) return json({ error: await res.text() }, res.status, req, env);
      return json({ id, edit, view }, 200, req, env);
    }
    if (url.pathname === '/api/stop') {
      if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors(req, env) });
      if (req.method !== 'POST') return json({ error: 'Use POST.' }, 405, req, env);
      const o = req.headers.get('origin'); if (!okOrigin(o, env) || req.headers.get('x-requested-with') !== 'pally') return json({ error: 'Not from Pally.' }, 403, req, env);
      let body; try { body = JSON.parse(await req.text()); } catch (e) { return json({ error: 'That was not right.' }, 400, req, env); }
      if (!body || !/^[a-f0-9]{16}$/.test(String(body.id)) || !/^[a-f0-9]{32}$/.test(String(body.key))) return json({ error: 'That link is not right.' }, 400, req, env);
      const res = await env.ROOM.get(env.ROOM.idFromName(body.id)).fetch('https://room/stop', { method: 'POST', body: JSON.stringify({ key: body.key }) });
      if (res.status === 403) return json({ error: 'Only the edit link can stop sharing.' }, 403, req, env);
      if (res.status === 404) return json({ ok: true, gone: true }, 200, req, env);
      return json({ ok: true }, 200, req, env);
    }
    /* Phosphor bots (BotScript) use these two, with a shared secret: read a design from its link, and make a permanent view link for a design a bot made.
       The edit key of a bot's design is thrown away, so nobody can ever stop sharing it: its view link stays for good. */
    /* a picture of a design, for Phosphor apps: POST { doc, IMG, page } with the shared secret, and the PNG comes back */
    if (url.pathname === '/api/render' && req.method === 'POST') {
      const secret = req.headers.get('x-bot-secret') || '';
      if (!env.BOT_SECRET || secret !== env.BOT_SECRET) return json({ error: 'Not allowed.' }, 403);
      const text = await req.text(); if (text.length > MAX_BODY) return json({ error: 'That design is too big to draw.' }, 413);
      let body; try { body = JSON.parse(text); } catch (e) { return json({ error: 'That was not a design.' }, 400); }
      if (!body || !body.doc || !Array.isArray(body.doc.pages) || !body.doc.pages.length) return json({ error: 'That was not a design.' }, 400);
      try {
        const { inBrowser } = await import('./browser.js');
        const data = await inBrowser(env, (env.PUBLIC_URL || 'https://pally.radii-office.com') + '/render.html', 'window.renderDoc(' + JSON.stringify({ doc: body.doc, IMG: body.IMG || {}, page: body.page || 0, max: Math.max(32, Math.min(1600, Number(body.max) || 1600)) }) + ')');
        const m = /^data:image\/png;base64,(.+)$/.exec(String(data || ''));
        if (!m) return json({ error: 'The picture could not be drawn.' }, 502);
        const bin = Uint8Array.from(atob(m[1]), (c) => c.charCodeAt(0));
        return new Response(bin, { headers: { 'content-type': 'image/png', 'cache-control': 'no-store' } });
      } catch (e) { return json({ error: String(e && e.message ? e.message : e) }, 502); }
    }
    if (url.pathname === '/api/peek' || url.pathname === '/api/bot-new') {
      const secret = req.headers.get('x-bot-secret') || '';
      if (!env.BOT_SECRET || secret !== env.BOT_SECRET) return json({ error: 'Not allowed.' }, 403);
      if (url.pathname === '/api/peek') {
        const id = url.searchParams.get('id') || '', k = url.searchParams.get('k') || '';
        if (!/^[a-f0-9]{16}$/.test(id) || !/^[a-f0-9]{32}$/.test(k)) return json({ error: 'That link is not right.' }, 400);
        const res = await env.ROOM.get(env.ROOM.idFromName(id)).fetch('https://room/peek?k=' + k);
        if (!res.ok) return json({ error: await res.text() }, res.status);
        return new Response(await res.text(), { status: 200, headers: { 'content-type': 'application/json' } });
      }
      if (req.method !== 'POST') return json({ error: 'Use POST.' }, 405);
      const text = await req.text(); if (text.length > MAX_BODY) return json({ error: 'That design is too big to share.' }, 413);
      let body; try { body = JSON.parse(text); } catch (e) { return json({ error: 'That was not a design.' }, 400); }
      if (!body || !body.doc || !Array.isArray(body.doc.pages) || !body.doc.pages.length) return json({ error: 'That was not a design.' }, 400);
      const id = rand(8), edit = rand(16), view = rand(16);
      const res = await env.ROOM.get(env.ROOM.idFromName(id)).fetch('https://room/init', { method: 'POST', body: JSON.stringify({ doc: body.doc, IMG: body.IMG || {}, edit, view }) });
      if (!res.ok) return json({ error: await res.text() }, res.status);
      return json({ id, view });
    }
    const m = /^\/live\/([a-f0-9]{16})$/.exec(url.pathname);
    if (m) {
      if (req.headers.get('upgrade') !== 'websocket') return new Response('Expected a WebSocket', { status: 426 });
      const o = req.headers.get('origin'); if (!okOrigin(o, env)) return new Response('Not from Pally', { status: 403 });
      return env.ROOM.get(env.ROOM.idFromName(m[1])).fetch(req);
    }
    return env.ASSETS.fetch(req);
  }
};
