// phpMyAdmin: struktura tabeli, indeksy, widok relacyjny, wstawianie / edycja wierszy, wyszukiwanie i operacje na tabeli.

import { h, icon } from '../dom.js';
import { msg, fieldset, sel, btn, link, qi, qs, highlightSql, isSystemDb } from './core.js';
import { renderResults, sqlBox } from './results.js';
import { collationSelect } from './pages_sql.js';
import { kib, tableSize } from './pages_db.js';
import { typeToString, INT_INFO } from '../../engine/types.js';
import { describeDefault } from '../../engine/ddl.js';

const NUMERIC = new Set([...Object.keys(INT_INFO), 'decimal', 'float', 'double', 'bit', 'year']);
const TEXTAREA = new Set(['tinytext', 'text', 'mediumtext', 'longtext', 'tinyblob', 'blob', 'mediumblob', 'longblob', 'json']);
const isNumericCol = (c) => NUMERIC.has(c.type.base);

function splitType(c) {
  const full = typeToString(c.type);
  const attrs = [];
  let type = full;
  if (/ unsigned zerofill$/.test(type)) { attrs.push('UNSIGNED ZEROFILL'); type = type.replace(/ unsigned zerofill$/, ''); }
  else if (/ unsigned$/.test(type)) { attrs.push('UNSIGNED'); type = type.replace(/ unsigned$/, ''); }
  else if (/ zerofill$/.test(type)) { attrs.push('UNSIGNED ZEROFILL'); type = type.replace(/ zerofill$/, ''); }
  if (c.onUpdate) attrs.push(`on update current_timestamp(${c.type.fsp || ''})`);
  return { type, attrs: attrs.join(' ') };
}

function flashAndSql(st, pma, db, table) {
  const out = [];
  if (st.flash) out.push(...st.flash);
  if (st.createdSql) out.push(sqlBox(pma, st.createdSql, { db, table }));
  if (st.results) out.push(renderResults(pma, st.results, { db, table }));
  return out;
}

function missing(db, table) { return msg('error', `#1146 - Table '${db}.${table}' doesn't exist`); }

// ---------------------------------------------------------------- Struktura tabeli
export function pageTableStructure(pma, ctx) {
  const { db, table } = ctx;
  const st = ctx.state || {};
  const t = pma.tableObj(db, table);
  if (!t) return missing(db, table);
  const out = h('div.tbl-structure', ...flashAndSql(st, pma, db, table));
  const sys = isSystemDb(db);
  if (t.kind === 'VIEW') {
    const r = pma.query(`SHOW FULL COLUMNS FROM ${qi(t.name)}`, db);
    if (r.kind === 'resultset') {
      out.append(h('table.pma-table', h('thead', h('tr', ['#', 'Nazwa', 'Typ', 'Metoda porównywania napisów', 'Null', 'Ustawienia domyślne', 'Komentarze', 'Dodatkowo'].map((x) => h('th', x)))),
        h('tbody', r.rows.map((row, i) => h('tr' + (i % 2 ? '.even' : '.odd'), h('td', String(i + 1)), h('th', row[0]), h('td', row[1]), h('td', row[2] || ''), h('td', row[3] === 'YES' ? 'Tak' : 'Nie'),
          h('td', row[5] === null ? h('i', row[3] === 'YES' ? 'NULL' : 'Brak') : row[5]), h('td', row[8] || ''), h('td', (row[6] || '').toUpperCase()))))));
    }
    out.append(h('p', link('Edytuj widok', () => {
      const r2 = pma.query(`SHOW CREATE VIEW ${qi(t.name)}`, db);
      const def = r2.kind === 'resultset' ? r2.rows[0][1].replace(/^CREATE (ALGORITHM=\w+ )?(DEFINER=\S+ )?(SQL SECURITY \w+ )?VIEW/, 'CREATE OR REPLACE VIEW') : '';
      pma.go('/database/sql', { db }, { sql: def });
    }, 'edit')));
    return out;
  }
  out.append(h('div.subtabs', h('a.active', { href: '#', onclick: (e) => e.preventDefault() }, icon('structure'), 'Struktura tabeli'), h('a', { href: '#', onclick: (e) => { e.preventDefault(); pma.go('/table/relation', { db, table: t.name }); } }, icon('designer'), 'Widok relacyjny')));
  const pk = t.indexes.find((ix) => ix.kind === 'PRIMARY');
  const pkCols = new Set(pk ? pk.columns.map((c) => c.name.toLowerCase()) : []);
  const idxCols = new Set(t.indexes.filter((ix) => ix.kind !== 'PRIMARY').flatMap((ix) => ix.columns.map((c) => c.name.toLowerCase())));
  const T = qi(t.name);
  const runAlter = async (sql, okText, confirmIt = false) => {
    if (confirmIt && !(await pma.confirm(`Czy na pewno chcesz wykonać "${sql}"?`))) return;
    const res = pma.run(sql, db);
    if (res[0].kind === 'error') pma.go('/table/structure', { db, table: t.name }, { results: res });
    else pma.go('/table/structure', { db, table: t.name }, { flash: [msg('success', okText)], createdSql: sql });
  };
  const checks = [];
  const rows = t.columns.map((c, i) => {
    const { type, attrs } = splitType(c);
    const cb = h('input', { type: 'checkbox', 'aria-label': 'Zaznacz ' + c.name });
    cb._c = c.name;
    checks.push(cb);
    const d = describeDefault(c);
    let defCell;
    if (c.autoIncrement) defCell = h('i', 'Brak');
    else if (d === null) defCell = h('i', c.nullable && (c.default.kind === 'null' || c.default.kind === 'none') ? 'NULL' : 'Brak');
    else defCell = d;
    const C = qi(c.name);
    const more = h('details.more-acts', h('summary', icon('more'), 'Więcej'), h('div.more-list',
      link('Podstawowy', () => runAlter(`ALTER TABLE ${T} ADD PRIMARY KEY(${C});`, `Do ${t.name} dodany został klucz podstawowy.`), 'key'),
      link('Unikalny', () => runAlter(`ALTER TABLE ${T} ADD UNIQUE(${C});`, `Do ${t.name} dodany został indeks.`), 'keyu'),
      link('Indeks', () => runAlter(`ALTER TABLE ${T} ADD INDEX(${C});`, `Do ${t.name} dodany został indeks.`), 'keyu'),
      link('Pełny tekst', () => runAlter(`ALTER TABLE ${T} ADD FULLTEXT(${C});`, `Do ${t.name} dodany został indeks.`), 'keyu'),
      link('Unikalne wartości', () => pma.go('/sql', { db, table: t.name }, { sql: `SELECT COUNT(*) AS \`Wiersze\`, ${C} FROM ${T} GROUP BY ${C} ORDER BY ${C}` }), 'browse')));
    return h('tr' + (i % 2 ? '.even' : '.odd'),
      h('td', cb), h('td', String(i + 1)),
      h('th.colname' + (pkCols.has(c.name.toLowerCase()) ? '.pk' : ''), c.name, pkCols.has(c.name.toLowerCase()) ? icon('key') : idxCols.has(c.name.toLowerCase()) ? icon('keyu') : null),
      h('td', h('bdo', { dir: 'ltr' }, type)), h('td', c.collation && c.collation !== 'binary' ? c.collation : ''), h('td', attrs), h('td', c.nullable ? 'Tak' : 'Nie'), h('td', defCell),
      h('td', c.comment || ''), h('td', c.autoIncrement ? 'AUTO_INCREMENT' : c.onUpdate ? `ON UPDATE CURRENT_TIMESTAMP(${c.type.fsp || ''})`.replace('()', '()') : ''),
      h('td.acts', sys ? null : link('Zmień', () => pma.go('/table/structure/change', { db, table: t.name, field: c.name }), 'edit'),
        sys ? null : link('Usuń', () => runAlter(`ALTER TABLE ${T} DROP ${C};`, `Kolumna ${c.name} została usunięta.`, true), 'drop', 'danger'),
        sys ? null : more));
  });
  const grid = h('table.pma-table.struct', h('thead', h('tr', ['', '#', 'Nazwa', 'Typ', 'Metoda porównywania napisów', 'Atrybuty', 'Null', 'Ustawienia domyślne', 'Komentarze', 'Dodatkowo', 'Działanie'].map((x) => h('th', x)))), h('tbody', rows));
  const selected = () => checks.filter((c) => c.checked).map((c) => c._c);
  const withSel = async (what) => {
    const cols = selected();
    if (!cols.length) { pma.wm.alert('Nie zaznaczono żadnej kolumny.', { title: 'phpMyAdmin', container: pma.browser.viewport }); return; }
    const list = cols.map(qi).join(', ');
    if (what === 'browse') pma.go('/sql', { db, table: t.name }, { sql: `SELECT ${list} FROM ${T}` });
    if (what === 'change') pma.go('/table/structure/change', { db, table: t.name, field: cols.join(',') });
    if (what === 'drop') runAlter(`ALTER TABLE ${T} ${cols.map((c) => 'DROP ' + qi(c)).join(', ')};`, cols.length === 1 ? `Kolumna ${cols[0]} została usunięta.` : 'Kolumny zostały usunięte.', true);
    if (what === 'primary') runAlter(`ALTER TABLE ${T} ADD PRIMARY KEY(${list});`, `Do ${t.name} dodany został klucz podstawowy.`);
    if (what === 'unique') runAlter(`ALTER TABLE ${T} ADD UNIQUE(${list});`, `Do ${t.name} dodany został indeks.`);
    if (what === 'index') runAlter(`ALTER TABLE ${T} ADD INDEX(${list});`, `Do ${t.name} dodany został indeks.`);
    if (what === 'fulltext') runAlter(`ALTER TABLE ${T} ADD FULLTEXT(${list});`, `Do ${t.name} dodany został indeks.`);
  };
  out.append(h('div.grid-scroll', grid));
  if (!sys) {
    out.append(h('div.grid-sel', h('label', h('input', { type: 'checkbox', onchange: (e) => checks.forEach((c) => { c.checked = e.target.checked; }) }), ' Zaznacz wszystko'), h('span.gs-l', 'Z zaznaczonymi:'),
      link('Przeglądaj', () => withSel('browse'), 'browse'), link('Zmień', () => withSel('change'), 'edit'), link('Usuń', () => withSel('drop'), 'drop', 'danger'),
      link('Podstawowy', () => withSel('primary'), 'key'), link('Unikalny', () => withSel('unique'), 'keyu'), link('Indeks', () => withSel('index'), 'keyu'), link('Pełny tekst', () => withSel('fulltext'), 'keyu')));
    const n = h('input.pma-inp.sm', { type: 'number', min: 1, max: 20, value: 1, 'aria-label': 'Liczba kolumn' });
    const after = sel([['__first__', 'na początku tabeli'], ...t.columns.map((c) => [c.name, `po ${c.name}`])], t.columns.length ? t.columns[t.columns.length - 1].name : '__first__', { 'aria-label': 'Położenie' });
    out.append(h('p.links', link('Drukuj', () => window.print(), 'print'), ' ', link('Zaproponuj strukturę tabeli', () => pma.go('/sql', { db, table: t.name }, { sql: `SELECT ${t.columns.map((c) => `MIN(${qi(c.name)}), MAX(${qi(c.name)})`).join(', ')} FROM ${T}` }), 'chart')),
      fieldset(null, h('div.form-row', icon('plus'), ' Dodaj ', n, ' kolumnę(y) ', after, ' ', btn('Wykonaj', () => pma.go('/table/addfield', { db, table: t.name, num_fields: n.value, after_field: after.value })))));
  }
  out.append(indexesSection(pma, t, db, sys));
  out.append(infoSection(t));
  return out;
}

function cardinality(t, ix) {
  const idx = ix.columns.map((kc) => t.colIndex(kc.name));
  const set = new Set();
  for (const r of t.rows) set.add(idx.map((i) => (r[i] === null ? '\u0000' : String(r[i]).toLowerCase())).join('\u0001'));
  return set.size;
}

function indexesSection(pma, t, db, sys) {
  const T = qi(t.name);
  const box = h('div.indexes', h('h3', icon('keyu'), 'Indeksy'));
  if (!t.indexes.length) box.append(msg('notice', 'Brak zdefiniowanego indeksu!'));
  else {
    const tb = h('tbody');
    t.indexes.forEach((ix, n) => {
      const drop = ix.kind === 'PRIMARY' ? `ALTER TABLE ${T} DROP PRIMARY KEY;` : `ALTER TABLE ${T} DROP INDEX ${qi(ix.name)};`;
      ix.columns.forEach((kc, i) => {
        const c = t.col(kc.name);
        const tr = h('tr' + (n % 2 ? '.even' : '.odd'));
        if (i === 0) {
          const rs = { rowspan: ix.columns.length };
          tr.append(h('td.acts', rs, sys ? null : link('Edytuj', () => pma.go('/table/indexes', { db, table: t.name, index: ix.name }), 'edit'), ' ',
            sys ? null : link('Usuń', async () => {
              if (!(await pma.confirm(`Czy na pewno chcesz wykonać "${drop}"?`))) return;
              const res = pma.run(drop, db);
              pma.go('/table/structure', { db, table: t.name }, res[0].kind === 'error' ? { results: res } : { flash: [msg('success', ix.kind === 'PRIMARY' ? 'Klucz podstawowy został usunięty.' : `Klucz ${ix.name} został usunięty.`)], createdSql: drop });
            }, 'drop', 'danger')),
          h('th', rs, ix.name), h('td', rs, ix.kind === 'FULLTEXT' ? 'FULLTEXT' : 'BTREE'), h('td', rs, ix.kind === 'PRIMARY' || ix.kind === 'UNIQUE' ? 'Tak' : 'Nie'), h('td', rs, 'Nie'));
        }
        tr.append(h('td', kc.name + (kc.len ? ` (${kc.len})` : '')), h('td.num', String(cardinality(t, { columns: ix.columns.slice(0, i + 1) }))), h('td', 'A'), h('td', c && c.nullable ? 'Tak' : 'Nie'));
        if (i === 0) tr.append(h('td', { rowspan: ix.columns.length }, ix.comment || ''));
        tb.append(tr);
      });
    });
    box.append(h('div.grid-scroll', h('table.pma-table.idx', h('thead', h('tr', ['Działanie', 'Nazwa klucza', 'Typ', 'Unikalny', 'Spakowany', 'Kolumna', 'Moc', 'Metoda porównywania napisów', 'Null', 'Komentarz'].map((x) => h('th', x)))), tb)));
  }
  if (!sys) {
    const n = h('input.pma-inp.sm', { type: 'number', min: 1, max: 16, value: 1, 'aria-label': 'Liczba kolumn indeksu' });
    box.append(h('div.form-row', 'Utwórz indeks na ', n, ' kolumnach ', btn('Wykonaj', () => pma.go('/table/indexes', { db, table: t.name, added_fields: n.value }))));
  }
  return box;
}

function infoSection(t) {
  const sz = tableSize(t);
  const ai = t.columns.some((c) => c.autoIncrement);
  const fmtDate = (d) => (d ? new Date(d).toLocaleString('pl-PL', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '-');
  return h('div.tbl-info', h('h3', icon('info'), 'Informacje'),
    h('div.info-cols',
      h('table.pma-table.small', h('caption', 'Wykorzystanie przestrzeni'), h('tbody',
        h('tr', h('th', 'Dane'), h('td.num', kib(sz.data))), h('tr', h('th', 'Indeks'), h('td.num', sz.index ? kib(sz.index) : '0 B')), h('tr', h('th', 'Ogółem'), h('td.num', kib(sz.data + sz.index))))),
      h('table.pma-table.small', h('caption', 'Statystyki wierszy'), h('tbody',
        h('tr', h('th', 'Format'), h('td', t.engine === 'InnoDB' ? 'dynamiczne' : 'stałe')), h('tr', h('th', 'Metoda porównywania napisów'), h('td', t.collation)),
        h('tr', h('th', 'Wiersze'), h('td.num', String(t.rows.length))),
        ai ? h('tr', h('th', 'Następny autoindeks'), h('td.num', String(t.autoInc))) : null,
        h('tr', h('th', 'Utworzenie'), h('td', fmtDate(t.createTime))), h('tr', h('th', 'Ostatnia aktualizacja'), h('td', fmtDate(t.updateTime)))))));
}

// ---------------------------------------------------------------- edycja / tworzenie indeksu
export function pageIndexEdit(pma, ctx) {
  const { db, table } = ctx;
  const st = ctx.state || {};
  const t = pma.tableObj(db, table);
  if (!t || t.kind !== 'BASE TABLE') return missing(db, table);
  const existing = ctx.params.index ? t.indexes.find((ix) => ix.name.toLowerCase() === ctx.params.index.toLowerCase()) : null;
  const nCols = existing ? existing.columns.length : Math.max(1, +ctx.params.added_fields || 1);
  const name = h('input.pma-inp', { type: 'text', value: existing ? existing.name : '', placeholder: 'np. idx_nazwisko', 'aria-label': 'Nazwa indeksu' });
  const kind = sel(['PRIMARY', 'UNIQUE', 'INDEX', 'FULLTEXT'], existing ? existing.kind : 'INDEX', { 'aria-label': 'Wybór indeksu' });
  const colRows = [];
  const tb = h('tbody');
  const addRow = (kc) => {
    const c = sel([['', '-- Ignoruj --'], ...t.columns.map((x) => [x.name, `${x.name} [${typeToString(x.type)}]`])], kc ? t.col(kc.name)?.name || '' : '', { 'aria-label': 'Kolumna' });
    const len = h('input.pma-inp.sm', { type: 'number', min: 1, value: kc && kc.len ? kc.len : '', 'aria-label': 'Rozmiar' });
    colRows.push({ c, len });
    tb.append(h('tr', h('td', c), h('td', len)));
  };
  for (let i = 0; i < nCols; i++) addRow(existing ? existing.columns[i] : null);
  const buildSql = () => {
    const cols = colRows.filter((r) => r.c.value).map((r) => qi(r.c.value) + (r.len.value ? `(${r.len.value})` : ''));
    const parts = [];
    if (existing) parts.push(existing.kind === 'PRIMARY' ? 'DROP PRIMARY KEY' : `DROP INDEX ${qi(existing.name)}`);
    if (kind.value === 'PRIMARY') parts.push(`ADD PRIMARY KEY (${cols.join(', ')})`);
    else parts.push(`ADD ${kind.value}${name.value.trim() ? ' ' + qi(name.value.trim()) : ''} (${cols.join(', ')})`);
    return `ALTER TABLE ${qi(t.name)} ${parts.join(', ')};`;
  };
  const save = () => {
    if (!colRows.some((r) => r.c.value)) { pma.wm.alert('Dodaj do indeksu przynajmniej jedną kolumnę.', { title: 'phpMyAdmin', container: pma.browser.viewport }); return; }
    const sql = buildSql();
    const res = pma.run(sql, db);
    if (res[0].kind === 'error') { pma.browser.navigate(pma.url('/table/indexes', ctx.params), { state: { results: res }, replace: true }); return; }
    pma.go('/table/structure', { db, table: t.name }, { flash: [msg('success', `Tabela ${t.name} została pomyślnie zmodyfikowana.`)], createdSql: sql });
  };
  return h('div', ...flashAndSql(st, pma, db, table), h('h3', existing ? 'Edytuj indeks' : 'Dodaj indeks'),
    fieldset(null, h('div.form-row', h('label', 'Nazwa indeksu: ', name), ' ', h('label', 'Wybór indeksu: ', kind)),
      h('table.pma-table', h('thead', h('tr', h('th', 'Kolumna'), h('th', 'Rozmiar'))), tb),
      h('div.form-row', btn('Dodaj kolumnę', () => addRow(null)))),
    h('div.form-btns', btn('Podgląd SQL', () => pma.wm.alert(h('pre.pma-confirm-sql', highlightSql(buildSql())), { title: 'Podgląd SQL', container: pma.browser.viewport })), ' ', btn('Wykonaj', save, 'primary')));
}

// ---------------------------------------------------------------- widok relacyjny (klucze obce)
export function pageRelation(pma, ctx) {
  const { db, table } = ctx;
  const st = ctx.state || {};
  const t = pma.tableObj(db, table);
  if (!t || t.kind !== 'BASE TABLE') return missing(db, table);
  const out = h('div', ...flashAndSql(st, pma, db, table),
    h('div.subtabs', h('a', { href: '#', onclick: (e) => { e.preventDefault(); pma.go('/table/structure', { db, table: t.name }); } }, icon('structure'), 'Struktura tabeli'), h('a.active', { href: '#', onclick: (e) => e.preventDefault() }, icon('designer'), 'Widok relacyjny')));
  if (t.engine !== 'InnoDB') out.append(msg('notice', 'Klucze obce są obsługiwane tylko przez silnik InnoDB – zmień silnik tabeli w zakładce Operacje.'));
  const T = qi(t.name);
  const tb = h('tbody');
  for (const fk of t.fks) {
    const drop = `ALTER TABLE ${T} DROP FOREIGN KEY ${qi(fk.name)};`;
    tb.append(h('tr', h('td', link('Usuń', async () => {
      if (!(await pma.confirm(`Czy na pewno chcesz wykonać "${drop}"?`))) return;
      const res = pma.run(drop, db);
      pma.go('/table/relation', { db, table: t.name }, res[0].kind === 'error' ? { results: res } : { flash: [msg('success', 'Zapytanie SQL zostało wykonane pomyślnie.')], createdSql: drop });
    }, 'drop', 'danger')), h('td', fk.name), h('td', fk.onDelete || 'RESTRICT'), h('td', fk.onUpdate || 'RESTRICT'), h('td', fk.columns.join(', ')),
    h('td', fk.refDb || db), h('td', fk.refTable), h('td', fk.refColumns.join(', '))));
  }
  // nowy klucz obcy
  const ACTIONS = ['RESTRICT', 'CASCADE', 'SET NULL', 'NO ACTION'];
  const cname = h('input.pma-inp', { type: 'text', placeholder: 'np. fk_klient', 'aria-label': 'Nazwa ograniczenia' });
  const onDel = sel(ACTIONS, 'RESTRICT', { 'aria-label': 'ON DELETE' });
  const onUpd = sel(ACTIONS, 'RESTRICT', { 'aria-label': 'ON UPDATE' });
  const col = sel([['', ''], ...t.columns.map((c) => [c.name, c.name])], '', { 'aria-label': 'Kolumna' });
  const refDb = sel(pma.dbNames().filter((d) => !isSystemDb(d)), db, { 'aria-label': 'Baza danych' });
  const refTable = sel([], '', { 'aria-label': 'Tabela' });
  const refCol = sel([], '', { 'aria-label': 'Kolumna docelowa' });
  const fillTables = () => {
    refTable.replaceChildren(h('option', { value: '' }, ''));
    const d = pma.server.getDb(refDb.value);
    if (d) for (const x of [...d.tables.values()].filter((x) => x.kind === 'BASE TABLE').sort((a, b) => a.name.localeCompare(b.name))) refTable.append(h('option', { value: x.name }, x.name));
    fillCols();
  };
  const fillCols = () => {
    refCol.replaceChildren(h('option', { value: '' }, ''));
    const rt = refTable.value ? pma.tableObj(refDb.value, refTable.value) : null;
    if (rt) for (const c of rt.columns) refCol.append(h('option', { value: c.name }, c.name));
  };
  refDb.addEventListener('change', fillTables);
  refTable.addEventListener('change', fillCols);
  fillTables();
  const buildSql = () => `ALTER TABLE ${T} ADD${cname.value.trim() ? ` CONSTRAINT ${qi(cname.value.trim())}` : ''} FOREIGN KEY (${qi(col.value)}) REFERENCES ${qi(refDb.value)}.${qi(refTable.value)}(${qi(refCol.value)}) ON DELETE ${onDel.value} ON UPDATE ${onUpd.value};`;
  tb.append(h('tr.new-fk', h('td', icon('plus')), h('td', cname), h('td', onDel), h('td', onUpd), h('td', col), h('td', refDb), h('td', refTable), h('td', refCol)));
  out.append(fieldset('Ograniczenia klucza obcego', h('div.grid-scroll', h('table.pma-table', h('thead', h('tr', ['Działania', 'Nazwa ograniczenia', 'ON DELETE', 'ON UPDATE', 'Kolumna', 'Baza danych', 'Tabela', 'Kolumna'].map((x) => h('th', x)))), tb)),
    h('div.form-btns', btn('Podgląd SQL', () => pma.wm.alert(h('pre.pma-confirm-sql', highlightSql(buildSql())), { title: 'Podgląd SQL', container: pma.browser.viewport })), ' ', btn('Zapisz', () => {
      if (!col.value || !refTable.value || !refCol.value) { pma.wm.alert('Wybierz kolumnę oraz tabelę i kolumnę, do której ma się odwoływać klucz obcy.', { title: 'phpMyAdmin', container: pma.browser.viewport }); return; }
      const sql = buildSql();
      const res = pma.run(sql, db);
      pma.go('/table/relation', { db, table: t.name }, res[0].kind === 'error' ? { results: res } : { flash: [msg('success', 'Zapytanie SQL zostało wykonane pomyślnie.')], createdSql: sql });
    }, 'primary'))));
  out.append(msg('info', 'Wskazówka: kolumna klucza obcego musi mieć ten sam typ co kolumna, do której się odwołuje (np. INT i INT), a kolumna docelowa musi mieć indeks (zwykle PRIMARY KEY).'));
  return out;
}

// ---------------------------------------------------------------- Wstaw / Edytuj wiersz
const FUNCS = ['', 'AES_DECRYPT', 'AES_ENCRYPT', 'BIN', 'CHAR', 'COMPRESS', 'CURDATE', 'CURRENT_DATE', 'CURRENT_TIME', 'CURTIME', 'DATE', 'FROM_DAYS', 'FROM_UNIXTIME', 'HEX', 'INET_ATON', 'LAST_INSERT_ID',
  'LOWER', 'LTRIM', 'MD5', 'NOW', 'OLD_PASSWORD', 'PASSWORD', 'RAND', 'REVERSE', 'RTRIM', 'SHA1', 'SHA2', 'SOUNDEX', 'SYSDATE', 'TIME', 'TIMESTAMP', 'TRIM', 'UNHEX', 'UNIX_TIMESTAMP', 'UPPER', 'USER', 'UTC_DATE', 'UTC_TIME', 'UTC_TIMESTAMP', 'UUID', 'UUID_SHORT', 'YEAR'];
const NOARG = new Set(['CURDATE', 'CURRENT_DATE', 'CURRENT_TIME', 'CURTIME', 'NOW', 'RAND', 'SYSDATE', 'USER', 'UTC_DATE', 'UTC_TIME', 'UTC_TIMESTAMP', 'UUID', 'UUID_SHORT', 'LAST_INSERT_ID']);

function valueSql(f) {
  if (f.nul && f.nul.checked) return 'NULL';
  const fn = f.fn.value;
  const v = f.get();
  if (fn) {
    if (NOARG.has(fn) || (fn === 'UNIX_TIMESTAMP' && v === '')) return `${fn}()`;
    if (fn === 'SHA2') return `SHA2(${qs(v)}, 256)`;
    return `${fn}(${qs(v)})`;
  }
  if (f.col.autoIncrement && v === '') return 'NULL';
  if (/^current_timestamp(\(\d?\))?$/i.test(v.trim()) && ['timestamp', 'datetime'].includes(f.col.type.base)) return v.trim();
  return qs(v);
}

function fieldInput(c, value) {
  const b = c.type.base;
  let el;
  if (b === 'enum') {
    el = h('select.pma-sel', { 'aria-label': c.name }, h('option', { value: '' }, ''), c.type.values.map((v) => h('option', { value: v, selected: v === value }, v)));
  } else if (b === 'set') {
    el = h('select.pma-sel', { multiple: true, size: Math.min(5, c.type.values.length), 'aria-label': c.name }, c.type.values.map((v) => h('option', { value: v, selected: (value || '').split(',').includes(v) }, v)));
  } else if (TEXTAREA.has(b)) {
    el = h('textarea.pma-ta', { rows: 3, cols: 40, 'aria-label': c.name });
    el.value = value || '';
  } else {
    const ph = b === 'date' ? 'RRRR-MM-DD' : b === 'datetime' || b === 'timestamp' ? 'RRRR-MM-DD GG:MM:SS' : b === 'time' ? 'GG:MM:SS' : b === 'year' ? 'RRRR' : '';
    el = h('input.pma-inp', { type: 'text', value: value || '', placeholder: ph, 'aria-label': c.name, size: NUMERIC.has(b) ? 12 : 30 });
  }
  const get = () => (b === 'set' ? [...el.selectedOptions].map((o) => o.value).join(',') : el.value);
  return { el, get };
}

function defaultFor(c) {
  if (c.autoIncrement) return { value: '', isNull: false };
  const d = c.default || { kind: 'none' };
  if (d.kind === 'null' || (d.kind === 'none' && c.nullable)) return { value: '', isNull: true };
  if (d.kind === 'now') return { value: 'current_timestamp()', isNull: false };
  const s = describeDefault(c);
  return { value: s === null ? '' : s.replace(/^'(.*)'$/s, '$1'), isNull: false };
}

export function pageInsertEdit(pma, ctx) {
  const { db, table } = ctx;
  const st = ctx.state || {};
  const t = pma.tableObj(db, table);
  if (!t) return missing(db, table);
  if (t.kind === 'VIEW') return msg('notice', 'Do widoku nie można wstawiać wierszy w symulatorze – wstaw dane do tabeli źródłowej.');
  const mode = st.mode || 'insert'; // insert | edit | copy
  let row = null;
  if ((mode === 'edit' || mode === 'copy') && st.where) {
    const r = pma.query(`SELECT * FROM ${qi(t.name)} WHERE ${st.where}`, db);
    if (r.kind === 'resultset' && r.rows.length) row = r.rows[0];
  }
  const out = h('div.insert-form', ...flashAndSql(st, pma, db, table));
  if ((mode === 'edit' || mode === 'copy') && !row && !st.values) { out.append(msg('error', 'Nie znaleziono wiersza do edycji (mógł zostać usunięty).')); return out; }
  const nRows = mode === 'insert' ? Math.max(1, Math.min(10, st.nRows || 2)) : 1;
  const blocks = [];
  for (let k = 0; k < nRows; k++) {
    const fields = [];
    const tb = h('tbody');
    t.columns.forEach((c, i) => {
      let value, isNull;
      if (st.values && st.values[k]) { value = st.values[k][i].v; isNull = st.values[k][i].n; }
      else if (row) { value = row[i] === null ? '' : row[i]; isNull = row[i] === null; if (mode === 'copy' && c.autoIncrement) { value = ''; isNull = false; } }
      else ({ value, isNull } = defaultFor(c));
      const inp = fieldInput(c, value);
      const fn = sel(FUNCS, '', { 'aria-label': 'Funkcja ' + c.name });
      const nul = c.nullable ? h('input', { type: 'checkbox', checked: isNull, 'aria-label': 'Null ' + c.name }) : null;
      if (nul) inp.el.addEventListener('input', () => { nul.checked = false; });
      if (nul) inp.el.addEventListener('change', () => { if (inp.get() !== '') nul.checked = false; });
      fields.push({ col: c, fn, nul, get: inp.get, orig: row ? row[i] : undefined });
      tb.append(h('tr' + (i % 2 ? '.even' : '.odd'), h('th.fname', c.name, c.comment ? h('span.ccomment', c.comment) : null), h('td.ftype', h('bdo', { dir: 'ltr' }, typeToString(c.type))), h('td', fn), h('td.c', nul || ''), h('td', inp.el)));
    });
    const ignore = k > 0 ? h('input', { type: 'checkbox', checked: st.values ? !!st.ignore?.[k] : true }) : null;
    blocks.push({ fields, ignore });
    out.append(h('div.insert-block', ignore ? h('label.ign', ignore, ' Ignoruj') : null,
      h('table.pma-table.insert', h('thead', h('tr', h('th', 'Kolumna'), h('th', 'Typ'), h('th', 'Funkcja'), h('th', 'Null'), h('th', 'Wartość'))), tb),
      h('div.form-btns.right', btn('Wykonaj', () => submit(), 'primary'))));
  }
  const action = sel(mode === 'edit' ? [['save', 'Zapisz'], ['insert', 'Wstaw jako nowy wiersz'], ['insertignore', 'Wstaw jako nowy wiersz i ignoruj błędy'], ['show', 'Pokaż zapytanie insert']] : [['insert', 'Wstaw jako nowy wiersz'], ['insertignore', 'Wstaw jako nowy wiersz i ignoruj błędy'], ['show', 'Pokaż zapytanie insert']], mode === 'edit' ? 'save' : 'insert', { 'aria-label': 'Działanie' });
  const after = sel(mode === 'edit' ? [['back', 'Wróć do poprzedniej strony'], ['new', 'Wstaw kolejny nowy wiersz'], ['same', 'Wróć do tej strony']] : [['back', 'Wróć do poprzedniej strony'], ['new', 'Wstaw kolejny nowy wiersz']], st.after || 'back', { 'aria-label': 'i potem' });
  const cont = sel(['1', '2', '3', '4', '5', '6', '7', '8', '9', '10'], String(nRows), { 'aria-label': 'Liczba wierszy', onchange: (e) => pma.browser.navigate(pma.url('/table/change', { db, table: t.name }), { state: { ...st, nRows: +e.target.value, values: snapshot(), results: null, flash: null, createdSql: null }, replace: true }) });
  const snapshot = () => blocks.map((b) => b.fields.map((f) => ({ v: f.get(), n: !!(f.nul && f.nul.checked) })));
  const T = qi(t.name);
  const buildSql = (act) => {
    const used = blocks.filter((b) => !(b.ignore && b.ignore.checked));
    if (act === 'save') {
      const f = used[0].fields;
      const sets = f.filter((x) => {
        const nowNull = x.nul && x.nul.checked;
        if (x.fn.value) return true;
        if (nowNull) return x.orig !== null;
        return x.orig === null || String(x.orig) !== x.get();
      }).map((x) => `${qi(x.col.name)} = ${valueSql(x)}`);
      if (!sets.length) return null;
      return `UPDATE ${T} SET ${sets.join(', ')} WHERE ${st.where.includes('LIMIT 1') ? st.where.replace(' LIMIT 1', '') + ' LIMIT 1' : st.where};`;
    }
    const cols = t.columns.map((c) => qi(c.name)).join(', ');
    const vals = used.map((b) => '(' + b.fields.map(valueSql).join(', ') + ')');
    return `INSERT ${act === 'insertignore' ? 'IGNORE ' : ''}INTO ${T} (${cols}) VALUES ${vals.join(', ')};`;
  };
  const submit = () => {
    const act = action.value;
    if (act === 'show') { pma.go('/table/sql', { db, table: t.name }, { sql: buildSql('insert') }); return; }
    const sql = buildSql(act);
    if (!sql) { pma.go('/sql', { db, table: t.name }, { flash: [msg('notice', 'Nie wprowadzono żadnych zmian w wierszu.')], thenBrowse: true, results: [] }); return; }
    const res = pma.run(sql, db);
    if (res[0].kind === 'error') {
      pma.browser.navigate(pma.url('/table/change', { db, table: t.name }), { state: { ...st, values: snapshot(), ignore: blocks.map((b) => b.ignore && b.ignore.checked), results: res, flash: null, createdSql: null, after: after.value }, replace: true });
      return;
    }
    if (after.value === 'new') { pma.go('/table/change', { db, table: t.name }, { results: res, nRows, after: 'new' }); return; }
    if (after.value === 'same' && mode === 'edit') { pma.go('/table/change', { db, table: t.name }, { results: res, mode: 'edit', where: st.where, after: 'same' }); return; }
    if (mode === 'edit' || mode === 'copy' || st.back === 'browse') { pma.go('/sql', { db, table: t.name }, { results: res, thenBrowse: true }); return; }
    pma.go('/table/sql', { db, table: t.name }, { results: res, sql });
  };
  out.append(h('div.insert-foot', action, ' i potem ', after, ' ', btn('Wykonaj', submit, 'primary'), ' ', btn('Podgląd SQL', () => {
    const q = action.value === 'show' ? buildSql('insert') : buildSql(action.value);
    pma.wm.alert(q ? h('pre.pma-confirm-sql', highlightSql(q)) : 'Brak zmian.', { title: 'Podgląd SQL', container: pma.browser.viewport });
  }), mode === 'insert' ? h('span.cont', ' Kontynuuj wstawianie ', cont, ' wierszy') : null));
  if (mode === 'insert') out.append(msg('info', 'Wskazówka: pole kolumny z AUTO_INCREMENT (np. id) zostaw puste – serwer sam nada kolejny numer.'));
  return out;
}

// ---------------------------------------------------------------- Szukaj w tabeli
const OPS_NUM = ['=', '>', '>=', '<', '<=', '!=', 'LIKE', 'LIKE %...%', 'NOT LIKE', 'NOT LIKE %...%', 'IN (...)', 'NOT IN (...)', 'BETWEEN', 'NOT BETWEEN', 'IS NULL', 'IS NOT NULL'];
const OPS_STR = ['LIKE', 'LIKE %...%', 'NOT LIKE', 'NOT LIKE %...%', '=', '!=', 'REGEXP', 'REGEXP ^...$', 'NOT REGEXP', "= ''", "!= ''", 'IN (...)', 'NOT IN (...)', 'BETWEEN', 'NOT BETWEEN', 'IS NULL', 'IS NOT NULL'];
const OPS_DATE = ['=', '>', '>=', '<', '<=', '!=', 'LIKE', 'LIKE %...%', 'NOT LIKE', 'NOT LIKE %...%', 'BETWEEN', 'NOT BETWEEN', 'IS NULL', 'IS NOT NULL'];

function condSql(colName, op, v, numeric) {
  const C = qi(colName);
  const lit = (x) => (numeric && /^-?\d+(\.\d+)?$/.test(x.trim()) ? x.trim() : qs(x));
  switch (op) {
    case 'IS NULL': case 'IS NOT NULL': return `${C} ${op}`;
    case "= ''": case "!= ''": return `${C} ${op}`;
    case 'LIKE %...%': return v === '' ? null : `${C} LIKE ${qs('%' + v + '%')}`;
    case 'NOT LIKE %...%': return v === '' ? null : `${C} NOT LIKE ${qs('%' + v + '%')}`;
    case 'REGEXP ^...$': return v === '' ? null : `${C} REGEXP ${qs('^' + v + '$')}`;
    case 'IN (...)': case 'NOT IN (...)': return v === '' ? null : `${C} ${op.replace(' (...)', '')} (${v.split(',').map((x) => lit(x.trim())).join(',')})`;
    case 'BETWEEN': case 'NOT BETWEEN': {
      if (v === '') return null;
      const [a, b] = v.split(',');
      return `${C} ${op} ${lit((a || '').trim())} AND ${lit((b || '').trim())}`;
    }
    default: return v === '' ? null : `${C} ${op} ${lit(v)}`;
  }
}

export function pageTableSearch(pma, ctx) {
  const { db, table } = ctx;
  const t = pma.tableObj(db, table);
  if (!t) return missing(db, table);
  const cols = t.kind === 'VIEW' ? pma.viewCols(db, t).map((c) => ({ name: c.name, typeText: c.typeText, numeric: /int|decimal|float|double|year/.test(c.typeText), date: /date|time/.test(c.typeText), coll: '' }))
    : t.columns.map((c) => ({ name: c.name, typeText: typeToString(c.type), numeric: isNumericCol(c), date: ['date', 'datetime', 'timestamp', 'time'].includes(c.type.base), coll: c.collation && c.collation !== 'binary' ? c.collation : '', enumValues: c.type.base === 'enum' ? c.type.values : null }));
  const rows = cols.map((c) => {
    const op = sel(c.numeric ? OPS_NUM : c.date ? OPS_DATE : OPS_STR, c.numeric || c.date ? '=' : 'LIKE', { 'aria-label': 'Operator ' + c.name });
    const val = c.enumValues ? h('select.pma-sel', { 'aria-label': 'Wartość ' + c.name }, h('option', { value: '' }, ''), c.enumValues.map((v) => h('option', { value: v }, v))) : h('input.pma-inp', { type: 'text', 'aria-label': 'Wartość ' + c.name });
    return { c, op, val };
  });
  const colSel = h('select.pma-sel', { multiple: true, size: Math.min(6, cols.length), 'aria-label': 'Wybierz kolumny' }, cols.map((c) => h('option', { value: c.name, selected: true }, c.name)));
  const where = h('input.pma-inp', { type: 'text', 'aria-label': 'Dodatkowe warunki', size: 50 });
  const order = sel([['', 'Brak'], ...cols.map((c) => [c.name, c.name])], '', { 'aria-label': 'Kolejność wyświetlania' });
  const dir = sel([['ASC', 'Rosnąco'], ['DESC', 'Malejąco']], 'ASC', { 'aria-label': 'Kierunek' });
  const buildSql = () => {
    const chosen = [...colSel.selectedOptions].map((o) => o.value);
    const list = chosen.length === cols.length || !chosen.length ? '*' : chosen.map(qi).join(', ');
    const conds = rows.map((r) => condSql(r.c.name, r.op.value, r.val.value, r.c.numeric)).filter(Boolean);
    if (where.value.trim()) conds.push(where.value.trim());
    let sql = `SELECT ${list} FROM ${qi(t.name)}`;
    if (conds.length) sql += ` WHERE ${conds.join(' AND ')}`;
    if (order.value) sql += ` ORDER BY ${qi(order.value)} ${dir.value}`;
    return sql;
  };
  const run = () => pma.go('/sql', { db, table: t.name }, { sql: buildSql() });
  return h('div.tbl-search',
    h('div.subtabs', h('a.active', { href: '#', onclick: (e) => e.preventDefault() }, icon('search'), 'Wyszukaj w tabeli'), h('a.disabled', { href: '#', onclick: (e) => e.preventDefault(), title: 'Niedostępne w symulatorze' }, icon('chart'), 'Zoom search'), h('a.disabled', { href: '#', onclick: (e) => e.preventDefault(), title: 'Niedostępne w symulatorze' }, icon('edit'), 'Znajdź i zastąp')),
    fieldset('Wykonaj "zapytanie przez przykład" (znak globalny: "%")',
      h('div.grid-scroll', h('table.pma-table', h('thead', h('tr', ['Kolumna', 'Typ', 'Metoda porównywania napisów', 'Operator', 'Wartość'].map((x) => h('th', x)))),
        h('tbody', rows.map((r, i) => h('tr' + (i % 2 ? '.even' : '.odd'), h('th', r.c.name), h('td', h('bdo', { dir: 'ltr' }, r.c.typeText)), h('td', r.c.coll), h('td', r.op), h('td', r.val))))))),
    h('details.search-opts', h('summary', 'Opcje'), fieldset(null,
      h('div.form-row', h('label', 'Wybierz kolumny (przynajmniej jedną): ', colSel)),
      h('div.form-row', h('label', 'Dodaj warunki wyszukiwania (wnętrze klauzuli "where"): ', where)),
      h('div.form-row', h('label', 'Kolejność wyświetlania: ', order), ' ', dir))),
    h('div.form-btns', btn('Podgląd SQL', () => pma.wm.alert(h('pre.pma-confirm-sql', highlightSql(buildSql())), { title: 'Podgląd SQL', container: pma.browser.viewport })), ' ', btn('Wykonaj', run, 'primary')),
    msg('info', 'Wskazówka: operator LIKE z wartością „Kow%” znajdzie wszystkie wartości zaczynające się od „Kow”. „LIKE %...%” szuka fragmentu w dowolnym miejscu.'));
}

// ---------------------------------------------------------------- Operacje na tabeli
export function pageTableOperations(pma, ctx) {
  const { db, table } = ctx;
  const st = ctx.state || {};
  const t = pma.tableObj(db, table);
  if (!t) return missing(db, table);
  const out = h('div.tbl-ops', ...flashAndSql(st, pma, db, table));
  const T = qi(t.name);
  const isView = t.kind === 'VIEW';
  const done = (res, okMsg, sql, nextTable = t.name, nextDb = db) => {
    if (res.some((r) => r.kind === 'error')) pma.go('/table/operations', { db, table: t.name }, { results: res });
    else pma.go('/table/operations', { db: nextDb, table: nextTable }, { flash: [msg('success', okMsg)], createdSql: sql });
  };
  const dbs = pma.dbNames().filter((d) => !isSystemDb(d));
  if (!isView) {
    // przenieś tabelę
    const mvDb = sel(dbs, db, { 'aria-label': 'Baza docelowa' });
    const mvName = h('input.pma-inp', { type: 'text', value: t.name, 'aria-label': 'Nazwa tabeli' });
    out.append(fieldset('Przenieś tabelę do (database.table)', h('div.form-row', mvDb, ' . ', mvName, ' ', btn('Wykonaj', () => {
      const sql = `RENAME TABLE ${qi(db)}.${T} TO ${qi(mvDb.value)}.${qi(mvName.value.trim())};`;
      done(pma.run(sql), `Tabela ${db}.${t.name} została przeniesiona do ${mvDb.value}.${mvName.value.trim()}.`, sql, mvName.value.trim().toLowerCase(), mvDb.value);
    }))));
    // opcje tabeli
    const rename = h('input.pma-inp', { type: 'text', value: t.name, 'aria-label': 'Nowa nazwa' });
    const comment = h('input.pma-inp', { type: 'text', value: t.comment || '', 'aria-label': 'Komentarz' });
    const engine = sel(['InnoDB', 'MyISAM', 'MEMORY', 'Aria', 'CSV', 'ARCHIVE'], t.engine, { 'aria-label': 'Silnik' });
    const coll = collationSelect(t.collation, { empty: false });
    const ai = h('input.pma-inp.sm', { type: 'number', min: 1, value: t.autoInc, 'aria-label': 'AUTO_INCREMENT' });
    out.append(fieldset('Opcje tabeli', h('table.opts-tbl', h('tbody',
      h('tr', h('td', 'Zmień nazwę tabeli na'), h('td', rename)),
      h('tr', h('td', 'Komentarze tabeli'), h('td', comment)),
      h('tr', h('td', 'Silnik składowania'), h('td', engine)),
      h('tr', h('td', 'Metoda porównywania napisów'), h('td', coll)),
      t.columns.some((c) => c.autoIncrement) ? h('tr', h('td', 'AUTO_INCREMENT'), h('td', ai)) : null)),
    h('div.form-btns', btn('Wykonaj', () => {
      const stmts = [];
      let next = t.name;
      const opts = [];
      if ((comment.value || '') !== (t.comment || '')) opts.push(`COMMENT = ${qs(comment.value)}`);
      if (engine.value !== t.engine) opts.push(`ENGINE = ${engine.value}`);
      if (coll.value !== t.collation) opts.push(`DEFAULT CHARSET=${coll.value.split('_')[0]} COLLATE ${coll.value}`);
      if (t.columns.some((c) => c.autoIncrement) && String(ai.value) !== String(t.autoInc)) opts.push(`AUTO_INCREMENT = ${+ai.value || 1}`);
      if (opts.length) stmts.push(`ALTER TABLE ${T} ${opts.join(', ')};`);
      let okMsg = `Tabela ${t.name} została pomyślnie zmodyfikowana.`;
      if (rename.value.trim() && rename.value.trim().toLowerCase() !== t.name) {
        stmts.push(`RENAME TABLE ${T} TO ${qi(rename.value.trim())};`);
        next = rename.value.trim().toLowerCase();
        okMsg = `Tabela ${t.name} ma nazwę zmienioną na ${rename.value.trim()}.`;
      }
      if (!stmts.length) return;
      const sql = stmts.join('\n');
      done(pma.run(sql, db), okMsg, sql, next);
    }, 'primary'))));
    // kopiuj tabelę
    const cpDb = sel(dbs, db, { 'aria-label': 'Baza docelowa kopii' });
    const cpName = h('input.pma-inp', { type: 'text', value: t.name + '_kopia', 'aria-label': 'Nazwa kopii' });
    const what = [h('input', { type: 'radio', name: 'cpwhat', value: 'structure' }), h('input', { type: 'radio', name: 'cpwhat', value: 'data', checked: true }), h('input', { type: 'radio', name: 'cpwhat', value: 'dataonly' })];
    const dropFirst = h('input', { type: 'checkbox' });
    const switchTo = h('input', { type: 'checkbox' });
    out.append(fieldset('Skopiuj tabelę do (baza.tabela)', h('div.form-row', cpDb, ' . ', cpName),
      h('div.form-row', h('label', what[0], ' Tylko struktura'), ' ', h('label', what[1], ' Struktura i dane'), ' ', h('label', what[2], ' Tylko dane')),
      h('div.form-row', h('label', dropFirst, ' Dodaj DROP TABLE'), ' ', h('label', switchTo, ' Przełącz na skopiowaną tabelę')),
      h('div.form-btns', btn('Wykonaj', () => {
        const w = what.find((r) => r.checked).value;
        const target = `${qi(cpDb.value)}.${qi(cpName.value.trim())}`;
        const stmts = [];
        if (dropFirst.checked && w !== 'dataonly') stmts.push(`DROP TABLE IF EXISTS ${target};`);
        if (w !== 'dataonly') stmts.push(`CREATE TABLE ${target} LIKE ${qi(db)}.${T};`);
        if (w !== 'structure') stmts.push(`INSERT INTO ${target} SELECT * FROM ${qi(db)}.${T};`);
        const sql = stmts.join('\n');
        const res = pma.run(sql, db, { fkChecks: false });
        if (res.some((r) => r.kind === 'error')) { pma.go('/table/operations', { db, table: t.name }, { results: res }); return; }
        const okMsg = `Tabela ${db}.${t.name} została przekopiowana do ${cpDb.value}.${cpName.value.trim()}.`;
        if (switchTo.checked) pma.go('/table/operations', { db: cpDb.value, table: cpName.value.trim().toLowerCase() }, { flash: [msg('success', okMsg)], createdSql: sql });
        else pma.go('/table/operations', { db, table: t.name }, { flash: [msg('success', okMsg)], createdSql: sql });
      }))));
    // zarządzanie tabelą
    const maint = (sqlWord) => () => pma.go('/sql', { db, table: t.name }, { results: pma.run(`${sqlWord} TABLE ${T};`, db), sql: `${sqlWord} TABLE ${T};` });
    out.append(fieldset('Zarządzanie tabelą', h('ul.maint',
      h('li', link('Analizuj tabelę', maint('ANALYZE'))), h('li', link('Sprawdź tabelę', maint('CHECK'))), h('li', link('Sprawdź sumę kontrolną tabeli', maint('CHECKSUM'))),
      h('li', link('Defragmentuj tabelę', () => { const sql = `ALTER TABLE ${T} ENGINE = ${t.engine};`; done(pma.run(sql, db), `Tabela ${t.name} została pomyślnie zmodyfikowana.`, sql); })),
      h('li', link('Wyczyść tabelę („FLUSH”)', () => { const sql = `FLUSH TABLE ${T};`; done(pma.run(sql, db), `Tabela ${t.name} została wyczyszczona.`, sql); })),
      h('li', link('Optymalizuj tabelę', maint('OPTIMIZE'))), h('li', link('Napraw tabelę', maint('REPAIR'))))));
  }
  // usuń dane lub tabelę
  out.append(fieldset(h('span.danger', 'Usuń dane lub tabelę'), h('ul.maint',
    isView ? null : h('li', link('Opróżnij tabelę (TRUNCATE)', async () => {
      const sql = `TRUNCATE TABLE ${T}`;
      if (!(await pma.confirm(`Czy na pewno chcesz wykonać "${sql}"?`, null, { danger: 'Masz zamiar OPRÓŻNIĆ całą tabelę!' }))) return;
      const res = pma.run(sql, db);
      done(res, `Tabela ${t.name} została opróżniona.`, sql);
    }, 'empty', 'danger')),
    isView ? null : h('li', link('Usuń wszystkie wiersze (DELETE FROM)', async () => {
      const sql = `DELETE FROM ${T}`;
      if (!(await pma.confirm(`Czy na pewno chcesz wykonać "${sql}"?`))) return;
      const res = pma.run(sql, db);
      if (res[0].kind === 'error') pma.go('/table/operations', { db, table: t.name }, { results: res });
      else pma.go('/table/operations', { db, table: t.name }, { results: res });
    }, 'empty', 'danger')),
    h('li', link(isView ? 'Usuń widok (DROP)' : 'Usuń tabelę (DROP)', async () => {
      const sql = isView ? `DROP VIEW ${T}` : `DROP TABLE ${T}`;
      if (!(await pma.confirm(`Czy na pewno chcesz wykonać "${sql}"?`, null, { danger: isView ? null : 'Masz zamiar ZNISZCZYĆ całą tabelę!' }))) return;
      const res = pma.run(sql, db);
      if (res[0].kind === 'error') { pma.go('/table/operations', { db, table: t.name }, { results: res }); return; }
      pma.go('/database/structure', { db }, { flash: [msg('success', isView ? `Widok ${t.name} został usunięty.` : `Tabela ${t.name} została usunięta.`)], createdSql: sql });
    }, 'drop', 'danger')))));
  return out;
}
