// phpMyAdmin: struktura bazy, formularz tworzenia tabeli / kolumn, operacje na bazie, wyszukiwanie w bazie.

import { h, clear, icon } from '../dom.js';
import { msg, fieldset, sel, btn, link, qi, qs, highlightSql, nPl, isSystemDb } from './core.js';
import { renderResults, sqlBox } from './results.js';
import { collationSelect } from './pages_sql.js';
import { typeToString } from '../../engine/types.js';

export const TYPE_OPTIONS = [
  'INT', 'VARCHAR', 'TEXT', 'DATE',
  { group: 'Numeryczne', options: ['TINYINT', 'SMALLINT', 'MEDIUMINT', 'INT', 'BIGINT', 'DECIMAL', 'FLOAT', 'DOUBLE', 'REAL', 'BIT', 'BOOLEAN', 'SERIAL'] },
  { group: 'Data i czas', options: ['DATE', 'DATETIME', 'TIMESTAMP', 'TIME', 'YEAR'] },
  { group: 'Ciąg znaków', options: ['CHAR', 'VARCHAR', 'TINYTEXT', 'TEXT', 'MEDIUMTEXT', 'LONGTEXT', 'BINARY', 'VARBINARY', 'TINYBLOB', 'BLOB', 'MEDIUMBLOB', 'LONGBLOB', 'ENUM', 'SET'] },
  { group: 'JSON', options: ['JSON'] },
];

export function kib(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  return `${(bytes / 1024).toFixed(1).replace('.', ',')} KiB`;
}
export function tableSize(t) {
  if (t.kind !== 'BASE TABLE') return { data: 0, index: 0 };
  let bytes = 0;
  for (const r of t.rows) for (const v of r) bytes += v === null ? 1 : String(v).length + 2;
  const data = Math.max(16384, Math.ceil(bytes / 16384) * 16384);
  const index = t.indexes.filter((ix) => ix.kind !== 'PRIMARY').length * 16384;
  return { data, index };
}

// ---------------------------------------------------------------- struktura bazy danych
export function pageDbStructure(pma, ctx) {
  const { db } = ctx;
  const st = ctx.state || {};
  const d = pma.server.getDb(db);
  const out = h('div');
  if (!d) { out.append(msg('error', `#1049 - Unknown database '${db}'`)); return out; }
  if (st.flash) out.append(...st.flash);
  if (st.createdSql) out.append(sqlBox(pma, st.createdSql, {}));
  if (st.results) out.append(renderResults(pma, st.results, { db }));
  const objs = [...d.tables.values()].sort((a, b) => a.name.localeCompare(b.name));
  if (!objs.length) {
    out.append(msg('notice', 'Nie znaleziono żadnych tabel w bazie danych.'));
  } else {
    const checks = [];
    let totalRows = 0, totalSize = 0;
    const rows = objs.map((t, i) => {
      const isView = t.kind === 'VIEW';
      const cb = h('input', { type: 'checkbox', 'aria-label': 'Zaznacz ' + t.name });
      cb._t = t.name;
      checks.push(cb);
      const size = tableSize(t);
      if (!isView) { totalRows += t.rows.length; totalSize += size.data + size.index; }
      const T = { db, table: t.name };
      const acts = h('td.tbl-acts',
        link('Przeglądaj', () => pma.go('/sql', { ...T, pos: 0 }), 'browse'),
        link('Struktura', () => pma.go('/table/structure', T), 'structure'),
        link('Szukaj', () => pma.go('/table/search', T), 'search'),
        isView ? null : link('Wstaw', () => pma.go('/table/change', T), 'insert'),
        isView ? null : link('Opróżnij', async () => {
          const sql = `TRUNCATE ${qi(t.name)}`;
          if (await pma.confirm(`Czy na pewno chcesz wykonać "${sql}"?`, null, { danger: 'Masz zamiar OPRÓŻNIĆ całą tabelę!' })) {
            const res = pma.run(sql, db);
            pma.go('/database/structure', { db }, res[0].kind === 'error' ? { results: res } : { flash: [msg('success', `Tabela ${t.name} została opróżniona.`)], createdSql: sql });
          }
        }, 'empty', 'danger'),
        link('Usuń', async () => {
          const sql = isView ? `DROP VIEW ${qi(t.name)}` : `DROP TABLE ${qi(t.name)}`;
          if (await pma.confirm(`Czy na pewno chcesz wykonać "${sql}"?`, null, { danger: isView ? null : 'Masz zamiar ZNISZCZYĆ całą tabelę!' })) {
            const res = pma.run(sql, db);
            pma.go('/database/structure', { db }, res[0].kind === 'error' ? { results: res } : { flash: [msg('success', isView ? `Widok ${t.name} został usunięty.` : `Tabela ${t.name} została usunięta.`)], createdSql: sql });
          }
        }, 'drop', 'danger'));
      return h('tr' + (i % 2 ? '.even' : '.odd'), h('td', cb), h('th.tname', link(t.name, () => pma.go('/sql', { ...T, pos: 0 }))), acts,
        h('td.num', isView ? '~' : String(t.rows.length)), h('td', isView ? 'Widok' : t.engine), h('td', isView ? '---' : t.collation),
        h('td.num', isView ? '-' : kib(size.data + size.index)), h('td.num', isView ? '-' : '-'));
    });
    const tbl = h('table.pma-table.db-struct',
      h('thead', h('tr', h('th'), h('th', 'Tabela'), h('th', 'Działanie'), h('th', 'Rekordy ', icon('help')), h('th', 'Typ'), h('th', 'Metoda porównywania napisów'), h('th', 'Rozmiar'), h('th', 'Nadmiar'))),
      h('tbody', rows),
      h('tfoot', h('tr', h('th'), h('th', nPl(objs.length, ['%d tabela', '%d tabele', '%d tabel'])), h('th', 'Suma'), h('th.num', String(totalRows)), h('th', 'InnoDB'), h('th', d.collation), h('th.num', kib(totalSize)), h('th.num', '0 B'))));
    const withSel = sel([['', 'Z zaznaczonymi:'], ['drop', 'Usuń'], ['empty', 'Opróżnij'], ['export', 'Eksport'], ['showcreate', 'Pokaż utwórz'], ['check', 'Sprawdź tabelę'], ['optimize', 'Optymalizuj tabelę'], ['repair', 'Napraw tabelę'], ['analyze', 'Analizuj tabelę']], '', {
      onchange: async (e) => {
        const what = e.target.value;
        e.target.value = '';
        const names = checks.filter((c) => c.checked).map((c) => c._t);
        if (!names.length) { pma.wm.alert('Nie wybrano żadnych tabel.', { title: 'phpMyAdmin', container: pma.browser.viewport }); return; }
        const list = names.map(qi).join(', ');
        let sql = null;
        if (what === 'drop') sql = `DROP TABLE ${list};`;
        if (what === 'empty') sql = names.map((n) => `TRUNCATE ${qi(n)};`).join('\n');
        if (what === 'export') { pma.go('/database/export', { db }, { tables: names }); return; }
        if (what === 'showcreate') { pma.go('/sql', { db }, { sql: names.map((n) => `SHOW CREATE TABLE ${qi(n)};`).join('\n') }); return; }
        if (what === 'check') sql = `CHECK TABLE ${list};`;
        if (what === 'optimize') sql = `OPTIMIZE TABLE ${list};`;
        if (what === 'repair') sql = `REPAIR TABLE ${list};`;
        if (what === 'analyze') sql = `ANALYZE TABLE ${list};`;
        if (!sql) return;
        if ((what === 'drop' || what === 'empty') && !(await pma.confirm('Czy na pewno chcesz wykonać następujące zapytanie?', sql))) return;
        pma.go('/database/structure', { db }, { results: pma.run(sql, db) });
      },
    });
    out.append(h('div.grid-scroll', tbl),
      h('div.grid-sel', h('label', h('input', { type: 'checkbox', onchange: (e) => checks.forEach((c) => { c.checked = e.target.checked; }) }), ' Zaznacz wszystko'), withSel),
      h('p.links', link('Drukuj', () => window.print(), 'print'), ' ', link('Słownik danych', () => pma.go('/sql', { db }, { sql: `SELECT TABLE_NAME, COLUMN_NAME, COLUMN_TYPE, IS_NULLABLE, COLUMN_KEY, COLUMN_DEFAULT, EXTRA FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${db}' ORDER BY TABLE_NAME, ORDINAL_POSITION` }), 'docs')));
  }
  if (!isSystemDb(db)) out.append(createTableBox(pma, db));
  return out;
}

export function createTableBox(pma, db) {
  const name = h('input.pma-inp', { type: 'text', 'aria-label': 'Nazwa tabeli' });
  const num = h('input.pma-inp.sm', { type: 'number', min: 1, value: 4, 'aria-label': 'Liczba kolumn' });
  const go = () => {
    if (!name.value.trim()) { pma.wm.alert('Nazwa tabeli jest pusta!', { title: 'phpMyAdmin', container: pma.browser.viewport }); return; }
    pma.go('/table/create', { db, table: name.value.trim(), num_fields: Math.max(1, +num.value || 4) });
  };
  name.addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); });
  return fieldset(h('span', icon('plus'), 'Utwórz nową tabelę'), h('div.form-row', h('label', 'Nazwa tabeli: ', name), ' ', h('label', 'Liczba kolumn: ', num), ' ', btn('Utwórz', go, 'primary')));
}

// ---------------------------------------------------------------- formularz kolumn
function colRow(c = {}) {
  const r = {};
  r.name = h('input.pma-inp', { type: 'text', value: c.name || '', 'aria-label': 'Nazwa kolumny' });
  r.type = sel(TYPE_OPTIONS, c.type || 'INT', { 'aria-label': 'Typ' });
  r.len = h('input.pma-inp.sm', { type: 'text', value: c.len || '', 'aria-label': 'Długość/Wartości', size: 8 });
  r.defKind = sel([['NONE', 'Brak'], ['USER_DEFINED', 'Jak zdefiniowano:'], ['NULL', 'NULL'], ['CURRENT_TIMESTAMP', 'CURRENT_TIMESTAMP']], c.defKind || 'NONE', { 'aria-label': 'Ustawienia domyślne' });
  r.defVal = h('input.pma-inp.sm', { type: 'text', value: c.defVal || '', hidden: (c.defKind || 'NONE') !== 'USER_DEFINED', 'aria-label': 'Wartość domyślna' });
  r.defKind.addEventListener('change', () => { r.defVal.hidden = r.defKind.value !== 'USER_DEFINED'; if (r.defKind.value === 'NULL') r.nul.checked = true; });
  r.coll = collationSelect(c.coll || '', { empty: true });
  r.attr = sel([['', ''], ['BINARY', 'BINARY'], ['UNSIGNED', 'UNSIGNED'], ['UNSIGNED ZEROFILL', 'UNSIGNED ZEROFILL'], ['on update CURRENT_TIMESTAMP', 'on update CURRENT_TIMESTAMP']], c.attr || '', { 'aria-label': 'Atrybuty' });
  r.nul = h('input', { type: 'checkbox', checked: !!c.nul, 'aria-label': 'Null' });
  r.index = sel([['', '---'], ['PRIMARY', 'PRIMARY'], ['UNIQUE', 'UNIQUE'], ['INDEX', 'INDEX'], ['FULLTEXT', 'FULLTEXT']], c.index || '', { 'aria-label': 'Indeks' });
  r.ai = h('input', { type: 'checkbox', checked: !!c.ai, 'aria-label': 'A_I' });
  r.ai.addEventListener('change', () => { if (r.ai.checked && !r.index.value) r.index.value = 'PRIMARY'; });
  r.comment = h('input.pma-inp', { type: 'text', value: c.comment || '', 'aria-label': 'Komentarze' });
  r.tr = h('tr', h('td', r.name), h('td', r.type), h('td', r.len), h('td', r.defKind, r.defVal), h('td', r.coll), h('td', r.attr), h('td.c', r.nul), h('td', r.index), h('td.c', r.ai), h('td', r.comment));
  return r;
}

function colTableHead() {
  return h('thead', h('tr', ['Nazwa', 'Typ', 'Długość/Wartości', 'Ustawienia domyślne', 'Metoda porównywania napisów', 'Atrybuty', 'Null', 'Indeks', 'A_I', 'Komentarze'].map((t) => h('th', t))));
}

const NEEDS_QUOTES_LEN = new Set(['ENUM', 'SET']);
export function columnDefSql(r) {
  const type = r.type.value;
  let len = r.len.value.trim();
  let s = `${qi(r.name.value.trim())} ${type}`;
  if (len) s += `(${len})`;
  else if (type === 'VARCHAR' || type === 'VARBINARY') s += '(255)';
  const attr = r.attr.value;
  if (attr && attr !== 'on update CURRENT_TIMESTAMP') s += ' ' + attr;
  if (r.coll.value && r.coll.value !== 'binary') s += ` CHARACTER SET ${r.coll.value.split('_')[0]} COLLATE ${r.coll.value}`;
  s += r.nul.checked ? ' NULL' : ' NOT NULL';
  const dk = r.defKind.value;
  if (dk === 'USER_DEFINED') {
    const v = r.defVal.value;
    s += ` DEFAULT ${/^(b'[01]*'|-?\d+(\.\d+)?)$/.test(v) && !['VARCHAR', 'CHAR', 'TEXT', 'ENUM', 'SET'].includes(type) ? `'${v}'` : qs(v)}`;
  } else if (dk === 'NULL') s += ' DEFAULT NULL';
  else if (dk === 'CURRENT_TIMESTAMP') s += ' DEFAULT CURRENT_TIMESTAMP';
  if (attr === 'on update CURRENT_TIMESTAMP') s += ' ON UPDATE CURRENT_TIMESTAMP';
  if (r.ai.checked) s += ' AUTO_INCREMENT';
  if (r.comment.value) s += ` COMMENT ${qs(r.comment.value)}`;
  return s;
}

function indexDefs(rows) {
  const out = [];
  const prim = rows.filter((r) => r.index.value === 'PRIMARY' && r.name.value.trim());
  if (prim.length) out.push(`PRIMARY KEY (${prim.map((r) => qi(r.name.value.trim())).join(', ')})`);
  for (const r of rows) {
    if (!r.name.value.trim()) continue;
    if (r.index.value === 'UNIQUE') out.push(`UNIQUE (${qi(r.name.value.trim())})`);
    if (r.index.value === 'INDEX') out.push(`INDEX (${qi(r.name.value.trim())})`);
    if (r.index.value === 'FULLTEXT') out.push(`FULLTEXT (${qi(r.name.value.trim())})`);
  }
  return out;
}

// /table/create
export function pageCreateTable(pma, ctx) {
  const { db } = ctx;
  const st = ctx.state || {};
  const n = Math.max(1, Math.min(50, +ctx.params.num_fields || 4));
  const tName = h('input.pma-inp', { type: 'text', value: st.tableName !== undefined ? st.tableName : ctx.params.table || '', 'aria-label': 'Nazwa tabeli' });
  const rows = [];
  const tbody = h('tbody');
  const init = st.cols || [];
  const addRows = (k) => { for (let i = 0; i < k; i++) { const r = colRow(init[rows.length] || {}); rows.push(r); tbody.append(r.tr); } };
  addRows(Math.max(n, init.length));
  const addNum = h('input.pma-inp.sm', { type: 'number', min: 1, value: 1, 'aria-label': 'Liczba kolumn do dodania' });
  const comment = h('input.pma-inp', { type: 'text', value: st.comment || '' });
  const coll = collationSelect(st.coll || '', { empty: true });
  const engine = sel(['InnoDB', 'MyISAM', 'MEMORY', 'Aria', 'CSV'], st.engine || 'InnoDB');
  const buildSql = () => {
    const used = rows.filter((r) => r.name.value.trim());
    const parts = used.map(columnDefSql).concat(indexDefs(used));
    let s = `CREATE TABLE ${qi(db)}.${qi(tName.value.trim())} (${parts.join(' , ')}) ENGINE = ${engine.value}`;
    if (coll.value) s += ` CHARSET=${coll.value.split('_')[0]} COLLATE ${coll.value}`;
    if (comment.value) s += ` COMMENT = ${qs(comment.value)}`;
    return s + ';';
  };
  const snapshot = () => rows.map((r) => ({ name: r.name.value, type: r.type.value, len: r.len.value, defKind: r.defKind.value, defVal: r.defVal.value, coll: r.coll.value, attr: r.attr.value, nul: r.nul.checked, index: r.index.value, ai: r.ai.checked, comment: r.comment.value }));
  const save = () => {
    if (!tName.value.trim()) { pma.wm.alert('Nazwa tabeli jest pusta!', { title: 'phpMyAdmin', container: pma.browser.viewport }); return; }
    if (!rows.some((r) => r.name.value.trim())) { pma.wm.alert('Podaj nazwę przynajmniej jednej kolumny.', { title: 'phpMyAdmin', container: pma.browser.viewport }); return; }
    const sql = buildSql();
    const res = pma.run(sql, db);
    if (res[0].kind === 'error') {
      pma.browser.navigate(pma.url('/table/create', { db, table: tName.value.trim(), num_fields: rows.length }), { state: { cols: snapshot(), tableName: tName.value, comment: comment.value, coll: coll.value, engine: engine.value, results: res }, replace: true });
      return;
    }
    pma.go('/table/structure', { db, table: tName.value.trim().toLowerCase() }, { flash: [msg('success', 'Zapytanie SQL zostało wykonane pomyślnie.')], createdSql: sql });
  };
  return h('div.create-table',
    st.results ? renderResults(pma, st.results, { db }) : null,
    h('div.form-row', h('label', 'Nazwa tabeli: ', tName), ' ', h('label', 'Dodaj ', addNum, ' kolumna(y) '), btn('Wykonaj', () => addRows(Math.max(1, +addNum.value || 1)))),
    h('div.grid-scroll', h('table.pma-table.col-form', colTableHead(), tbody)),
    h('div.tbl-opts', h('label', 'Komentarze tabeli: ', comment), h('label', 'Metoda porównywania napisów: ', coll), h('label', 'Silnik składowania: ', engine)),
    h('div.form-btns', btn('Podgląd SQL', () => pma.wm.alert(h('pre.pma-confirm-sql', highlightSql(buildSql())), { title: 'Podgląd SQL', container: pma.browser.viewport })), ' ', btn('Zapisz', save, 'primary')),
    msg('info', 'Wskazówka: kolumna id zwykle ma typ INT, zaznaczone A_I (AUTO_INCREMENT) i indeks PRIMARY. Dla tekstu wybierz VARCHAR i podaj długość, np. 50.'));
}

// /table/addfield – dodawanie kolumn do istniejącej tabeli
export function pageAddField(pma, ctx) {
  const { db, table } = ctx;
  const st = ctx.state || {};
  const t = pma.tableObj(db, table);
  if (!t) return msg('error', `#1146 - Table '${db}.${table}' doesn't exist`);
  const n = Math.max(1, Math.min(20, +ctx.params.num_fields || 1));
  const after = ctx.params.after_field || '';
  const rows = [];
  const tbody = h('tbody');
  for (let i = 0; i < n; i++) { const r = colRow((st.cols || [])[i] || {}); rows.push(r); tbody.append(r.tr); }
  const buildSql = () => {
    const parts = [];
    let prev = after;
    for (const r of rows) {
      if (!r.name.value.trim()) continue;
      let p = 'ADD ' + columnDefSql(r);
      if (prev === '__first__') p += ' FIRST';
      else if (prev) p += ` AFTER ${qi(prev)}`;
      parts.push(p);
      prev = r.name.value.trim();
    }
    for (const ix of indexDefs(rows)) parts.push('ADD ' + ix);
    return `ALTER TABLE ${qi(t.name)} ${parts.join(', ')};`;
  };
  const save = () => {
    if (!rows.some((r) => r.name.value.trim())) return;
    const sql = buildSql();
    const res = pma.run(sql, db);
    if (res[0].kind === 'error') { pma.browser.navigate(pma.url('/table/addfield', { db, table, num_fields: n, after_field: after }), { state: { results: res, cols: rows.map((r) => ({ name: r.name.value, type: r.type.value, len: r.len.value, nul: r.nul.checked })) }, replace: true }); return; }
    pma.go('/table/structure', { db, table }, { flash: [msg('success', `Tabela ${t.name} została pomyślnie zmodyfikowana.`)], createdSql: sql });
  };
  return h('div', st.results ? renderResults(pma, st.results, { db, table }) : null,
    h('div.grid-scroll', h('table.pma-table.col-form', colTableHead(), tbody)),
    h('div.form-btns', btn('Podgląd SQL', () => pma.wm.alert(h('pre.pma-confirm-sql', highlightSql(buildSql())), { title: 'Podgląd SQL', container: pma.browser.viewport })), ' ', btn('Zapisz', save, 'primary')));
}

// rozbiór kolumny tabeli na pola formularza
export function columnToForm(t, c) {
  const ts = typeToString(c.type);
  const m = /^(\w+)(?:\((.*)\))?(.*)$/.exec(ts);
  const base = m[1].toUpperCase();
  const len = m[2] || '';
  let attr = '';
  if (/unsigned zerofill/i.test(ts)) attr = 'UNSIGNED ZEROFILL';
  else if (/unsigned/i.test(ts)) attr = 'UNSIGNED';
  if (c.onUpdate) attr = 'on update CURRENT_TIMESTAMP';
  let defKind = 'NONE', defVal = '';
  const d = c.default || { kind: 'none' };
  if (d.kind === 'null') defKind = 'NULL';
  else if (d.kind === 'now') defKind = 'CURRENT_TIMESTAMP';
  else if (d.kind === 'literal') { defKind = d.value === null ? 'NULL' : 'USER_DEFINED'; defVal = d.value === null ? '' : String(d.value && d.value.toString ? d.value.toString() : d.value); }
  else if (d.kind === 'expr') { defKind = 'USER_DEFINED'; defVal = d.text || ''; }
  return { name: c.name, type: base, len: base === 'INT' && len === '11' ? '' : len, defKind, defVal, coll: c.collation && c.collation !== t.collation ? c.collation : '', attr, nul: c.nullable, ai: c.autoIncrement, comment: c.comment || '' };
}

// /table/structure/change – zmiana kolumny
export function pageChangeColumn(pma, ctx) {
  const { db, table } = ctx;
  const st = ctx.state || {};
  const t = pma.tableObj(db, table);
  if (!t) return msg('error', `#1146 - Table '${db}.${table}' doesn't exist`);
  const fields = (ctx.params.field || '').split(',').filter(Boolean);
  const cols = fields.map((f) => t.col(f)).filter(Boolean);
  const rows = [];
  const tbody = h('tbody');
  cols.forEach((c, i) => { const r = colRow((st.cols || [])[i] || columnToForm(t, c)); r.orig = c.name; r.index.disabled = true; rows.push(r); tbody.append(r.tr); });
  const buildSql = () => `ALTER TABLE ${qi(t.name)} ${rows.map((r) => `CHANGE ${qi(r.orig)} ${columnDefSql(r)}`).join(', ')};`;
  const save = () => {
    const sql = buildSql();
    const res = pma.run(sql, db);
    if (res[0].kind === 'error') { pma.browser.navigate(pma.url('/table/structure/change', { db, table, field: fields.join(',') }), { state: { results: res }, replace: true }); return; }
    pma.go('/table/structure', { db, table }, { flash: [msg('success', `Tabela ${t.name} została pomyślnie zmodyfikowana.`)], createdSql: sql });
  };
  return h('div', st.results ? renderResults(pma, st.results, { db, table }) : null,
    h('div.grid-scroll', h('table.pma-table.col-form', colTableHead(), tbody)),
    h('div.form-btns', btn('Podgląd SQL', () => pma.wm.alert(h('pre.pma-confirm-sql', highlightSql(buildSql())), { title: 'Podgląd SQL', container: pma.browser.viewport })), ' ', btn('Zapisz', save, 'primary')));
}

// ---------------------------------------------------------------- operacje na bazie
export function pageDbOperations(pma, ctx) {
  const { db } = ctx;
  const st = ctx.state || {};
  const d = pma.server.getDb(db);
  const out = h('div');
  if (st.flash) out.append(...st.flash);
  if (st.results) out.append(renderResults(pma, st.results, { db }));
  if (isSystemDb(db)) { out.append(msg('notice', 'Bazy systemowe nie mogą być modyfikowane.')); return out; }
  out.append(createTableBox(pma, db));
  const comment = h('input.pma-inp', { type: 'text', value: d.comment || '' });
  out.append(fieldset('Komentarz bazy danych', h('div.form-row', comment, ' ', btn('Wykonaj', () => { d.comment = comment.value; pma.go('/database/operations', { db }, { flash: [msg('success', 'Zapytanie SQL zostało wykonane pomyślnie.')] }); }))));
  const newName = h('input.pma-inp', { type: 'text', 'aria-label': 'Nowa nazwa bazy' });
  out.append(fieldset('Zmień nazwę bazy danych na', h('div.form-row', newName, ' ', btn('Wykonaj', async () => {
    const nn = newName.value.trim();
    if (!nn) return;
    const tables = [...d.tables.values()].filter((t) => t.kind === 'BASE TABLE');
    const sql = [`CREATE DATABASE ${qi(nn)} DEFAULT CHARACTER SET ${d.collation.split('_')[0]} COLLATE ${d.collation};`, ...tables.map((t) => `RENAME TABLE ${qi(db)}.${qi(t.name)} TO ${qi(nn)}.${qi(t.name)};`), `DROP DATABASE ${qi(db)};`].join('\n');
    if (!(await pma.confirm('Czy na pewno chcesz wykonać następujące zapytanie?', sql))) return;
    const res = pma.run(sql, null, { fkChecks: false });
    if (res.some((r) => r.kind === 'error')) { pma.go('/database/operations', { db }, { results: res }); return; }
    pma.expanded.delete(db);
    pma.go('/database/operations', { db: nn.toLowerCase() }, { flash: [msg('success', `Nazwę bazy danych ${db} zmieniono na ${nn}.`)] });
  }))));
  out.append(fieldset(h('span.danger', 'Usuń bazę danych'), h('p', link('Usuń bazę danych (DROP)', async () => {
    const sql = `DROP DATABASE ${qi(db)}`;
    if (!(await pma.confirm(`Czy na pewno chcesz wykonać "${sql}"?`, null, { danger: 'Masz zamiar ZNISZCZYĆ całą bazę danych!' }))) return;
    const res = pma.run(sql);
    if (res[0].kind === 'error') { pma.go('/database/operations', { db }, { results: res }); return; }
    pma.expanded.delete(db);
    pma.go('/server/databases', {}, { flash: [msg('success', `Baza danych ${db} została usunięta.`)] });
  }, 'drop', 'danger'))));
  const copyName = h('input.pma-inp', { type: 'text' });
  const copyWhat = sel([['structure', 'Tylko struktura'], ['data', 'Struktura i dane'], ['dataonly', 'Tylko dane']], 'data');
  out.append(fieldset('Kopiuj bazę danych do', h('div.form-row', copyName, ' ', copyWhat, ' ', btn('Wykonaj', () => {
    const nn = copyName.value.trim();
    if (!nn) return;
    const tables = [...d.tables.values()].filter((t) => t.kind === 'BASE TABLE');
    const parts = copyWhat.value !== 'dataonly' ? [`CREATE DATABASE IF NOT EXISTS ${qi(nn)} DEFAULT CHARACTER SET ${d.collation.split('_')[0]} COLLATE ${d.collation};`] : [];
    for (const t of tables) {
      if (copyWhat.value !== 'dataonly') parts.push(`CREATE TABLE ${qi(nn)}.${qi(t.name)} LIKE ${qi(db)}.${qi(t.name)};`);
      if (copyWhat.value !== 'structure') parts.push(`INSERT INTO ${qi(nn)}.${qi(t.name)} SELECT * FROM ${qi(db)}.${qi(t.name)};`);
    }
    const res = pma.run(parts.join('\n'), null, { fkChecks: false });
    if (res.some((r) => r.kind === 'error')) { pma.go('/database/operations', { db }, { results: res }); return; }
    pma.go('/database/operations', { db }, { flash: [msg('success', `Baza danych ${db} została przekopiowana do ${nn}.`)] });
  }))));
  const coll = collationSelect(d.collation, { empty: false });
  out.append(fieldset('Metoda porównywania napisów', h('div.form-row', coll, ' ', btn('Wykonaj', () => {
    const res = pma.run(`ALTER DATABASE ${qi(db)} CHARACTER SET ${coll.value.split('_')[0]} COLLATE ${coll.value};`);
    pma.go('/database/operations', { db }, { results: res });
  }))));
  return out;
}

// ---------------------------------------------------------------- szukaj w bazie
export function pageDbSearch(pma, ctx) {
  const { db } = ctx;
  const st = ctx.state || {};
  const d = pma.server.getDb(db);
  const words = h('input.pma-inp', { type: 'text', value: st.words || '', 'aria-label': 'Szukane słowa' });
  const mode = sel([['1', 'co najmniej jedno ze słów'], ['2', 'wszystkie słowa'], ['3', 'dokładna fraza (podciąg)'], ['5', 'jako wyrażenie regularne']], st.mode || '1');
  const tables = [...d.tables.values()].filter((t) => t.kind === 'BASE TABLE');
  const tsel = h('select.pma-sel', { multiple: true, size: Math.min(8, Math.max(3, tables.length)) }, tables.map((t) => h('option', { value: t.name, selected: !st.tables || st.tables.includes(t.name) }, t.name)));
  const out = h('div', h('h3', 'Szukaj w bazie danych'),
    fieldset(null, h('div.form-row', h('label', 'Słowa lub wartości do wyszukania (znak globalny: "%"): ', words)), h('div.form-row', h('label', 'Znajdź: ', mode)), h('div.form-row', h('label', 'Wewnątrz tabel: ', tsel)),
      h('div.form-btns', btn('Wykonaj', () => pma.go('/database/search', { db }, { words: words.value, mode: mode.value, tables: [...tsel.selectedOptions].map((o) => o.value), run: true }), 'primary'))));
  if (st.run && st.words) {
    const res = h('table.pma-table', h('thead', h('tr', h('th', 'Tabela'), h('th', 'Trafienia'), h('th', 'Działanie'))));
    const tb = h('tbody');
    let total = 0;
    for (const tn of st.tables || []) {
      const t = d.tables.get(tn);
      if (!t) continue;
      const cols = t.columns.map((c) => qi(c.name));
      const ws = st.mode === '3' || st.mode === '5' ? [st.words] : st.words.split(/\s+/).filter(Boolean);
      const cond = ws.map((w) => '(' + cols.map((c) => (st.mode === '5' ? `${c} REGEXP ${qs(w)}` : `${c} LIKE ${qs('%' + w + '%')}`)).join(' OR ') + ')').join(st.mode === '2' ? ' AND ' : ' OR ');
      const sql = `SELECT * FROM ${qi(t.name)} WHERE ${cond}`;
      const r = pma.query(sql, db);
      const n = r.kind === 'resultset' ? r.rows.length : 0;
      total += n;
      tb.append(h('tr', h('td', t.name), h('td', `${n} trafień`), h('td', n ? link('Przeglądaj', () => pma.go('/sql', { db, table: t.name }, { sql })) : '')));
    }
    res.append(tb);
    out.append(h('h3', `Wyniki wyszukiwania "${st.words}":`), res, h('p', h('b', `Ogółem: ${total} trafień`)));
  }
  return out;
}

export { clear, renderResults };
