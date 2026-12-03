'use strict';
// api.js — dolphin-lite-web's file operations. Each export is an operation
// the page calls with chromeApp.call(op, args); errors are thrown and reach
// the page as rejected promises. (These were the /api/* routes of the former
// Express server.js.)

const fs   = require('fs');
const path = require('path');
const os   = require('os');

const SETTINGS_FILE = '.dolphin-lite-web.json';
const PREFS_FILE = path.join(process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config'), 'dolphin-lite-web', 'prefs.json');

// ─── Helpers ────────────────────────────────────────────────────────────────

const EXT_MIME = {
  // images
  '.jpg':'image/jpeg','.jpeg':'image/jpeg','.png':'image/png','.gif':'image/gif',
  '.webp':'image/webp','.svg':'image/svg+xml','.bmp':'image/bmp','.ico':'image/x-icon',
  '.tiff':'image/tiff','.avif':'image/avif','.heic':'image/heic',
  // video
  '.mp4':'video/mp4','.mkv':'video/x-matroska','.avi':'video/x-msvideo',
  '.mov':'video/quicktime','.wmv':'video/x-ms-wmv','.flv':'video/x-flv',
  '.webm':'video/webm','.m4v':'video/x-m4v',
  // audio
  '.mp3':'audio/mpeg','.wav':'audio/wav','.ogg':'audio/ogg','.flac':'audio/flac',
  '.aac':'audio/aac','.m4a':'audio/x-m4a','.wma':'audio/x-ms-wma','.opus':'audio/opus',
  // documents
  '.pdf':'application/pdf','.doc':'application/msword',
  '.docx':'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.xls':'application/vnd.ms-excel',
  '.xlsx':'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.ppt':'application/vnd.ms-powerpoint',
  '.pptx':'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  '.odt':'application/vnd.oasis.opendocument.text',
  '.ods':'application/vnd.oasis.opendocument.spreadsheet',
  // archives
  '.zip':'application/zip','.tar':'application/x-tar','.gz':'application/gzip',
  '.bz2':'application/x-bzip2','.xz':'application/x-xz','.7z':'application/x-7z-compressed',
  '.rar':'application/vnd.rar','.zst':'application/zstd','.deb':'application/x-deb',
  '.rpm':'application/x-rpm',
  // text / code
  '.txt':'text/plain','.md':'text/markdown','.rst':'text/x-rst','.csv':'text/csv',
  '.html':'text/html','.htm':'text/html','.css':'text/css',
  '.js':'text/javascript','.mjs':'text/javascript','.cjs':'text/javascript',
  '.ts':'text/typescript','.tsx':'text/typescript','.jsx':'text/javascript',
  '.json':'application/json','.yaml':'text/yaml','.yml':'text/yaml',
  '.toml':'text/toml','.ini':'text/x-ini','.cfg':'text/x-ini','.conf':'text/plain',
  '.xml':'application/xml','.svg':'image/svg+xml',
  '.py':'text/x-python','.rb':'text/x-ruby','.php':'text/x-php',
  '.sh':'application/x-sh','.bash':'application/x-sh','.zsh':'application/x-sh',
  '.fish':'application/x-sh','.bat':'application/x-msdos-program',
  '.ps1':'application/x-powershell',
  '.c':'text/x-csrc','.h':'text/x-chdr','.cpp':'text/x-c++src',
  '.hpp':'text/x-c++hdr','.cc':'text/x-c++src',
  '.java':'text/x-java','.kt':'text/x-kotlin','.kts':'text/x-kotlin',
  '.go':'text/x-go','.rs':'text/x-rustsrc','.dart':'text/x-dart',
  '.lua':'text/x-lua','.r':'text/x-r','.swift':'text/x-swift',
  '.vb':'text/x-vb','.cs':'text/x-csharp','.fs':'text/x-fsharp',
  '.hs':'text/x-haskell','.ml':'text/x-ocaml','.elm':'text/x-elm',
  '.vue':'text/x-vue','.svelte':'text/x-svelte',
  '.sql':'application/sql','.db':'application/x-sqlite3','.sqlite':'application/x-sqlite3',
  // executables / system
  '.bin':'application/octet-stream','.exe':'application/x-msdownload',
  '.dll':'application/x-msdownload','.so':'application/x-sharedlib',
  '.AppImage':'application/x-executable','.run':'application/x-executable',
  // fonts
  '.ttf':'font/ttf','.otf':'font/otf','.woff':'font/woff','.woff2':'font/woff2',
  // misc
  '.iso':'application/x-iso9660-image','.img':'application/octet-stream',
  '.log':'text/plain','.lock':'text/plain','.env':'text/plain',
  '.gitignore':'text/plain','.dockerfile':'text/plain',
};

function getMime(filename) {
  const ext = path.extname(filename).toLowerCase();
  return EXT_MIME[ext] || 'application/octet-stream';
}

function humanSize(bytes) {
  if (bytes === 0) return '0 B';
  const k = 1024, sizes = ['B','KiB','MiB','GiB','TiB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return (bytes / Math.pow(k, i)).toFixed(i === 0 ? 0 : 1) + ' ' + sizes[i];
}

function statSafe(p) {
  try { return fs.statSync(p); } catch { return null; }
}

function lstatSafe(p) {
  try { return fs.lstatSync(p); } catch { return null; }
}

function entryInfo(dirPath, entry) {
  const fullPath = path.join(dirPath, entry.name);
  const lstat = lstatSafe(fullPath);
  const stat  = entry.isSymbolicLink() ? statSafe(fullPath) : lstat;
  const size  = stat ? stat.size : 0;
  const mtime = stat ? stat.mtime : new Date(0);
  const mode  = lstat ? lstat.mode.toString(8).slice(-4) : '----';
  return {
    name:      entry.name,
    path:      fullPath,
    isDir:     entry.isDirectory() || (entry.isSymbolicLink() && stat && stat.isDirectory()),
    isSymlink: entry.isSymbolicLink(),
    size,
    sizeHuman: humanSize(size),
    modified:  mtime.toISOString(),
    mimeType:  entry.isDirectory() ? 'inode/directory' : getMime(entry.name),
    mode,
  };
}

// Resolve a ?dir= value: absolute paths as given, '~/...' against the home
// directory, anything else against startDir.
function resolveDir(startDir, dir) {
  if (dir === '~' || dir.startsWith('~/')) dir = path.join(os.homedir(), dir.slice(1));
  return path.resolve(startDir, dir);
}

// ─── Glob → RegExp converter ──────────────────────────────────────────────────
function globToRegex(pattern, caseSensitive) {
  const flags = caseSensitive ? '' : 'i';
  const hasWildcard = /[*?\[]/.test(pattern);

  if (!hasWildcard) {
    // No wildcards: substring match (same feel as before)
    const esc = pattern.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp(esc, flags);
  }

  // Wildcards present: convert to anchored whole-name regex
  let re = '^';
  for (let i = 0; i < pattern.length; i++) {
    const ch = pattern[i];
    if      (ch === '*') { re += '.*'; }
    else if (ch === '?') { re += '.';  }
    else if (ch === '[') {
      let cls = '[';
      i++;
      if (i < pattern.length && (pattern[i] === '!' || pattern[i] === '^')) {
        cls += '^'; i++;
      }
      while (i < pattern.length && pattern[i] !== ']') {
        const c = pattern[i];
        cls += (c === '\\') ? '\\\\' : c;
        i++;
      }
      cls += ']';
      re  += cls;
    } else {
      re += ch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    }
  }
  re += '$';

  try   { return new RegExp(re, flags); }
  catch { return null; }
}

// ─── Operations ──────────────────────────────────────────────────────────────
// makeApi(startDir) → { op: (args, win) => result }

function makeApi(startDir) {
  const watchers = new Map();   // win → fs.FSWatcher

  function stopWatching(win) {
    const w = watchers.get(win);
    if (w) { try { w.close(); } catch {} watchers.delete(win); }
  }

  return {
    home({ dir } = {}) {
      const out = { home: startDir, user: os.userInfo().username };
      if (typeof dir === 'string' && dir !== '') out.dir = resolveDir(startDir, dir);
      return out;
    },

    ls({ path: dirPath, showHidden, sort: sortBy = 'name', dir: sortDir = 'asc' }) {
      dirPath = dirPath || os.homedir();
      const raw = fs.readdirSync(dirPath, { withFileTypes: true });
      let entries = raw
        .filter(e => showHidden || !e.name.startsWith('.'))
        .map(e => { try { return entryInfo(dirPath, e); } catch { return null; } })
        .filter(Boolean);

      entries.sort((a, b) => {
        // Dirs always first
        if (a.isDir !== b.isDir) return a.isDir ? -1 : 1;
        let cmp = 0;
        switch (sortBy) {
          case 'size':     cmp = a.size - b.size; break;
          case 'type':     cmp = a.mimeType.localeCompare(b.mimeType); break;
          case 'modified': cmp = new Date(a.modified) - new Date(b.modified); break;
          default:         cmp = a.name.localeCompare(b.name, undefined, {numeric:true,sensitivity:'base'}); break;
        }
        return sortDir === 'desc' ? -cmp : cmp;
      });

      const totalSize = entries.reduce((s, e) => s + e.size, 0);
      const dirCount  = entries.filter(e => e.isDir).length;
      const fileCount = entries.length - dirCount;
      return { path: dirPath, entries, totalSize, dirCount, fileCount };
    },

    places() {
      const home = os.homedir();
      const raw = [
        { label: 'Places', type: 'header' },
        { name: 'Home',      path: home,                             icon: 'home'      },
        { name: 'Desktop',   path: path.join(home, 'Desktop'),       icon: 'desktop'   },
        { name: 'Documents', path: path.join(home, 'Documents'),     icon: 'documents' },
        { name: 'Downloads', path: path.join(home, 'Downloads'),     icon: 'downloads' },
        { name: 'Music',     path: path.join(home, 'Music'),         icon: 'audio'     },
        { name: 'Pictures',  path: path.join(home, 'Pictures'),      icon: 'images'    },
        { name: 'Videos',    path: path.join(home, 'Videos'),        icon: 'video'     },
        { label: 'System', type: 'header' },
        { name: 'Root',      path: '/',                              icon: 'root'      },
        { name: 'tmp',       path: '/tmp',                           icon: 'folder'    },
        { name: 'Trash',     path: path.join(home,'.local/share/Trash/files'), icon: 'trash' },
      ];
    
      // Detect mount points on Linux
      const mounts = [];
      try {
        const mntEntries = fs.readdirSync('/media', { withFileTypes: true });
        for (const e of mntEntries) {
          if (e.isDirectory()) {
            const sub = fs.readdirSync(path.join('/media', e.name), { withFileTypes: true });
            for (const s of sub) {
              mounts.push({ name: s.name, path: path.join('/media', e.name, s.name), icon: 'drive' });
            }
          }
        }
      } catch {}
      try {
        const run = fs.readdirSync('/run/media', { withFileTypes: true });
        for (const e of run) {
          if (e.isDirectory()) {
            const sub = fs.readdirSync(path.join('/run/media', e.name), { withFileTypes: true });
            for (const s of sub) {
              mounts.push({ name: s.name, path: path.join('/run/media', e.name, s.name), icon: 'drive' });
            }
          }
        }
      } catch {}
    
      const places = [...raw];
      if (mounts.length) {
        places.push({ label: 'Devices', type: 'header' });
        places.push(...mounts);
      }
    
      return { places };
    },

    stat({ path: p }) {
      if (!p) throw new Error('path required');
      const lstat = fs.lstatSync(p);
      const stat  = lstat.isSymbolicLink() ? fs.statSync(p) : lstat;
      let target = null;
      if (lstat.isSymbolicLink()) { try { target = fs.readlinkSync(p); } catch {} }
      return {
        path: p,
        name: path.basename(p),
        isDir: stat.isDirectory(),
        isSymlink: lstat.isSymbolicLink(),
        symlinkTarget: target,
        size: stat.size,
        sizeHuman: humanSize(stat.size),
        modified: stat.mtime.toISOString(),
        created:  stat.birthtime.toISOString(),
        accessed: stat.atime.toISOString(),
        mode: lstat.mode.toString(8).slice(-4),
        mimeType: stat.isDirectory() ? 'inode/directory' : getMime(path.basename(p)),
        uid: stat.uid,
        gid: stat.gid,
      };
    },

    mkdir({ path: p }) { fs.mkdirSync(p, { recursive: false }); return { success: true }; },

    rename({ oldPath, newPath }) { fs.renameSync(oldPath, newPath); return { success: true }; },

    delete({ paths }) {
      for (const p of (paths || [])) fs.rmSync(p, { recursive: true, force: true });
      return { success: true };
    },

    copy({ src, dest }) {
      const s = fs.statSync(src);
      if (s.isDirectory()) fs.cpSync(src, dest, { recursive: true });
      else fs.copyFileSync(src, dest);
      return { success: true };
    },

    search({ path: searchPath, query, regex, caseSensitive, showHidden }) {
      if (!query) return { results: [] };
      const useRegex   = regex === true;
      const caseSens   = caseSensitive === true;
      const inclHidden = showHidden !== false;   // default true during search
      const results    = [];
      const MAX        = 300;

      let matcher;
      if (useRegex) {
        let re;
        try { re = new RegExp(query, caseSens ? '' : 'i'); }
        catch (e) { throw new Error(`Invalid regex: ${e.message}`); }
        matcher = name => re.test(name);
      } else {
        const re = globToRegex(query, caseSens);
        if (!re) throw new Error('Invalid glob pattern');
        matcher = name => re.test(name);
      }

      const dir = searchPath || os.homedir();
      let entries = [];
      try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch {}
      for (const e of entries) {
        if (results.length >= MAX) break;
        if (!inclHidden && e.name.startsWith('.')) continue;
        if (!matcher(e.name)) continue;            // this directory only, no recursion
        const full = path.join(dir, e.name);
        const st = statSafe(full);
        results.push({
          name: e.name, path: full,
          isDir: e.isDirectory(),
          size: st ? st.size : 0,
          sizeHuman: humanSize(st ? st.size : 0),
          modified: st ? st.mtime.toISOString() : new Date(0).toISOString(),
          mimeType: e.isDirectory() ? 'inode/directory' : getMime(e.name),
        });
      }
      return { results, truncated: results.length >= MAX };
    },

    // Watch one directory per window; changes arrive in the page as
    // 'fs-change' events. A new watch replaces the window's previous one.
    watch({ path: dir }, win) {
      if (!dir) throw new Error('path required');
      stopWatching(win);
      const w = fs.watch(dir, { persistent: false }, (event, filename) => {
        if (filename === SETTINGS_FILE) return;   // ignore our own settings writes
        win.send('fs-change', { path: dir, event, filename });
      });
      w.on('error', () => stopWatching(win));
      watchers.set(win, w);
      if (!win._dlwWatchCleanup) {
        win._dlwWatchCleanup = true;
        win.on('closed', () => stopWatching(win));
      }
      return { watching: dir };
    },

    settingsGet({ path: dir }) {
      if (!dir) throw new Error('path required');
      try { return { settings: JSON.parse(fs.readFileSync(path.join(dir, SETTINGS_FILE), 'utf8')), exists: true }; }
      catch { return { settings: null, exists: false }; }
    },

    // Per-user preferences (not per directory), e.g. { theme: 'auto'|'light'|'dark' },
    // in $XDG_CONFIG_HOME/dolphin-lite-web/prefs.json
    prefsGet() {
      try { return JSON.parse(fs.readFileSync(PREFS_FILE, 'utf8')); } catch { return {}; }
    },

    prefsSet({ prefs } = {}) {
      if (!prefs || typeof prefs !== 'object') throw new Error('prefs required');
      let existing = {};
      try { existing = JSON.parse(fs.readFileSync(PREFS_FILE, 'utf8')); } catch {}
      fs.mkdirSync(path.dirname(PREFS_FILE), { recursive: true });
      fs.writeFileSync(PREFS_FILE, JSON.stringify({ ...existing, ...prefs }, null, 2), 'utf8');
      return { success: true };
    },

    settingsPost({ path: dir, settings }) {
      if (!dir) throw new Error('path required');
      const file = path.join(dir, SETTINGS_FILE);
      let existing = {};
      try { existing = JSON.parse(fs.readFileSync(file, 'utf8')); } catch {}
      fs.writeFileSync(file, JSON.stringify({ ...existing, ...settings }, null, 2), 'utf8');
      return { success: true };
    },
  };
}

module.exports = { makeApi, resolveDir, SETTINGS_FILE };
