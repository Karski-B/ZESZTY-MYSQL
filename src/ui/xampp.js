// Panel sterowania XAMPP v3.3.0 (wygląd i komunikaty jak w XAMPP 8.2.12 dla Windows).

import { h, clear, timeHMS, appIcon } from './dom.js';
import { state, saveServices, emit, on } from './store.js';

const MODULES = [
  { key: 'apache', name: 'Apache', log: 'Apache', ports: '80, 443', admin: true },
  { key: 'mysql', name: 'MySQL', log: 'mysql', ports: '3306', admin: true },
  { key: 'filezilla', name: 'FileZilla', log: 'filezilla', ports: '21, 14147' },
  { key: 'mercury', name: 'Mercury', log: 'mercury', ports: '25, 79, 105, 106, 110, 143, 2224' },
  { key: 'tomcat', name: 'Tomcat', log: 'Tomcat', ports: '8005, 8080, 8009' },
];

const logLines = []; // { time, mod, text, cls }
const mysqlLog = [];
const apacheLog = [];
let listeners = new Set();
const extra = { filezilla: false, mercury: false, tomcat: false };
const extraPid = {};
let busy = {};

function addLog(mod, text, cls = '') {
  logLines.push({ time: timeHMS(), mod, text, cls });
  if (logLines.length > 400) logLines.shift();
  for (const fn of listeners) fn();
}

function rndPid() { return 1000 + Math.floor(Math.random() * 18000); }
function stamp() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

export function isRunning(key) {
  if (key === 'apache') return state.services.apache;
  if (key === 'mysql') return state.services.mysql;
  return !!extra[key];
}

export function startService(key, { quiet = false } = {}) {
  return new Promise((resolve) => {
    const m = MODULES.find((x) => x.key === key);
    if (isRunning(key) || busy[key]) { resolve(); return; }
    busy[key] = true;
    if (!quiet) addLog(m.log, `Attempting to start ${m.name === 'mysql' ? 'MySQL' : m.name} app...`);
    for (const fn of listeners) fn();
    setTimeout(() => {
      busy[key] = false;
      if (key === 'apache') {
        state.services.apache = true;
        state.services.apachePids = [rndPid(), rndPid()];
        apacheLog.push(`[${new Date().toUTCString()}] [mpm_winnt:notice] [pid ${state.services.apachePids[0]}:tid 356] AH00455: Apache/2.4.58 (Win64) OpenSSL/3.1.3 PHP/8.2.12 configured -- resuming normal operations`);
        saveServices();
      } else if (key === 'mysql') {
        state.services.mysql = true;
        state.services.mysqlPid = rndPid();
        const t = stamp();
        mysqlLog.push(`${t} 0 [Note] Starting MariaDB 10.4.32-MariaDB source revision c4143f909528e3fab0677a28631d10389354c491 as process ${state.services.mysqlPid}`,
          `${t} 0 [Note] InnoDB: Mutexes and rw_locks use Windows interlocked functions`, `${t} 0 [Note] InnoDB: Uses event mutexes`,
          `${t} 0 [Note] InnoDB: Compressed tables use zlib 1.3`, `${t} 0 [Note] InnoDB: Number of pools: 1`, `${t} 0 [Note] InnoDB: Using SSE2 crc32 instructions`,
          `${t} 0 [Note] InnoDB: Initializing buffer pool, total size = 16M, instances = 1, chunk size = 16M`, `${t} 0 [Note] InnoDB: Completed initialization of buffer pool`,
          `${t} 0 [Note] InnoDB: 128 out of 128 rollback segments are active.`, `${t} 0 [Note] InnoDB: 10.4.32 started; log sequence number 302155; transaction id 420`,
          `${t} 0 [Note] Plugin 'FEEDBACK' is disabled.`, `${t} 0 [Note] Server socket created on IP: '::'.`,
          `${t} 0 [Note] C:\\xampp\\mysql\\bin\\mysqld.exe: ready for connections.`, `Version: '10.4.32-MariaDB'  socket: ''  port: 3306  mariadb.org binary distribution`);
        saveServices();
      } else {
        extra[key] = true;
        extraPid[key] = rndPid();
      }
      addLog(m.log, 'Status change detected: running');
      if (!['apache', 'mysql'].includes(key)) addLog(m.log, '(symulator: ten moduł nie jest potrzebny na egzaminie INF.03 – działa tylko „na niby”)', 'note');
      emit('services');
      resolve();
    }, quiet ? 50 : 700 + Math.random() * 500);
  });
}

export function stopService(key) {
  return new Promise((resolve) => {
    const m = MODULES.find((x) => x.key === key);
    if (!isRunning(key) || busy[key]) { resolve(); return; }
    busy[key] = true;
    if (key === 'apache') for (const pid of state.services.apachePids) addLog(m.log, `Attempting to stop Apache (PID: ${pid})`);
    else if (key === 'mysql') addLog(m.log, 'Attempting to stop MySQL app...');
    else addLog(m.log, `Attempting to stop ${m.name} app...`);
    for (const fn of listeners) fn();
    setTimeout(() => {
      busy[key] = false;
      if (key === 'apache') { state.services.apache = false; state.services.apachePids = []; saveServices(); }
      else if (key === 'mysql') {
        state.services.mysql = false;
        state.services.mysqlPid = null;
        // zatrzymanie serwera zrywa wszystkie połączenia klientów
        for (const s of [...state.server.sessions]) s.close();
        const t = stamp();
        mysqlLog.push(`${t} 0 [Note] C:\\xampp\\mysql\\bin\\mysqld.exe (initiated by: unknown): Normal shutdown`, `${t} 0 [Note] InnoDB: Shutdown completed; log sequence number 302164; transaction id 421`, `${t} 0 [Note] C:\\xampp\\mysql\\bin\\mysqld.exe: Shutdown complete`);
        saveServices();
      } else { extra[key] = false; }
      addLog(m.log, 'Status change detected: stopped');
      emit('services');
      resolve();
    }, 500 + Math.random() * 400);
  });
}

function initLog() {
  if (logLines.length) return;
  const L = (t) => addLog('main', t);
  L('Initializing Control Panel');
  L('Windows Version:  Windows 10 Pro  64-bit');
  L('XAMPP Version: 8.2.12');
  L('Control Panel Version: 3.3.0  [ Compiled: Apr 6th 2021 ]');
  L('You are not running with administrator rights! This will work for');
  L('most application stuff but whenever you do something with services');
  L('there will be a security dialogue or things will break! So think');
  L('about running this application with administrator rights!');
  L('XAMPP Installation Directory: "c:\\xampp\\"');
  L('Checking for prerequisites');
  L('All prerequisites found');
  L('Initializing Modules');
  if (state.services.apache) addLog('Apache', 'XAMPP Apache is already running on port 80');
  if (state.services.mysql) addLog('mysql', 'XAMPP MySQL is already running on port 3306');
  L('Starting Check-Timer');
  L('Control Panel Ready');
}

export function openXampp(app) {
  initLog();
  const rows = new Map();
  const logBox = h('div.xc-log', { tabindex: '0' });
  const renderLog = () => {
    clear(logBox);
    for (const l of logLines) {
      logBox.append(h('div.xc-ll' + (l.cls ? '.' + l.cls : ''), h('span.xc-t', l.time), '  ', h('span.xc-m', `[${l.mod}]`), ' \u00a0', h('span.xc-x', l.text)));
    }
    logBox.scrollTop = logBox.scrollHeight;
  };

  const menu = (anchor, items) => {
    document.querySelectorAll('.xc-menu').forEach((m) => m.remove());
    const r = anchor.getBoundingClientRect();
    const m = h('div.xc-menu', items.map((it) => h('div.xc-mi', { onclick: () => { m.remove(); it.action(); } }, it.label)));
    Object.assign(m.style, { left: r.left + 'px', top: r.bottom + 'px' });
    document.body.append(m);
    setTimeout(() => document.addEventListener('pointerdown', function off(e) { if (!m.contains(e.target)) { m.remove(); document.removeEventListener('pointerdown', off); } }), 0);
  };

  const table = h('div.xc-grid');
  table.append(h('div.xc-h', 'Service'), h('div.xc-h', 'Module'), h('div.xc-h', 'PID(s)'), h('div.xc-h', 'Port(s)'), h('div.xc-h.xc-actions-h', 'Actions'));
  for (const m of MODULES) {
    const name = h('div.xc-name', m.name);
    const pid = h('div.xc-pid');
    const port = h('div.xc-port');
    const startBtn = h('button.xbtn', { onclick: () => (isRunning(m.key) ? stopService(m.key) : startService(m.key)) }, 'Start');
    const adminBtn = h('button.xbtn', { disabled: true, onclick: () => {
      if (m.key === 'apache') app.openBrowser('http://localhost/');
      else if (m.key === 'mysql') app.openBrowser('http://localhost/phpmyadmin/');
    } }, 'Admin');
    const cfgBtn = h('button.xbtn', { onclick: (e) => {
      if (m.key === 'apache') menu(e.currentTarget, [
        { label: 'Apache (httpd.conf)', action: () => app.openNotepad('C:\\xampp\\apache\\conf\\httpd.conf', { readOnly: true, text: '# httpd.conf – plik konfiguracyjny Apache (symulacja)\nListen 80\nServerName localhost:80\nDocumentRoot "C:/xampp/htdocs"\n<Directory "C:/xampp/htdocs">\n    Options Indexes FollowSymLinks Includes ExecCGI\n    AllowOverride All\n    Require all granted\n</Directory>\n' }) },
        { label: 'PHP (php.ini)', action: () => app.openNotepad('C:\\xampp\\php\\php.ini', { readOnly: true, text: '[PHP]\n; php.ini (symulacja – fragment)\nengine=On\nshort_open_tag=Off\nmax_execution_time=120\nmemory_limit=512M\nerror_reporting=E_ALL & ~E_DEPRECATED & ~E_STRICT\ndisplay_errors=On\nupload_max_filesize=40M\npost_max_size=40M\nextension=mysqli\nextension=pdo_mysql\n' }) },
        { label: 'phpMyAdmin (config.inc.php)', action: () => app.openNotepad('C:\\xampp\\phpMyAdmin\\config.inc.php', { readOnly: true }) },
        { label: '<Browse> [Apache]', action: () => app.openExplorer('C:\\xampp\\apache') },
        { label: '<Browse> [PHP]', action: () => app.openExplorer('C:\\xampp\\php') },
        { label: '<Browse> [phpMyAdmin]', action: () => app.openExplorer('C:\\xampp\\phpMyAdmin') },
      ]);
      else if (m.key === 'mysql') menu(e.currentTarget, [
        { label: 'my.ini', action: () => app.openNotepad('C:\\xampp\\mysql\\bin\\my.ini', { readOnly: true }) },
        { label: '<Browse> [MySQL]', action: () => app.openExplorer('C:\\xampp\\mysql') },
      ]);
      else app.wm.alert('Ten moduł nie jest używany na egzaminie INF.03, więc jego konfiguracja nie jest symulowana.', { title: 'XAMPP Control Panel' });
    } }, 'Config');
    const logsBtn = h('button.xbtn', { onclick: (e) => {
      if (m.key === 'apache') menu(e.currentTarget, [
        { label: 'Apache (access.log)', action: () => app.openNotepad('C:\\xampp\\apache\\logs\\access.log', { readOnly: true, text: (app.accessLog || []).join('\n') + '\n' }) },
        { label: 'Apache (error.log)', action: () => app.openNotepad('C:\\xampp\\apache\\logs\\error.log', { readOnly: true, text: apacheLog.join('\n') + '\n' }) },
        { label: 'PHP (php_error_log)', action: () => app.openNotepad('C:\\xampp\\php\\logs\\php_error_log', { readOnly: true, text: '' }) },
      ]);
      else if (m.key === 'mysql') menu(e.currentTarget, [
        { label: 'mysql_error.log', action: () => app.openNotepad('C:\\xampp\\mysql\\data\\mysql_error.log', { readOnly: true, text: mysqlLog.join('\n') + '\n' }) },
      ]);
      else app.wm.alert('Brak logów dla tego modułu.', { title: 'XAMPP Control Panel' });
    } }, 'Logs');
    const svc = h('div.xc-svc', h('span.xc-x-ico', { title: 'Usługa nie jest zainstalowana' }, '✖'));
    table.append(svc, name, pid, port, h('div.xc-actions', startBtn, adminBtn, cfgBtn, logsBtn));
    rows.set(m.key, { m, name, pid, port, startBtn, adminBtn });
  }

  const renderRows = () => {
    for (const { m, name, pid, port, startBtn, adminBtn } of rows.values()) {
      const run = isRunning(m.key);
      name.classList.toggle('running', run);
      name.classList.toggle('busy', !!busy[m.key]);
      let pids = '';
      if (run) pids = m.key === 'apache' ? state.services.apachePids.join('\n') : m.key === 'mysql' ? String(state.services.mysqlPid) : String(extraPid[m.key] || '');
      pid.textContent = pids;
      port.textContent = run ? m.ports : '';
      startBtn.textContent = run ? 'Stop' : 'Start';
      startBtn.disabled = !!busy[m.key];
      adminBtn.disabled = !(run && m.admin);
    }
  };

  const side = h('div.xc-side',
    h('button.xbtn.xside', { onclick: () => app.wm.alert('Konfiguracja panelu (autostart modułów, edytor, przeglądarka) nie jest symulowana. Moduły uruchamiasz przyciskami Start.', { title: 'Configuration of Control Panel' }) }, h('span.xs-ic.cfg'), 'Config'),
    h('button.xbtn.xside', { onclick: () => netstat(app) }, h('span.xs-ic.net'), 'Netstat'),
    h('button.xbtn.xside', { onclick: () => app.openConsole({ mode: 'xampp' }) }, h('span.xs-ic.sh'), 'Shell'),
    h('button.xbtn.xside', { onclick: () => app.openExplorer('C:\\xampp') }, h('span.xs-ic.exp'), 'Explorer'),
    h('button.xbtn.xside', { onclick: () => app.wm.alert('Usługi systemu Windows (services.msc) nie są symulowane. Na egzaminie wystarczy uruchomić Apache i MySQL przyciskami Start.', { title: 'Services' }) }, h('span.xs-ic.svc'), 'Services'),
    h('button.xbtn.xside', { onclick: () => app.wm.alert(h('div', h('p', 'Jak zacząć:'), h('ol', h('li', 'Kliknij Start przy Apache i przy MySQL (nazwa modułu podświetli się na zielono).'), h('li', 'Kliknij Admin przy MySQL – otworzy się phpMyAdmin w przeglądarce.'), h('li', 'Konsola: przycisk Shell, potem polecenie: mysql -u root')), h('p.muted', 'To nieoficjalny symulator do nauki – nie jest produktem Apache Friends.')), { title: 'Help' }) }, h('span.xs-ic.help'), 'Help'),
    h('button.xbtn.xside', { onclick: () => win.close() }, h('span.xs-ic.quit'), 'Quit'));

  const content = h('div.xc',
    h('div.xc-top',
      h('div.xc-logo', appIcon('xampp', 40)),
      h('div.xc-titlebox', h('div.xc-title', 'XAMPP Control Panel v3.3.0'), h('div.xc-modules-label', 'Modules')),
    ),
    h('div.xc-mid', table, side),
    logBox);

  const win = app.wm.open({ id: 'xampp', title: 'XAMPP Control Panel v3.3.0   [ Compiled: Apr 6th 2021 ]', taskTitle: 'XAMPP Control Panel', icon: 'xampp', width: 700, height: 500, minWidth: 560, minHeight: 380, content, className: 'win-classic', onClose: () => { listeners.delete(update); off(); } });
  const update = () => { renderRows(); renderLog(); };
  listeners.add(update);
  const off = on('services', update);
  update();
  return win;
}

function netstat(app) {
  const rows = [];
  const add = (proto, addr, pid, name) => rows.push([proto, addr, '0.0.0.0:0', 'LISTENING', pid, name]);
  add('TCP', '0.0.0.0:135', 1012, 'svchost.exe');
  add('TCP', '0.0.0.0:445', 4, 'System');
  if (state.services.apache) { add('TCP', '0.0.0.0:80', state.services.apachePids[1], 'httpd.exe'); add('TCP', '0.0.0.0:443', state.services.apachePids[1], 'httpd.exe'); }
  if (state.services.mysql) add('TCP', '0.0.0.0:3306', state.services.mysqlPid, 'mysqld.exe');
  const tbl = h('table.xc-net', h('thead', h('tr', ['Proto', 'Local Address', 'Remote Address', 'State', 'PID', 'Process'].map((c) => h('th', c)))),
    h('tbody', rows.map((r) => h('tr', r.map((c) => h('td', String(c)))))));
  app.wm.open({ title: 'Netstat - TCP Listening sockets', icon: 'xampp', width: 600, height: 300, content: h('div.xc-netwrap', tbl, h('p.muted', 'Porty 80/443 zajmuje Apache (strony WWW, phpMyAdmin), port 3306 – serwer MySQL/MariaDB.')), className: 'win-classic' });
}
