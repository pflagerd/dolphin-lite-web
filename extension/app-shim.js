// dolphin-lite-web extension: defines window.chromeApp inside the sandboxed
// app page, with the same API that chrome-app.js injects in window mode:
//   chromeApp.call(op, args) → Promise, chromeApp.post(op, args),
//   chromeApp.on(event, fn), chromeApp.mode ('tab' here, 'window' there)
// Calls go to the parent page (tab.js) with postMessage, and on to the
// native host. Also mirrors document.title to the tab.
(() => {
  if (window.chromeApp) return;
  const pending = new Map(), listeners = new Map();
  let nextId = 1;
  const send = msg => parent.postMessage(msg, '*');   // parent: tab.html, same extension

  window.chromeApp = {
    mode: 'tab',
    call(op, args = {}) {
      const id = nextId++;
      return new Promise((resolve, reject) => {
        pending.set(id, { resolve, reject });
        send({ id, op, args });
      });
    },
    post(op, args = {}) { send({ id: 0, op, args }); },
    on(name, fn) {
      if (!listeners.has(name)) listeners.set(name, new Set());
      listeners.get(name).add(fn);
      return () => listeners.get(name).delete(fn);
    },
  };

  window.addEventListener('message', e => {
    if (e.source !== parent) return;
    const m = e.data || {};
    if (m.id && pending.has(m.id)) {
      const p = pending.get(m.id); pending.delete(m.id);
      m.error == null ? p.resolve(m.result) : p.reject(new Error(m.error));
    } else if (typeof m.event === 'string') {
      for (const fn of listeners.get(m.event) || []) { try { fn(m.data); } catch (err) { console.error(err); } }
    }
  });

  // Tab title follows the app's <title>
  const sendTitle = () => send({ title: document.title });
  document.addEventListener('DOMContentLoaded', () => {
    sendTitle();
    const t = document.querySelector('title');
    if (t) new MutationObserver(sendTitle).observe(t, { childList: true, characterData: true, subtree: true });
  });
})();
