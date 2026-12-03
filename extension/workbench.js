// dolphin-lite-web extension: the workbench (workbench.html).
//
// An IntelliJ-style frame for apps. Each tool panel (left, right, bottom) and
// each main tab is an <iframe>, so any app can go in any of them:
//   • a pattern app as a tab: 'tab.html?link=web%2Bdlw%3A<path>' for this
//     extension, or 'chrome-extension://<id>/tab.html?…' for another one
//     (that extension must list this one under web_accessible_resources,
//     and its tab.js must accept being framed by it);
//   • any http(s) page that allows framing, e.g. the terminal's local server.
// A framed tab.html opens its own native-messaging port, so each pane gets
// its own host process, exactly as a tab of its own would.
//
// The config comes from ~/.config/dolphin-lite-web/prefs.json, key
// "workbench.config", when present (edit it by hand), else DEFAULT_CONFIG.
// Panel sizes, which panels are open and the active tabs are saved under
// "workbench.layout" in the same file (localStorage when the native host
// can't be reached).
//
// Config:
//   tools: [{ id, title, icon, side: 'left'|'right'|'bottom',
//             group: 'top'|'bottom' (place on the stripe), src, key }]
//   main:  [{ id, title, src }]
// icon is one of the names in ICONS, or any short text (its first letter
// is shown). key is a shortcut like 'Alt+1' (works while the workbench
// itself, not a pane, has the focus).

'use strict';

const DEFAULT_CONFIG = {
  tools: [
    { id: 'project',  title: 'Project',  icon: 'folder',   side: 'left',   group: 'top',
      src: 'tab.html?link=' + encodeURIComponent('web+dlw:'), key: 'Alt+1' },
    { id: 'terminal', title: 'Terminal', icon: 'terminal', side: 'bottom', group: 'bottom',
      src: 'http://127.0.0.1:57255/', key: 'Alt+F12' },
    { id: 'help',     title: 'Help',     icon: 'help',     side: 'right',  group: 'top',
      src: 'workbench-help.html', key: 'Alt+0' },
  ],
  main: [
    { id: 'welcome', title: 'Welcome', src: 'workbench-help.html' },
  ],
};

const DEFAULT_LAYOUT = {
  left:   { open: true,  tool: null, size: 320 },
  right:  { open: false, tool: null, size: 340 },
  bottom: { open: true,  tool: null, size: 260 },
  main:   null,
};

// Small line icons (24×24 viewBox, stroked)
const ICONS = {
  folder:   '<path d="M3 6.5A1.5 1.5 0 0 1 4.5 5H9l2 2h8.5A1.5 1.5 0 0 1 21 8.5v9a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 17.5z"/>',
  terminal: '<rect x="3" y="4.5" width="18" height="15" rx="1.5"/><path d="M7 9.5l3 2.5-3 2.5M12.5 15h4.5"/>',
  help:     '<circle cx="12" cy="12" r="9"/><path d="M9.6 9.3a2.5 2.5 0 1 1 3.4 2.3c-.6.3-1 .8-1 1.5v.6"/><path d="M12 16.8v.2"/>',
  bell:     '<path d="M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15z"/><path d="M10 20.5a2 2 0 0 0 4 0"/>',
  edit:     '<path d="M4 20h4L19 9l-4-4L4 16z"/><path d="M13.5 6.5l4 4"/>',
  git:      '<circle cx="6" cy="6" r="2"/><circle cx="6" cy="18" r="2"/><circle cx="18" cy="8" r="2"/><path d="M6 8v8M18 10c0 4-6 3-11 7"/>',
  globe:    '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c3 3.5 3 14.5 0 18M12 3c-3 3.5-3 14.5 0 18"/>',
};

const SIDES = ['left', 'right', 'bottom'];
const $ = sel => document.querySelector(sel);
const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };

let config = DEFAULT_CONFIG;
let layout = structuredClone(DEFAULT_LAYOUT);
const frames = new Map();       // 'tool:<id>' | 'main:<id>' → iframe (created on first show, then kept)

// ── Native host: prefs.json (falls back to localStorage) ──────────────────────
const host = (() => {
  let port = null, ready = null, nextId = 1;
  const pending = new Map();
  try {
    port = chrome.runtime.connectNative('dolphin_lite_web');
    ready = new Promise((resolve, reject) => {
      port.onMessage.addListener(msg => {
        if (msg && msg.ready) return resolve();
        if (msg && msg.fatal) return reject(new Error(msg.fatal));
        const p = msg && pending.get(msg.id);
        if (p) { pending.delete(msg.id); msg.error == null ? p.resolve(msg.result) : p.reject(new Error(msg.error)); }
      });
      port.onDisconnect.addListener(() => {
        port = null;
        const why = new Error((chrome.runtime.lastError && chrome.runtime.lastError.message) || 'disconnected');
        reject(why);
        for (const p of pending.values()) p.reject(why);
        pending.clear();
      });
    });
    port.postMessage({ role: 'api', query: '' });
  } catch (e) { ready = Promise.reject(e); }
  ready.catch(() => {});
  return {
    async call(op, args = {}) {
      await ready;
      if (!port) throw new Error('native host not connected');
      const id = nextId++;
      return new Promise((resolve, reject) => { pending.set(id, { resolve, reject }); port.postMessage({ id, op, args }); });
    },
  };
})();

async function loadPrefs() {
  try {
    const prefs = await host.call('prefsGet');
    return { config: prefs['workbench.config'], layout: prefs['workbench.layout'], where: 'prefs.json' };
  } catch (e) {
    console.warn('workbench: native host unavailable, using localStorage:', e.message);
    let saved = null;
    try { saved = JSON.parse(localStorage.getItem('workbench.layout')); } catch {}
    return { config: null, layout: saved, where: 'localStorage' };
  }
}

let saveTimer = null, saveWhere = 'prefs.json';
function saveLayout() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(async () => {
    try { localStorage.setItem('workbench.layout', JSON.stringify(layout)); } catch {}
    if (saveWhere !== 'prefs.json') return;
    try { await host.call('prefsSet', { prefs: { 'workbench.layout': layout } }); }
    catch (e) { console.warn('workbench: could not save layout:', e.message); }
  }, 300);
}

// ── Frames ───────────────────────────────────────────────────────────────────
function frameFor(key, src, title) {
  let f = frames.get(key);
  if (!f) {
    f = el('iframe', { src, title });
    // The terminal (and editors) want the clipboard
    f.allow = 'clipboard-read; clipboard-write';
    frames.set(key, f);
  }
  return f;
}

// Show one frame in a body and hide its siblings (hidden frames stay loaded,
// so a terminal keeps its shell while its panel is closed or another tool
// is showing).
function showIn(body, frame) {
  if (frame.parentNode !== body) body.append(frame);
  for (const f of body.querySelectorAll('iframe')) f.hidden = f !== frame;
}

// ── Tool panels ──────────────────────────────────────────────────────────────
const toolsOn = side => config.tools.filter(t => t.side === side);
const toolById = id => config.tools.find(t => t.id === id);

function iconFor(tool) {
  if (ICONS[tool.icon]) {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.innerHTML = ICONS[tool.icon];
    return svg;
  }
  return el('span', { className: 'letter', textContent: String(tool.icon || tool.title || '?').slice(0, 1).toUpperCase() });
}

function buildStripes() {
  for (const stripeSide of ['left', 'right']) {
    const stripe = $(`#stripe-${stripeSide}`);
    for (const g of stripe.querySelectorAll('.group')) g.textContent = '';
  }
  for (const tool of config.tools) {
    // Bottom tools sit on the left stripe, as in IntelliJ
    const stripe = $(`#stripe-${tool.side === 'right' ? 'right' : 'left'}`);
    const group = stripe.querySelector(tool.group === 'bottom' || (tool.side === 'bottom' && tool.group !== 'top') ? '.bottom' : '.top');
    const btn = el('button', { className: 'tool-btn', title: tool.title + (tool.key ? `  (${tool.key})` : '') }, iconFor(tool));
    btn.dataset.tool = tool.id;
    btn.addEventListener('click', () => toggleTool(tool.id));
    group.append(btn);
  }
}

function toggleTool(id) {
  const tool = toolById(id);
  if (!tool) return;
  const s = layout[tool.side];
  if (s.open && s.tool === id) s.open = false;
  else { s.open = true; s.tool = id; }
  render(); saveLayout();
}

function setSideOpen(side, open) {
  layout[side].open = open;
  render(); saveLayout();
}

function renderSide(side) {
  const s = layout[side];
  const tools = toolsOn(side);
  if (!tools.some(t => t.id === s.tool)) s.tool = tools[0] ? tools[0].id : null;
  const open = s.open && !!s.tool;
  const panel = $(`#panel-${side}`), split = $(`#split-${side}`);
  panel.hidden = split.hidden = !open;
  panel.style.setProperty(side === 'bottom' ? '--h' : '--w', s.size + 'px');
  if (!open) return;
  const tool = toolById(s.tool);
  panel.querySelector('.panel-title').textContent = tool.title;
  showIn(panel.querySelector('.panel-body'), frameFor('tool:' + tool.id, tool.src, tool.title));
}

// ── Main pane ────────────────────────────────────────────────────────────────
function renderMain() {
  const bar = $('#main-tabs');
  bar.textContent = '';
  if (!config.main.some(m => m.id === layout.main)) layout.main = config.main[0] ? config.main[0].id : null;
  for (const m of config.main) {
    const tab = el('div', { className: 'tab' + (m.id === layout.main ? ' active' : ''), textContent: m.title, title: m.src });
    tab.addEventListener('click', () => { layout.main = m.id; render(); saveLayout(); });
    bar.append(tab);
  }
  const m = config.main.find(x => x.id === layout.main);
  if (m) showIn($('#main-body'), frameFor('main:' + m.id, m.src, m.title));
}

function render() {
  for (const side of SIDES) renderSide(side);
  renderMain();
  for (const btn of document.querySelectorAll('.tool-btn')) {
    const t = toolById(btn.dataset.tool);
    btn.classList.toggle('active', layout[t.side].open && layout[t.side].tool === t.id);
  }
  const open = SIDES.filter(s => layout[s].open && layout[s].tool).map(s => toolById(layout[s].tool).title);
  $('#status-right').textContent = open.length ? 'Open: ' + open.join(', ') : 'All tool panels hidden';
}

// ── Drag bars ────────────────────────────────────────────────────────────────
function makeSplitter(side) {
  const split = $(`#split-${side}`);
  split.addEventListener('pointerdown', e => {
    e.preventDefault();
    split.setPointerCapture(e.pointerId);
    split.classList.add('dragging');
    document.body.classList.add('dragging');
    const start = side === 'bottom' ? e.clientY : e.clientX;
    const startSize = layout[side].size;
    const max = side === 'bottom' ? window.innerHeight - 120 : window.innerWidth - 240;
    const move = ev => {
      const now = side === 'bottom' ? ev.clientY : ev.clientX;
      const delta = side === 'left' ? now - start : start - now;   // right and bottom grow toward the origin
      layout[side].size = Math.max(80, Math.min(max, startSize + delta));
      $(`#panel-${side}`).style.setProperty(side === 'bottom' ? '--h' : '--w', layout[side].size + 'px');
    };
    const up = () => {
      split.removeEventListener('pointermove', move);
      split.classList.remove('dragging');
      document.body.classList.remove('dragging');
      saveLayout();
    };
    split.addEventListener('pointermove', move);
    split.addEventListener('pointerup', up, { once: true });
    split.addEventListener('pointercancel', up, { once: true });
  });
  // Double-click: back to the default size
  split.addEventListener('dblclick', () => { layout[side].size = DEFAULT_LAYOUT[side].size; render(); saveLayout(); });
}

// ── Menus and keys ───────────────────────────────────────────────────────────
function buildMenus() {
  const menus = $('#menus');
  menus.textContent = '';
  const items = {
    View: [
      ...config.tools.map(t => ({ label: t.title, key: t.key, run: () => toggleTool(t.id) })),
      null,
      ...SIDES.map(side => ({ label: `Toggle ${side} panel`, run: () => setSideOpen(side, !layout[side].open) })),
      { label: 'Hide all panels', key: 'Ctrl+Shift+F12', run: hideAll },
      { label: 'Reset layout', run: () => { layout = structuredClone(DEFAULT_LAYOUT); render(); saveLayout(); } },
    ],
    Help: [
      { label: 'Workbench help', run: () => { if (toolById('help')) { layout.right.open = true; layout.right.tool = 'help'; render(); saveLayout(); } } },
    ],
  };
  for (const [name, list] of Object.entries(items)) {
    const menu = el('div', { className: 'menu' });
    const btn = el('button', { textContent: name });
    const ul = el('div', { className: 'menu-list' });
    for (const it of list) {
      if (!it) { ul.append(el('hr', { style: 'border:0;border-top:1px solid var(--border);margin:4px 0' })); continue; }
      const b = el('button', {}, el('span', { textContent: it.label }), el('span', { className: 'key', textContent: it.key || '' }));
      b.addEventListener('click', () => { closeMenus(); it.run(); });
      ul.append(b);
    }
    btn.addEventListener('click', e => { e.stopPropagation(); const was = menu.classList.contains('open'); closeMenus(); menu.classList.toggle('open', !was); });
    menu.append(btn, ul);
    menus.append(menu);
  }
}
const closeMenus = () => document.querySelectorAll('.menu.open').forEach(m => m.classList.remove('open'));
document.addEventListener('click', closeMenus);
window.addEventListener('blur', closeMenus);     // a click into an iframe

let hiddenBefore = null;
function hideAll() {
  // Like IntelliJ's Ctrl+Shift+F12: a second press brings them back
  if (hiddenBefore) { for (const s of SIDES) layout[s].open = hiddenBefore[s]; hiddenBefore = null; }
  else { hiddenBefore = Object.fromEntries(SIDES.map(s => [s, layout[s].open])); for (const s of SIDES) layout[s].open = false; }
  render(); saveLayout();
}

const keyName = e => [e.ctrlKey && 'Ctrl', e.altKey && 'Alt', e.shiftKey && 'Shift', e.metaKey && 'Meta',
                      e.key.length === 1 ? e.key.toUpperCase() : e.key].filter(Boolean).join('+');
document.addEventListener('keydown', e => {
  const k = keyName(e);
  if (k === 'Ctrl+Shift+F12') { e.preventDefault(); return hideAll(); }
  const tool = config.tools.find(t => t.key && t.key.toLowerCase() === k.toLowerCase());
  if (tool) { e.preventDefault(); toggleTool(tool.id); }
});

// ── Start ────────────────────────────────────────────────────────────────────
function validConfig(c) {
  return c && Array.isArray(c.tools) && Array.isArray(c.main)
    && c.tools.every(t => t && t.id && t.src && SIDES.includes(t.side))
    && c.main.every(m => m && m.id && m.src);
}

(async () => {
  for (const side of SIDES) makeSplitter(side);
  for (const side of SIDES) $(`#panel-${side} .hide`).addEventListener('click', () => setSideOpen(side, false));

  const prefs = await loadPrefs();
  saveWhere = prefs.where;
  if (prefs.config) {
    if (validConfig(prefs.config)) config = prefs.config;
    else console.warn('workbench: ignoring invalid "workbench.config" in prefs.json');
  }
  if (prefs.layout && typeof prefs.layout === 'object') {
    for (const side of SIDES) layout[side] = { ...DEFAULT_LAYOUT[side], ...(prefs.layout[side] || {}) };
    layout.main = prefs.layout.main ?? null;
  }
  $('#status-left').textContent = `Layout saved in ${prefs.where === 'prefs.json' ? '~/.config/dolphin-lite-web/prefs.json' : "this browser's localStorage (native host not reachable)"}`;
  buildStripes();
  buildMenus();
  render();
})();
