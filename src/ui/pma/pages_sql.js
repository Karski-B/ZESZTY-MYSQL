// phpMyAdmin: strona główna, Bazy danych, zakładka SQL, przeglądanie tabeli i strony informacyjne serwera.

import { h, clear, icon, fmt } from '../dom.js';
import { msg, fieldset, sel, btn, link, sqlEditor, qi, isSystemDb, highlightSql, nPl } from './core.js';
import { renderResults } from './results.js';
import { loadKey, saveKey } from '../store.js';

export const COLLATIONS = ['armscii8_bin', 'armscii8_general_ci', 'ascii_bin', 'ascii_general_ci', 'big5_bin', 'big5_chinese_ci', 'binary', 'cp1250_bin', 'cp1250_croatian_ci', 'cp1250_czech_cs', 'cp1250_general_ci', 'cp1250_polish_ci', 'cp852_bin', 'cp852_general_ci', 'latin1_bin', 'latin1_general_ci', 'latin1_swedish_ci', 'latin2_bin', 'latin2_general_ci', 'utf8_bin', 'utf8_general_ci', 'utf8_polish_ci', 'utf8_unicode_ci', 'utf8mb4_bin', 'utf8mb4_general_ci', 'utf8mb4_polish_ci', 'utf8mb4_unicode_ci', 'utf8mb4_unicode_520_ci'];
export function collationSelect(value = '', { name = 'collation', empty = true } = {}) {
  const groups = {};
  for (const c of COLLATIONS) { const cs = c === 'binary' ? 'binary' : c.split('_')[0]; (groups[cs] = groups[cs] || []).push(c); }
  const opts = empty ? [['', 'Metoda porównywania napisów']] : [];
  for (const [g, list] of Object.entries(groups)) opts.push({ group: g, options: list.map((c) => [c, c]) });
  return sel(opts, value, { name });
}

function formatSqlText(sql) {
  const kws = ['SELECT', 'FROM', 'WHERE', 'GROUP BY', 'HAVING', 'ORDER BY', 'LIMIT', 'INNER JOIN', 'LEFT JOIN', 'RIGHT JOIN', 'JOIN', 'UNION', 'SET', 'VALUES'];
  let s = sql.replace(/\s+/g, ' ').trim();
  for (const k of kws) s = s.replace(new RegExp('\\s+' + k.replace(' ', '\\s+') + '\\b', 'gi'), '\n' + k);
  return s.replace(/^\s+/, '');
}

// ---------------------------------------------------------------- strona główna
export function pageHome(pma) {
  const coll = pma.app.settings.pmaCollation || 'utf8mb4_unicode_ci';
  const left = h('div.home-col',
    h('div.home-box', h('h2', 'Ustawienia ogólne'), h('ul.home-list',
      h('li', icon('lock'), link('Zmień hasło', () => pma.go('/server/user-edit', { username: 'root', hostname: 'localhost' }, { tab: 'password' }))),
      h('li', icon('charset'), h('label', 'Sortowanie połączenia z serwerem: ', collationSelect(coll, { empty: false }))),
      h('li', icon('gear'), link('Więcej ustawień', () => pma.go('/preferences/manage'))))),
    h('div.home-box', h('h2', 'Ustawienia wyglądu'), h('ul.home-list',
      h('li', icon('charset'), h('label', 'Język - Language ', sel([['pl', 'Polski - Polish']], 'pl'))),
      h('li', icon('designer'), h('label', 'Motyw: ', sel([['pmahomme', 'pmahomme']], 'pmahomme')), ' ', link('Wyświetl wszystko', () => {})),
      h('li', icon('gear'), link('Więcej ustawień', () => pma.go('/preferences/manage'))))));
  const right = h('div.home-col',
    h('div.home-box', h('h2', 'Serwer bazy danych'), h('ul.home-list.info',
      h('li', 'Serwer: 127.0.0.1 via TCP/IP'), h('li', 'Typ serwera: MariaDB'), h('li', 'Połączenie z serwerem: ', h('span.muted', 'SSL nie jest używany')),
      h('li', 'Wersja serwera: 10.4.32-MariaDB - mariadb.org binary distribution'), h('li', 'Wersja protokołu: 10'), h('li', 'Użytkownik: root@localhost'),
      h('li', 'Kodowanie znaków serwera: UTF-8 Unicode (utf8mb4)'))),
    h('div.home-box', h('h2', 'Serwer WWW'), h('ul.home-list.info',
      h('li', 'Apache/2.4.58 (Win64) OpenSSL/3.1.3 PHP/8.2.12'), h('li', 'Wersja klienta bazy danych: libmysql - mysqlnd 8.2.12'), h('li', 'Rozszerzenie PHP: mysqli curl mbstring'), h('li', 'Wersja PHP: 8.2.12'))),
    h('div.home-box', h('h2', 'phpMyAdmin'), h('ul.home-list.info',
      h('li', 'Informacja o wersji: 5.2.1, najnowsza stabilna wersja: 5.2.1'), h('li', link('Dokumentacja', () => pma.app.openCheat())), h('li', link('Oficjalna strona phpMyAdmina', () => pma.browser.navigate('https://www.phpmyadmin.net/'))),
      h('li', link('Współpraca', () => {})), h('li', link('Pomoc techniczna', () => {})), h('li', link('Lista zmian', () => {})), h('li', link('Licencja', () => {})))));
  return h('div',
    h('div.home', left, right),
    msg('notice', 'Twój plik konfiguracyjny zawiera ustawienia (root bez hasła), które odpowiadają domyślnemu, uprzywilejowanemu kontu MySQL. Twój serwer MySQL działa z tymi domyślnymi ustawieniami, jest narażony na włamanie i naprawdę powinieneś naprawić tę lukę w zabezpieczeniach, ustawiając hasło dla użytkownika „root”.'));
}

// ---------------------------------------------------------------- Bazy danych
export function pageDatabases(pma, ctx) {
  const st = ctx.state || {};
  const nameInp = h('input.pma-inp', { type: 'text', placeholder: 'Nazwa bazy danych', 'aria-label': 'Nazwa bazy danych', value: st.name || '' });
  const coll = collationSelect(st.collation || 'utf8mb4_general_ci', { empty: true });
  const create = () => {
    const name = nameInp.value.trim();
    if (!name) { pma.wm.alert('Nazwa bazy danych jest pusta!', { title: 'Błąd', container: pma.browser.viewport }); return; }
    const sql = `CREATE DATABASE ${qi(name)}${coll.value ? ` DEFAULT CHARACTER SET ${coll.value === 'binary' ? 'binary' : coll.value.split('_')[0]} COLLATE ${coll.value}` : ''};`;
    const res = pma.run(sql);
    if (res[0].kind === 'error') { pma.go('/server/databases', {}, { results: res, name, collation: coll.value }); return; }
    pma.go('/database/structure', { db: name.toLowerCase() }, { flash: [msg('success', `Baza danych ${name} została utworzona.`)], createdSql: sql });
  };
  nameInp.addEventListener('keydown', (e) => { if (e.key === 'Enter') create(); });
  const dbs = pma.dbNames();
  const checks = [];
  const tbl = h('table.pma-table.db-list', h('thead', h('tr', h('th'), h('th', 'Baza danych'), h('th', 'Metoda porównywania napisów'), h('th', 'Działanie'))),
    h('tbody', dbs.map((name, i) => {
      const d = pma.server.getDb(name);
      const cb = h('input', { type: 'checkbox', disabled: isSystemDb(name), 'aria-label': 'Zaznacz ' + name });
      cb._db = name;
      checks.push(cb);
      return h('tr' + (i % 2 ? '.even' : '.odd'), h('td', cb), h('td', link(name, () => pma.go('/database/structure', { db: name }))), h('td', d.collation),
        h('td', link('Sprawdź uprawnienia', () => pma.go('/database/privileges', { db: name }), 'users')));
    })),
    h('tfoot', h('tr', h('th'), h('th', `Ogółem: ${dbs.length}`), h('th', 'utf8mb4_general_ci'), h('th'))));
  const dropSelected = async () => {
    const names = checks.filter((c) => c.checked).map((c) => c._db);
    if (!names.length) { pma.wm.alert('Żadna baza danych nie został wybrana.', { title: 'phpMyAdmin', container: pma.browser.viewport }); return; }
    const sql = names.map((n) => `DROP DATABASE ${qi(n)};`).join('\n');
    if (!(await pma.confirm('Czy na pewno chcesz wykonać następujące zapytanie?', sql, { danger: 'Masz zamiar ZNISZCZYĆ całą bazę danych!' }))) return;
    const res = pma.run(sql);
    const ok = res.every((r) => r.kind !== 'error');
    pma.go('/server/databases', {}, ok ? { flash: [msg('success', nPl(names.length, ['%d baza danych została pomyślnie usunięta.', '%d bazy danych zostały pomyślnie usunięte.', '%d baz danych zostało pomyślnie usuniętych.']))] } : { results: res });
  };
  return h('div',
    ...(st.flash || []),
    st.results ? renderResults(pma, st.results) : null,
    h('h2', icon('db'), 'Bazy danych'),
    fieldset(h('span', icon('plus'), 'Utwórz bazę danych'), h('div.form-row', nameInp, ' ', coll, ' ', btn('Utwórz', create, 'primary'))),
    h('div.filters', fieldset('Filtry', h('label', 'Zawierające słowo: ', h('input.pma-inp', { type: 'text', oninput: (e) => {
      const q = e.target.value.toLowerCase();
      tbl.querySelectorAll('tbody tr').forEach((tr) => { tr.style.display = tr.children[1].textContent.toLowerCase().includes(q) ? '' : 'none'; });
    } })))),
    tbl,
    h('div.grid-sel', h('label', h('input', { type: 'checkbox', onchange: (e) => checks.forEach((c) => { if (!c.disabled) c.checked = e.target.checked; }) }), ' Zaznacz wszystko'), h('span.gs-l', 'Z zaznaczonymi:'), link('Usuń', dropSelected, 'drop', 'danger')),
    msg('notice', 'Uwaga: Włączenie statystyk baz danych może spowodować duży ruch pomiędzy serwerem WWW a serwerem MySQL.'),
    h('p', link('Włącz statystyki', () => {})));
}

// ---------------------------------------------------------------- zakładka SQL (serwer / baza / tabela)
export function pageSql(pma, ctx) {
  const { db, table } = ctx;
  const st = ctx.state || {};
  const obj = db && table ? pma.tableObj(db, table) : null;
  let initial = st.sql !== undefined ? st.sql : obj ? `SELECT * FROM ${qi(obj.name)} WHERE 1` : '';
  const editor = sqlEditor({ value: initial, rows: 12, onRun: () => submit() });
  const delim = h('input.pma-inp.sm', { type: 'text', value: ';', size: 3, 'aria-label': 'Separator' });
  const showAgain = h('input', { type: 'checkbox', checked: true });
  const retain = h('input', { type: 'checkbox', checked: !!st.retain });
  const rollback = h('input', { type: 'checkbox' });
  const fk = h('input', { type: 'checkbox', checked: true });
  const submit = () => {
    const sql = editor.value;
    if (!sql.trim()) { pma.wm.alert('Zapytanie jest puste!', { title: 'phpMyAdmin', container: pma.browser.viewport }); return; }
    saveKey('pma.autosave', sql);
    let text = sql;
    if (delim.value && delim.value !== ';') text = `DELIMITER ${delim.value}\n` + sql;
    let res;
    if (rollback.checked) {
      // „Przywróć po zakończeniu”: wykonaj na kopii serwera
      const clone = pma.server.clone();
      const s = clone.createSession({ user: 'root', host: 'localhost', kind: 'pma' });
      if (db) s.currentDb = db;
      res = s.execute(text, { stopOnError: true });
      s.close();
    } else res = pma.run(text, db, { fkChecks: fk.checked });
    pma.go('/sql', table ? { db, table } : db ? { db } : {}, { results: res, sql, retain: retain.checked, showAgain: showAgain.checked, rolledBack: rollback.checked });
  };
  let heading;
  if (obj) heading = `Uruchom zapytanie SQL/zapytania w tabeli ${db}.${obj.name}:`;
  else if (db) heading = `Wykonanie zapytania/zapytań SQL do bazy danych ${db}:`;
  else heading = 'Uruchom zapytanie/zapytania SQL na serwerze “127.0.0.1”:';
  const tools = h('div.sql-buttons');
  if (obj) {
    const cols = obj.kind === 'VIEW' ? pma.viewCols(db, obj).map((c) => c.name) : obj.columns.map((c) => c.name);
    const T = qi(obj.name);
    tools.append(
      btn('SELECT *', () => { editor.value = `SELECT * FROM ${T} WHERE 1`; }),
      btn('SELECT', () => { editor.value = `SELECT ${cols.map(qi).join(', ')} FROM ${T} WHERE 1`; }),
      obj.kind !== 'VIEW' ? btn('INSERT', () => { editor.value = `INSERT INTO ${T}(${cols.map(qi).join(', ')}) VALUES (${cols.map((c, i) => `'[value-${i + 1}]'`).join(',')})`; }) : null,
      obj.kind !== 'VIEW' ? btn('UPDATE', () => { editor.value = `UPDATE ${T} SET ${cols.map((c, i) => `${qi(c)}='[value-${i + 1}]'`).join(',')} WHERE 1`; }) : null,
      obj.kind !== 'VIEW' ? btn('DELETE', () => { editor.value = `DELETE FROM ${T} WHERE 0`; }) : null);
  }
  tools.append(btn('Wyczyść', () => { editor.value = ''; editor.focus(); }), btn('Format', () => { editor.value = formatSqlText(editor.value); }),
    btn('Uzyskaj automatycznie zapisane zapytanie', () => { const q = loadKey('pma.autosave', ''); if (q) editor.value = q; }));
  let side = null;
  if (obj) {
    const cols = obj.kind === 'VIEW' ? pma.viewCols(db, obj).map((c) => c.name) : obj.columns.map((c) => c.name);
    const list = h('select.col-list', { multiple: true, size: 10, 'aria-label': 'Kolumny' }, cols.map((c) => h('option', { value: c }, c)));
    list.addEventListener('dblclick', () => { if (list.value) editor.insert(qi(list.value)); });
    side = h('div.sql-side', h('label', 'Kolumny'), list, btn('<<', () => { const v = [...list.selectedOptions].map((o) => qi(o.value)).join(', '); if (v) editor.insert(v); }));
  }
  const page = h('div.sql-page',
    ...(st.flash || []),
    st.results ? renderResults(pma, st.results, { db, table }) : null,
    h('h3.sql-h', heading, ' ', icon('help')),
    h('div.sql-editor-row', h('div.sql-main', editor.el, tools, h('label.bind', h('input', { type: 'checkbox' }), ' Powiąż parametry')), side),
    h('div.sql-opts', fieldset(null,
      h('div.sql-bm', h('label', 'Dodaj do zakładek to zapytanie SQL: ', h('input.pma-inp', { type: 'text' }))),
      h('div.sql-flags',
        h('label', 'Separator ', delim), h('label', showAgain, ' Pokaż to zapytanie tutaj ponownie'), h('label', retain, ' Zachowaj pole zapytania'),
        h('label', rollback, ' Przywróć po zakończeniu'), h('label', fk, ' Włącz sprawdzanie kluczy obcych')),
      h('div.sql-go', btn('Symuluj zapytanie', () => {
        const clone = pma.server.clone();
        const s = clone.createSession({ user: 'root', host: 'localhost', kind: 'pma' });
        if (db) s.currentDb = db;
        const res = s.execute(editor.value, { stopOnError: true });
        s.close();
        const info = res.map((r) => (r.kind === 'error' ? `#${r.error.code} - ${r.error.message}` : r.kind === 'resultset' ? `Znalezione wiersze: ${r.rows.length}` : `Zmodyfikowane wiersze: ${r.affectedRows}`)).join('\n');
        pma.wm.alert(h('pre.sim-pre', info), { title: 'Wyniki symulacji (bez zmian w bazie)', container: pma.browser.viewport });
      }), ' ', btn('Wykonaj', submit, 'primary')))));
  setTimeout(() => editor.focus(), 30);
  return page;
}

// ---------------------------------------------------------------- /sql: wyniki zapytań i przeglądanie tabeli
export function pageSqlResults(pma, ctx) {
  const { db, table, params } = ctx;
  const st = ctx.state || {};
  const out = h('div');
  if (st.flash) out.append(...st.flash);
  const obj = db && table ? pma.tableObj(db, table) : null;
  if (st.results) {
    if (st.rolledBack) out.append(msg('notice', 'Zapytania zostały wykonane i wycofane („Przywróć po zakończeniu”) – baza nie została zmieniona.'));
    if (st.showAgain !== false && st.sql !== undefined) out.append(queryBoxToggle(pma, ctx, st.sql, !!st.retain));
    out.append(renderResults(pma, st.results, { db, table, rerun: st.sql ? () => pma.go('/sql', table ? { db, table } : db ? { db } : {}, { results: pma.run(st.sql, db), sql: st.sql }) : null }));
    if (obj && st.thenBrowse) out.append(browse(pma, ctx, obj));
    return out;
  }
  if (st.sql) {
    // zapamiętanie wyniku w historii przeglądarki – „Wstecz” nie wykona zapytania ponownie
    const res = pma.run(st.sql, db);
    st.results = res;
    st.showAgain = false;
    out.append(renderResults(pma, res, { db, table }));
    if (obj && st.thenBrowse) out.append(browse(pma, ctx, obj));
    return out;
  }
  if (obj) { out.append(browse(pma, ctx, obj)); return out; }
  if (db && table) { out.append(msg('error', `#1146 - Table '${db}.${table}' doesn't exist`)); return out; }
  out.append(msg('notice', 'Brak zapytania do wykonania.'));
  return out;
}

function queryBoxToggle(pma, ctx, sql, open) {
  const wrap = h('div.qbox');
  const lnk = link(open ? 'Ukryj pole zapytania' : 'Pokaż pole zapytania', () => {
    if (box.hidden) { box.hidden = false; lnk.lastChild.textContent = 'Ukryj pole zapytania'; } else { box.hidden = true; lnk.lastChild.textContent = 'Pokaż pole zapytania'; }
  }, 'sql');
  const box = h('div', { hidden: !open }, pageSql(pma, { ...ctx, state: { sql, retain: true } }));
  wrap.append(lnk, box);
  return wrap;
}

function browse(pma, ctx, obj) {
  const { db } = ctx;
  const st = ctx.state || {};
  const perPage = st.perPage || pma.app.settings.pmaRows || 25;
  const pos = Number(ctx.params.pos || st.pos || 0);
  const sort = st.sort || null;
  let sql = `SELECT * FROM ${qi(obj.name)}`;
  if (sort && sort.col) sql += ` ORDER BY ${qi(sort.col)} ${sort.dir}`;
  else if (sort && sort.key) sql += ` ORDER BY ${sort.key}`;
  const res = pma.run(sql, db);
  const keys = obj.kind === 'BASE TABLE' ? obj.indexes.flatMap((ix) => [`${ix.columns.map((c) => qi(c.name)).join(', ')} ASC`, `${ix.columns.map((c) => qi(c.name)).join(', ')} DESC`]) : [];
  const go = (extra) => pma.go('/sql', { db, table: obj.name, pos: extra.pos !== undefined ? extra.pos : 0 }, { perPage: extra.perPage || perPage, sort: extra.sort !== undefined ? extra.sort : sort });
  return renderResults(pma, res, {
    db, table: obj.name, displaySql: sql,
    browse: { pos, perPage, sort, sortKeys: keys, sortKey: sort && sort.key, onPage: (p) => go(p), onSort: (s) => go({ pos: 0, sort: s }) },
    rerun: () => go({ pos }),
    afterChange: (r) => pma.go('/sql', { db, table: obj.name, pos }, { results: r, thenBrowse: true }),
  });
}

// ---------------------------------------------------------------- informacje o serwerze
function showTable(pma, sql, title, { filter = true } = {}) {
  const r = pma.query(sql);
  if (r.kind !== 'resultset') return msg('error', r.error ? r.error.message : 'Błąd');
  const tbody = h('tbody', r.rows.map((row, i) => h('tr' + (i % 2 ? '.even' : '.odd'), row.map((v) => h('td', v === null ? h('i.null', 'NULL') : v)))));
  const f = filter ? h('div.filters', fieldset('Filtry', h('label', 'Zawierające słowo: ', h('input.pma-inp', { type: 'text', oninput: (e) => {
    const q = e.target.value.toLowerCase();
    tbody.querySelectorAll('tr').forEach((tr) => { tr.style.display = tr.textContent.toLowerCase().includes(q) ? '' : 'none'; });
  } })))) : null;
  return h('div', h('h2', title), f, h('table.pma-table', h('thead', h('tr', r.columns.map((c) => h('th', c.name)))), tbody));
}

export function pageStatus(pma) {
  const up = Math.floor((Date.now() - pma.server.startTime) / 1000);
  const hh = Math.floor(up / 3600), mm = Math.floor((up % 3600) / 60);
  return h('div', h('h2', icon('status'), 'Status'),
    h('p', `Ten serwer MySQL działa ${Math.floor(hh / 24)} dni, ${hh % 24} godzin, ${mm} minut i ${up % 60} sekund. Został uruchomiony ${new Date(pma.server.startTime).toLocaleString('pl-PL')}.`),
    h('h3', 'Ruch'), h('table.pma-table', h('tbody', h('tr', h('th', 'Zapytania od uruchomienia'), h('td.num', String(pma.server.questions))), h('tr', h('th', 'Połączenia'), h('td.num', String(pma.server.nextConnId))))),
    h('h3', 'Procesy'), showTable(pma, 'SHOW PROCESSLIST', '', { filter: false }));
}
export const pageVariables = (pma) => h('div', h('h2', icon('vars'), 'Zmienne serwera i ustawienia'), showTable(pma, 'SHOW VARIABLES', ''));
export const pageCollations = (pma) => h('div', h('h2', icon('charset'), 'Kodowania znaków i metody porównywania napisów'), showTable(pma, 'SHOW COLLATION', ''));
export const pageEngines = (pma) => h('div', h('h2', icon('engine'), 'Silniki składowania'), showTable(pma, 'SHOW ENGINES', '', { filter: false }));
export const pagePlugins = (pma) => h('div', h('h2', icon('plugin'), 'Wtyczki'), showTable(pma, 'SHOW PLUGINS', ''));
export const pageStub = (title, text) => () => h('div', h('h2', title), msg('notice', text || 'Ta funkcja phpMyAdmin nie jest symulowana – na egzaminie INF.03 nie jest potrzebna.'));

export { highlightSql, clear, fmt };
