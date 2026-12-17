// phpMyAdmin: Import (pliki .sql z wirtualnego dysku lub z komputera) i Eksport (zrzut SQL / CSV).

import { h, icon } from '../dom.js';
import { msg, fieldset, sel, btn, link, qi, highlightSql, isSystemDb, nPl } from './core.js';
import { renderResults, errorBox } from './results.js';
import { fileDialog } from '../notepad.js';
import { vfs, serverChanged, DOWNLOADS } from '../store.js';
import { executeScript } from '../../engine/server.js';
import { pmaDump, sqlLiteral } from '../../engine/dump.js';
import { splitStatements } from '../../engine/lexer.js';

// ---------------------------------------------------------------- IMPORT
export function pageImport(pma, ctx) {
  const { db, table } = ctx;
  const st = ctx.state || {};
  let chosen = null; // { name, text } lub { path, name }
  const fileLabel = h('span.file-name', 'Nie wybrano pliku.');
  const browseBtn = h('button.pma-btn', { type: 'button', onclick: async () => {
    const f = await fileDialog(pma.app, { mode: 'open', title: 'Przekazywanie pliku', filter: /\.(sql|txt)$/i, allowUpload: true, container: pma.browser.viewport });
    if (!f) return;
    chosen = f;
    fileLabel.textContent = f.name;
  } }, 'Przeglądaj…');
  const charset = sel(['utf-8', 'iso-8859-2', 'windows-1250', 'cp852'], 'utf-8', { 'aria-label': 'Kodowanie znaków pliku' });
  const partial = h('input', { type: 'checkbox', checked: true });
  const skip = h('input.pma-inp.sm', { type: 'number', min: 0, value: 0, 'aria-label': 'Pomiń zapytania' });
  const fk = h('input', { type: 'checkbox', checked: true });
  const format = sel([['sql', 'SQL'], ['csv', 'CSV']], 'sql', { 'aria-label': 'Format' });
  const compat = sel(['NONE', 'ANSI', 'DB2', 'MAXDB', 'MYSQL323', 'MYSQL40', 'MSSQL', 'ORACLE', 'TRADITIONAL'], 'NONE', { 'aria-label': 'Tryb zgodności SQL' });
  const noAi = h('input', { type: 'checkbox', checked: true });
  let heading;
  if (table) heading = `Importowanie do tabeli "${table}"`;
  else if (db) heading = `Importowanie do bazy danych "${db}"`;
  else heading = 'Importowanie do bieżącego serwera';
  const doImport = () => {
    if (!chosen) {
      pma.browser.navigate(pma.url(ctx.route, ctx.params), { state: { error: 'Nie otrzymano danych do importu. Albo nie została wysłana nazwa pliku, albo rozmiar pliku przekracza maksymalny rozmiar dopuszczony przez konfigurację PHP. Zobacz FAQ 1.16.' }, replace: true });
      return;
    }
    const text = chosen.text !== undefined ? chosen.text : vfs.read(chosen.path);
    if (text === null || text === undefined) { pma.browser.navigate(pma.url(ctx.route, ctx.params), { state: { error: `Nie można odczytać pliku ${chosen.name}.` }, replace: true }); return; }
    if (format.value === 'csv') {
      pma.browser.navigate(pma.url(ctx.route, ctx.params), { state: { error: 'Import CSV nie jest obsługiwany w symulatorze – użyj pliku .sql.' }, replace: true });
      return;
    }
    const res = runImport(pma, text, { db, skip: +skip.value || 0, fkChecks: fk.checked, noAutoValueOnZero: noAi.checked });
    pma.refreshNav();
    const go = res.newDb && !db ? { route: '/server/import', params: {} } : { route: ctx.route, params: ctx.params };
    pma.browser.navigate(pma.url(go.route, go.params), { state: { imported: res, fileName: chosen.name } });
  };
  const out = h('div.import-page');
  if (st.error) out.append(msg('error', st.error));
  if (st.imported) out.append(importResult(pma, st.imported, st.fileName, { db, table }));
  out.append(
    h('h2', icon('import'), heading),
    fieldset('Plik do importu:',
      h('p.muted', 'Plik może być skompresowany (gzip, bzip2, zip) lub nieskompresowany.', h('br'), 'Nazwa skompresowanego pliku musi kończyć się na .[format].[kompresja]. Przykład: .sql.zip'),
      h('div.form-row', h('span', 'Wyszukaj w komputerze: '), browseBtn, ' ', fileLabel, h('span.muted', ' (Maksymalny rozmiar: 40MiB)')),
      h('p.muted', 'Możesz także przeciągać pliki na dowolną stronę.'),
      h('div.form-row', h('label', 'Kodowanie znaków pliku: ', charset))),
    fieldset('Częściowy import:',
      h('div.form-row', h('label', partial, ' Zezwól na przerwanie importu, jeśli skrypt wykryje, że jest blisko limitu czasu PHP. ', h('i', '(Może to być dobry sposób na import dużych plików, ale może zakłócić transakcje.)'))),
      h('div.form-row', h('label', 'Pomiń tę liczbę zapytań (dla SQL), zaczynając od pierwszej: ', skip))),
    fieldset('Inne opcje', h('div.form-row', h('label', fk, ' Włącz sprawdzanie kluczy obcych'))),
    fieldset('Format', h('div.form-row', format)),
    fieldset('Specyficzne opcje formatu:', h('div.form-row', h('label', 'Tryb zgodności SQL: ', compat)), h('div.form-row', h('label', noAi, ' Nie używaj ', h('code', 'AUTO_INCREMENT'), ' dla wartości zerowych'))),
    h('div.form-btns', btn('Importuj', doImport, 'primary')),
    msg('info', 'Wskazówka: plik z bazą danych do zadania (np. baza.sql) znajdziesz na Pulpicie albo w folderze zadania. Jeśli plik nie zawiera CREATE DATABASE, najpierw utwórz bazę i wybierz ją po lewej stronie, a dopiero potem importuj.'));
  // przeciąganie pliku z komputera
  out.addEventListener('dragover', (e) => { e.preventDefault(); out.classList.add('drop'); });
  out.addEventListener('dragleave', () => out.classList.remove('drop'));
  out.addEventListener('drop', async (e) => {
    e.preventDefault();
    out.classList.remove('drop');
    const f = e.dataTransfer.files[0];
    if (!f) return;
    chosen = { name: f.name, text: await f.text() };
    fileLabel.textContent = f.name;
  });
  return out;
}

export function runImport(pma, text, { db = null, skip = 0, fkChecks = true, noAutoValueOnZero = true } = {}) {
  const s = pma.session(db);
  const executed = [];
  let error = null;
  let newDb = false;
  try {
    if (!fkChecks) s.execute('SET foreign_key_checks = 0', { internal: true });
    if (noAutoValueOnZero) s.execute("SET SQL_MODE = 'NO_AUTO_VALUE_ON_ZERO'", { internal: true });
    const { statements } = splitStatements(text, ';');
    const real = statements.filter((x) => !x.empty);
    let n = 0;
    for (const stm of real) {
      if (n++ < skip) continue;
      const r = executeScript(s, stm.text, { stopOnError: true })[0];
      if (r.kind === 'error') { error = { ...r, line: stm.line }; break; }
      if (r.stmtType === 'create_db' || /^\s*CREATE\s+(DATABASE|SCHEMA)/i.test(stm.text)) newDb = true;
      executed.push(r);
    }
  } finally { s.close(); serverChanged(); }
  return { executed, error, newDb };
}

function importResult(pma, res, fileName, { db, table }) {
  const out = h('div.import-result');
  const n = res.executed.length;
  if (res.error) {
    if (n) out.append(msg('notice', nPl(n, ['Przed wystąpieniem błędu wykonano %d zapytanie.', 'Przed wystąpieniem błędu wykonano %d zapytania.', 'Przed wystąpieniem błędu wykonano %d zapytań.'])));
    out.append(errorBox(pma, res.error, { db, table }));
    return out;
  }
  out.append(msg('success', nPl(n, ['Import zakończony sukcesem, wykonano %d zapytanie.', 'Import zakończony sukcesem, wykonano %d zapytania.', 'Import zakończony sukcesem, wykonano %d zapytań.']), ` (${fileName})`));
  if (n) {
    const list = h('div.imp-list', { hidden: true }, res.executed.slice(0, 200).map((r) => h('div.sqlquery', h('code.sql-code', highlightSql(r.sql.length > 2000 ? r.sql.slice(0, 2000) + ' […]' : r.sql)))));
    const l = link('Pokaż wykonane zapytania', () => { list.hidden = !list.hidden; l.lastChild.textContent = list.hidden ? 'Pokaż wykonane zapytania' : 'Ukryj wykonane zapytania'; }, 'sql');
    out.append(h('p', l), list);
    const warns = res.executed.flatMap((r) => r.warnings || []);
    if (warns.length) out.append(msg('notice', `Podczas importu wystąpiły ostrzeżenia (${warns.length}). Pierwsze: #${warns[0].code} ${warns[0].message}`));
  }
  return out;
}

// ---------------------------------------------------------------- EKSPORT
function csvExport(t) {
  const esc = (v) => (v === null ? 'NULL' : '"' + String(v).replace(/"/g, '""') + '"');
  return t.rows.map((r) => r.map((v, i) => (v === null ? 'NULL' : esc(sqlLiteral(v, t.columns[i]).replace(/^'(.*)'$/s, '$1').replace(/\\'/g, "'")))).join(',')).join('\n') + '\n';
}

export function pageExport(pma, ctx) {
  const { db, table } = ctx;
  const st = ctx.state || {};
  if (st.dumpText !== undefined) {
    const ta = h('textarea.dump-out', { readOnly: true, spellcheck: 'false', 'aria-label': 'Wynik eksportu' });
    ta.value = st.dumpText;
    return h('div', h('p', link('Wróć', () => pma.browser.back(), 'arrowL')), ta, h('div.form-btns', btn('Zaznacz wszystko', () => { ta.focus(); ta.select(); }), ' ', btn('Zapisz jako plik', () => pma.browser.download(st.fileName, st.dumpText))));
  }
  const level = table ? 'table' : db ? 'db' : 'server';
  const quick = h('input', { type: 'radio', name: 'exmethod', checked: true });
  const custom = h('input', { type: 'radio', name: 'exmethod' });
  const format = sel(level === 'table' ? [['sql', 'SQL'], ['csv', 'CSV']] : [['sql', 'SQL']], 'sql', { 'aria-label': 'Format' });
  // opcje dostosowane
  const customBox = h('div.ex-custom', { hidden: true });
  let dbSel = null, tableRows = [];
  if (level === 'server') {
    const names = pma.dbNames().filter((n) => !isSystemDb(n));
    dbSel = h('select.pma-sel', { multiple: true, size: Math.min(10, Math.max(4, names.length)), 'aria-label': 'Bazy danych' }, names.map((n) => h('option', { value: n, selected: (st.dbs || names).includes(n) }, n)));
    customBox.append(fieldset('Bazy danych:', h('div', link('Zaznacz wszystko', () => [...dbSel.options].forEach((o) => { o.selected = true; })), ' / ', link('Odznacz wszystko', () => [...dbSel.options].forEach((o) => { o.selected = false; }))), dbSel));
  } else if (level === 'db') {
    const d = pma.server.getDb(db);
    const objs = [...d.tables.values()].sort((a, b) => a.name.localeCompare(b.name));
    const tb = h('tbody');
    for (const t of objs) {
      const on = !st.tables || st.tables.includes(t.name);
      const r = { name: t.name, s: h('input', { type: 'checkbox', checked: on }), d: h('input', { type: 'checkbox', checked: on, disabled: t.kind === 'VIEW' }) };
      tableRows.push(r);
      tb.append(h('tr', h('td', t.name), h('td.c', r.s), h('td.c', r.d)));
    }
    customBox.append(fieldset('Tabele:', h('table.pma-table.ex-tables', h('thead', h('tr', h('th', 'Tabele'), h('th', 'Struktura'), h('th', 'Dane'))), tb)));
  }
  const toFile = h('input', { type: 'radio', name: 'exout', checked: true });
  const asText = h('input', { type: 'radio', name: 'exout' });
  const fname = h('input.pma-inp', { type: 'text', value: level === 'table' ? '@TABLE@' : level === 'db' ? '@DATABASE@' : '@SERVER@', 'aria-label': 'Szablon nazwy pliku' });
  const what = sel([['both', 'struktura i dane'], ['structure', 'struktura'], ['data', 'dane']], 'both', { 'aria-label': 'Zrzuć tabelę' });
  const dropT = h('input', { type: 'checkbox' });
  const createDb = h('input', { type: 'checkbox', checked: level === 'server' });
  const ifNot = h('input', { type: 'checkbox' });
  customBox.append(
    fieldset('Wyjście:', h('div.form-row', h('label', asText, ' Wyświetl wyjście jako tekst')), h('div.form-row', h('label', toFile, ' Zapisz wyjście do pliku')), h('div.form-row', h('label', 'Szablon nazwy pliku: ', fname))),
    fieldset('Specyficzne opcje formatu:', h('div.form-row', h('label', 'Zrzuć tabelę: ', what)),
      h('div.form-row', h('label', createDb, ' Dodaj instrukcję ', h('code', 'CREATE DATABASE / USE'))),
      h('div.form-row', h('label', dropT, ' Dodaj instrukcję ', h('code', 'DROP TABLE / VIEW / PROCEDURE / FUNCTION / EVENT / TRIGGER'))),
      h('div.form-row', h('label', ifNot, ' ', h('code', 'IF NOT EXISTS'), ' (mniej wydajne, ponieważ indeksy zostaną wygenerowane podczas tworzenia tabeli)'))));
  quick.addEventListener('change', () => { customBox.hidden = quick.checked; });
  custom.addEventListener('change', () => { customBox.hidden = !custom.checked; });
  const doExport = () => {
    const isCustom = custom.checked;
    const opts = {
      structure: !isCustom || what.value !== 'data', data: !isCustom || what.value !== 'structure',
      dropTable: isCustom && dropT.checked, createDb: isCustom ? createDb.checked : level === 'server', ifNotExists: isCustom && ifNot.checked,
    };
    let text, name;
    if (level === 'table') {
      const t = pma.tableObj(db, table);
      if (format.value === 'csv') { text = t.kind === 'VIEW' ? '' : csvExport(t); name = `${t.name}.csv`; }
      else { text = pmaDump(pma.server, pma.session(db), [{ name: db, tables: [t.name] }], opts); name = `${t.name}.sql`; }
    } else if (level === 'db') {
      const spec = { name: db };
      if (isCustom) {
        spec.tables = tableRows.filter((r) => r.s.checked || r.d.checked).map((r) => r.name);
        spec.structure = tableRows.filter((r) => r.s.checked).map((r) => r.name);
        spec.data = tableRows.filter((r) => r.d.checked).map((r) => r.name);
        if (!spec.tables.length) { pma.wm.alert('Nie wybrano żadnych tabel do eksportu.', { title: 'phpMyAdmin', container: pma.browser.viewport }); return; }
      }
      text = pmaDump(pma.server, pma.session(db), [spec], opts);
      name = `${db}.sql`;
    } else {
      const names = isCustom ? [...dbSel.selectedOptions].map((o) => o.value) : pma.dbNames().filter((n) => !isSystemDb(n));
      if (!names.length) { pma.wm.alert('Nie wybrano żadnej bazy danych.', { title: 'phpMyAdmin', container: pma.browser.viewport }); return; }
      text = pmaDump(pma.server, pma.session(), names.map((n) => ({ name: n })), opts);
      name = '127_0_0_1.sql';
    }
    if (isCustom && fname.value.trim()) {
      const base = fname.value.trim().replace(/@TABLE@/g, table || '').replace(/@DATABASE@/g, db || '').replace(/@SERVER@/g, '127_0_0_1');
      name = base + name.slice(name.lastIndexOf('.'));
    }
    if (isCustom && asText.checked) { pma.browser.navigate(pma.url(ctx.route, ctx.params), { state: { dumpText: text, fileName: name } }); return; }
    pma.browser.download(name, text);
  };
  let heading;
  if (level === 'table') heading = `Eksportowanie wierszy z tabeli "${table}"`;
  else if (level === 'db') heading = `Eksportowanie tabel z bazy danych "${db}"`;
  else heading = 'Eksportowanie baz danych z bieżącego serwera';
  return h('div.export-page',
    h('h2', icon('export'), heading),
    fieldset('Metoda eksportu:', h('div.form-row', h('label', quick, ' Szybko - wyświetlane są tylko minimalne opcje')), h('div.form-row', h('label', custom, ' Dostosuj - wyświetl wszystkie możliwe opcje'))),
    fieldset('Format:', h('div.form-row', format)),
    customBox,
    h('div.form-btns', btn('Eksportuj', doExport, 'primary')),
    msg('info', `Plik zostanie zapisany w folderze Pobrane (${DOWNLOADS}). Możesz go potem otworzyć w Notatniku albo zaimportować z powrotem.`));
}

export { renderResults, qi };
