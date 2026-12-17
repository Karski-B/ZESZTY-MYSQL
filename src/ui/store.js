// Stan symulatora: serwer MariaDB, usługi XAMPP, wirtualny dysk C:\ i zapis w localStorage.

import { Server } from '../engine/server.js';
import { debounce } from './dom.js';

const KEY = 'zeszty-mysql.v1.';
export const USER_NAME = 'uczen';
export const PC_NAME = 'PC-INF03';
export const HOME = `C:\\Users\\${USER_NAME}`;
export const DESKTOP = `${HOME}\\Desktop`;
export const DOWNLOADS = `${HOME}\\Downloads`;

// ---------------------------------------------------------------- zdarzenia
const listeners = new Map();
export function on(evt, fn) {
  if (!listeners.has(evt)) listeners.set(evt, new Set());
  listeners.get(evt).add(fn);
  return () => listeners.get(evt).delete(fn);
}
export function emit(evt, data) {
  for (const fn of [...(listeners.get(evt) || [])]) {
    try { fn(data); } catch (e) { console.error(e); }
  }
}

// ---------------------------------------------------------------- localStorage
function load(name, def) {
  try {
    const v = localStorage.getItem(KEY + name);
    return v === null ? def : JSON.parse(v);
  } catch (e) { return def; }
}
function save(name, value) {
  try { localStorage.setItem(KEY + name, JSON.stringify(value)); } catch (e) { console.warn('Nie udało się zapisać stanu', e); }
}

export const state = {
  server: null,
  services: { apache: false, mysql: false, apachePids: [], mysqlPid: null },
  firstRun: false,
  settings: { pmaRows: 25 },
};

export function initState() {
  const saved = load('server', null);
  if (saved) {
    try { state.server = Server.fromJSON(saved); } catch (e) { console.error('Uszkodzony zapis serwera – tworzę nowy', e); state.server = null; }
  }
  if (!state.server) { state.server = Server.createXampp(); state.firstRun = true; }
  const sv = load('services', null);
  if (sv) Object.assign(state.services, sv);
  Object.assign(state.settings, load('settings', {}));
  vfs.load();
  if (!vfs.exists(`${DESKTOP}\\kwerendy.txt`)) vfs.write(`${DESKTOP}\\kwerendy.txt`, '');
}

export const saveServerSoon = debounce(() => saveServerNow(), 400);
export function saveServerNow() { if (state.server) save('server', state.server.toJSON()); }
export function serverChanged() { saveServerSoon(); emit('server'); }
export function saveServices() { save('services', state.services); emit('services'); }
export function saveSettings() { save('settings', state.settings); }

export function loadKey(name, def) { return load(name, def); }
export function saveKey(name, value) { save(name, value); }

export function resetEverything() {
  const keys = [];
  for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (k && k.startsWith(KEY)) keys.push(k); }
  keys.forEach((k) => localStorage.removeItem(k));
}

export function exportEverything() {
  const o = {};
  for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (k && k.startsWith(KEY)) o[k.slice(KEY.length)] = JSON.parse(localStorage.getItem(k)); }
  saveServerNow();
  o.server = state.server.toJSON();
  o.files = vfs.serialize();
  return { format: 'zeszty-mysql-state/1', savedAt: new Date().toISOString(), data: o };
}

export function importEverything(obj) {
  if (!obj || obj.format !== 'zeszty-mysql-state/1' || !obj.data) throw new Error('To nie jest plik stanu symulatora.');
  resetEverything();
  for (const [k, v] of Object.entries(obj.data)) save(k, v);
}

// ---------------------------------------------------------------- wirtualny dysk
const STATIC_DIRS = [
  'C:\\', 'C:\\Users', HOME, DESKTOP, `${HOME}\\Documents`, DOWNLOADS,
  'C:\\xampp', 'C:\\xampp\\apache', 'C:\\xampp\\apache\\bin', 'C:\\xampp\\apache\\conf', 'C:\\xampp\\apache\\logs', 'C:\\xampp\\htdocs', 'C:\\xampp\\htdocs\\dashboard',
  'C:\\xampp\\mysql', 'C:\\xampp\\mysql\\bin', 'C:\\xampp\\mysql\\data', 'C:\\xampp\\php', 'C:\\xampp\\phpMyAdmin', 'C:\\xampp\\tmp',
  'C:\\Windows', 'C:\\Windows\\System32', 'C:\\Program Files',
];
const STATIC_FILES = {
  'C:\\xampp\\xampp-control.exe': 3370496, 'C:\\xampp\\xampp_start.exe': 118784, 'C:\\xampp\\xampp_stop.exe': 118784, 'C:\\xampp\\xampp_shell.bat': 1084,
  'C:\\xampp\\apache_start.bat': 412, 'C:\\xampp\\mysql_start.bat': 494, 'C:\\xampp\\readme_en.txt': 7955, 'C:\\xampp\\properties.ini': 391,
  'C:\\xampp\\mysql\\bin\\mysql.exe': 4241408, 'C:\\xampp\\mysql\\bin\\mysqld.exe': 18350080, 'C:\\xampp\\mysql\\bin\\mysqldump.exe': 4231680,
  'C:\\xampp\\mysql\\bin\\mysqladmin.exe': 4203520, 'C:\\xampp\\mysql\\bin\\mysqlcheck.exe': 4212224, 'C:\\xampp\\mysql\\bin\\my.ini': 5853,
  'C:\\xampp\\mysql\\bin\\mariadb.exe': 4241408, 'C:\\xampp\\mysql\\bin\\mariadb-dump.exe': 4231680,
  'C:\\xampp\\apache\\bin\\httpd.exe': 30208, 'C:\\xampp\\apache\\conf\\httpd.conf': 21865, 'C:\\xampp\\php\\php.exe': 132096, 'C:\\xampp\\php\\php.ini': 74612,
  'C:\\xampp\\htdocs\\index.php': 202, 'C:\\xampp\\htdocs\\favicon.ico': 30894, 'C:\\xampp\\htdocs\\dashboard\\index.html': 7577,
  'C:\\xampp\\phpMyAdmin\\index.php': 1129, 'C:\\xampp\\phpMyAdmin\\config.inc.php': 3175,
  'C:\\Windows\\System32\\cmd.exe': 323584, 'C:\\Windows\\System32\\notepad.exe': 201216,
};
const STATIC_CONTENT = {
  'C:\\xampp\\phpMyAdmin\\config.inc.php': `<?php
/*
 * Fragment pliku konfiguracyjnego phpMyAdmin w XAMPP (symulacja).
 */
$cfg['blowfish_secret'] = 'xampp';
$i = 0;
$i++;
$cfg['Servers'][$i]['auth_type'] = 'config';
$cfg['Servers'][$i]['user'] = 'root';
$cfg['Servers'][$i]['password'] = '';
$cfg['Servers'][$i]['extension'] = 'mysqli';
$cfg['Servers'][$i]['AllowNoPassword'] = true;
$cfg['Lang'] = '';
$cfg['Servers'][$i]['host'] = '127.0.0.1';
$cfg['Servers'][$i]['connect_type'] = 'tcp';
`,
  'C:\\xampp\\htdocs\\index.php': `<?php
	if (!empty($_SERVER['HTTPS']) && ('on' == $_SERVER['HTTPS'])) {
		$uri = 'https://';
	} else {
		$uri = 'http://';
	}
	$uri .= $_SERVER['HTTP_HOST'];
	header('Location: '.$uri.'/dashboard/');
	exit;
?>
Something is wrong with the XAMPP installation :-(
`,
  'C:\\xampp\\mysql\\bin\\my.ini': `# Fragment pliku my.ini z XAMPP (symulacja)
[client]
port=3306
socket="C:/xampp/mysql/mysql.sock"

[mysqld]
port=3306
socket="C:/xampp/mysql/mysql.sock"
basedir="C:/xampp/mysql"
tmpdir="C:/xampp/tmp"
datadir="C:/xampp/mysql/data"
key_buffer=16M
max_allowed_packet=1M
sort_buffer_size=512K
log_error="mysql_error.log"
innodb_data_home_dir="C:/xampp/mysql/data"
innodb_log_group_home_dir="C:/xampp/mysql/data"
innodb_buffer_pool_size=16M
innodb_log_file_size=5M
innodb_lock_wait_timeout=50
character-set-server=utf8mb4
collation-server=utf8mb4_general_ci
`,
  'C:\\xampp\\xampp_shell.bat': `@ECHO OFF
REM Powłoka XAMPP – ustawia zmienne środowiskowe (symulacja)
SET MYSQL_HOME=\\xampp\\mysql\\bin
SET PATH=\\xampp;\\xampp\\mysql\\bin;\\xampp\\php;%PATH%
`,
};

const lcKey = (p) => p.toLowerCase();

export const vfs = {
  files: new Map(), // klucz: ścieżka małymi literami -> { path, content, mtime }
  norm(p) {
    let s = String(p).replace(/\//g, '\\').trim();
    if (/^[a-z]:$/i.test(s)) s += '\\';
    if (/^[a-z]:/i.test(s)) s = s[0].toUpperCase() + s.slice(1);
    const parts = [];
    const drive = s.slice(0, 2);
    for (const part of s.slice(3).split('\\')) {
      if (part === '' || part === '.') continue;
      if (part === '..') { parts.pop(); continue; }
      parts.push(part);
    }
    return drive + '\\' + parts.join('\\');
  },
  resolve(cwd, p) {
    p = String(p).replace(/^"(.*)"$/, '$1');
    if (/^[a-z]:/i.test(p)) return this.norm(p.length === 2 ? p + '\\' : p);
    if (p.startsWith('\\') || p.startsWith('/')) return this.norm(cwd.slice(0, 2) + p);
    return this.norm(cwd + '\\' + p);
  },
  dirname(p) { const n = this.norm(p); const i = n.lastIndexOf('\\'); return i <= 2 ? n.slice(0, 3) : n.slice(0, i); },
  basename(p) { const n = this.norm(p); return n.slice(n.lastIndexOf('\\') + 1); },
  canonicalDir(p) {
    const n = this.norm(p);
    if (lcKey(n) === 'c:\\') return 'C:\\';
    const found = STATIC_DIRS.find((d) => lcKey(d) === lcKey(n));
    if (found) return found;
    for (const f of this.files.values()) {
      const d = this.dirname(f.path);
      if (lcKey(d) === lcKey(n)) return d;
      if (lcKey(d).startsWith(lcKey(n) + '\\')) return f.path.slice(0, n.length);
    }
    return null;
  },
  isDir(p) { return this.canonicalDir(p) !== null; },
  exists(p) { return this.files.has(lcKey(this.norm(p))) || !!STATIC_FILES[this.canonicalStatic(p)]; },
  canonicalStatic(p) { const n = lcKey(this.norm(p)); return Object.keys(STATIC_FILES).find((k) => lcKey(k) === n) || ''; },
  read(p) {
    const f = this.files.get(lcKey(this.norm(p)));
    if (f) return f.content;
    const st = this.canonicalStatic(p);
    if (st) return STATIC_CONTENT[st] !== undefined ? STATIC_CONTENT[st] : null;
    return null;
  },
  stat(p) {
    const f = this.files.get(lcKey(this.norm(p)));
    if (f) return { path: f.path, size: new TextEncoder().encode(f.content).length, mtime: f.mtime, user: true };
    const st = this.canonicalStatic(p);
    if (st) return { path: st, size: STATIC_FILES[st], mtime: Date.UTC(2023, 10, 21, 9, 30), user: false };
    return null;
  },
  write(p, content) {
    const n = this.norm(p);
    const prev = this.files.get(lcKey(n));
    this.files.set(lcKey(n), { path: prev ? prev.path : n, content: String(content), mtime: Date.now() });
    this.persist();
    emit('fs', { path: n });
  },
  remove(p) {
    const n = this.norm(p);
    if (this.files.delete(lcKey(n))) { this.persist(); emit('fs', { path: n }); return true; }
    return false;
  },
  list(dir) {
    const d = this.canonicalDir(dir);
    if (d === null) return null;
    const dl = lcKey(d === 'C:\\' ? 'C:' : d);
    const out = new Map();
    const add = (name, isDir, info) => { if (!out.has(lcKey(name))) out.set(lcKey(name), { name, isDir, ...info }); };
    for (const sd of STATIC_DIRS) {
      const l = lcKey(sd);
      if (l.startsWith(dl + '\\') && !l.slice(dl.length + 1).includes('\\') && l !== dl) add(sd.slice(dl.length + 1), true, { mtime: Date.UTC(2023, 10, 21, 9, 30) });
    }
    for (const [k, size] of Object.entries(STATIC_FILES)) {
      const l = lcKey(k);
      if (l.startsWith(dl + '\\') && !l.slice(dl.length + 1).includes('\\')) add(k.slice(dl.length + 1), false, { size, mtime: Date.UTC(2023, 10, 21, 9, 30) });
    }
    for (const f of this.files.values()) {
      const l = lcKey(f.path);
      if (!l.startsWith(dl + '\\')) continue;
      const rest = f.path.slice(dl.length + 1);
      if (rest.includes('\\')) add(rest.slice(0, rest.indexOf('\\')), true, { mtime: f.mtime });
      else add(rest, false, { size: new TextEncoder().encode(f.content).length, mtime: f.mtime });
    }
    return [...out.values()].sort((a, b) => (a.isDir === b.isDir ? a.name.localeCompare(b.name, 'pl') : a.isDir ? -1 : 1));
  },
  serialize() { return [...this.files.values()]; },
  load() {
    this.files.clear();
    for (const f of load('files', [])) if (f && f.path) this.files.set(lcKey(f.path), f);
  },
  persist: debounce(() => save('files', vfs.serialize()), 200),
};

// ---------------------------------------------------------------- usługi XAMPP
export function mysqlRunning() { return !!state.services.mysql; }
export function apacheRunning() { return !!state.services.apache; }
