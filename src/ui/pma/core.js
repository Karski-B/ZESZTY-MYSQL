// phpMyAdmin 5.2.1 (symulacja): układ strony, panel nawigacji, zakładki, komunikaty i edytor SQL.

import { h, clear, icon, fmt } from '../dom.js';
import { state, serverChanged, mysqlRunning, on } from '../store.js';
import { executeScript } from '../../engine/server.js';
import { typeToString } from '../../engine/types.js';

export const PMA_VERSION = '5.2.1';
const SYS_DBS = ['information_schema', 'mysql', 'performance_schema'];
export const qi = (s) => '`' + String(s).replace(/`/g, '``') + '`';
export const qs = (s) => "'" + String(s).replace(/\\/g, '\\\\').replace(/'/g, "\\'") + "'";

// ---------------------------------------------------------------- podświetlanie składni SQL
const KW = new Set(('ACCESSIBLE ADD ALL ALTER ANALYZE AND AS ASC AUTO_INCREMENT BEFORE BETWEEN BINARY BY CASCADE CASE CHANGE CHARACTER CHARSET CHECK COLLATE COLUMN COMMENT ' +
  'COMMIT CONSTRAINT CREATE CROSS CURRENT_DATE CURRENT_TIME CURRENT_TIMESTAMP DATABASE DATABASES DEFAULT DELETE DESC DESCRIBE DISTINCT DIV DROP ELSE END ENGINE ENUM EXISTS EXPLAIN FALSE ' +
  'FIELDS FIRST FOREIGN FROM FULL FULLTEXT GRANT GROUP HAVING IDENTIFIED IF IGNORE IN INDEX INNER INSERT INTERVAL INTO IS JOIN KEY KEYS LEFT LIKE LIMIT LOCK MODIFY NATURAL NOT NULL OFFSET ON OPTION OR ' +
  'ORDER OUTER PASSWORD PRIMARY PRIVILEGES REFERENCES REGEXP RENAME REPLACE RESTRICT REVOKE RIGHT ROLLBACK SCHEMA SELECT SET SHOW START TABLE TABLES THEN TO TRANSACTION TRUE TRUNCATE UNION UNIQUE ' +
  'UNLOCK UNSIGNED UPDATE USAGE USE USER USING VALUES VIEW WHEN WHERE WITH XOR ZEROFILL AFTER ALGORITHM DEFINER SECURITY INVOKER VIA REQUIRE NONE ROWS ROW EACH DO ANY SOME ' +
  'INT INTEGER TINYINT SMALLINT MEDIUMINT BIGINT DECIMAL NUMERIC FLOAT DOUBLE REAL BIT BOOL BOOLEAN SERIAL DATE DATETIME TIMESTAMP TIME YEAR CHAR VARCHAR TINYTEXT TEXT MEDIUMTEXT LONGTEXT ' +
  'BLOB TINYBLOB MEDIUMBLOB LONGBLOB VARBINARY JSON').split(' '));

export function highlightSql(sql) {
  const out = document.createDocumentFragment();
  const re = /(--[^\n]*|#[^\n]*|\/\*[\s\S]*?\*\/)|('(?:[^'\\]|\\.|'')*'?|"(?:[^"\\]|\\.|"")*"?)|(`(?:[^`]|``)*`?)|(\b\d+(?:\.\d+)?\b)|([A-Za-z_][A-Za-z0-9_$]*)(?=\s*\()|([A-Za-z_][A-Za-z0-9_$]*)|(@@?[A-Za-z0-9_.$]+)/g;
  let last = 0;
  let m;
  while ((m = re.exec(sql))) {
    if (m.index > last) out.append(sql.slice(last, m.index));
    let cls = null;
    if (m[1]) cls = 'sx-c';
    else if (m[2]) cls = 'sx-s';
    else if (m[3]) cls = 'sx-i';
    else if (m[4]) cls = 'sx-n';
    else if (m[5]) cls = KW.has(m[5].toUpperCase()) ? 'sx-k' : 'sx-f';
    else if (m[6]) cls = KW.has(m[6].toUpperCase()) ? 'sx-k' : null;
    else if (m[7]) cls = 'sx-v';
    out.append(cls ? h('span.' + cls, m[0]) : m[0]);
    last = re.lastIndex;
  }
  if (last < sql.length) out.append(sql.slice(last));
  return out;
}

// edytor z numerami linii i kolorowaniem (textarea na warstwie z podświetleniem)
export function sqlEditor({ value = '', rows = 10, onRun = null, placeholder = '' } = {}) {
  const ta = h('textarea.ce-ta', { spellcheck: 'false', autocapitalize: 'off', autocomplete: 'off', wrap: 'off', placeholder, 'aria-label': 'Zapytanie SQL' });
  ta.value = value;
  const pre = h('pre.ce-hl', { 'aria-hidden': 'true' });
  const gutter = h('div.ce-gutter', { 'aria-hidden': 'true' });
  const wrap = h('div.ce', { style: { height: rows * 18 + 10 + 'px' } }, gutter, h('div.ce-area', pre, ta));
  const sync = () => {
    clear(pre).append(highlightSql(ta.value + '\n'));
    const n = ta.value.split('\n').length;
    if (gutter.childNodes.length !== n) {
      clear(gutter);
      for (let i = 1; i <= n; i++) gutter.append(h('div', String(i)));
    }
    pre.scrollTop = ta.scrollTop; pre.scrollLeft = ta.scrollLeft; gutter.scrollTop = ta.scrollTop;
  };
  ta.addEventListener('input', sync);
  ta.addEventListener('scroll', () => { pre.scrollTop = ta.scrollTop; pre.scrollLeft = ta.scrollLeft; gutter.scrollTop = ta.scrollTop; });
  ta.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && e.ctrlKey && onRun) { e.preventDefault(); onRun(); }
    if (e.key === 'Tab') { e.preventDefault(); ta.setRangeText('    ', ta.selectionStart, ta.selectionEnd, 'end'); sync(); }
  });
  sync();
  return {
    el: wrap, ta,
    get value() { return ta.value; },
    set value(v) { ta.value = v; sync(); },
    insert(text) { ta.focus(); ta.setRangeText(text, ta.selectionStart, ta.selectionEnd, 'end'); sync(); },
    focus() { ta.focus(); },
  };
}

// ---------------------------------------------------------------- komunikaty
export function msg(kind, ...content) {
  return h('div.pma-msg.' + kind, icon(kind === 'success' ? 'ok' : kind === 'error' ? 'err' : kind === 'notice' ? 'notice' : 'info', 'msg-ic'), h('div.msg-body', ...content));
}
export function hintBox(text) {
  if (!text) return null;
  return h('div.sim-hint', h('b', 'Podpowiedź symulatora: '), text);
}
export function fieldset(legend, ...content) { return h('fieldset.pma-fs', legend ? h('legend', legend) : null, ...content); }
export function sel(options, value, attrs = {}) {
  const s = h('select.pma-sel', attrs);
  for (const o of options) {
    if (o && o.group) {
      const g = h('optgroup', { label: o.group });
      for (const x of o.options) g.append(h('option', { value: Array.isArray(x) ? x[0] : x, selected: (Array.isArray(x) ? x[0] : x) === value }, Array.isArray(x) ? x[1] : x));
      s.append(g);
    } else if (o === '-') s.append(h('option', { disabled: true }, '-'));
    else s.append(h('option', { value: Array.isArray(o) ? o[0] : o, selected: (Array.isArray(o) ? o[0] : o) === value }, Array.isArray(o) ? o[1] : o));
  }
  return s;
}
export function btn(label, onclick, cls = '') { return h('button.pma-btn' + (cls ? '.' + cls : ''), { type: 'button', onclick }, label); }
export function link(label, onclick, ic = null, cls = '') {
  return h('a.pma-link' + (cls ? '.' + cls : ''), { href: '#', onclick: (e) => { e.preventDefault(); onclick(e); } }, ic ? icon(ic) : null, label);
}
export function fmtTime(ms) { return fmt('%01.4f', Math.max(0, ms || 0) / 1000 + 0.0001); }

// polskie formy jak w phpMyAdmin (ngettext)
export function nPl(n, forms) {
  const a = Math.abs(n);
  const i = a === 1 ? 0 : a % 10 >= 2 && a % 10 <= 4 && (a % 100 < 10 || a % 100 >= 20) ? 1 : 2;
  return fmt(forms[i], n);
}

// ---------------------------------------------------------------- aplikacja
export class Pma {
  constructor(browser, app) {
    this.browser = browser;
    this.app = app;
    this.expanded = new Set();
    this.expandedTables = new Set();
    this.recent = [];
    this.pages = {};
    this.root = null;
  }

  get server() { return state.server; }
  get wm() { return this.app.wm; }

  url(route, params = {}) {
    const q = new URLSearchParams();
    if (route && route !== '/') q.set('route', route);
    for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== '') q.set(k, v);
    const s = q.toString();
    return 'http://localhost/phpmyadmin/index.php' + (s ? '?' + s : '');
  }
  go(route, params = {}, navState = null) { this.browser.navigate(this.url(route, params), { state: navState }); }

  // każde żądanie phpMyAdmin to nowe połączenie z serwerem (root bez hasła – konfiguracja XAMPP)
  session(db = null) {
    const s = this.server.createSession({ user: 'root', host: 'localhost', kind: 'pma' });
    if (db && this.server.getDb(db)) s.currentDb = this.server.getDb(db).name;
    return s;
  }
  // wykonanie skryptu (zatrzymanie na pierwszym błędzie, jak phpMyAdmin)
  run(sql, db = null, { fkChecks = true, stopOnError = true } = {}) {
    const s = this.session(db);
    try {
      if (!fkChecks) s.execute('SET foreign_key_checks = 0', { internal: true });
      const res = executeScript(s, sql, { stopOnError });
      serverChanged();
      return res;
    } finally { s.close(); }
  }
  query(sql, db = null) {
    const s = this.session(db);
    try { return s.execute(sql)[0]; } finally { s.close(); }
  }
  rows(sql, db = null) {
    const r = this.query(sql, db);
    return r.kind === 'resultset' ? r.rows : [];
  }

  dbNames() { return [...this.server.databases.values()].map((d) => d.name).sort((a, b) => a.localeCompare(b)); }
  tableObj(db, t) { return this.server.getTableOrView(db, t); }

  // ---------------------------------------------------------------- renderowanie
  render(url, navState) {
    const p = url.searchParams;
    const route = p.get('route') || '/';
    const params = Object.fromEntries(p.entries());
    const db = params.db && this.server.getDb(params.db) ? this.server.getDb(params.db).name : params.db || null;
    let table = route === '/table/create' ? null : params.table || null;
    if (db && table) { const t = this.tableObj(db, table); if (t) table = t.name; }
    if (db) this.expanded.add(db);
    const ctx = { route, params, db, table, state: navState || {} };
    if (table && db && this.tableObj(db, table)) {
      this.recent = [{ db, table }, ...this.recent.filter((r) => !(r.db === db && r.table === table))].slice(0, 10);
    }
    const page = h('div.pma-page');
    let title = 'localhost / 127.0.0.1';
    if (db) title += ' / ' + db;
    if (table) title += ' / ' + table;
    title += ` | phpMyAdmin ${PMA_VERSION}`;
    const main = h('div.pma-main', this.renderTopbar(ctx), this.renderTabs(ctx), page);
    const root = h('div.pma', this.renderNav(ctx), main);
    try {
      const fn = this.findPage(route, ctx);
      const content = fn(this, ctx);
      if (content) page.append(content);
    } catch (e) {
      console.error(e);
      page.append(msg('error', 'Symulator: błąd podczas wyświetlania strony – ' + (e.message || e)));
    }
    page.append(h('div.pma-footnote', 'Nieoficjalny symulator phpMyAdmin do nauki (INF.03) – nie jest produktem projektu phpMyAdmin.'));
    this.root = root;
    return { el: root, title };
  }

  findPage(route, ctx) {
    const pg = this.pages[route];
    if (pg) return pg;
    return (pma) => h('div', msg('notice', `Ta strona phpMyAdmin (${route}) nie jest dostępna w symulatorze.`), h('p', link('Wróć do strony głównej', () => pma.go('/'))));
  }

  renderTopbar(ctx) {
    const crumbs = [h('span.bc', icon('status'), link('Serwer: 127.0.0.1', () => this.go('/')))];
    if (ctx.db) crumbs.push(h('span.bc-sep', '»'), h('span.bc', icon('db'), link(`Baza danych: ${ctx.db}`, () => this.go('/database/structure', { db: ctx.db }))));
    if (ctx.db && ctx.table) {
      const obj = this.tableObj(ctx.db, ctx.table);
      const isView = obj && obj.kind === 'VIEW';
      crumbs.push(h('span.bc-sep', '»'), h('span.bc', icon(isView ? 'view' : 'table'), link(`${isView ? 'Widok' : 'Tabela'}: ${ctx.table}`, () => this.go(isView ? '/sql' : '/table/structure', { db: ctx.db, table: ctx.table }))));
    }
    return h('div.pma-topbar', crumbs);
  }

  renderTabs(ctx) {
    const { db, table, route } = ctx;
    let tabs;
    if (db && table) {
      const obj = this.tableObj(db, table);
      const isView = obj && obj.kind === 'VIEW';
      tabs = [['browse', 'Przeglądaj', '/sql'], ['structure', 'Struktura', '/table/structure'], ['sql', 'SQL', '/table/sql'], ['search', 'Szukaj', '/table/search']];
      if (!isView) tabs.push(['insert', 'Wstaw', '/table/change']);
      tabs.push(['export', 'Eksport', '/table/export']);
      if (!isView) tabs.push(['import', 'Import', '/table/import']);
      tabs.push(['users', 'Uprawnienia', '/table/privileges'], ['ops', 'Operacje', '/table/operations'], ['track', 'Śledzenie', '/table/tracking']);
      if (!isView) tabs.push(['trigger', 'Wyzwalacze', '/table/triggers']);
    } else if (db) {
      tabs = [['structure', 'Struktura', '/database/structure'], ['sql', 'SQL', '/database/sql'], ['search', 'Szukaj', '/database/search'], ['designer', 'Zapytanie', '/database/multi-table-query'],
        ['export', 'Eksport', '/database/export'], ['import', 'Import', '/database/import'], ['ops', 'Operacje', '/database/operations'], ['users', 'Uprawnienia', '/database/privileges'],
        ['routine', 'Procedury i funkcje', '/database/routines'], ['event', 'Zdarzenia', '/database/events'], ['trigger', 'Wyzwalacze', '/database/triggers'], ['track', 'Śledzenie', '/database/tracking'],
        ['designer', 'Widok projektu', '/database/designer'], ['col', 'Kolumny centralne', '/database/central-columns']];
    } else {
      tabs = [['db', 'Bazy danych', '/server/databases'], ['sql', 'SQL', '/server/sql'], ['status', 'Status', '/server/status'], ['users', 'Konta użytkowników', '/server/privileges'],
        ['export', 'Eksport', '/server/export'], ['import', 'Import', '/server/import'], ['gear', 'Ustawienia', '/preferences/manage'], ['replication', 'Replikacja', '/server/replication'],
        ['vars', 'Zmienne', '/server/variables'], ['charset', 'Kodowania znaków', '/server/collations'], ['engine', 'Silniki', '/server/engines'], ['plugin', 'Wtyczki', '/server/plugins']];
    }
    const activeRoute = this.activeTabRoute(route, ctx);
    const ul = h('ul.pma-tabs');
    const items = tabs.map(([ic, label, r]) => {
      const li = h('li' + (r === activeRoute ? '.active' : ''), h('a', { href: '#', onclick: (e) => { e.preventDefault(); this.go(r, table ? { db, table } : db ? { db } : {}); } }, icon(ic), label));
      li.dataset.route = r;
      return li;
    });
    ul.append(...items);
    const moreLi = h('li.more', h('a', { href: '#', onclick: (e) => { e.preventDefault(); moreMenu.classList.toggle('open'); } }, icon('more'), 'Więcej', icon('down')));
    const moreMenu = h('ul.more-menu');
    moreLi.append(moreMenu);
    ul.append(moreLi);
    // zakładki, które się nie mieszczą, trafiają do menu „Więcej”
    const fit = () => {
      if (!ul.isConnected) return;
      items.forEach((li) => { if (li.parentNode !== ul) ul.insertBefore(li, moreLi); });
      moreLi.style.display = '';
      const avail = ul.clientWidth - 110;
      let used = 0;
      const overflow = [];
      for (const li of items) {
        used += li.offsetWidth;
        if (used > avail) overflow.push(li);
      }
      if (!overflow.length) { moreLi.style.display = 'none'; return; }
      clear(moreMenu);
      for (const li of overflow) moreMenu.append(li);
    };
    const ro = new ResizeObserver(() => requestAnimationFrame(fit));
    requestAnimationFrame(() => { ro.observe(ul); fit(); });
    return h('div.pma-menubar', ul);
  }

  activeTabRoute(route, ctx) {
    const map = {
      '/': null, '/table/create': '/database/structure', '/table/addfield': '/table/structure', '/table/structure/change': '/table/structure', '/table/relation': '/table/structure',
      '/table/indexes': '/table/structure', '/table/edit-row': ctx.table ? '/sql' : null, '/server/user-edit': '/server/privileges',
    };
    if (route in map) return map[route];
    if (route === '/sql' && !ctx.table) return ctx.db ? '/database/sql' : '/server/sql';
    return route;
  }

  // ---------------------------------------------------------------- panel nawigacji
  renderNav(ctx) {
    const tree = h('ul.nav-tree');
    tree.append(h('li.nav-new', h('span.nav-exp'), icon('plus'), link('Nowy', () => this.go('/server/databases'))));
    for (const name of this.dbNames()) {
      const open = this.expanded.has(name);
      const active = ctx.db === name;
      const li = h('li.nav-db' + (active && !ctx.table ? '.sel' : ''));
      const exp = h('a.nav-exp', { href: '#', title: 'Rozwiń/Zwiń', onclick: (e) => { e.preventDefault(); if (this.expanded.has(name)) this.expanded.delete(name); else this.expanded.add(name); this.refreshNav(); } }, open ? '−' : '+');
      li.append(h('div.nav-row', exp, icon('db'), link(name, () => this.go('/database/structure', { db: name }), null, 'nav-name')));
      if (open) {
        const sub = h('ul');
        const d = this.server.getDb(name);
        sub.append(h('li.nav-new', h('span.nav-exp'), icon('plus'), link('Nowy', () => this.go('/table/create', { db: name }))));
        const objs = [...d.tables.values()].sort((a, b) => a.name.localeCompare(b.name));
        const tables = objs.filter((t) => t.kind !== 'VIEW');
        const views = objs.filter((t) => t.kind === 'VIEW');
        for (const t of tables) sub.append(this.navTable(name, t, ctx));
        if (views.length) {
          const vli = h('li.nav-group', h('div.nav-row', h('span.nav-exp', '−'), icon('view'), h('span.nav-gname', 'Widoki')));
          const vul = h('ul');
          for (const v of views) vul.append(this.navTable(name, v, ctx));
          vli.append(vul);
          sub.append(vli);
        }
        li.append(sub);
      }
      tree.append(li);
    }
    this.navEl = h('div.pma-nav',
      h('div.nav-logo', h('span.nav-logo-t', 'phpMyAdmin'), h('span.nav-logo-sim', 'symulator')),
      h('div.nav-links',
        h('a', { href: '#', title: 'Strona główna', onclick: (e) => { e.preventDefault(); this.go('/'); } }, icon('home')),
        h('a', { href: '#', title: 'Okno zapytania (zakładka SQL)', onclick: (e) => { e.preventDefault(); this.go(ctx.db ? '/database/sql' : '/server/sql', ctx.db ? { db: ctx.db } : {}); } }, icon('sql')),
        h('a', { href: '#', title: 'Dokumentacja phpMyAdmina', onclick: (e) => { e.preventDefault(); this.app.openCheat(); } }, icon('help')),
        h('a', { href: '#', title: 'Dokumentacja MariaDB', onclick: (e) => { e.preventDefault(); this.app.openCheat(); } }, icon('docs')),
        h('a', { href: '#', title: 'Ustawienia panelu nawigacji', onclick: (e) => { e.preventDefault(); this.go('/preferences/manage'); } }, icon('gear')),
        h('a', { href: '#', title: 'Odśwież panel nawigacji', onclick: (e) => { e.preventDefault(); this.refreshNav(); } }, icon('reload'))),
      h('div.nav-recent', h('button.nav-rb', { type: 'button', onclick: (e) => this.recentMenu(e.currentTarget) }, 'Ostatnie'), h('button.nav-rb', { type: 'button', onclick: (e) => this.wm.alert('Brak tabel ulubionych.', { title: 'Ulubione', container: this.browser.viewport }) }, 'Ulubione')),
      h('div.nav-tree-wrap', tree));
    this.navCtx = ctx;
    return this.navEl;
  }

  navTable(db, t, ctx) {
    const isView = t.kind === 'VIEW';
    const key = db + '.' + t.name;
    const open = this.expandedTables.has(key);
    const li = h('li.nav-table' + (ctx.db === db && ctx.table === t.name ? '.sel' : ''));
    li.append(h('div.nav-row',
      h('a.nav-exp', { href: '#', onclick: (e) => { e.preventDefault(); if (open) this.expandedTables.delete(key); else this.expandedTables.add(key); this.refreshNav(); } }, open ? '−' : '+'),
      h('a', { href: '#', title: 'Struktura', onclick: (e) => { e.preventDefault(); this.go('/table/structure', { db, table: t.name }); } }, icon(isView ? 'view' : 'table')),
      link(t.name, () => this.go('/sql', { db, table: t.name, pos: 0 }), null, 'nav-name')));
    if (open) {
      const ul = h('ul');
      const cols = h('li.nav-group', h('div.nav-row', h('span.nav-exp', '−'), icon('col'), h('span.nav-gname', 'Kolumny')));
      const cul = h('ul');
      for (const c of t.kind === 'VIEW' ? (this.viewCols(db, t) || []) : t.columns.map((x) => ({ name: x.name, typeText: typeToString(x.type) }))) cul.append(h('li.nav-col', h('div.nav-row', h('span.nav-exp'), icon('col'), h('span', c.name), h('span.nav-ctype', ` (${c.typeText || ''})`))));
      cols.append(cul);
      ul.append(cols);
      if (!isView && t.indexes.length) {
        const ix = h('li.nav-group', h('div.nav-row', h('span.nav-exp', '−'), icon('key'), h('span.nav-gname', 'Indeksy')));
        const iul = h('ul');
        for (const k of t.indexes) iul.append(h('li', h('div.nav-row', h('span.nav-exp'), icon(k.kind === 'PRIMARY' ? 'key' : 'keyu'), h('span', k.name))));
        ix.append(iul);
        ul.append(ix);
      }
      li.append(ul);
    }
    return li;
  }

  viewCols(db, v) {
    const r = this.query(`SHOW COLUMNS FROM ${qi(db)}.${qi(v.name)}`);
    return r.kind === 'resultset' ? r.rows.map((x) => ({ name: x[0], typeText: x[1] })) : [];
  }

  refreshNav() {
    if (!this.navEl || !this.navEl.isConnected) return;
    const scroll = this.navEl.querySelector('.nav-tree-wrap')?.scrollTop || 0;
    const fresh = this.renderNav(this.navCtx || {});
    const old = this.root.querySelector('.pma-nav');
    old.replaceWith(fresh);
    this.navEl = fresh;
    fresh.querySelector('.nav-tree-wrap').scrollTop = scroll;
  }

  recentMenu(anchor) {
    const list = this.recent.length ? this.recent.map((r) => h('div.np-di', { onclick: () => { m.remove(); this.go('/sql', { db: r.db, table: r.table, pos: 0 }); } }, `\`${r.db}\`.\`${r.table}\``)) : [h('div.np-di', 'Brak ostatnich tabel.')];
    const m = h('div.np-drop', list);
    const rr = anchor.getBoundingClientRect();
    Object.assign(m.style, { left: rr.left + 'px', top: rr.bottom + 'px' });
    document.body.append(m);
    setTimeout(() => document.addEventListener('pointerdown', function off(e) { if (!m.contains(e.target)) { m.remove(); document.removeEventListener('pointerdown', off); } }), 0);
  }

  // potwierdzenie w stylu phpMyAdmin
  confirm(text, sql = null, { title = 'Potwierdź', danger = null } = {}) {
    const body = h('div', danger ? h('p.pma-danger', danger) : null, h('p', text), sql ? h('pre.pma-confirm-sql', highlightSql(sql)) : null);
    return this.wm.modal({ title, body, container: this.browser.viewport, cls: 'pma-dlg', buttons: [{ label: 'OK', value: true, primary: true }, { label: 'Anuluj', value: false, cancel: true }] });
  }
}

export function isSystemDb(name) { return SYS_DBS.includes(String(name).toLowerCase()); }
export { mysqlRunning, on };
