// Sprawdzarka zadań: uruchamia odpowiedź ucznia i rozwiązanie wzorcowe na osobnych kopiach serwera
// (baza zaimportowana z pliku baza.sql) i porównuje wynik zapytania albo stan bazy po wykonaniu.

import { Server } from '../engine/server.js';
import { splitStatements } from '../engine/lexer.js';
import { typeToString } from '../engine/types.js';
import { describeDefault } from '../engine/ddl.js';
import { pmaDump } from '../engine/dump.js';
import { mysqlPassword } from '../engine/functions.js';

const lc = (s) => String(s).toLowerCase();
const qi = (s) => '`' + String(s).replace(/`/g, '``') + '`';
const SYSTEM_DBS = ['information_schema', 'mysql', 'performance_schema', 'phpmyadmin', 'test'];

// ---------------------------------------------------------------- baza startowa
const dumpCache = new Map();
const baseCache = new Map();

/** Plik baza.sql w formacie zrzutu phpMyAdmin (bez CREATE DATABASE – jak na egzaminie). */
export function makeDump(ds) {
  if (dumpCache.has(ds.id)) return dumpCache.get(ds.id);
  const srv = Server.createXampp();
  const s = srv.createSession({ internal: true });
  run(s, `CREATE DATABASE ${qi(ds.db)} DEFAULT CHARACTER SET utf8mb4 COLLATE ${ds.collation || 'utf8mb4_general_ci'}`, 'tworzenie bazy');
  s.execute(`USE ${qi(ds.db)}`);
  run(s, ds.schema, `dane ${ds.id}`);
  const text = pmaDump(srv, s, [{ name: ds.db }], { structure: true, data: true, date: new Date(2026, 0, 12, 9, 30) });
  dumpCache.set(ds.id, text);
  return text;
}

/** Serwer „świeży XAMPP” z utworzoną bazą i zaimportowanym plikiem baza.sql. */
export function baseline(ds) {
  if (baseCache.has(ds.id)) return baseCache.get(ds.id);
  const srv = Server.createXampp();
  const s = srv.createSession({ internal: true });
  run(s, `CREATE DATABASE ${qi(ds.db)} DEFAULT CHARACTER SET utf8mb4 COLLATE ${ds.collation || 'utf8mb4_general_ci'}`, 'tworzenie bazy');
  s.execute(`USE ${qi(ds.db)}`);
  run(s, makeDump(ds), `import ${ds.id}`);
  s.close();
  baseCache.set(ds.id, srv);
  return srv;
}

function run(session, sql, what) {
  const res = session.execute(sql, { stopOnError: true });
  const bad = res.find((r) => r.kind === 'error');
  if (bad) throw new Error(`Błąd w danych zadania (${what}): #${bad.error.code} ${bad.error.message} [${bad.sql}]`);
  return res;
}

/** Kopia bazy startowej z wykonanymi instrukcjami przygotowującymi (setup). */
function freshServer(ds, setupSql) {
  const srv = baseline(ds).clone();
  if (setupSql) {
    const s = srv.createSession({ internal: true });
    s.execute(`USE ${qi(ds.db)}`);
    run(s, setupSql, 'przygotowanie zadania');
    s.close();
  }
  return srv;
}

function execOn(srv, db, sql) {
  const s = srv.createSession({ user: 'root', host: 'localhost', internal: true });
  s.execute(`USE ${qi(db)}`);
  const results = s.execute(sql, { stopOnError: true });
  s.close();
  return results;
}

export function statementCount(sql) {
  return splitStatements(String(sql || ''), ';').statements.filter((x) => !x.empty).length;
}

// ---------------------------------------------------------------- sprawdzanie
/**
 * task: { sql, check: { type: 'select'|'state', ordered, orderCols, aliases, ignoreCols, indexes }, setup }
 * Zwraca { ok, warn: [], msgs: [], error, results (wyniki ucznia), got, expected }.
 */
export function checkTask(ds, task, answer) {
  const out = { ok: false, msgs: [], warn: [], error: null, results: [], got: null, expected: null };
  const text = String(answer || '').trim();
  if (!text || statementCount(text) === 0) { out.msgs.push('Brak zapytania – wpisz treść kwerendy.'); return out; }
  const check = task.check || { type: 'select' };
  const setup = taskSetup(task);
  const refSrv = freshServer(ds, setup);
  const refRes = execOn(refSrv, ds.db, task.sql);
  const refErr = refRes.find((r) => r.kind === 'error');
  if (refErr) throw new Error(`Rozwiązanie wzorcowe zwraca błąd: ${refErr.error.message} [${refErr.sql}]`);
  const stuSrv = freshServer(ds, setup);
  const stuRes = execOn(stuSrv, ds.db, text);
  out.results = stuRes;
  const err = stuRes.find((r) => r.kind === 'error');
  if (err) {
    out.error = err;
    out.msgs.push(`Serwer zgłosił błąd #${err.error.code}: ${err.error.message}`);
    if (err.error.hint) out.msgs.push(err.error.hint);
    return out;
  }
  if (check.type === 'select') checkSelect(task, check, refRes, stuRes, text, out);
  else checkState(ds, task, check, refSrv, stuSrv, stuRes, text, out);
  if (!out.ok) addPitfalls(task, text, out);
  return out;
}

const GENERIC_PITFALLS = [
  [/(=|<>|!=)\s*null\b/i, 'Wartości pustych nie porównuje się przez = NULL – użyj IS NULL albo IS NOT NULL.'],
  [/\bwhere\b[^;]*\b(and|or)\s+(<|>|=|like\b|between\b)/i, 'Po AND/OR każdy warunek musi być pełny, np. cena > 2 AND cena < 5.'],
];

function addPitfalls(task, text, out) {
  const seen = new Set(out.msgs);
  const add = (m) => { if (!seen.has(m)) { out.msgs.push(m); seen.add(m); } };
  for (const [re, msg] of task.pitfalls || []) if (new RegExp(re, 'i').test(text)) add(msg);
  for (const [re, msg] of GENERIC_PITFALLS) if (re.test(text)) add(msg);
  if (/^\s*(update|delete)\b/im.test(text) && !/\bwhere\b/i.test(text) && /\bwhere\b/i.test(task.sql)) add('Twoje polecenie UPDATE/DELETE nie ma klauzuli WHERE, więc zmieniło wszystkie wiersze tabeli!');
}

function taskSetup(task) {
  const parts = [];
  if (task.setup) parts.push(task.setup);
  for (const t of task._after || []) parts.push(t.sql);
  return parts.join(';\n') || null;
}

// ---------------------------------------------------------------- SELECT: porównanie wyniku
const NULLV = '\u0000NULL';
const cell = (v) => (v === null || v === undefined ? NULLV : String(v));
const rowKey = (r) => JSON.stringify(r.map(cell));

function lastResultset(results) {
  for (let i = results.length - 1; i >= 0; i--) if (results[i].kind === 'resultset') return results[i];
  return null;
}

function multisetEqual(a, b) {
  if (a.length !== b.length) return false;
  const m = new Map();
  for (const r of a) { const k = rowKey(r); m.set(k, (m.get(k) || 0) + 1); }
  for (const r of b) { const k = rowKey(r); const n = m.get(k); if (!n) return false; m.set(k, n - 1); }
  return true;
}

function multisetDiff(a, b) { // elementy a, których brakuje w b
  const m = new Map();
  for (const r of b) { const k = rowKey(r); m.set(k, (m.get(k) || 0) + 1); }
  const out = [];
  for (const r of a) { const k = rowKey(r); const n = m.get(k); if (n) m.set(k, n - 1); else out.push(r); }
  return out;
}

// porządek z remisami: kolejne wiersze wzorca o równych kolumnach sortowania tworzą grupę
function orderedEqual(ref, stu, orderCols) {
  if (ref.length !== stu.length) return false;
  if (!orderCols) return ref.every((r, i) => rowKey(r) === rowKey(stu[i]));
  const keyOf = (r) => JSON.stringify(orderCols.map((c) => lc(cell(r[c])).trim()));
  let i = 0;
  while (i < ref.length) {
    let j = i + 1;
    while (j < ref.length && keyOf(ref[j]) === keyOf(ref[i])) j++;
    if (!multisetEqual(ref.slice(i, j), stu.slice(i, j))) return false;
    i = j;
  }
  return true;
}

function permute(rows, perm) { return rows.map((r) => perm.map((p) => r[p])); }

// szuka takiego ustawienia kolumn ucznia, by każda kolumna miała te same wartości co kolumna wzorca
function findPermutation(ref, stu, nCols) {
  const colVals = (rows, c) => rows.map((r) => cell(r[c])).sort().join('\u0001');
  const refCols = [...Array(nCols).keys()].map((c) => colVals(ref, c));
  const stuCols = [...Array(nCols).keys()].map((c) => colVals(stu, c));
  const perm = [];
  const used = new Set();
  const found = [];
  const bt = (j) => {
    if (found.length) return;
    if (j === nCols) { found.push([...perm]); return; }
    for (let i = 0; i < nCols; i++) {
      if (used.has(i) || stuCols[i] !== refCols[j]) continue;
      used.add(i); perm.push(i);
      bt(j + 1);
      perm.pop(); used.delete(i);
    }
  };
  bt(0);
  return found[0] || null;
}

function rowText(r) { return '(' + r.map((v) => (v === null ? 'NULL' : /^-?\d+(\.\d+)?$/.test(v) ? v : `'${v}'`)).join(', ') + ')'; }

function checkSelect(task, check, refRes, stuRes, text, out) {
  const ref = lastResultset(refRes);
  const got = lastResultset(stuRes);
  out.expected = ref;
  out.got = got;
  if (!got) {
    out.msgs.push('To polecenie nie zwraca wyników. Zadanie wymaga zapytania SELECT, które wyświetli dane.');
    return out;
  }
  const nRef = ref.columns.length;
  const nGot = got.columns.length;
  const refNames = ref.columns.map((c) => c.name);
  if (nGot !== nRef) {
    out.msgs.push(`Zapytanie zwraca ${plCols(nGot)}, a powinno ${plCols(nRef)} (${refNames.join(', ')}).`);
    if (/select\s+(distinct\s+)?\*/i.test(text)) out.msgs.push('Zamiast * wypisz po SELECT tylko pola wymienione w treści zadania.');
    else if (nGot > nRef) out.msgs.push('Wypisz po SELECT tylko te pola, o które prosi zadanie.');
    else out.msgs.push('Brakuje którejś z kolumn wymienionych w treści zadania.');
    return out;
  }
  // kolumny: najpierw w tej samej kolejności, potem dowolna permutacja
  let perm = [...Array(nRef).keys()];
  const sameCols = multisetEqual(ref.rows, got.rows);
  if (!sameCols) {
    const p = findPermutation(ref.rows, got.rows, nRef);
    if (p && multisetEqual(ref.rows, permute(got.rows, p))) {
      perm = p;
      out.warn.push('Kolumny są w innej kolejności niż w treści zadania. Na egzaminie lepiej zachować kolejność pól z polecenia.');
    }
  }
  const rows = permute(got.rows, perm);
  if (!multisetEqual(ref.rows, rows)) {
    out.msgs.push(`Wynik różni się od oczekiwanego: zwrócono ${plRows(got.rows.length)}, oczekiwano ${plRows(ref.rows.length)}.`);
    const missing = multisetDiff(ref.rows, rows);
    const extra = multisetDiff(rows, ref.rows);
    const setRef = new Set(ref.rows.map(rowKey));
    const setGot = new Set(rows.map(rowKey));
    const sameSet = setRef.size === setGot.size && [...setRef].every((k) => setGot.has(k));
    if (sameSet) out.msgs.push('Te same wiersze powtarzają się inną liczbę razy – może brakuje DISTINCT albo GROUP BY (lub jest ich za dużo).');
    else if (!extra.length && missing.length) out.msgs.push('Brakuje części wierszy – warunek w WHERE (albo LIMIT) jest zbyt ostry.');
    else if (extra.length && !missing.length) out.msgs.push('Jest za dużo wierszy – sprawdź warunek w WHERE (albo czy nie brakuje LIMIT).');
    else if (missing.length && extra.length && rows.length === ref.rows.length) out.msgs.push('Liczba wierszy się zgadza, ale wartości są inne – sprawdź warunek, obliczenia albo złączenie tabel.');
    if (missing.length) out.msgs.push('Przykładowe brakujące wiersze: ' + missing.slice(0, 3).map(rowText).join(', ') + (missing.length > 3 ? ' …' : ''));
    if (extra.length) out.msgs.push('Przykładowe zbędne wiersze: ' + extra.slice(0, 3).map(rowText).join(', ') + (extra.length > 3 ? ' …' : ''));
    out.warn = [];
    return out;
  }
  if (check.ordered && !orderedEqual(ref.rows, rows, check.orderCols)) {
    out.msgs.push('Dane się zgadzają, ale kolejność wierszy jest inna niż wymagana. Sprawdź ORDER BY (rosnąco ASC, malejąco DESC) i kolumnę sortowania.');
    return out;
  }
  // wymagane aliasy kolumn
  if (check.aliases) {
    check.aliases.forEach((al, j) => {
      if (!al) return;
      const name = got.columns[perm[j]].name;
      if (lc(name).trim() !== lc(al)) out.msgs.push(`Kolumna „${name}” powinna mieć nazwę „${al}” – dodaj alias: … AS ${al}.`);
    });
    if (out.msgs.length) return out;
  }
  out.ok = true;
  return out;
}

function plCols(n) { return `${n} ${n === 1 ? 'kolumnę' : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 10 || n % 100 >= 20) ? 'kolumny' : 'kolumn'}`; }
export function plRows(n) { return `${n} ${n === 1 ? 'wiersz' : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 10 || n % 100 >= 20) ? 'wiersze' : 'wierszy'}`; }

// ---------------------------------------------------------------- stan bazy (INSERT/UPDATE/DELETE/CREATE/ALTER/GRANT)
const normType = (t) => typeToString(t).replace(/^(tinyint|smallint|mediumint|int|bigint)\(\d+\)/, '$1');

export function snapshot(srv, db, { ignoreCols = {} } = {}) {
  const snap = { tables: new Map(), users: new Map() };
  const d = srv.getDb(db);
  if (d) {
    const s = srv.createSession({ internal: true });
    for (const t of d.tables.values()) {
      const entry = { name: t.name, kind: t.kind, columns: [], indexes: [], fks: [], rows: [] };
      if (t.kind === 'BASE TABLE') {
        entry.columns = t.columns.map((c) => ({
          name: c.name, type: normType(c.type), nullable: !!c.nullable, def: c.autoIncrement ? null : describeDefault(c),
          ai: !!c.autoIncrement,
        }));
        entry.indexes = t.indexes.map((ix) => ({ kind: ix.kind, cols: ix.columns.map((k) => lc(k.name) + (k.len ? `(${k.len})` : '')).join(', ') }));
        entry.fks = t.fks.map((fk) => ({
          cols: fk.columns.map(lc).join(', '), ref: `${lc(fk.refTable)}(${fk.refColumns.map(lc).join(', ')})`,
          onDelete: fk.onDelete || 'RESTRICT', onUpdate: fk.onUpdate || 'RESTRICT',
        }));
      }
      const res = s.execute(`SELECT * FROM ${qi(db)}.${qi(t.name)}`)[0];
      if (res.kind === 'resultset') {
        const skip = new Set((ignoreCols[t.name] || []).map(lc));
        const keep = res.columns.map((c, i) => (skip.has(lc(c.name)) ? -1 : i)).filter((i) => i >= 0);
        entry.rows = res.rows.map((r) => keep.map((i) => r[i]));
        entry.colNames = keep.map((i) => res.columns[i].name);
      }
      snap.tables.set(t.name, entry);
    }
    s.close();
  }
  for (const a of srv.users) {
    const key = `'${a.user}'@'${a.host}'`;
    snap.users.set(key, {
      key, user: a.user, host: a.host, auth: a.auth, locked: !!a.locked,
      global: [...a.global].sort(), grant: !!a.grant,
      db: new Map(srv.dbGrants.filter((g) => g.user === a.user && g.host === a.host).map((g) => [g.db, { privs: [...g.privs].sort(), grant: !!g.grant }])),
      table: new Map(srv.tableGrants.filter((g) => g.user === a.user && g.host === a.host).map((g) => [`${g.db}.${g.table}`, {
        privs: [...g.privs].sort(), grant: !!g.grant,
        cols: [...g.cols.entries()].map(([p, set]) => `${p}(${[...set].sort().join(', ')})`).sort(),
      }])),
    });
  }
  snap.dbs = [...srv.databases.keys()].filter((n) => !SYSTEM_DBS.includes(lc(n)));
  return snap;
}

function checkState(ds, task, check, refSrv, stuSrv, stuRes, text, out) {
  if (stuRes.length && stuRes.every((r) => r.kind === 'resultset')) {
    out.msgs.push('To zadanie wymaga zmiany danych, struktury albo uprawnień (np. INSERT, UPDATE, DELETE, CREATE, ALTER, GRANT), a wpisano tylko zapytanie wybierające (SELECT/SHOW).');
    return out;
  }
  const ignoreCols = check.ignoreCols || {};
  const a = snapshot(refSrv, ds.db, { ignoreCols });
  const b = snapshot(stuSrv, ds.db, { ignoreCols });
  diffTables(a, b, check, out);
  diffUsers(a, b, ds, out);
  // inne bazy (np. CREATE DATABASE)
  const extraDbs = b.dbs.filter((n) => !a.dbs.includes(n));
  const missDbs = a.dbs.filter((n) => !b.dbs.includes(n));
  for (const n of missDbs) out.msgs.push(`Brak bazy danych \`${n}\`.`);
  for (const n of extraDbs) out.msgs.push(`Powstała niepotrzebna baza danych \`${n}\`.`);
  if (!out.msgs.length) out.ok = true;
  else {
    const base = snapshot(freshServer(ds, taskSetup(task)), ds.db, { ignoreCols });
    const d = { msgs: [], warn: [] };
    diffTables(base, b, check, d);
    diffUsers(base, b, ds, d);
    if (!d.msgs.length) out.msgs.push('Twoje polecenie niczego nie zmieniło w bazie (np. warunek WHERE nie pasuje do żadnego wiersza).');
  }
  return out;
}

const fmtCol = (c) => `${c.type}${c.nullable ? '' : ' NOT NULL'}${c.def !== null ? ` DEFAULT ${c.def}` : ''}${c.ai ? ' AUTO_INCREMENT' : ''}`;

function diffTables(a, b, check, out) {
  for (const [name, ta] of a.tables) {
    const tb = b.tables.get(name);
    const label = ta.kind === 'VIEW' ? `Widok \`${name}\`` : `Tabela \`${name}\``;
    if (!tb) { out.msgs.push(`Brak ${ta.kind === 'VIEW' ? 'widoku' : 'tabeli'} \`${name}\`.`); continue; }
    if (ta.kind !== tb.kind) { out.msgs.push(`${label}: oczekiwano ${ta.kind === 'VIEW' ? 'widoku' : 'tabeli'}, a jest ${tb.kind === 'VIEW' ? 'widok' : 'tabela'}.`); continue; }
    if (ta.kind === 'BASE TABLE') {
      const colsA = new Map(ta.columns.map((c) => [lc(c.name), c]));
      const colsB = new Map(tb.columns.map((c) => [lc(c.name), c]));
      let structOk = true;
      for (const [k, ca] of colsA) {
        const cb = colsB.get(k);
        if (!cb) {
          structOk = false;
          const renamed = tb.columns.find((c) => !colsA.has(lc(c.name)) && c.type === ca.type);
          out.msgs.push(`${label}: brak kolumny \`${ca.name}\` (${fmtCol(ca)})${renamed ? ` – jest za to \`${renamed.name}\` (literówka w nazwie?)` : ''}.`);
          continue;
        }
        if (ca.type !== cb.type) {
          const soft = similarType(ca.type, cb.type);
          if (soft) out.warn.push(`${label}, kolumna \`${ca.name}\`: typ ${cb.type}, w rozwiązaniu ${ca.type} – ${soft}`);
          else { structOk = false; out.msgs.push(`${label}, kolumna \`${ca.name}\`: typ ${cb.type}, oczekiwano ${ca.type}.`); }
        }
        if (ca.nullable !== cb.nullable) {
          if (ca.nullable && !cb.nullable && !check.strictNull) out.warn.push(`${label}, kolumna \`${ca.name}\`: dodano NOT NULL, choć zadanie tego nie wymaga.`);
          else { structOk = false; out.msgs.push(`${label}, kolumna \`${ca.name}\`: ${ca.nullable ? 'powinna dopuszczać wartość NULL (bez NOT NULL)' : 'powinna być NOT NULL (pole nie może być puste)'}.`); }
        }
        if (ca.ai !== cb.ai) { structOk = false; out.msgs.push(`${label}, kolumna \`${ca.name}\`: ${ca.ai ? 'brak AUTO_INCREMENT' : 'niepotrzebne AUTO_INCREMENT'}.`); }
        if (!ca.ai && ca.def !== cb.def) { structOk = false; out.msgs.push(`${label}, kolumna \`${ca.name}\`: wartość domyślna ${cb.def === null ? 'brak (NULL)' : cb.def}, oczekiwano ${ca.def === null ? 'brak (NULL)' : ca.def}.`); }
      }
      for (const [k, cb] of colsB) if (!colsA.has(k)) { structOk = false; out.msgs.push(`${label}: kolumna \`${cb.name}\` nie powinna istnieć.`); }
      if (structOk) {
        const orderA = ta.columns.map((c) => lc(c.name)).join(',');
        const orderB = tb.columns.map((c) => lc(c.name)).join(',');
        if (orderA !== orderB) {
          const txt = `${label}: kolumny są w innej kolejności (oczekiwano: ${ta.columns.map((c) => c.name).join(', ')}).`;
          if (check.columnOrder) { out.msgs.push(txt + ' Pozycję nowej kolumny ustala AFTER kolumna albo FIRST.'); structOk = false; } else out.warn.push(txt);
        }
      }
      // klucze
      const keyList = (t, kinds) => t.indexes.filter((ix) => kinds.includes(ix.kind)).map((ix) => `${ix.kind}:${ix.cols}`).sort();
      const kinds = check.indexes ? ['PRIMARY', 'UNIQUE', 'INDEX', 'FULLTEXT'] : ['PRIMARY', 'UNIQUE'];
      const ka = keyList(ta, kinds);
      const kb = keyList(tb, kinds);
      for (const k of ka) if (!kb.includes(k)) out.msgs.push(`${label}: brak ${keyName(k)}.`);
      for (const k of kb) if (!ka.includes(k)) out.msgs.push(`${label}: niepotrzebny ${keyName(k)}.`);
      const fkTxt = (f) => `${f.cols} → ${f.ref}`;
      for (const fa of ta.fks) {
        const fb = tb.fks.find((x) => fkTxt(x) === fkTxt(fa));
        if (!fb) { out.msgs.push(`${label}: brak klucza obcego (${fkTxt(fa)}).`); continue; }
        const fkList = check.fkActions ? out.msgs : out.warn;
        if (fa.onDelete !== fb.onDelete) fkList.push(`${label}: klucz obcy (${fkTxt(fa)}) ma ON DELETE ${fb.onDelete}, w rozwiązaniu ${fa.onDelete}.`);
        if (fa.onUpdate !== fb.onUpdate) fkList.push(`${label}: klucz obcy (${fkTxt(fa)}) ma ON UPDATE ${fb.onUpdate}, w rozwiązaniu ${fa.onUpdate}.`);
      }
      for (const fb of tb.fks) if (!ta.fks.find((x) => fkTxt(x) === fkTxt(fb))) out.msgs.push(`${label}: niepotrzebny klucz obcy (${fkTxt(fb)}).`);
      if (!structOk) continue; // dane porównujemy tylko przy zgodnej strukturze
    }
    // dane (kolumny w kolejności wzorca)
    const order = (ta.colNames || []).map((n) => (tb.colNames || []).findIndex((m) => lc(m) === lc(n)));
    if (order.some((i) => i < 0)) continue;
    const rowsB = tb.rows.map((r) => order.map((i) => r[i]));
    if (!multisetEqual(ta.rows, rowsB)) {
      const missing = multisetDiff(ta.rows, rowsB);
      const extra = multisetDiff(rowsB, ta.rows);
      out.msgs.push(`${label}: dane różnią się od oczekiwanych (masz ${plRows(rowsB.length)}, oczekiwano ${plRows(ta.rows.length)}).`);
      if (missing.length) out.msgs.push(`${label} – oczekiwane wiersze, których brakuje: ` + missing.slice(0, 3).map(rowText).join(', ') + (missing.length > 3 ? ' …' : ''));
      if (extra.length) out.msgs.push(`${label} – wiersze, których nie powinno być: ` + extra.slice(0, 3).map(rowText).join(', ') + (extra.length > 3 ? ' …' : ''));
      if (rowsB.length < ta.rows.length && extra.length === 0) out.msgs.push('Usunięto za dużo wierszy albo nie dodano nowych – sprawdź warunek WHERE.');
      if (rowsB.length === ta.rows.length && missing.length) out.msgs.push('Zmieniono nie te wiersze albo nie te wartości – sprawdź SET i warunek WHERE.');
    }
  }
  for (const [name, tb] of b.tables) if (!a.tables.has(name)) out.msgs.push(`Niepotrzebna ${tb.kind === 'VIEW' ? 'widok' : 'tabela'} \`${name}\` – w rozwiązaniu jej nie ma (literówka w nazwie?).`);
}

const INT_FAMILY = /^(tinyint|smallint|mediumint|int|bigint)( unsigned)?( zerofill)?$/;
function similarType(want, got) {
  if (INT_FAMILY.test(want) && INT_FAMILY.test(got)) {
    const w = want.replace(/ unsigned| zerofill/g, '');
    const g = got.replace(/ unsigned| zerofill/g, '');
    if (w === g) return 'UNSIGNED niczego tu nie psuje, ale zadanie go nie wymagało.';
    return 'to też liczba całkowita, choć zwykle wystarcza INT.';
  }
  const m1 = want.match(/^(var)?char\((\d+)\)$/);
  const m2 = got.match(/^(var)?char\((\d+)\)$/);
  if (m1 && m2 && m1[2] === m2[2]) return 'długość się zgadza; dla napisów o zmiennej długości używa się zwykle VARCHAR.';
  return null;
}

function keyName(k) {
  const [kind, cols] = k.split(':');
  return kind === 'PRIMARY' ? `klucz główny PRIMARY KEY (${cols})` : kind === 'UNIQUE' ? `indeks UNIQUE (${cols})` : `indeks (${cols})`;
}

function diffUsers(a, b, ds, out) {
  for (const [key, ua] of a.users) {
    const ub = b.users.get(key);
    if (!ub) {
      const sameName = [...b.users.values()].find((u) => u.user === ua.user && !a.users.has(u.key));
      out.msgs.push(`Brak użytkownika ${key}.` + (sameName ? ` Utworzono ${sameName.key} – sprawdź nazwę hosta (np. 'localhost').` : ''));
      continue;
    }
    if (ua.auth !== ub.auth) out.msgs.push(`Użytkownik ${key}: hasło jest inne niż w treści zadania${ub.auth === '' ? ' (konto nie ma hasła – dodaj IDENTIFIED BY \'…\')' : ''}.`);
    if (ua.locked !== ub.locked) out.msgs.push(`Użytkownik ${key}: konto powinno być ${ua.locked ? 'zablokowane' : 'odblokowane'}.`);
    diffPrivs(`${key} – uprawnienia globalne (ON *.*)`, ua.global, ub.global, out, ds);
    if (ua.grant !== ub.grant) out.msgs.push(`${key}: ${ua.grant ? 'brak' : 'niepotrzebne'} WITH GRANT OPTION na poziomie globalnym.`);
    const dbs = new Set([...ua.db.keys(), ...ub.db.keys()]);
    for (const d of dbs) {
      const ga = ua.db.get(d) || { privs: [], grant: false };
      const gb = ub.db.get(d) || { privs: [], grant: false };
      diffPrivs(`${key} – uprawnienia do bazy \`${d}\` (ON ${d}.*)`, ga.privs, gb.privs, out);
      if (ga.grant !== gb.grant) out.msgs.push(`${key}: ${ga.grant ? 'brak' : 'niepotrzebne'} WITH GRANT OPTION na bazie \`${d}\`.`);
    }
    const tbls = new Set([...ua.table.keys(), ...ub.table.keys()]);
    for (const t of tbls) {
      const ga = ua.table.get(t) || { privs: [], grant: false, cols: [] };
      const gb = ub.table.get(t) || { privs: [], grant: false, cols: [] };
      diffPrivs(`${key} – uprawnienia do tabeli \`${t}\``, ga.privs, gb.privs, out);
      if (ga.cols.join() !== gb.cols.join()) out.msgs.push(`${key}: uprawnienia do kolumn tabeli \`${t}\` to ${gb.cols.join(', ') || 'brak'}, oczekiwano ${ga.cols.join(', ') || 'brak'}.`);
      if (ga.grant !== gb.grant) out.msgs.push(`${key}: ${ga.grant ? 'brak' : 'niepotrzebne'} WITH GRANT OPTION na tabeli \`${t}\`.`);
    }
  }
  for (const [key] of b.users) if (!a.users.has(key)) out.msgs.push(`Niepotrzebny użytkownik ${key} – w rozwiązaniu go nie ma (sprawdź nazwę i host).`);
}

function diffPrivs(label, pa, pb, out) {
  const miss = pa.filter((p) => !pb.includes(p));
  const extra = pb.filter((p) => !pa.includes(p));
  if (!miss.length && !extra.length) return;
  const all = (l) => (l.length > 12 ? 'ALL PRIVILEGES' : l.join(', '));
  if (miss.length) out.msgs.push(`${label}: brakuje ${all(miss)}.`);
  if (extra.length) out.msgs.push(`${label}: nadmiarowe ${all(extra)}.`);
}

// ---------------------------------------------------------------- sprawdzenie importu na „żywym” serwerze ucznia
export function checkImport(liveServer, ds) {
  const out = { ok: false, msgs: [], warn: [] };
  const ref = snapshot(baseline(ds), ds.db);
  const db = liveServer.getDb(ds.db);
  if (!db) {
    out.msgs.push(`Nie ma bazy danych \`${ds.db}\`. Utwórz ją w phpMyAdmin (zakładka Bazy danych) dokładnie o tej nazwie.`);
    for (const name of liveDbNames(liveServer)) {
      const other = liveServer.getDb(name);
      const hit = [...ref.tables.keys()].filter((t) => other && other.tables.has(t));
      if (hit.length) out.msgs.push(`Tabele z pliku baza.sql są w bazie \`${name}\` – zaimportowano je do niewłaściwej bazy.`);
    }
    return out;
  }
  const live = snapshot(liveServer, ds.db);
  for (const [name, t] of ref.tables) {
    const l = live.tables.get(name);
    if (!l) { out.msgs.push(`W bazie \`${ds.db}\` brak tabeli \`${name}\` – zaimportuj plik baza.sql (zakładka Import, po wybraniu bazy).`); continue; }
    if (l.rows.length !== t.rows.length) out.warn.push(`Tabela \`${name}\` ma ${plRows(l.rows.length)}, a po imporcie powinna mieć ${plRows(t.rows.length)} (czy dane były już zmieniane kwerendami?).`);
  }
  if (!out.msgs.length) out.ok = true;
  return out;
}

function liveDbNames(srv) {
  return [...srv.databases.keys()].filter((n) => !SYSTEM_DBS.includes(lc(n)) || lc(n) === 'test');
}

// ---------------------------------------------------------------- plik kwerendy.txt
const LABEL = /^[ \t]*(?:(?:--|#)[ \t]*)?(?:zapytanie|kwerenda|zadanie|polecenie|query)[ \t]*(?:nr\.?[ \t]*)?(\d+)[ \t]*[:.)\-–—]?/gim;
const NUMBERED = /^[ \t]*(\d+)[ \t]*[.):\-–—][ \t]*(?=(?:select|insert|update|delete|create|alter|drop|grant|revoke|show|describe|desc|use|set|rename|truncate|with|replace|flush)\b|\()/gim;

/**
 * Dzieli zawartość pliku kwerendy.txt na zapytania. Rozpoznaje opisy „zapytanie 1:”, „Kwerenda 2 –”, „1.”, „-- zapytanie 3”.
 * Zwraca { byNumber: Map(n -> sql), list: [sql...], labeled: bool }.
 */
export function parseKwerendy(text) {
  const src = String(text || '').replace(/\r\n?/g, '\n');
  const { statements } = splitStatements(src, ';');
  const segs = []; // { n, sql }
  // fragment = komentarze i etykiety przed instrukcją + sama instrukcja (splitStatements pomija komentarze na początku)
  let prevEnd = 0;
  const chunks = statements.map((st) => {
    const end = st.offset + st.text.length;
    const c = src.slice(prevEnd, end).replace(/^\s*;/, '');
    prevEnd = end;
    return c;
  });
  const tail = src.slice(prevEnd).replace(/^\s*;/, '');
  if (tail.trim()) chunks.push(tail);
  for (const t of chunks) {
    const marks = [];
    for (const re of [LABEL, NUMBERED]) {
      re.lastIndex = 0;
      let m;
      while ((m = re.exec(t))) { marks.push({ at: m.index, end: m.index + m[0].length, n: +m[1] }); if (m[0].length === 0) re.lastIndex++; }
    }
    marks.sort((x, y) => x.at - y.at);
    const clean = marks.filter((m, i) => !i || m.at >= marks[i - 1].end);
    if (!clean.length) { segs.push({ n: null, sql: t.trim() }); continue; }
    if (t.slice(0, clean[0].at).trim()) segs.push({ n: null, sql: t.slice(0, clean[0].at).trim() });
    clean.forEach((m, i) => segs.push({ n: m.n, sql: t.slice(m.end, i + 1 < clean.length ? clean[i + 1].at : t.length).trim() }));
  }
  const cleanSql = (s) => s.replace(/^[\s:.)\-–—]+/, '').trim();
  const labeled = segs.some((s) => s.n !== null);
  const byNumber = new Map();
  const list = [];
  let current = null;
  for (const s of segs) {
    const sql = cleanSql(s.sql);
    if (s.n !== null) current = s.n;
    if (!sql || statementCount(sql) === 0) { if (s.n !== null && !byNumber.has(s.n)) byNumber.set(s.n, ''); continue; }
    if (labeled && current !== null) byNumber.set(current, (byNumber.get(current) ? byNumber.get(current) + ';\n' : '') + sql);
    list.push(sql);
  }
  return { byNumber, list, labeled };
}

/** Przypisuje zapytania z pliku do zadań arkusza: po numerach albo po kolei (zadanie z kilku instrukcji bierze ich kilka). */
export function assignAnswers(tasks, text) {
  const p = parseKwerendy(text);
  if (p.labeled) return tasks.map((t, i) => p.byNumber.get(i + 1) || '');
  const out = [];
  let k = 0;
  for (const t of tasks) {
    const need = Math.max(1, statementCount(t.sql));
    out.push(p.list.slice(k, k + need).join(';\n'));
    k += need;
  }
  return out;
}

// pomocnicze dla UI: hasło w formie skrótu (porównanie haseł bez ujawniania)
export function passwordHash(p) { return mysqlPassword(p); }

// ---------------------------------------------------------------- oczekiwany wynik (do podglądu w oknie zadań)
/** Dla SELECT: wynik wzorcowy. Dla zmian: tabele/użytkownicy, które rozwiązanie zmienia, w stanie „po”. */
export function expectedOutcome(ds, task) {
  const setup = taskSetup(task);
  const srv = freshServer(ds, setup);
  const res = execOn(srv, ds.db, task.sql);
  if ((task.check || {}).type !== 'state') return { kind: 'select', result: lastResultset(res) };
  const before = snapshot(freshServer(ds, setup), ds.db);
  const after = snapshot(srv, ds.db);
  const parts = [];
  for (const [name, t] of after.tables) {
    const b = before.tables.get(name);
    const struct = (x) => JSON.stringify([x.columns, x.indexes, x.fks]);
    if (!b || struct(b) !== struct(t)) {
      const keys = t.indexes.map((ix) => `${ix.kind === 'PRIMARY' ? 'PRIMARY KEY' : ix.kind === 'UNIQUE' ? 'UNIQUE' : 'INDEX'} (${ix.cols})`)
        .concat(t.fks.map((f) => `FOREIGN KEY (${f.cols}) REFERENCES ${f.ref}`));
      parts.push({ title: `${b ? 'Struktura tabeli' : 'Nowa tabela'} ${name}`, note: keys.join(', '),
        columns: ['Pole', 'Typ', 'Null', 'Domyślnie', 'Dodatkowo'],
        rows: t.columns.map((c) => [c.name, c.type, c.nullable ? 'Tak' : 'Nie', c.def === null ? (c.nullable ? 'NULL' : 'brak') : c.def, c.ai ? 'AUTO_INCREMENT' : '']) });
    } else if (JSON.stringify(b.rows) !== JSON.stringify(t.rows)) {
      const old = new Set(b.rows.map(rowKey));
      parts.push({ title: `Tabela ${name} po zmianie`, columns: t.colNames, rows: t.rows, mark: t.rows.map((r) => !old.has(rowKey(r))),
        note: b.rows.length !== t.rows.length ? `liczba wierszy: ${b.rows.length} → ${t.rows.length}` : 'zmienione wiersze są wyróżnione' });
    }
  }
  for (const [name] of before.tables) if (!after.tables.has(name)) parts.push({ title: `Tabela ${name} usunięta`, columns: [], rows: [] });
  for (const [key, u] of after.users) {
    const b = before.users.get(key);
    const show = (x) => JSON.stringify([x.auth, x.global, x.grant, [...x.db], [...x.table]]);
    if (!b || show(b) !== show(u)) {
      const s = srv.createSession({ internal: true });
      const g = s.execute(`SHOW GRANTS FOR '${u.user}'@'${u.host}'`)[0];
      s.close();
      parts.push({ title: `${b ? 'Uprawnienia' : 'Nowy użytkownik'} ${key}`, columns: [g.columns[0].name], rows: g.rows });
    }
  }
  for (const [key] of before.users) if (!after.users.has(key)) parts.push({ title: `Użytkownik ${key} usunięty`, columns: [], rows: [] });
  return { kind: 'state', parts };
}

/** Opis struktury bazy (do podglądu „Struktura bazy”). */
export function describeDataset(ds) {
  const db = baseline(ds).getDb(ds.db);
  return [...db.tables.values()].map((t) => ({
    name: t.name, rows: t.rows.length,
    columns: t.columns.map((c) => ({
      name: c.name, type: typeToString(c.type), nullable: !!c.nullable, ai: !!c.autoIncrement,
      pk: t.indexes.some((ix) => ix.kind === 'PRIMARY' && ix.columns.some((k) => lc(k.name) === lc(c.name))),
      fk: (() => { const f = t.fks.find((x) => x.columns.some((n) => lc(n) === lc(c.name))); return f ? `${f.refTable}.${f.refColumns.join(', ')}` : null; })(),
    })),
  }));
}
