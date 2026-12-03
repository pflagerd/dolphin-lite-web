// dolphin-lite-web extension: one tab.
//
// Opens its own native-messaging connection (role "api"), so each tab has
// its own host process. The host first answers { ready: { query } } with the
// query string for the app page (for example the link turned into an
// absolute ?dir=), then this page relays between the sandboxed app page and
// the host:
//   app → { id, op, args }            → host
//   host → { id, error, result }      → app   (replies)
//   host → { event, data }            → app   (pushed events)
//   app → { title }                   → this tab's title
// Generic: the op names mean nothing here.

const HOST = 'dolphin_lite_web';
let frame = null;

const toApp = msg => frame && frame.contentWindow && frame.contentWindow.postMessage(msg, '*');

function showError(text) {
  document.body.textContent = '';
  const p = document.createElement('pre');
  p.style.cssText = 'font:14px monospace;padding:24px;white-space:pre-wrap';   // colors: tab.html
  p.textContent = text;
  document.body.appendChild(p);
}

// tab.html is web-accessible (a web+dlw: link on any page navigates to it),
// so refuse to run inside another page's frame: that page could otherwise
// show your files under its own controls. The exception is the workbench
// (pflagerd/workbench), an extension whose panels hold apps: every frame
// above this one must be the workbench (or this extension).
// location.ancestorOrigins lists them:
// https://html.spec.whatwg.org/multipage/nav-history-apis.html#dom-location-ancestororigins
// The workbench's ID is fixed by the "key" in its manifest; it is also listed
// under web_accessible_resources → extension_ids in manifest.json.
const FRAME_ANCESTORS = [location.origin, 'chrome-extension://eplpknohkbedmgnfakaoiekcoolfalmb'];
const framedByWorkbench = window.top !== window
  && location.ancestorOrigins.length > 0
  && [...location.ancestorOrigins].every(o => FRAME_ANCESTORS.includes(o));
if (window.top !== window && !framedByWorkbench) {
  document.body.textContent = 'dolphin-lite-web only runs as a tab of its own.';
  throw new Error('framed');
}

// A web+dlw: link that asks for ?window: hand it to the background worker
// (which has the host start a separate window) and close this tab.
const link = new URLSearchParams(location.search).get('link') || '';
if (/[?&]window(=|&|#|$)/.test(link)) {
  chrome.runtime.sendMessage({ link });
  // Clicked without target="_blank", this page replaced the one with the
  // link: go back to it. Otherwise close this extra tab.
  if (history.length > 1) history.back(); else window.close();
  throw new Error('handed to a separate window');   // stop this script
}

const port = chrome.runtime.connectNative(HOST);
port.postMessage({ role: 'api', query: location.search });

port.onMessage.addListener(msg => {
  if (msg && msg.ready) {
    // The app runs in a sandboxed page because extension pages forbid inline
    // scripts, and the app is one file full of them.
    frame = document.createElement('iframe');
    frame.src = 'app.html' + msg.ready.query;
    document.body.appendChild(frame);
  } else if (msg && msg.fatal) {
    showError(msg.fatal);
  } else {
    toApp(msg);
  }
});
port.onDisconnect.addListener(() => {
  const why = (chrome.runtime.lastError && chrome.runtime.lastError.message) || 'disconnected';
  if (!frame) showError(`dolphin-lite-web: cannot reach its native host (${why}).\n\nRun  launch --install-extension  in your dolphin-lite-web checkout.`);
  toApp({ event: 'host-gone', data: why });
  document.title = 'dolphin-lite-web (disconnected)';
});

window.addEventListener('message', e => {
  if (!frame || e.source !== frame.contentWindow) return;   // only our own app page
  const msg = e.data || {};
  if (typeof msg.title === 'string') { document.title = msg.title; return; }
  if (typeof msg.op === 'string') port.postMessage({ id: msg.id || 0, op: msg.op, args: msg.args || {} });
});
