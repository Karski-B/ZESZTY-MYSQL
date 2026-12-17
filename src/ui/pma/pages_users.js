// phpMyAdmin: Konta użytkowników – przegląd, dodawanie, edycja uprawnień (globalne / baza / tabela), hasło, konto logowania.

import { h, icon } from '../dom.js';
import { msg, fieldset, sel, btn, link, qi, qs, highlightSql, isSystemDb } from './core.js';
import { renderResults, sqlBox } from './results.js';
import { LEVEL_PRIVS, grantsFor, wildMatch } from '../../engine/admin.js';

const GLOBAL_GROUPS = [
  ['Dane', ['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'FILE']],
  ['Struktura', ['CREATE', 'ALTER', 'INDEX', 'DROP', 'CREATE TEMPORARY TABLES', 'SHOW VIEW', 'CREATE ROUTINE', 'ALTER ROUTINE', 'EXECUTE', 'CREATE VIEW', 'EVENT', 'TRIGGER']],
  ['Administracja', ['GRANT', 'SUPER', 'PROCESS', 'RELOAD', 'SHUTDOWN', 'SHOW DATABASES', 'LOCK TABLES', 'REFERENCES', 'REPLICATION CLIENT', 'REPLICATION SLAVE', 'CREATE USER', 'DELETE HISTORY']],
];
const DB_GROUPS = [
  ['Dane', ['SELECT', 'INSERT', 'UPDATE', 'DELETE']],
  ['Struktura', ['CREATE', 'ALTER', 'INDEX', 'DROP', 'CREATE TEMPORARY TABLES', 'SHOW VIEW', 'CREATE ROUTINE', 'ALTER ROUTINE', 'EXECUTE', 'CREATE VIEW', 'EVENT', 'TRIGGER']],
  ['Administracja', ['GRANT', 'LOCK TABLES', 'REFERENCES', 'DELETE HISTORY']],
];
const TABLE_GROUPS = [
  ['Uprawnienia do tabeli', ['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'CREATE', 'DROP', 'GRANT', 'INDEX', 'ALTER', 'REFERENCES', 'CREATE VIEW', 'SHOW VIEW', 'TRIGGER', 'DELETE HISTORY']],
];
const DESC = {
  SELECT: 'Umożliwia odczyt danych.', INSERT: 'Umożliwia wstawianie i zastępowanie danych.', UPDATE: 'Umożliwia zmienianie danych.', DELETE: 'Umożliwia usuwanie danych.',
  FILE: 'Umożliwia importowanie danych z plików i eksportowanie ich do plików.', CREATE: 'Umożliwia tworzenie nowych baz danych i tabel.', ALTER: 'Umożliwia zmienianie struktury istniejących tabel.',
  INDEX: 'Umożliwia tworzenie i usuwanie indeksów.', DROP: 'Umożliwia usuwanie baz danych i tabel.', 'CREATE TEMPORARY TABLES': 'Umożliwia tworzenie tabel tymczasowych.',
  'SHOW VIEW': 'Umożliwia wykonywanie zapytań SHOW CREATE VIEW.', 'CREATE ROUTINE': 'Umożliwia tworzenie procedur składowanych.', 'ALTER ROUTINE': 'Umożliwia zmienianie i usuwanie procedur składowanych.',
  EXECUTE: 'Umożliwia wykonywanie procedur składowanych.', 'CREATE VIEW': 'Umożliwia tworzenie nowych widoków.', EVENT: 'Umożliwia ustawianie zdarzeń dla harmonogramu zdarzeń.', TRIGGER: 'Umożliwia tworzenie i usuwanie wyzwalaczy.',
  GRANT: 'Umożliwia dodawanie użytkowników i uprawnień bez przeładowywania tabel uprawnień.', SUPER: 'Umożliwia nawiązanie połączenia, nawet jeśli osiągnięto maksymalną liczbę połączeń; wymagane do większości operacji administracyjnych.',
  PROCESS: 'Umożliwia przeglądanie procesów wszystkich użytkowników.', RELOAD: 'Umożliwia przeładowywanie ustawień serwera i opróżnianie jego buforów.', SHUTDOWN: 'Umożliwia zamknięcie serwera.',
  'SHOW DATABASES': 'Daje dostęp do pełnej listy baz danych.', 'LOCK TABLES': 'Umożliwia blokowanie tabel dla bieżącego wątku.', REFERENCES: 'Umożliwia tworzenie kluczy obcych.',
  'REPLICATION CLIENT': 'Daje użytkownikowi prawo pytania, gdzie są serwery główne/podrzędne.', 'REPLICATION SLAVE': 'Wymagane dla replikacji serwerów podrzędnych.', 'CREATE USER': 'Umożliwia tworzenie, usuwanie i zmienianie nazw kont użytkowników.',
  'DELETE HISTORY': 'Umożliwia usuwanie historycznych wierszy.',
};
const LIMITS = 'MAX_QUERIES_PER_HOUR 0 MAX_CONNECTIONS_PER_HOUR 0 MAX_UPDATES_PER_HOUR 0 MAX_USER_CONNECTIONS 0';
const acc = (u, hst) => `'${String(u).replace(/'/g, "\\'")}'@'${String(hst).replace(/'/g, "\\'")}'`;
const accTxt = (u, hst) => `'${u}'@'${hst}'`;

function privSummary(set, level, grant = false) {
  const valid = LEVEL_PRIVS[level];
  let t;
  if (!set.size) t = 'USAGE';
  else if (valid.every((p) => set.has(p))) t = 'ALL PRIVILEGES';
  else t = valid.filter((p) => set.has(p)).join(', ');
  return t;
}

// zestaw pól wyboru uprawnień
function privBoxes(groups, current, grant) {
  const boxes = [];
  const all = h('input', { type: 'checkbox', onchange: (e) => boxes.forEach((b) => { b.checked = e.target.checked; }) });
  const fsets = groups.map(([name, privs]) => fieldset(h('span', name, ' ', h('input', { type: 'checkbox', title: 'Zaznacz/odznacz grupę', onchange: (e) => boxes.filter((b) => privs.includes(b._p)).forEach((b) => { b.checked = e.target.checked; }) })),
    privs.map((p) => {
      const cb = h('input', { type: 'checkbox', checked: p === 'GRANT' ? !!grant : current.has(p) });
      cb._p = p;
      boxes.push(cb);
      return h('div.priv', h('label', { title: DESC[p] || '' }, cb, ' ', h('code', p)));
    })));
  const el = h('div.privs', h('div.form-row', h('label', all, ' Zaznacz wszystko')), msg('notice', 'Uwaga: Uprawnienia MySQL są oznaczone w języku angielskim.'), h('div.priv-groups', fsets));
  return {
    el,
    privs: () => boxes.filter((b) => b.checked && b._p !== 'GRANT').map((b) => b._p),
    grant: () => boxes.some((b) => b.checked && b._p === 'GRANT'),
  };
}

function privList(privs, level) {
  const valid = LEVEL_PRIVS[level];
  if (!privs.length) return 'USAGE';
  if (valid.every((p) => privs.includes(p))) return 'ALL PRIVILEGES';
  return valid.filter((p) => privs.includes(p)).join(', ');
}

function grantSqlGlobal(u, hst, privs, grant) {
  return `GRANT ${privList(privs, 'global')} ON *.* TO ${acc(u, hst)} REQUIRE NONE WITH ${grant ? 'GRANT OPTION ' : ''}${LIMITS};`;
}

// wykonanie z ukrytym hasłem w wyświetlanym zapytaniu
function runMasked(pma, sql, shown, okText, back) {
  const res = pma.run(sql);
  if (res.some((r) => r.kind === 'error')) {
    const e = res.find((r) => r.kind === 'error');
    e.sql = e.sql.replace(/PASSWORD\('(?:[^'\\]|\\.)*'\)/g, "PASSWORD('***')");
    back({ results: [e] });
    return false;
  }
  back({ flash: [msg('success', okText)], createdSql: shown });
  return true;
}

function flash(st, pma) {
  const out = [];
  if (st.flash) out.push(...st.flash);
  if (st.createdSql) out.push(sqlBox(pma, st.createdSql, {}));
  if (st.results) out.push(renderResults(pma, st.results, {}));
  return out;
}

// ---------------------------------------------------------------- przegląd kont
export function pageUsers(pma, ctx) {
  if (ctx.params.adduser) return pageAddUser(pma, ctx);
  const st = ctx.state || {};
  const users = [...pma.server.users].sort((a, b) => a.user.localeCompare(b.user) || a.host.localeCompare(b.host));
  const checks = [];
  const tb = h('tbody', users.map((a, i) => {
    const cb = h('input', { type: 'checkbox', 'aria-label': `Zaznacz ${a.user}@${a.host}` });
    cb._a = a;
    checks.push(cb);
    const isRoot = a.user === 'root';
    return h('tr' + (i % 2 ? '.even' : '.odd'), h('td', cb), h('td', a.user === '' ? h('span.danger', 'Dowolny') : a.user), h('td', h('code', a.host)),
      h('td', a.auth ? 'Tak' : h('span.danger', 'Nie')), h('td', h('code', privSummary(a.global, 'global'))), h('td', a.grant ? 'Tak' : 'Nie'),
      h('td.acts', link('Edytuj uprawnienia', () => pma.go('/server/user-edit', { username: a.user, hostname: a.host }), 'edit'), ' ',
        link('Eksport', () => exportGrants(pma, a.user, a.host), 'export'), ' ',
        isRoot ? null : link(a.locked ? 'Odblokuj' : 'Zablokuj', () => {
          const sql = `ALTER USER ${acc(a.user, a.host)} ACCOUNT ${a.locked ? 'UNLOCK' : 'LOCK'};`;
          const res = pma.run(sql);
          pma.go('/server/privileges', {}, res[0].kind === 'error' ? { results: res } : { flash: [msg('success', `Konto ${accTxt(a.user, a.host)} zostało ${a.locked ? 'odblokowane' : 'zablokowane'}.`)], createdSql: sql });
        }, a.locked ? 'unlock' : 'lock')));
  }));
  const dropDbs = h('input', { type: 'checkbox' });
  const drop = async () => {
    const sel2 = checks.filter((c) => c.checked).map((c) => c._a);
    if (!sel2.length) { pma.wm.alert('Nie wybrano żadnego konta użytkownika.', { title: 'phpMyAdmin', container: pma.browser.viewport }); return; }
    if (sel2.some((a) => a.user === 'root' && a.host === 'localhost')) {
      if (!(await pma.confirm('Zaznaczono konto root@localhost, którego używa phpMyAdmin. Po jego usunięciu phpMyAdmin przestanie działać. Kontynuować?'))) return;
    }
    let sql = `DROP USER ${sel2.map((a) => acc(a.user, a.host)).join(', ')};`;
    if (dropDbs.checked) sql += '\n' + [...new Set(sel2.map((a) => a.user))].filter((u) => pma.server.getDb(u) && !isSystemDb(u)).map((u) => `DROP DATABASE ${qi(u)};`).join('\n');
    if (!(await pma.confirm('Czy na pewno chcesz wykonać następujące zapytanie?', sql.trim()))) return;
    const res = pma.run(sql.trim());
    pma.go('/server/privileges', {}, res.some((r) => r.kind === 'error') ? { results: res } : { flash: [msg('success', 'Wybrani użytkownicy zostali usunięci pomyślnie.')], createdSql: sql.trim() });
  };
  return h('div.users-page', ...flash(st, pma),
    h('h2', icon('users'), 'Przegląd kont użytkowników'),
    h('div.grid-scroll', h('table.pma-table.users', h('thead', h('tr', ['', 'Nazwa użytkownika', 'Nazwa hosta', 'Hasło', 'Globalne uprawnienia', 'Grant', 'Działanie'].map((x) => h('th', x)))), tb)),
    h('div.grid-sel', h('label', h('input', { type: 'checkbox', onchange: (e) => checks.forEach((c) => { c.checked = e.target.checked; }) }), ' Zaznacz wszystko')),
    fieldset('Nowy', h('p', link('Dodaj konto użytkownika', () => pma.go('/server/privileges', { adduser: 1 }), 'plus'))),
    fieldset(h('span', icon('drop'), 'Usuń wybrane konta użytkowników'), h('p', '(Odbierz wszystkie aktywne uprawnienia użytkownikom, a następnie ich usuń.)'),
      h('div.form-row', h('label', dropDbs, ' Usuń bazy danych o takich samych nazwach jak użytkownicy.')), h('div.form-btns', btn('Wykonaj', drop))),
    msg('notice', 'Uwaga: phpMyAdmin pobiera uprawnienia użytkowników bezpośrednio z tabel uprawnień MySQL. Zawartość tych tabel może się różnić od uprawnień, z których korzysta serwer, jeśli zostały one ręcznie zmienione.'));
}

function exportGrants(pma, user, host) {
  const lines = grantsFor(pma.server, user, host) || [];
  const ta = h('textarea.dump-out.small', { readOnly: true, rows: Math.min(12, lines.length + 3) });
  ta.value = `# Uprawnienia dla ${accTxt(user, host)}\n\n` + lines.map((l) => l + ';').join('\n\n');
  pma.wm.alert(ta, { title: `Konto użytkownika ${accTxt(user, host)}`, container: pma.browser.viewport });
}

// ---------------------------------------------------------------- dodawanie konta
function pageAddUser(pma, ctx) {
  const st = ctx.state || {};
  const forDb = ctx.params.dbname || null;
  const userMode = sel([['any', 'Dowolny użytkownik'], ['text', 'Użyj pola tekstowego']], 'text', { 'aria-label': 'Nazwa użytkownika – tryb' });
  const user = h('input.pma-inp', { type: 'text', value: st.user || '', 'aria-label': 'Nazwa użytkownika', autocomplete: 'off' });
  userMode.addEventListener('change', () => { user.disabled = userMode.value === 'any'; if (user.disabled) user.value = ''; });
  const hostMode = sel([['%', 'Dowolny host'], ['localhost', 'Host lokalny'], ['PC-INF03', 'Ten host'], ['text', 'Użyj pola tekstowego']], st.hostMode || '%', { 'aria-label': 'Nazwa hosta – tryb' });
  const host = h('input.pma-inp', { type: 'text', value: st.host !== undefined ? st.host : '%', 'aria-label': 'Nazwa hosta' });
  hostMode.addEventListener('change', () => { if (hostMode.value !== 'text') host.value = hostMode.value; });
  host.addEventListener('input', () => { hostMode.value = 'text'; });
  const pwMode = sel([['none', 'Brak hasła'], ['text', 'Użyj pola tekstowego']], 'text', { 'aria-label': 'Hasło – tryb' });
  const pw = h('input.pma-inp', { type: 'password', 'aria-label': 'Hasło', autocomplete: 'new-password' });
  const pw2 = h('input.pma-inp', { type: 'password', 'aria-label': 'Powtórz hasło', autocomplete: 'new-password' });
  pwMode.addEventListener('change', () => { pw.disabled = pw2.disabled = pwMode.value === 'none'; });
  const gen = h('input.pma-inp', { type: 'text', readOnly: true, 'aria-label': 'Wygenerowane hasło' });
  const strength = h('span.pw-strength');
  pw.addEventListener('input', () => { const n = pw.value.length; strength.textContent = !n ? '' : n < 6 ? 'Bardzo słabe' : n < 10 ? 'Dobre' : 'Silne'; });
  const createDb = h('input', { type: 'checkbox' });
  const wildDb = h('input', { type: 'checkbox' });
  const thisDb = forDb ? h('input', { type: 'checkbox', checked: true }) : null;
  const privs = privBoxes(GLOBAL_GROUPS, new Set(), false);
  const buildSql = (mask) => {
    const u = userMode.value === 'any' ? '' : user.value.trim();
    const hst = host.value.trim() || '%';
    const P = pwMode.value === 'none' || !pw.value ? null : pw.value;
    const parts = [];
    parts.push(P === null ? `CREATE USER ${acc(u, hst)};` : `CREATE USER ${acc(u, hst)} IDENTIFIED VIA mysql_native_password USING ${mask ? "'***'" : `PASSWORD(${qs(P)})`};`);
    parts.push(grantSqlGlobal(u, hst, privs.privs(), privs.grant()));
    if (createDb.checked) parts.push(`CREATE DATABASE IF NOT EXISTS ${qi(u)};`, `GRANT ALL PRIVILEGES ON ${qi(u)}.* TO ${acc(u, hst)};`);
    if (wildDb.checked) parts.push(`GRANT ALL PRIVILEGES ON ${qi(u.replace(/_/g, '\\_') + '\\_%')}.* TO ${acc(u, hst)};`);
    if (thisDb && thisDb.checked) parts.push(`GRANT ALL PRIVILEGES ON ${qi(forDb)}.* TO ${acc(u, hst)};`);
    return parts.join('');
  };
  const submit = () => {
    if (userMode.value === 'text' && !user.value.trim()) { pma.wm.alert('Nazwa użytkownika jest pusta!', { title: 'phpMyAdmin', container: pma.browser.viewport }); return; }
    if (pwMode.value === 'text' && pw.value !== pw2.value) { pma.wm.alert('Hasła nie są identyczne!', { title: 'phpMyAdmin', container: pma.browser.viewport }); return; }
    const sql = buildSql(false);
    runMasked(pma, sql, buildSql(true), 'Dodałeś nowego użytkownika.', (state) => {
      if (state.results) pma.browser.navigate(pma.url('/server/privileges', { adduser: 1, ...(forDb ? { dbname: forDb } : {}) }), { state: { ...state, user: user.value, host: host.value, hostMode: hostMode.value }, replace: true });
      else pma.go('/server/privileges', {}, state);
    });
  };
  return h('div.adduser', ...flash(st, pma),
    h('h2', icon('users'), 'Dodaj konto użytkownika'),
    fieldset('Dane użytkownika', h('table.opts-tbl', h('tbody',
      h('tr', h('td', 'Nazwa użytkownika:'), h('td', userMode), h('td', user)),
      h('tr', h('td', 'Nazwa hosta:'), h('td', hostMode), h('td', host, ' ', icon('help'))),
      h('tr', h('td', 'Hasło:'), h('td', pwMode), h('td', pw, ' Siła: ', strength)),
      h('tr', h('td', 'Powtórz:'), h('td'), h('td', pw2)),
      h('tr', h('td', 'Wtyczka uwierzytelniania'), h('td'), h('td', sel([['mysql_native_password', 'Natywne uwierzytelnianie MySQL']], 'mysql_native_password'))),
      h('tr', h('td', 'Wygeneruj hasło:'), h('td', btn('Generuj', () => {
        const chars = 'abcdefghijkmnopqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';
        let s = '';
        for (let i = 0; i < 16; i++) s += chars[Math.floor(Math.random() * chars.length)];
        gen.value = s; pw.value = s; pw2.value = s; pwMode.value = 'text'; pw.disabled = pw2.disabled = false;
      })), h('td', gen))))),
    fieldset('Baza danych dla konta użytkownika',
      h('div.form-row', h('label', createDb, ' Utwórz bazę danych z taką samą nazwą i przyznaj wszystkie uprawnienia.')),
      h('div.form-row', h('label', wildDb, ' Przyznaj wszystkie uprawienia do baz danych o nazwach pasujących do maski (nazwaużytkownika\\_%).')),
      thisDb ? h('div.form-row', h('label', thisDb, ` Przyznaj wszystkie uprawnienia do bazy danych ${forDb}.`)) : null),
    fieldset('Globalne uprawnienia', privs.el),
    fieldset('Ograniczenia zasobów', h('p.muted', 'Uwaga: Ustawienie tych opcji na 0 (zero) usuwa ograniczenie.'),
      ['MAX QUERIES PER HOUR', 'MAX UPDATES PER HOUR', 'MAX CONNECTIONS PER HOUR', 'MAX USER_CONNECTIONS'].map((n) => h('div.form-row', h('label', h('code', n), ' ', h('input.pma-inp.sm', { type: 'number', value: 0, min: 0, disabled: true }))))),
    h('div.form-btns', btn('Podgląd SQL', () => pma.wm.alert(h('pre.pma-confirm-sql', highlightSql(buildSql(true).replace(/;(?=.)/g, ';\n'))), { title: 'Podgląd SQL', container: pma.browser.viewport })), ' ', btn('Wykonaj', submit, 'primary')));
}

// ---------------------------------------------------------------- edycja konta
export function pageUserEdit(pma, ctx) {
  const st = ctx.state || {};
  const u = ctx.params.username ?? '';
  const hst = ctx.params.hostname ?? '%';
  const a = pma.server.users.find((x) => x.user === u && x.host === String(hst).toLowerCase());
  if (!a) return h('div', ...flash(st, pma), msg('error', `Konto ${accTxt(u, hst)} nie istnieje.`), h('p', link('Przegląd kont użytkowników', () => pma.go('/server/privileges'), 'users')));
  const dbname = ctx.params.dbname || null;
  const tablename = ctx.params.tablename || null;
  const tab = st.tab || ctx.params.tab || (dbname ? 'db' : 'global');
  const P = { username: a.user, hostname: a.host };
  const tabs = h('div.subtabs',
    [['global', 'Globalne', 'users'], ['db', 'Baza danych', 'db'], ['password', 'Zmień hasło', 'lock'], ['login', 'Konto logowania', 'rename']].map(([k, label, ic]) =>
      h('a' + (tab === k ? '.active' : ''), { href: '#', onclick: (e) => { e.preventDefault(); pma.go('/server/user-edit', { ...P, tab: k }); } }, icon(ic), label)));
  const out = h('div.user-edit', ...flash(st, pma), tabs);
  const back = (params) => (state) => pma.go('/server/user-edit', { ...P, ...params }, state);
  const title = `Edytuj uprawnienia: Konto użytkownika ${accTxt(a.user, a.host)}`;

  if (tab === 'global') {
    out.append(h('h2', icon('users'), title));
    const privs = privBoxes(GLOBAL_GROUPS, a.global, a.grant);
    const buildSql = () => `REVOKE ALL PRIVILEGES ON *.* FROM ${acc(a.user, a.host)}; REVOKE GRANT OPTION ON *.* FROM ${acc(a.user, a.host)}; ${grantSqlGlobal(a.user, a.host, privs.privs(), privs.grant())}`;
    out.append(fieldset('Globalne uprawnienia', privs.el),
      h('div.form-btns', btn('Podgląd SQL', () => pma.wm.alert(h('pre.pma-confirm-sql', highlightSql(buildSql().replace(/; /g, ';\n'))), { title: 'Podgląd SQL', container: pma.browser.viewport })), ' ',
        btn('Wykonaj', () => runMasked(pma, buildSql().replace(/; /g, ';\n'), buildSql(), `Zaktualizowano uprawnienia dla ${accTxt(a.user, a.host)}.`, back({})), 'primary')));
    return out;
  }

  if (tab === 'db') {
    if (dbname && tablename) return out.append(tablePrivForm(pma, a, dbname, tablename, back)), out;
    if (dbname) return out.append(dbPrivForm(pma, a, dbname, back)), out;
    out.append(h('h2', icon('db'), title));
    const grants = pma.server.dbGrants.filter((g) => g.user === a.user && g.host === a.host);
    const tb = h('tbody');
    for (const g of grants) {
      const tableSpecific = pma.server.tableGrants.some((t) => t.user === a.user && t.host === a.host && t.db === g.db);
      tb.append(h('tr', h('td', g.db), h('td', h('code', privSummary(g.privs, 'db'))), h('td', g.grant ? 'Tak' : 'Nie'), h('td', tableSpecific ? 'Tak' : 'Nie'),
        h('td.acts', link('Edytuj uprawnienia', () => pma.go('/server/user-edit', { ...P, tab: 'db', dbname: g.db }), 'edit'), ' ',
          link('Odbierz', () => {
            const sql = `REVOKE ALL PRIVILEGES ON ${qi(g.db)}.* FROM ${acc(a.user, a.host)};` + (g.grant ? ` REVOKE GRANT OPTION ON ${qi(g.db)}.* FROM ${acc(a.user, a.host)};` : '');
            runMasked(pma, sql.replace(/; /g, ';\n'), sql, `Masz cofnięte uprawnienia dla ${accTxt(a.user, a.host)}.`, back({ tab: 'db' }));
          }, 'drop', 'danger'))));
    }
    // tabele z uprawnieniami bez uprawnień do całej bazy
    for (const t of pma.server.tableGrants.filter((x) => x.user === a.user && x.host === a.host && !grants.some((g) => g.db === x.db))) {
      tb.append(h('tr', h('td', t.db), h('td', h('code', 'USAGE')), h('td', 'Nie'), h('td', 'Tak'), h('td.acts', link('Edytuj uprawnienia', () => pma.go('/server/user-edit', { ...P, tab: 'db', dbname: t.db }), 'edit'))));
    }
    if (!tb.childNodes.length) tb.append(h('tr', h('td', { colspan: 5 }, h('i', 'Brak'))));
    const dbSel = h('select.pma-sel', { multiple: true, size: 6, 'aria-label': 'Bazy danych' }, pma.dbNames().filter((d) => d !== 'information_schema' && d !== 'performance_schema').map((d) => h('option', { value: d }, d)));
    const wild = h('input.pma-inp', { type: 'text', placeholder: 'lub wpisz nazwę / wzorzec, np. sklep_%', 'aria-label': 'Wzorzec bazy danych' });
    out.append(fieldset('Uprawnienia specyficzne dla baz danych', h('table.pma-table', h('thead', h('tr', ['Baza danych', 'Uprawnienia', 'Grant', 'Specyficzne dla tabeli', 'Działanie'].map((x) => h('th', x)))), tb)),
      fieldset('Dodaj uprawnienia do następujących baz danych:', h('div.form-row', dbSel, ' ', wild), h('p.muted', 'Znaki wieloznaczne _ i % powinny być poprzedzone \\, aby użyć ich dosłownie.'),
        h('div.form-btns', btn('Wykonaj', () => {
          const d = wild.value.trim() || (dbSel.selectedOptions[0] && dbSel.selectedOptions[0].value);
          if (d) pma.go('/server/user-edit', { ...P, tab: 'db', dbname: d });
        }, 'primary'))));
    return out;
  }

  if (tab === 'password') {
    const none = h('input', { type: 'radio', name: 'pwmode' });
    const withPw = h('input', { type: 'radio', name: 'pwmode', checked: true });
    const pw = h('input.pma-inp', { type: 'password', 'aria-label': 'Hasło', autocomplete: 'new-password' });
    const pw2 = h('input.pma-inp', { type: 'password', 'aria-label': 'Powtórz hasło', autocomplete: 'new-password' });
    pw.addEventListener('focus', () => { withPw.checked = true; });
    out.append(h('h2', icon('lock'), title), fieldset('Zmień hasło',
      h('div.form-row', h('label', none, ' Brak hasła')),
      h('div.form-row', h('label', withPw, ' Hasło: '), pw, ' ', h('label', 'Powtórz: ', pw2)),
      h('div.form-row', h('label', 'Hashowanie hasła: ', sel([['mysql_native_password', 'Natywne uwierzytelnianie MySQL']], 'mysql_native_password')))),
    h('div.form-btns', btn('Wykonaj', () => {
      if (withPw.checked && pw.value !== pw2.value) { pma.wm.alert('Hasła nie są identyczne!', { title: 'phpMyAdmin', container: pma.browser.viewport }); return; }
      const real = none.checked || !pw.value ? `SET PASSWORD FOR ${acc(a.user, a.host)} = '';` : `SET PASSWORD FOR ${acc(a.user, a.host)} = PASSWORD(${qs(pw.value)});`;
      const shown = none.checked || !pw.value ? real : `SET PASSWORD FOR ${acc(a.user, a.host)} = PASSWORD('***');`;
      const isPmaRoot = a.user === 'root' && a.host === 'localhost' && !none.checked && pw.value;
      const ok = runMasked(pma, real, shown, `Hasło dla ${accTxt(a.user, a.host)} zostało zmienione.`, back({ tab: 'password' }));
      if (ok && isPmaRoot) {
        pma.wm.alert('Zmieniono hasło konta root@localhost. W prawdziwym XAMPP phpMyAdmin (konfiguracja „config”, bez hasła) przestałby się teraz łączyć z serwerem – trzeba by wpisać nowe hasło w pliku config.inc.php. W symulatorze phpMyAdmin dalej działa, ale konsola „mysql -u root” będzie wymagać hasła (-p).', { title: 'Uwaga', container: pma.browser.viewport });
      }
    }, 'primary')));
    return out;
  }

  // konto logowania (zmiana nazwy / kopia)
  const nu = h('input.pma-inp', { type: 'text', value: a.user, 'aria-label': 'Nazwa użytkownika' });
  const nh = h('input.pma-inp', { type: 'text', value: a.host, 'aria-label': 'Nazwa hosta' });
  const modes = [['keep', 'Zachowaj stare konto (utwórz kopię z tymi samymi uprawnieniami).'], ['rename', 'Usuń stare konto z tabel użytkownika (zmień nazwę konta – RENAME USER).']].map(([v, l], i) => ({ v, r: h('input', { type: 'radio', name: 'loginmode', value: v, checked: i === 1 }), l }));
  out.append(h('h2', icon('rename'), title), fieldset('Zmień dane logowania / Skopiuj konto użytkownika',
    h('table.opts-tbl', h('tbody', h('tr', h('td', 'Nazwa użytkownika:'), h('td', nu)), h('tr', h('td', 'Nazwa hosta:'), h('td', nh)))),
    h('div', modes.map((m) => h('div.form-row', h('label', m.r, ' ', m.l))))),
  h('div.form-btns', btn('Wykonaj', () => {
    const mode = modes.find((m) => m.r.checked).v;
    const to = acc(nu.value.trim(), nh.value.trim() || '%');
    let sql;
    if (mode === 'rename') sql = `RENAME USER ${acc(a.user, a.host)} TO ${to};`;
    else {
      const lines = grantsFor(pma.server, a.user, a.host) || [];
      const fromRe = new RegExp(' TO `' + a.user.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '`@`' + a.host.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '`', 'g');
      sql = [`CREATE USER ${to}${a.auth ? ` IDENTIFIED BY PASSWORD '${a.auth}'` : ''};`, ...lines.filter((l) => !l.startsWith('GRANT PROXY')).map((l) => l.replace(fromRe, ' TO ' + to).replace(/ IDENTIFIED BY PASSWORD '[^']*'/, '') + ';')].join('\n');
    }
    const res = pma.run(sql);
    if (res.some((r) => r.kind === 'error')) { pma.go('/server/user-edit', { ...P, tab: 'login' }, { results: res }); return; }
    pma.go('/server/privileges', {}, { flash: [msg('success', mode === 'rename' ? `Zmieniono nazwę konta ${accTxt(a.user, a.host)}.` : 'Dodałeś nowego użytkownika.')], createdSql: sql });
  }, 'primary')));
  return out;
}

function dbPrivForm(pma, a, dbname, back) {
  const g = pma.server.dbGrants.find((x) => x.user === a.user && x.host === a.host && x.db === dbname);
  const privs = privBoxes(DB_GROUPS, g ? g.privs : new Set(), g ? g.grant : false);
  const buildSql = () => {
    const parts = [];
    if (g) parts.push(`REVOKE ALL PRIVILEGES ON ${qi(dbname)}.* FROM ${acc(a.user, a.host)};`);
    if (g && g.grant) parts.push(`REVOKE GRANT OPTION ON ${qi(dbname)}.* FROM ${acc(a.user, a.host)};`);
    const p = privs.privs();
    if (p.length || privs.grant()) parts.push(`GRANT ${privList(p, 'db')} ON ${qi(dbname)}.* TO ${acc(a.user, a.host)}${privs.grant() ? ' WITH GRANT OPTION' : ''};`);
    return parts.join(' ');
  };
  const tbls = pma.server.getDb(dbname) ? [...pma.server.getDb(dbname).tables.values()].filter((t) => t.kind === 'BASE TABLE').map((t) => t.name).sort() : [];
  const tg = pma.server.tableGrants.filter((x) => x.user === a.user && x.host === a.host && x.db === dbname);
  const tsel = sel([['', '']].concat(tbls.map((t) => [t, t])), '', { 'aria-label': 'Tabela' });
  return h('div',
    h('h2', icon('db'), `Edytuj uprawnienia: Konto użytkownika ${accTxt(a.user, a.host)} - Baza danych ${dbname}`),
    fieldset('Uprawnienia specyficzne dla bazy danych', privs.el),
    h('div.form-btns', btn('Podgląd SQL', () => pma.wm.alert(h('pre.pma-confirm-sql', highlightSql(buildSql().replace(/; /g, ';\n') || '-- brak zmian')), { title: 'Podgląd SQL', container: pma.browser.viewport })), ' ',
      btn('Wykonaj', () => {
        const sql = buildSql();
        if (!sql) { pma.wm.alert('Nie zaznaczono żadnych uprawnień.', { title: 'phpMyAdmin', container: pma.browser.viewport }); return; }
        runMasked(pma, sql.replace(/; /g, ';\n'), sql, `Zaktualizowano uprawnienia dla ${accTxt(a.user, a.host)}.`, back({ tab: 'db', dbname }));
      }, 'primary')),
    fieldset('Uprawnienia specyficzne dla tabel',
      h('table.pma-table', h('thead', h('tr', h('th', 'Tabela'), h('th', 'Uprawnienia'), h('th', 'Grant'), h('th', 'Działanie'))),
        h('tbody', tg.length ? tg.map((t) => h('tr', h('td', t.table), h('td', h('code', privSummary(t.privs, 'table') + (t.cols.size ? ' + kolumny: ' + [...t.cols].map(([p, c]) => `${p} (${[...c].join(', ')})`).join(', ') : ''))), h('td', t.grant ? 'Tak' : 'Nie'),
          h('td', link('Edytuj uprawnienia', () => pma.go('/server/user-edit', { username: a.user, hostname: a.host, tab: 'db', dbname, tablename: t.table }), 'edit')))) : h('tr', h('td', { colspan: 4 }, h('i', 'Brak'))))),
      h('div.form-row', 'Dodaj uprawnienia do następującej tabeli: ', tsel, ' ', btn('Wykonaj', () => { if (tsel.value) pma.go('/server/user-edit', { username: a.user, hostname: a.host, tab: 'db', dbname, tablename: tsel.value }); }))),
    h('p', link('Wróć do listy baz danych', () => pma.go('/server/user-edit', { username: a.user, hostname: a.host, tab: 'db' }), 'arrowL')));
}

function tablePrivForm(pma, a, dbname, tablename, back) {
  const g = pma.server.tableGrants.find((x) => x.user === a.user && x.host === a.host && x.db === dbname && x.table === tablename.toLowerCase());
  const privs = privBoxes(TABLE_GROUPS, g ? g.privs : new Set(), g ? g.grant : false);
  const buildSql = () => {
    const parts = [];
    if (g && g.privs.size) parts.push(`REVOKE ${[...g.privs].join(', ')} ON ${qi(dbname)}.${qi(tablename)} FROM ${acc(a.user, a.host)};`);
    if (g && g.grant) parts.push(`REVOKE GRANT OPTION ON ${qi(dbname)}.${qi(tablename)} FROM ${acc(a.user, a.host)};`);
    const p = privs.privs();
    if (p.length || privs.grant()) parts.push(`GRANT ${privList(p, 'table')} ON ${qi(dbname)}.${qi(tablename)} TO ${acc(a.user, a.host)}${privs.grant() ? ' WITH GRANT OPTION' : ''};`);
    return parts.join(' ');
  };
  return h('div',
    h('h2', icon('table'), `Edytuj uprawnienia: Konto użytkownika ${accTxt(a.user, a.host)} - Tabela ${dbname}.${tablename}`),
    g && g.cols.size ? msg('notice', 'To konto ma też uprawnienia do pojedynczych kolumn: ' + [...g.cols].map(([p, c]) => `${p} (${[...c].join(', ')})`).join(', ') + '. Uprawnienia do kolumn zmienisz w zakładce SQL (GRANT / REVOKE z listą kolumn).') : null,
    fieldset('Uprawnienia specyficzne dla tabeli', privs.el),
    h('div.form-btns', btn('Podgląd SQL', () => pma.wm.alert(h('pre.pma-confirm-sql', highlightSql(buildSql().replace(/; /g, ';\n') || '-- brak zmian')), { title: 'Podgląd SQL', container: pma.browser.viewport })), ' ',
      btn('Wykonaj', () => {
        const sql = buildSql();
        if (!sql) { pma.wm.alert('Nie zaznaczono żadnych uprawnień.', { title: 'phpMyAdmin', container: pma.browser.viewport }); return; }
        runMasked(pma, sql.replace(/; /g, ';\n'), sql, `Zaktualizowano uprawnienia dla ${accTxt(a.user, a.host)}.`, back({ tab: 'db', dbname, tablename }));
      }, 'primary')),
    h('p', link(`Wróć do bazy ${dbname}`, () => pma.go('/server/user-edit', { username: a.user, hostname: a.host, tab: 'db', dbname }), 'arrowL')));
}

// ---------------------------------------------------------------- uprawnienia z poziomu bazy / tabeli
export function pageDbPrivileges(pma, ctx) {
  const { db, table } = ctx;
  const st = ctx.state || {};
  const rows = [];
  for (const a of pma.server.users) {
    if (a.global.size) rows.push({ a, type: 'globalny', privs: privSummary(a.global, 'global'), grant: a.grant, edit: {} });
  }
  for (const g of pma.server.dbGrants) {
    if (g.db === db || wildMatch(g.db, db)) {
      const a = pma.server.users.find((x) => x.user === g.user && x.host === g.host);
      if (a) rows.push({ a, type: g.db === db ? 'specyficzny dla bazy danych' : 'znak globalny', privs: privSummary(g.privs, 'db'), grant: g.grant, edit: { tab: 'db', dbname: g.db } });
    }
  }
  if (table) {
    for (const g of pma.server.tableGrants) {
      if (g.db === db && g.table === table.toLowerCase()) {
        const a = pma.server.users.find((x) => x.user === g.user && x.host === g.host);
        if (a) rows.push({ a, type: 'specyficzny dla tabeli', privs: privSummary(g.privs, 'table') + (g.cols.size ? ' (+ kolumny)' : ''), grant: g.grant, edit: { tab: 'db', dbname: db, tablename: g.table } });
      }
    }
  }
  rows.sort((x, y) => x.a.user.localeCompare(y.a.user) || x.a.host.localeCompare(y.a.host));
  return h('div', ...flash(st, pma),
    h('h2', icon('users'), table ? `Użytkownicy mający dostęp do „${db}.${table}”` : `Użytkownicy mający dostęp do „${db}”`),
    h('div.grid-scroll', h('table.pma-table', h('thead', h('tr', ['Nazwa użytkownika', 'Nazwa hosta', 'Typ', 'Uprawnienia', 'Grant', 'Działanie'].map((x) => h('th', x)))),
      h('tbody', rows.map((r, i) => h('tr' + (i % 2 ? '.even' : '.odd'), h('td', r.a.user || h('span.danger', 'Dowolny')), h('td', h('code', r.a.host)), h('td', r.type), h('td', h('code', r.privs)), h('td', r.grant ? 'Tak' : 'Nie'),
        h('td.acts', link('Edytuj uprawnienia', () => pma.go('/server/user-edit', { username: r.a.user, hostname: r.a.host, ...r.edit }), 'edit'), ' ', link('Eksport', () => exportGrants(pma, r.a.user, r.a.host), 'export'))))))),
    fieldset('Nowy', h('p', link('Dodaj konto użytkownika', () => pma.go('/server/privileges', { adduser: 1, dbname: db }), 'plus'))));
}
