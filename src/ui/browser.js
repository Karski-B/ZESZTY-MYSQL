// Przeglądarka WWW: pasek adresu, historia, localhost (Apache z XAMPP), phpMyAdmin, strony błędów i pobieranie plików.

import { h, clear, icon, appIcon, downloadText, pad2 } from './dom.js';
import { state, vfs, on, apacheRunning, mysqlRunning, DOWNLOADS, PC_NAME } from './store.js';
import { Pma, highlightSql } from './pma/core.js';
import { registerPages } from './pma/routes.js';

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', PC_NAME.toLowerCase()]);
const HTDOCS = 'C:\\xampp\\htdocs';
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function normalizeUrl(input) {
  let s = String(input || '').trim();
  if (!s) return 'http://localhost/';
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(s)) {
    // „xampp”, „phpmyadmin” wpisane bez adresu → wyszukiwanie (offline)
    if (!/[./:]/.test(s) && !/^localhost$/i.test(s)) return 'search:' + s;
    s = 'http://' + s;
  }
  try { return new URL(s).href; } catch { return 'search:' + input; }
}

export class Browser {
  constructor(app) {
    this.app = app;
    this.history = [];
    this.index = -1;
    this.pma = new Pma(this, app);
    registerPages(this.pma);
    this.win = null;
    this.downloads = [];
    this.build();
    // odświeżenie panelu phpMyAdmin po zmianach z innych okien (konsola) – bez przeładowania strony
    on('server', () => { if (this.isPma()) this.pma.refreshNav(); });
  }

  build() {
    this.tabIcon = h('span.br-tab-ic');
    this.tabTitle = h('span.br-tab-t', 'Nowa karta');
    this.backBtn = h('button.br-nb', { title: 'Wstecz', 'aria-label': 'Wstecz', onclick: () => this.back() }, '←');
    this.fwdBtn = h('button.br-nb', { title: 'Dalej', 'aria-label': 'Dalej', onclick: () => this.forward() }, '→');
    this.reloadBtn = h('button.br-nb', { title: 'Odśwież (F5)', 'aria-label': 'Odśwież', onclick: () => this.reload() }, '⟳');
    this.homeBtn = h('button.br-nb', { title: 'Strona główna', 'aria-label': 'Strona główna', onclick: () => this.navigate('http://localhost/dashboard/') }, icon('home'));
    this.lock = h('span.br-lock', { title: 'Połączenie nie jest bezpieczne (HTTP)' }, 'ⓘ');
    this.addr = h('input.br-addr', { type: 'text', spellcheck: 'false', autocomplete: 'off', 'aria-label': 'Pasek adresu' });
    this.addr.addEventListener('keydown', (e) => { if (e.key === 'Enter') { this.navigate(this.addr.value); this.viewport.focus(); } if (e.key === 'Escape') { this.addr.value = this.displayUrl(); this.addr.blur(); } });
    this.addr.addEventListener('focus', () => setTimeout(() => this.addr.select(), 0));
    const bm = (label, url, ic) => h('button.br-bm', { onclick: () => this.navigate(url), title: url }, ic, label);
    this.bookmarks = h('div.br-bookmarks',
      bm('XAMPP Dashboard', 'http://localhost/dashboard/', icon('home')),
      bm('phpMyAdmin', 'http://localhost/phpmyadmin/', icon('db')),
      bm('localhost', 'http://localhost/', icon('folder')),
      bm('Ściąga SQL', 'about:sciaga', icon('docs')));
    this.viewport = h('div.br-viewport', { tabindex: '-1' });
    this.dlBar = h('div.br-dlbar', { hidden: true });
    this.el = h('div.browser',
      h('div.br-tabs', h('div.br-tab.active', this.tabIcon, this.tabTitle), h('div.br-tabs-rest')),
      h('div.br-toolbar', this.backBtn, this.fwdBtn, this.reloadBtn, this.homeBtn, h('div.br-addrwrap', this.lock, this.addr), h('span.br-sim', { title: 'Nieoficjalny symulator do nauki' }, 'symulator')),
      this.bookmarks, this.viewport, this.dlBar);
    this.el.addEventListener('keydown', (e) => {
      if (e.key === 'F5') { e.preventDefault(); this.reload(); }
      if (e.altKey && e.key === 'ArrowLeft') { e.preventDefault(); this.back(); }
      if (e.altKey && e.key === 'ArrowRight') { e.preventDefault(); this.forward(); }
      if (e.ctrlKey && (e.key === 'l' || e.key === 'L')) { e.preventDefault(); this.addr.focus(); }
    });
  }

  open(url) {
    if (!this.win || !this.app.wm.get('browser')) {
      this.win = this.app.wm.open({ id: 'browser', title: 'Przeglądarka', icon: 'browser', width: 1100, height: 700, minWidth: 420, minHeight: 300, content: this.el, className: 'win-browser', onClose: () => { this.win = null; } });
    } else { this.win.restore(); this.win.focus(); }
    if (url) this.navigate(url);
    else if (this.index < 0) this.navigate('http://localhost/dashboard/');
    return this.win;
  }

  currentUrl() { return this.history[this.index]?.url || null; }
  isPma() { const u = this.currentUrl(); return !!u && /^https?:\/\/(localhost|127\.0\.0\.1)\/phpmyadmin\//i.test(u) && apacheRunning() && mysqlRunning(); }
  displayUrl() {
    const u = this.currentUrl();
    if (!u) return '';
    if (u.startsWith('about:') || u.startsWith('search:')) return u.startsWith('search:') ? u.slice(7) : u;
    return u.replace(/^http:\/\//, '');
  }

  navigate(url, { state = null, replace = false } = {}) {
    const href = normalizeUrl(url);
    const entry = { url: href, state, scroll: 0 };
    if (this.index >= 0) this.history[this.index].scroll = this.viewport.scrollTop;
    if (replace && this.index >= 0) this.history[this.index] = entry;
    else {
      this.history = this.history.slice(0, this.index + 1);
      this.history.push(entry);
      if (this.history.length > 80) this.history.shift();
      this.index = this.history.length - 1;
    }
    this.render({ fresh: true });
  }
  back() { if (this.index > 0) { this.history[this.index].scroll = this.viewport.scrollTop; this.index--; this.render(); } }
  forward() { if (this.index < this.history.length - 1) { this.history[this.index].scroll = this.viewport.scrollTop; this.index++; this.render(); } }
  reload() { if (this.index >= 0) { this.history[this.index].scroll = this.viewport.scrollTop; this.render(); } }

  logAccess(url, status = 200) {
    const d = new Date();
    const tz = -d.getTimezoneOffset();
    const tzs = (tz >= 0 ? '+' : '-') + pad2(Math.floor(Math.abs(tz) / 60)) + pad2(Math.abs(tz) % 60);
    const path = url.pathname + url.search;
    const line = `127.0.0.1 - - [${pad2(d.getDate())}/${MONTHS[d.getMonth()]}/${d.getFullYear()}:${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())} ${tzs}] "GET ${path} HTTP/1.1" ${status} ${1000 + Math.floor(Math.random() * 9000)} "-" "Mozilla/5.0 (Windows NT 10.0; Win64; x64)"`;
    (this.app.accessLog = this.app.accessLog || []).push(line);
    if (this.app.accessLog.length > 500) this.app.accessLog.shift();
  }

  render({ fresh = false } = {}) {
    const entry = this.history[this.index];
    if (!entry) return;
    this.busy = true;
    let page;
    try { page = this.route(entry); } catch (e) { console.error(e); page = { el: h('div.br-err', h('h1', 'Błąd symulatora'), h('pre', String(e && e.stack || e))), title: 'Błąd' }; }
    this.busy = false;
    if (page.redirect) { this.history[this.index] = { url: normalizeUrl(page.redirect), state: entry.state, scroll: 0 }; this.render({ fresh }); return; }
    clear(this.viewport).append(page.el);
    this.viewport.className = 'br-viewport' + (page.cls ? ' ' + page.cls : '');
    this.tabTitle.textContent = page.title || this.displayUrl();
    clear(this.tabIcon).append(page.icon || icon('file'));
    this.addr.value = this.displayUrl();
    this.backBtn.disabled = this.index <= 0;
    this.fwdBtn.disabled = this.index >= this.history.length - 1;
    if (this.win) this.win.setTitle(`${page.title || this.displayUrl()} – Przeglądarka`, page.title || 'Przeglądarka');
    this.viewport.scrollTop = fresh ? 0 : entry.scroll || 0;
  }

  // ---------------------------------------------------------------- routing
  route(entry) {
    if (entry.url === 'about:sciaga') { this.app.openCheat(); return { el: h('div.br-page', h('p', 'Ściąga została otwarta w osobnym oknie.')), title: 'Ściąga' }; }
    if (entry.url.startsWith('search:')) return this.offline(entry.url.slice(7), 'ERR_INTERNET_DISCONNECTED');
    let url;
    try { url = new URL(entry.url); } catch { return this.offline(entry.url, 'ERR_INVALID_URL'); }
    if (!/^https?:$/.test(url.protocol)) return this.offline(entry.url, 'ERR_UNKNOWN_URL_SCHEME');
    const host = url.hostname.toLowerCase();
    if (!LOCAL_HOSTS.has(host)) return this.offline(host, 'ERR_INTERNET_DISCONNECTED');
    if (url.protocol === 'https:' && !apacheRunning()) return this.refused(host);
    if (!apacheRunning()) return this.refused(host);
    if (url.port && url.port !== '80' && url.port !== '443') {
      if (url.port === '3306') return { el: h('div.br-raw', h('pre', 'J\u0000\u0000\u0000\n5.5.5-10.4.32-MariaDB\u0000 ... (to port serwera MySQL, nie strona WWW – phpMyAdmin otwierasz pod adresem localhost/phpmyadmin)')), title: url.host };
      return this.refused(url.host);
    }
    const path = decodeURIComponent(url.pathname);
    const lp = path.toLowerCase();
    if (lp === '/' || lp === '/index.php') { this.logAccess(url, 302); return { redirect: `http://${url.host}/dashboard/` }; }
    if (lp === '/phpmyadmin') return { redirect: `http://${url.host}/phpmyadmin/${url.search}` };
    if (lp === '/phpmyadmin/' || lp === '/phpmyadmin/index.php') {
      this.logAccess(url);
      if (!mysqlRunning()) return this.pmaDown();
      const r = this.pma.render(url, entry.state);
      return { el: r.el, title: r.title, icon: icon('db'), cls: 'pma-vp' };
    }
    if (lp.startsWith('/phpmyadmin/')) return this.notFound(url);
    if (lp === '/dashboard' ) return { redirect: `http://${url.host}/dashboard/` };
    if (lp === '/dashboard/' || lp === '/dashboard/index.html') { this.logAccess(url); return this.dashboard(); }
    if (lp === '/dashboard/phpinfo.php') { this.logAccess(url); return this.phpinfo(); }
    return this.htdocs(url, path);
  }

  refused(host) {
    return {
      title: host, icon: icon('err'), cls: 'err-vp',
      el: h('div.chrome-err', h('div.ce-ic', '☹'), h('h1', 'Nie można uzyskać dostępu do tej witryny'), h('p', h('b', host), ' odmówiła połączenia.'),
        h('p', 'Spróbuj:'), h('ul', h('li', 'Sprawdzić połączenie'), h('li', 'Sprawdzić serwer proxy i zaporę sieciową')), h('p.ce-code', 'ERR_CONNECTION_REFUSED'),
        h('div.sim-hint', h('b', 'Podpowiedź symulatora: '), 'serwer WWW Apache jest wyłączony. Otwórz Panel sterowania XAMPP i kliknij ', h('b', 'Start'), ' przy module Apache.'),
        h('div', h('button.pma-btn', { onclick: () => this.app.openXampp() }, 'Otwórz Panel sterowania XAMPP'), ' ', h('button.pma-btn', { onclick: () => this.reload() }, 'Załaduj ponownie'))),
    };
  }

  offline(what, code) {
    return {
      title: what, icon: icon('err'), cls: 'err-vp',
      el: h('div.chrome-err', h('div.ce-ic', '⚡'), h('h1', 'Brak połączenia z internetem'), h('p', 'Spróbuj:'), h('ul', h('li', 'Sprawdzić kable sieciowe, modem i router'), h('li', 'Ponownie połączyć się z siecią Wi-Fi')),
        h('p.ce-code', code),
        h('div.sim-hint', h('b', 'Podpowiedź symulatora: '), 'na egzaminie INF.03 komputer nie ma dostępu do internetu. W symulatorze działa tylko ', h('b', 'localhost'), ' – np. ', h('a', { href: '#', onclick: (e) => { e.preventDefault(); this.navigate('http://localhost/phpmyadmin/'); } }, 'localhost/phpmyadmin'), '.')),
    };
  }

  pmaDown() {
    return {
      title: 'phpMyAdmin', icon: icon('db'), cls: 'pma-vp',
      el: h('div.pma-login',
        h('div.pl-logo', h('span.nav-logo-t', 'phpMyAdmin'), h('span.nav-logo-sim', 'symulator')),
        h('h1', 'Witamy w phpMyAdmin'),
        h('div.pma-msg.error.err-full', h('h1', icon('err', 'msg-ic'), 'Błąd'),
          h('p', h('strong', 'MySQL zwrócił komunikat: '), icon('help')),
          h('code.err-code', '#2002 - Nie można nawiązać połączenia, ponieważ komputer docelowy aktywnie go odmawia. — Serwer nie odpowiada (lub gniazdo lokalnego serwera nie jest prawidłowo skonfigurowane).')),
        h('div.pma-msg.error', icon('err', 'msg-ic'), h('div.msg-body', 'mysqli::real_connect(): (HY000/2002): Nie można nawiązać połączenia, ponieważ komputer docelowy aktywnie go odmawia.')),
        h('div.pma-msg.error', icon('err', 'msg-ic'), h('div.msg-body', 'Nie udało się zalogować na serwer MySQL')),
        h('div.sim-hint', h('b', 'Podpowiedź symulatora: '), 'Apache działa, ale serwer bazy danych MySQL jest wyłączony. W Panelu sterowania XAMPP kliknij ', h('b', 'Start'), ' przy module MySQL, a potem odśwież stronę (F5).'),
        h('p', h('button.pma-btn', { onclick: () => this.app.openXampp() }, 'Otwórz Panel sterowania XAMPP'), ' ', h('button.pma-btn', { onclick: () => this.reload() }, 'Odśwież'))),
    };
  }

  notFound(url) {
    this.logAccess(url, 404);
    return {
      title: 'Nie znaleziono obiektu!', icon: icon('file'),
      el: h('div.apache-err', h('h1', 'Nie znaleziono obiektu!'),
        h('p', 'Żądany adres URL nie został znaleziony na tym serwerze. Jeżeli wpisałeś adres ręcznie, sprawdź jego pisownię i spróbuj ponownie.'),
        h('p', 'Jeżeli uważasz, że jest to błąd serwera, skontaktuj się z ', h('a', { href: '#', onclick: (e) => e.preventDefault() }, 'webmasterem'), '.'),
        h('h2', 'Error 404'), h('address', h('a', { href: '#', onclick: (e) => { e.preventDefault(); this.navigate('http://localhost/'); } }, 'localhost'), h('br'), new Date().toLocaleString('pl-PL'), h('br'), h('span', 'Apache/2.4.58 (Win64) OpenSSL/3.1.3 PHP/8.2.12'))),
    };
  }

  htdocs(url, path) {
    const rel = path.replace(/^\/+/, '').replace(/\//g, '\\');
    const full = vfs.norm(HTDOCS + (rel ? '\\' + rel : ''));
    if (vfs.isDir(full)) {
      if (!path.endsWith('/')) return { redirect: `http://${url.host}${path}/` };
      for (const idx of ['index.html', 'index.htm', 'index.php']) if (vfs.exists(full + '\\' + idx)) return this.serveFile(url, full + '\\' + idx);
      this.logAccess(url);
      const items = vfs.list(full) || [];
      return {
        title: `Index of ${path}`, icon: icon('folder'),
        el: h('div.apache-index', h('h1', `Index of ${path}`), h('table', h('tbody',
          h('tr', h('th', 'Name'), h('th', 'Last modified'), h('th', 'Size')),
          path !== '/' ? h('tr', h('td', h('a', { href: '#', onclick: (e) => { e.preventDefault(); this.navigate(`http://${url.host}${path.replace(/[^/]+\/$/, '')}`); } }, 'Parent Directory')), h('td'), h('td', '-')) : null,
          items.map((it) => h('tr', h('td', h('a', { href: '#', onclick: (e) => { e.preventDefault(); this.navigate(`http://${url.host}${path}${encodeURIComponent(it.name)}${it.isDir ? '/' : ''}`); } }, it.name + (it.isDir ? '/' : ''))),
            h('td', it.mtime ? new Date(it.mtime).toISOString().slice(0, 16).replace('T', ' ') : ''), h('td', it.isDir ? '-' : `${Math.max(1, Math.round((it.size || 0) / 1024))}K`))))),
        h('address', 'Apache/2.4.58 (Win64) OpenSSL/3.1.3 PHP/8.2.12 Server at localhost Port 80')),
      };
    }
    if (vfs.exists(full)) return this.serveFile(url, full);
    return this.notFound(url);
  }

  serveFile(url, file) {
    this.logAccess(url);
    const name = vfs.basename(file);
    const text = vfs.read(file);
    if (/\.html?$/i.test(name)) {
      const frame = h('iframe.br-frame', { sandbox: '', title: name });
      frame.srcdoc = text || '';
      return { el: frame, title: (/<title>([^<]*)<\/title>/i.exec(text || '') || [])[1] || name, icon: icon('file'), cls: 'frame-vp' };
    }
    if (/\.php$/i.test(name)) {
      return {
        title: name, icon: icon('php'),
        el: h('div.br-page', h('div.sim-hint', h('b', 'Symulator: '), 'skrypty PHP nie są wykonywane (symulator obejmuje bazy danych). Poniżej kod pliku ', h('code', file), '.'), h('pre.php-src', text || '')),
      };
    }
    if (text === null) return { el: h('div.br-page', h('p', `Plik ${name} (${vfs.stat(file)?.size || 0} B) – podgląd niedostępny.`)), title: name };
    return { el: h('pre.br-plain', text), title: name, icon: icon('file') };
  }

  dashboard() {
    const go = (u) => (e) => { e.preventDefault(); this.navigate(u); };
    return {
      title: 'Welcome to XAMPP', icon: appIcon('xampp', 16), cls: 'dash-vp',
      el: h('div.dash',
        h('header.dash-top', h('div.dash-brand', appIcon('xampp', 34), h('span', 'XAMPP', h('small', ' Apache + MariaDB + PHP + Perl'))),
          h('nav', h('a', { href: '#', onclick: go('http://localhost/dashboard/') }, 'Panel'), h('a', { href: '#', onclick: go('http://localhost/dashboard/phpinfo.php') }, 'PHPInfo'), h('a', { href: '#', onclick: go('http://localhost/phpmyadmin/') }, 'phpMyAdmin'))),
        h('section.dash-hero', h('h1', 'Witaj w XAMPP dla Windows 8.2.12'),
          h('p', 'Zainstalowano XAMPP – serwer WWW Apache 2.4.58, MariaDB 10.4.32 i PHP 8.2.12 działają na tym komputerze.'),
          h('p.dash-note', 'To strona nieoficjalnego symulatora do nauki do egzaminu INF.03 – nie jest stroną projektu XAMPP (Apache Friends).')),
        h('section.dash-grid',
          h('div.dash-card', h('h3', '1. Uruchom serwery'), h('p', 'W Panelu sterowania XAMPP kliknij Start przy Apache i MySQL. Zielone tło nazwy modułu oznacza, że działa.')),
          h('div.dash-card', h('h3', '2. Otwórz phpMyAdmin'), h('p', 'Adres: ', h('a', { href: '#', onclick: go('http://localhost/phpmyadmin/') }, 'localhost/phpmyadmin'), '. Tu tworzysz bazy, importujesz pliki .sql i wykonujesz zapytania w zakładce SQL.')),
          h('div.dash-card', h('h3', '3. Zapisz kwerendy'), h('p', 'Na egzaminie zapytania SQL zapisujesz w pliku tekstowym (np. kwerendy.txt), a wyniki dokumentujesz zrzutami ekranu.')),
          h('div.dash-card', h('h3', 'Konsola MySQL'), h('p', 'W Panelu XAMPP kliknij Shell i wpisz: ', h('code', 'mysql -u root'), '. Polecenia kończ średnikiem.'))),
        h('footer.dash-foot', 'Symulator środowiska XAMPP do nauki SQL • ', h('a', { href: '#', onclick: go('http://localhost/dashboard/phpinfo.php') }, 'phpinfo()'))),
    };
  }

  phpinfo() {
    const row = (k, v) => h('tr', h('td.e', k), h('td.v', v));
    return {
      title: 'PHP 8.2.12 - phpinfo()', icon: icon('php'), cls: 'phpinfo-vp',
      el: h('div.phpinfo', h('table', h('tbody', h('tr.h', h('td', h('h1.p', 'PHP Version 8.2.12'))))),
        h('table', h('tbody', row('System', `Windows NT ${PC_NAME} 10.0 build 19045 (Windows 10) AMD64`), row('Build Date', 'Oct 24 2023 21:15:15'), row('Server API', 'Apache 2.0 Handler'),
          row('Loaded Configuration File', 'C:\\xampp\\php\\php.ini'), row('PHP API', '20220829'), row('Thread Safety', 'enabled'), row('upload_max_filesize', '40M'), row('post_max_size', '40M'))),
        h('h2', 'mysqli'), h('table', h('tbody', row('MysqlI Support', 'enabled'), row('Client API library version', 'mysqlnd 8.2.12'), row('mysqli.default_host', 'no value'), row('mysqli.default_port', '3306'), row('mysqli.default_user', 'no value'))),
        h('h2', 'pdo_mysql'), h('table', h('tbody', row('PDO Driver for MySQL', 'enabled'), row('Client API version', 'mysqlnd 8.2.12'))),
        h('p.dash-note', 'Fragment strony phpinfo() – symulacja.')),
    };
  }

  // ---------------------------------------------------------------- pobieranie plików
  download(name, text) {
    let base = name.replace(/[\\/:*?"<>|]/g, '_');
    let target = DOWNLOADS + '\\' + base;
    let n = 1;
    while (vfs.exists(target)) {
      const dot = base.lastIndexOf('.');
      target = DOWNLOADS + '\\' + (dot > 0 ? `${base.slice(0, dot)} (${n})${base.slice(dot)}` : `${base} (${n})`);
      n++;
    }
    vfs.write(target, text);
    const fname = vfs.basename(target);
    const item = h('div.dl-item', icon('file'), h('div.dl-info', h('div.dl-name', fname), h('div.dl-size', `${Math.max(1, Math.round(new TextEncoder().encode(text).length / 1024))} KB • Gotowe`)),
      h('button.dl-btn', { onclick: () => this.app.openNotepad(target) }, 'Otwórz'),
      h('button.dl-btn', { onclick: () => this.app.openExplorer(DOWNLOADS) }, 'Pokaż w folderze'),
      h('button.dl-btn', { title: 'Zapisz kopię pliku na prawdziwym dysku tego komputera', onclick: () => downloadText(fname, text, 'application/sql') }, 'Zapisz na komputerze'));
    this.dlBar.hidden = false;
    clear(this.dlBar).append(item, h('button.dl-close', { title: 'Zamknij', 'aria-label': 'Zamknij pasek pobierania', onclick: () => { this.dlBar.hidden = true; } }, '✕'));
  }
}

let browser = null;
export function openBrowser(app, url) {
  if (!browser) browser = new Browser(app);
  return browser.open(url);
}
export function getBrowser() { return browser; }
export { highlightSql, state };
