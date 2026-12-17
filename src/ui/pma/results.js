// Wykonywanie zapytań w phpMyAdmin i wyświetlanie wyników (komunikaty, pole SQL, siatka wyników).

import { h, clear, icon, fmt } from '../dom.js';
import { msg, hintBox, highlightSql, fmtTime, nPl, link, qi, sel } from './core.js';

const LIMIT_CHARS = 50;

export function sqlBox(pma, sql, { db = null, table = null, select = false, rerun = null } = {}) {
  const code = h('code.sql-code', highlightSql(sql));
  const php = h('pre.sql-php', { hidden: true });
  const box = h('div.sqlquery', code, php);
  let asPhp = false;
  const links = [
    link('Edytuj w linii', () => editInline()),
    link('Edytuj', () => pma.go(table ? '/table/sql' : db ? '/database/sql' : '/server/sql', table ? { db, table } : db ? { db } : {}, { sql })),
  ];
  if (select) links.push(link('Wyjaśnij SQL', () => pma.go('/sql', { db, table }, { sql: 'EXPLAIN ' + sql.replace(/;\s*$/, '') })));
  links.push(link('Utwórz kod PHP', (e) => {
    asPhp = !asPhp;
    php.hidden = !asPhp; code.hidden = asPhp;
    php.textContent = '$sql = "' + sql.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\$/g, '\\$') + '";';
    e.target.textContent = asPhp ? 'Bez kodu PHP' : 'Utwórz kod PHP';
  }));
  if (rerun) links.push(link('Odśwież', rerun));
  const tools = h('div.sql-tools', select ? h('label.sql-prof', h('input', { type: 'checkbox' }), ' Profilowanie') : null, links.map((l) => h('span.sql-tl', '[ ', l, ' ]')));
  function editInline() {
    const ta = h('textarea.inline-ta', { spellcheck: 'false' });
    ta.value = sql;
    const go = h('button.pma-btn', { type: 'button', onclick: () => pma.go('/sql', { db, table }, { sql: ta.value }) }, 'Wykonaj');
    const cancel = link('Anuluj', () => { ed.replaceWith(box); tools.hidden = false; });
    const ed = h('div.inline-edit', ta, h('div', go, ' ', cancel));
    box.replaceWith(ed);
    tools.hidden = true;
    ta.focus();
  }
  return h('div.sql-wrap', box, tools);
}

export function errorBox(pma, r, { db = null, table = null } = {}) {
  const e = r.error;
  return h('div.pma-msg.error.err-full',
    h('h1', icon('err', 'msg-ic'), 'Błąd'),
    h('p', h('strong', 'Zapytanie SQL: '), h('a.pma-link.copy-q', { href: '#', onclick: (ev) => { ev.preventDefault(); navigator.clipboard?.writeText(r.sql).catch(() => {}); } }, 'Kopiuj'), ' ', link('Dokumentacja', () => pma.app.openCheat('bledy'))),
    h('div.sqlquery', h('code.sql-code', highlightSql(r.sql))),
    h('p', h('strong', 'MySQL zwrócił komunikat: '), link('Dokumentacja', () => pma.app.openCheat('bledy'))),
    h('code.err-code', `#${e.code} - ${e.message}`),
    hintBox(e.hint),
    db || table ? null : null);
}

export function warningsBox(r) {
  if (!r.warnings || !r.warnings.length) return null;
  return h('div', r.warnings.map((w) => msg('notice', `${w.level === 'Note' ? 'Uwaga' : 'Ostrzeżenie'}: #${w.code} ${w.message}`)));
}

function okMessage(r) {
  const t = ` (Wykonanie zapytania trwało ${fmtTime(r.timeMs)} sekund(y).)`;
  const n = r.affectedRows || 0;
  switch (r.stmtType) {
    case 'insert': {
      const parts = [nPl(n, ['Wstawiono wiersz: %d.', 'Wstawiono wiersze: %d.', 'Wstawiono wiersze: %d.'])];
      if (r.insertId) parts.push(h('br'), `Id wstawionego wiersza: ${r.insertId + Math.max(0, n - 1)}`);
      return [...parts, t];
    }
    case 'update': return [nPl(n, ['%d zmodyfikowany rekord.', '%d zmodyfikowane rekordy.', '%d zmodyfikowanych rekordów.']), t];
    case 'delete': return [nPl(n, ['Usunięto %d wiersz.', 'Usunięto %d wiersze.', 'Usunięto %d wierszy.']), t];
    default: return ['MySQL zwrócił pusty wynik (zero wierszy).', t];
  }
}

/**
 * Wyświetla wyniki listy wyników (po kolei, jak phpMyAdmin przy wielu zapytaniach).
 * opts: { db, table, browse: {pos, perPage, sort, dir, onPage}, rerun }
 */
export function renderResults(pma, results, opts = {}) {
  const out = h('div.results');
  for (const r of results) {
    const db = r.dbAfter !== undefined ? r.dbAfter : opts.db;
    if (r.kind === 'error') { out.append(errorBox(pma, r, opts)); break; }
    if (r.kind === 'resultset') {
      const total = r.rows.length;
      const per = opts.browse ? opts.browse.perPage : pma.app.settings.pmaRows || 25;
      const pos = opts.browse ? Math.min(opts.browse.pos || 0, Math.max(0, total - 1)) : 0;
      const showAll = per === 'all';
      const end = showAll ? total : Math.min(total, pos + per);
      if (total) out.append(msg('success', `Pokazano wiersze ${pos} - ${end - 1} (${total} ogółem, Wykonanie zapytania trwało ${fmtTime(r.timeMs)} sekund(y).)`));
      else out.append(msg('success', `MySQL zwrócił pusty wynik (zero wierszy). (Wykonanie zapytania trwało ${fmtTime(r.timeMs)} sekund(y).)`));
      out.append(sqlBox(pma, opts.displaySql || r.sql, { db, table: opts.table, select: r.stmtType === 'select', rerun: opts.rerun }));
      { const wb = warningsBox(r); if (wb) out.append(wb); }
      if (total || opts.browse) out.append(resultGrid(pma, r, { ...opts, db, pos, end, total, per }));
    } else {
      out.append(msg('success', ...okMessage(r)));
      out.append(sqlBox(pma, r.sql, { db, table: opts.table }));
      { const wb = warningsBox(r); if (wb) out.append(wb); }
    }
  }
  return out;
}

// klucz wiersza do edycji/usuwania: kolumny klucza głównego (lub UNIQUE NOT NULL), inaczej wszystkie kolumny
function rowKey(pma, r, db) {
  if (!r.source) return null;
  const t = pma.tableObj(r.source.db || db, r.source.table);
  if (!t || t.kind !== 'BASE TABLE') return null;
  const colIdx = new Map();
  r.columns.forEach((c, i) => { if (c.orgTable && c.orgTable.toLowerCase() === t.name && c.orgName) colIdx.set(c.orgName.toLowerCase(), i); });
  let keyIx = t.indexes.find((ix) => ix.kind === 'PRIMARY') || t.indexes.find((ix) => ix.kind === 'UNIQUE' && ix.columns.every((kc) => { const c = t.col(kc.name); return c && !c.nullable; }));
  if (keyIx && keyIx.columns.every((kc) => colIdx.has(kc.name.toLowerCase()))) {
    return { t, unique: true, cols: keyIx.columns.map((kc) => ({ name: t.col(kc.name).name, idx: colIdx.get(kc.name.toLowerCase()) })) };
  }
  const cols = t.columns.filter((c) => colIdx.has(c.name.toLowerCase())).map((c) => ({ name: c.name, idx: colIdx.get(c.name.toLowerCase()) }));
  if (!cols.length) return null;
  return { t, unique: false, cols };
}

export function whereClause(key, row) {
  const parts = key.cols.map((c) => {
    const v = row[c.idx];
    return v === null ? `${qi(key.t.name)}.${qi(c.name)} IS NULL` : `${qi(key.t.name)}.${qi(c.name)} = ${/^-?\d+(\.\d+)?$/.test(v) ? v : "'" + String(v).replace(/\\/g, '\\\\').replace(/'/g, "\\'") + "'"}`;
  });
  return parts.join(' AND ') + (key.unique ? '' : ' LIMIT 1');
}

function displayValue(v, col, full) {
  if (v === null) return h('i.null', 'NULL');
  if (col.binary && !col.numeric) return h('span.blob', `[BLOB - ${new TextEncoder().encode(v).length} B]`);
  let s = String(v);
  if (!full && !col.numeric && [...s].length > LIMIT_CHARS) s = [...s].slice(0, LIMIT_CHARS).join('') + '...';
  return s;
}

export function resultGrid(pma, r, o) {
  const { db, pos, end, total, per } = o;
  const key = rowKey(pma, r, db);
  const editable = !!key;
  const tableName = key ? key.t.name : r.source ? r.source.table : null;
  const browse = o.browse;
  const full = !!(browse && browse.full);
  const wrap = h('div.grid-wrap');

  // nawigacja po stronach
  const nav = () => {
    if (!browse) return null;
    const pages = per === 'all' ? 1 : Math.max(1, Math.ceil(total / per));
    const cur = per === 'all' ? 0 : Math.floor(pos / per);
    const goPos = (p) => browse.onPage({ pos: p, perPage: per });
    const bar = h('div.grid-nav');
    if (pages > 1) {
      bar.append(h('button.pma-btn.sm', { type: 'button', disabled: cur === 0, onclick: () => goPos(0) }, '|<'), h('button.pma-btn.sm', { type: 'button', disabled: cur === 0, onclick: () => goPos(Math.max(0, pos - per)) }, '<'));
      const ps = sel(Array.from({ length: pages }, (_, i) => [String(i), String(i + 1)]), String(cur), { onchange: (e) => goPos(+e.target.value * per) });
      bar.append(ps, h('button.pma-btn.sm', { type: 'button', disabled: cur >= pages - 1, onclick: () => goPos(pos + per) }, '>'), h('button.pma-btn.sm', { type: 'button', disabled: cur >= pages - 1, onclick: () => goPos((pages - 1) * per) }, '>|'));
    }
    bar.append(h('label.gn-l', h('input', { type: 'checkbox', checked: per === 'all', onchange: (e) => browse.onPage({ pos: 0, perPage: e.target.checked ? 'all' : 25 }) }), ' Pokaż wszystko'));
    bar.append(h('label.gn-l', 'Liczba wierszy: ', sel(['25', '50', '100', '250', '500'], String(per === 'all' ? 25 : per), { onchange: (e) => browse.onPage({ pos: 0, perPage: +e.target.value }) })));
    const filter = h('input.pma-inp.gn-filter', { type: 'search', placeholder: 'Przeszukaj tę tabelę' });
    filter.addEventListener('input', () => {
      const q = filter.value.toLowerCase();
      tbody.querySelectorAll('tr').forEach((tr) => { tr.style.display = !q || tr.textContent.toLowerCase().includes(q) ? '' : 'none'; });
    });
    bar.append(h('label.gn-l', 'Filtrowanie wierszy: ', filter));
    if (browse.sortKeys) bar.append(h('label.gn-l', 'Sortuj wg klucza: ', sel([['', 'Brak'], ...browse.sortKeys.map((k) => [k, k])], browse.sortKey || '', { onchange: (e) => browse.onSort(e.target.value ? { key: e.target.value } : null) })));
    return bar;
  };

  const table = h('table.pma-grid');
  const thead = h('thead');
  const hr = h('tr');
  if (editable) hr.append(h('th.grid-act', { colspan: 4 }, browse ? h('span.opts', '+ Opcje') : ''));
  r.columns.forEach((c) => {
    let label = c.name;
    if (browse && browse.onSort && c.orgName) {
      const isSorted = browse.sort && browse.sort.col === c.name;
      const th = h('th.sortable', { title: 'Sortuj', onclick: () => browse.onSort({ col: c.name, dir: isSorted && browse.sort.dir === 'ASC' ? 'DESC' : 'ASC' }) }, label, isSorted ? icon(browse.sort.dir === 'ASC' ? 'asc' : 'desc') : null);
      hr.append(th);
    } else hr.append(h('th', label));
  });
  thead.append(hr);
  const tbody = h('tbody');
  const checks = [];
  for (let i = pos; i < end; i++) {
    const row = r.rows[i];
    const tr = h('tr' + ((i - pos) % 2 ? '.even' : '.odd'));
    if (editable) {
      const where = whereClause(key, row);
      const cb = h('input', { type: 'checkbox', 'aria-label': 'Zaznacz wiersz' });
      cb._where = where;
      checks.push(cb);
      tr.append(h('td.grid-act', cb),
        h('td.grid-act', link('Edytuj', () => pma.go('/table/change', { db, table: tableName }, { where, mode: 'edit', back: o.backUrl }), 'edit')),
        h('td.grid-act', link('Kopiuj', () => pma.go('/table/change', { db, table: tableName }, { where, mode: 'copy', back: o.backUrl }), 'copy')),
        h('td.grid-act', link('Usuń', async () => {
          const sql = `DELETE FROM ${qi(tableName)} WHERE ${where}`;
          if (await pma.confirm(`Czy na pewno chcesz wykonać "${sql}"?`, null)) {
            const res = pma.run(sql, db);
            if (o.afterChange) o.afterChange(res); else pma.go('/sql', { db, table: tableName }, { results: res });
          }
        }, 'drop', 'danger')));
    }
    r.columns.forEach((c, j) => tr.append(h('td' + (c.numeric ? '.num' : '') + (row[j] === null ? '.isnull' : ''), displayValue(row[j], c, full))));
    tbody.append(tr);
  }
  table.append(thead, tbody);
  wrap.append(nav() || '');
  if (key && !key.unique) wrap.append(msg('notice', 'Bieżący wybór nie zawiera unikalnej kolumny. Funkcje edycji siatki, edycji, kopiowania i usuwania mogą powodować niepożądane zachowania.'));
  wrap.append(h('div.grid-scroll', table));
  if (editable && end > pos) {
    const all = h('input', { type: 'checkbox', onchange: (e) => checks.forEach((c) => { c.checked = e.target.checked; }) });
    wrap.append(h('div.grid-sel', h('label', all, ' Zaznacz wszystko'), h('span.gs-l', 'Z zaznaczonymi:'),
      link('Edytuj', () => { const c = checks.find((x) => x.checked); if (c) pma.go('/table/change', { db, table: tableName }, { where: c._where, mode: 'edit' }); }, 'edit'),
      link('Kopiuj', () => { const c = checks.find((x) => x.checked); if (c) pma.go('/table/change', { db, table: tableName }, { where: c._where, mode: 'copy' }); }, 'copy'),
      link('Usuń', async () => {
        const sel2 = checks.filter((x) => x.checked);
        if (!sel2.length) return;
        const sql = sel2.map((c) => `DELETE FROM ${qi(tableName)} WHERE ${c._where};`).join('\n');
        if (await pma.confirm('Czy na pewno chcesz wykonać następujące zapytanie?', sql)) {
          const res = pma.run(sql, db);
          if (o.afterChange) o.afterChange(res); else pma.go('/sql', { db, table: tableName }, { results: res });
        }
      }, 'drop', 'danger'),
      link('Eksport', () => pma.go('/table/export', { db, table: tableName }), 'export')));
  }
  wrap.append(nav() || '');
  wrap.append(h('fieldset.pma-fs.qro', h('legend', 'Operacja na wynikach zapytania'),
    link('Drukuj', () => printTable(table), 'print'), ' ',
    link('Kopiuj do schowka', () => { navigator.clipboard?.writeText([r.columns.map((c) => c.name).join('\t'), ...r.rows.map((x) => x.map((v) => (v === null ? 'NULL' : v)).join('\t'))].join('\n')).catch(() => {}); }, 'copy'), ' ',
    link('Eksport', () => (tableName ? pma.go('/table/export', { db, table: tableName }) : pma.go('/database/export', { db })), 'export'), ' ',
    link('Wyświetlanie wykresu', () => pma.wm.alert('Wykresy nie są dostępne w symulatorze.', { title: 'phpMyAdmin', container: pma.browser.viewport }), 'chart'), ' ',
    link('Utwórz widok', async () => {
      const name = await pma.wm.prompt('Nazwa widoku:', 'widok1', { title: 'Utwórz widok', container: pma.browser.viewport });
      if (!name) return;
      const res = pma.run(`CREATE VIEW ${qi(name)} AS ${r.sql.replace(/;\s*$/, '')}`, db);
      pma.go('/sql', { db }, { results: res });
    }, 'view')));
  return wrap;
}

function printTable(table) {
  const w = window.open('', '_blank');
  if (!w) return;
  w.document.write(`<html><head><title>Wydruk</title><style>table{border-collapse:collapse;font:12px sans-serif}td,th{border:1px solid #999;padding:3px 6px}</style></head><body>${table.outerHTML}</body></html>`);
  w.document.close();
  w.print();
}

export { clear, fmt };
