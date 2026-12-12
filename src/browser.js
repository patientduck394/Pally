// A tiny client for Cloudflare Browser Run, written for Pally (no outside code): open a page, run one function in it, get the answer back. Uncopyright.
const HOST = 'https://fake.host';

export async function inBrowser(env, url, expression, timeoutMs = 25000) {
  if (!env.BROWSER) throw new Error('The browser is not connected!');
  const acq = await env.BROWSER.fetch(HOST + '/v1/devtools/browser', { method: 'POST' });
  if (!acq.ok) throw new Error('The browser could not start (' + acq.status + ')!');
  const { sessionId } = await acq.json();
  const up = await env.BROWSER.fetch(HOST + '/v1/devtools/browser/' + sessionId, { headers: { Upgrade: 'websocket' } });
  const ws = up.webSocket;
  if (!ws) throw new Error('The browser did not answer!');
  ws.accept();
  let next = 0;
  const waiting = new Map(), events = [];
  ws.addEventListener('message', (e) => {
    let m; try { m = JSON.parse(typeof e.data === 'string' ? e.data : new TextDecoder().decode(e.data)); } catch (x) { return; }
    if (m.id && waiting.has(m.id)) { const w = waiting.get(m.id); waiting.delete(m.id); if (m.error) w.no(new Error(m.error.message || 'Browser error')); else w.ok(m.result || {}); }
    else if (m.method) events.forEach((f) => f(m));
  });
  const call = (method, params, session) => new Promise((ok, no) => {
    const id = ++next; waiting.set(id, { ok, no });
    ws.send(JSON.stringify({ id, method, params: params || {}, ...(session ? { sessionId: session } : {}) }));
  });
  const stop = setTimeout(() => { try { ws.close(); } catch (e) { /* closed */ } for (const w of waiting.values()) w.no(new Error('The browser took too long!')); waiting.clear(); }, timeoutMs);
  try {
    const { targetId } = await call('Target.createTarget', { url: 'about:blank' });
    const { sessionId: s } = await call('Target.attachToTarget', { targetId, flatten: true });
    await call('Page.enable', {}, s);
    await call('Page.navigate', { url }, s);
    // wait until the page has loaded and says it is ready (the first load event is the empty starting page, so it is not used)
    let ready = false;
    for (let i = 0; i < 150 && !ready; i++) {
      try { const r = await call('Runtime.evaluate', { expression: 'window.renderReady === true', returnByValue: true }, s); ready = !!(r.result && r.result.value); } catch (e) { /* the page is still changing */ }
      if (!ready) await new Promise((r2) => setTimeout(r2, 100));
    }
    if (!ready) throw new Error('The drawing page did not load!');
    const r = await call('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }, s);
    if (r.exceptionDetails) throw new Error((r.exceptionDetails.exception && r.exceptionDetails.exception.description) || r.exceptionDetails.text || 'The page had a problem!');
    return r.result ? r.result.value : null;
  } finally {
    clearTimeout(stop);
    try { await call('Browser.close'); } catch (e) { /* already gone */ }
    try { ws.close(); } catch (e) { /* closed */ }
  }
}
