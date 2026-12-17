// INSERT / REPLACE / UPDATE / DELETE / TRUNCATE z kluczami obcymi, indeksami unikalnymi i trybem STRICT.

import { err, notSupported } from './errors.js';
import { Scope, makeSource, compileExpr, truth } from './compile.js';
import { planQuery, buildFrom, compileJoins, makeIterator, sortComparator, leaves } from './select.js';
import { RT, warn, storeValue, StoreContext, implicitDefault, groupKeyFn, toStr, toInteger } from './types.js';
import { currentDateTimeStr } from './functions.js';
import { fkText, qi, printForError } from './printer.js';
import { Dec } from './decimal.js';
import * as DT from './datetime.js';

// ---------------------------------------------------------------- pomocnicze
export function resolveBaseTable(ref, cx, verb) {
  const db = (ref.db || cx.session.currentDb || '').toLowerCase();
  if (!db) throw err(1046);
  const name = ref.name.toLowerCase();
  const obj = cx.server.getTableOrView(db, name, cx.session);
  if (!obj) throw err(1146, db, name);
  if (obj.kind === 'VIRTUAL') {
    if (db === 'information_schema') throw err(1044, cx.session.user, cx.session.host, 'information_schema');
    throw notSupported(`modyfikowanie tabel systemowych (${db}.${name}) – użyj CREATE USER / GRANT / SET PASSWORD`);
  }
  if (obj.kind === 'VIEW') throw err(1471, name, verb);
  return obj;
}

export function columnDefault(col, cx) {
  const d = col.default || { kind: 'none' };
  switch (d.kind) {
    case 'null': return { v: null };
    case 'literal': return { v: d.value };
    case 'now': {
      const fsp = col.type.fsp || 0;
      if (col.type.base === 'date') return { v: currentDateTimeStr(0).slice(0, 10) };
      return { v: currentDateTimeStr(fsp) };
    }
    case 'expr': {
      const scope = new Scope({ sources: [], cx, clause: 'field list' });
      const c = compileExpr(d.expr, scope);
      const v = c.f({ rows: [], sess: cx.session });
      const sc = new StoreContext({ strict: false, db: '', table: '' });
      return { v: storeValue(col, v, c.t, sc) };
    }
    default: return null; // brak wartości domyślnej
  }
}

function isTimestampAuto(col) { return col.type.base === 'timestamp' && !col.nullable; }

function valuesEqual(col, a, b) {
  if (a === b) return true;
  if (a === null || b === null) return false;
  if (a instanceof Dec && b instanceof Dec) return a.cmp(b) === 0 && a.s === b.s;
  if (typeof a === 'string' && typeof b === 'string') return a === b;
  return String(a) === String(b);
}

export function checkConstraints(table, row, cx) {
  const env = { rows: [row], sess: cx.session };
  const src = makeSource({ idx: 0, alias: table.name, db: table.db, tableName: table.name, cols: table.columns.map((c) => ({ name: c.name, t: c.st, def: c })) });
  const scope = new Scope({ sources: [src], cx, clause: 'field list' });
  const all = [];
  // ograniczenie CHECK kolumny ma w MariaDB nazwę `tabela.kolumna`
  for (const c of table.columns) if (c.check) { c.check.name = `${table.name}.${c.name}`; all.push(c.check); }
  for (const c of table.checks) all.push(c);
  for (const c of all) {
    if (!c.expr) continue;
    if (!c._compiled || c._compiledFor !== table.schemaVersion || c._compiledTable !== table) { c._compiled = compileExpr(c.expr, scope); c._compiledFor = table.schemaVersion; c._compiledTable = table; }
    const r = truth(c._compiled.f(env), c._compiled.t);
    if (r === false) throw err(4025, qi(c.name), `${qi(table.db)}.${qi(table.name)}`);
  }
}

// ---------------------------------------------------------------- klucze obce
function fkKeyFns(table, colNames) {
  return colNames.map((n) => { const c = table.col(n); return groupKeyFn(c ? c.st : { k: 'str' }); });
}
function parentOf(fk, cx) {
  const t = cx.server.getTableOrView(fk.refDb, fk.refTable.toLowerCase(), cx.session);
  return t && t.kind === 'BASE TABLE' ? t : null;
}
// czy wiersz dziecka ma rodzica
export function checkChildRow(table, row, cx, fkFilter = null) {
  if (!cx.session.fkChecks()) return;
  for (const fk of table.fks) {
    if (fkFilter && !fkFilter(fk)) continue;
    const cis = fk.columns.map((c) => table.colIndex(c));
    const vals = cis.map((ci) => row[ci]);
    if (vals.some((v) => v === null)) continue;
    const parent = parentOf(fk, cx);
    if (!parent) throw err(1452, `${qi(table.db)}.${qi(table.name)}, ${fkText(fk, table.db)}`);
    const pcis = fk.refColumns.map((c) => parent.colIndex(c));
    // klucz porównania wg typów rodzica (collation rodzica)
    const pfns = fkKeyFns(parent, fk.refColumns);
    const idx = parent.lookupIndex(pcis, pfns);
    const key = vals.map((v, i) => pfns[i](v)).join('\u0001');
    if (!idx.has(key)) throw err(1452, `${qi(table.db)}.${qi(table.name)}, ${fkText(fk, table.db)}`);
  }
}

// wszystkie klucze obce wskazujące na tabelę
export function referencingFks(server, table) {
  const out = [];
  for (const db of server.databases.values()) {
    for (const t of db.tables.values()) {
      if (t.kind !== 'BASE TABLE') continue;
      for (const fk of t.fks) {
        if (fk.refDb === table.db && fk.refTable.toLowerCase() === table.name) out.push({ child: t, fk });
      }
    }
  }
  return out;
}

function childRowsFor(child, fk, parent, prow) {
  const pcis = fk.refColumns.map((c) => parent.colIndex(c));
  const vals = pcis.map((ci) => prow[ci]);
  if (vals.some((v) => v === null)) return [];
  const cis = fk.columns.map((c) => child.colIndex(c));
  const fns = fkKeyFns(parent, fk.refColumns);
  const idx = child.lookupIndex(cis, fns);
  const key = vals.map((v, i) => fns[i](v)).join('\u0001');
  return (idx.get(key) || []).slice();
}

// usuwanie wiersza rodzica: kaskady / błąd 1451
function onParentDelete(table, rows, cx, depth = 0) {
  if (!cx.session.fkChecks()) return;
  if (depth > 15) throw err(1451, '');
  const refs = referencingFks(cx.server, table);
  for (const { child, fk } of refs) {
    for (const prow of rows) {
      const kids = childRowsFor(child, fk, table, prow).filter((k) => !(child === table && rows.includes(k)));
      if (!kids.length) continue;
      const action = fk.onDelete || 'RESTRICT';
      if (action === 'CASCADE') {
        cx.touch(child);
        onParentDelete(child, kids, cx, depth + 1);
        for (const k of kids) child.deleteRow(k);
      } else if (action === 'SET NULL') {
        cx.touch(child);
        const cis = fk.columns.map((c) => child.colIndex(c));
        for (const k of kids) {
          const nr = k.slice();
          for (const ci of cis) {
            if (!child.columns[ci].nullable) throw err(1451, ` (${qi(child.db)}.${qi(child.name)}, ${fkText(fk, child.db)})`);
            nr[ci] = null;
          }
          child.replaceRow(k, nr);
        }
      } else {
        throw err(1451, ` (${qi(child.db)}.${qi(child.name)}, ${fkText(fk, child.db)})`);
      }
    }
  }
}

// zmiana wartości klucza rodzica: ON UPDATE
function onParentUpdate(table, oldRow, newRow, cx, depth = 0) {
  if (!cx.session.fkChecks()) return;
  const refs = referencingFks(cx.server, table);
  for (const { child, fk } of refs) {
    const pcis = fk.refColumns.map((c) => table.colIndex(c));
    const changed = pcis.some((ci) => !valuesEqual(table.columns[ci], oldRow[ci], newRow[ci]));
    if (!changed) continue;
    const kids = childRowsFor(child, fk, table, oldRow);
    if (!kids.length) continue;
    const action = fk.onUpdate || 'RESTRICT';
    if (action === 'CASCADE' || action === 'SET NULL') {
      if (depth > 15) throw err(1451, '');
      cx.touch(child);
      const cis = fk.columns.map((c) => child.colIndex(c));
      for (const k of kids) {
        const nr = k.slice();
        cis.forEach((ci, i) => {
          if (action === 'SET NULL') {
            if (!child.columns[ci].nullable) throw err(1451, ` (${qi(child.db)}.${qi(child.name)}, ${fkText(fk, child.db)})`);
            nr[ci] = null;
          } else nr[ci] = newRow[pcis[i]];
        });
        const dup = child.findDuplicate(nr, k);
        if (dup) throw err(1062, ...child.dupMessageArgs(dup.u, nr));
        onParentUpdate(child, k, nr, cx, depth + 1);
        child.replaceRow(k, nr);
      }
    } else {
      throw err(1451, ` (${qi(child.db)}.${qi(child.name)}, ${fkText(fk, child.db)})`);
    }
  }
}

function strictNow(cx) { return cx.session.isStrict(); }

// ---------------------------------------------------------------- INSERT / REPLACE
export function execInsert(st, cx) {
  const table = resolveBaseTable(st.table, cx, st.replace ? 'REPLACE' : 'INSERT');
  cx.session.checkTablePriv('INSERT', table.db, table.name);
  if (st.replace) cx.session.checkTablePriv('DELETE', table.db, table.name);
  const cols = table.columns;
  // lista kolumn
  let target;
  if (st.set) target = st.set.map((a) => a.col.name);
  else if (st.columns) target = st.columns;
  else target = cols.filter((c) => !c.invisible).map((c) => c.name);
  const targetIdx = target.map((nm) => {
    const i = table.colIndex(nm);
    if (i < 0) throw err(1054, nm, 'field list');
    return i;
  });
  const seen = new Set();
  targetIdx.forEach((i, k) => { if (seen.has(i)) throw err(1110, target[k]); seen.add(i); });

  const strict = strictNow(cx);
  const sctx = new StoreContext({ strict, db: table.db, table: table.name, ignore: st.ignore });
  RT.divZeroIsError = strict && !st.ignore && cx.session.sqlModeHas('ERROR_FOR_DIVISION_BY_ZERO');

  // wiersze wartości
  let rowsIn; // [{ vals: [...], types: [...] }] albo funkcje
  const irSrc = { colIndex: new Map(cols.map((c, i) => [c.name.toLowerCase(), i])), types: cols.map((c) => c.st) };
  const scope = new Scope({ sources: [], cx, clause: 'field list' });
  scope.insertRow = irSrc;
  let fromQuery = false;
  if (st.query) {
    fromQuery = true;
    const plan = planQuery(st.query, cx, null);
    if (plan.columns.length !== targetIdx.length) throw err(1136, 1);
    const data = plan.run(null, { top: true });
    rowsIn = data.map((r) => ({ consts: r, types: plan.columns.map((c) => c.t) }));
  } else {
    const valueRows = st.set ? [st.set.map((a) => a.expr)] : st.values;
    rowsIn = valueRows.map((r, ri) => {
      if (r.length !== targetIdx.length && !(r.length === 0 && targetIdx.length === cols.length)) throw err(1136, ri + 1);
      return { exprs: r };
    });
  }
  // ON DUPLICATE KEY UPDATE
  let onDup = null;
  if (st.onDup) {
    cx.session.checkTablePriv('UPDATE', table.db, table.name);
    const src = makeSource({ idx: 0, alias: table.name, db: table.db, tableName: table.name, cols: cols.map((c) => ({ name: c.name, t: c.st, def: c })) });
    const dscope = new Scope({ sources: [src], cx, clause: 'field list' });
    dscope.valuesFn = (colNode) => {
      const ci = table.colIndex(colNode.name);
      if (ci < 0) throw err(1054, colNode.name, 'field list');
      return { f: (env) => env.newRow[ci], t: cols[ci].st };
    };
    onDup = st.onDup.map((a) => {
      const ci = table.colIndex(a.col.name);
      if (ci < 0 || (a.col.table && a.col.table.toLowerCase() !== table.name)) throw err(1054, (a.col.table ? a.col.table + '.' : '') + a.col.name, 'field list');
      const isDefault = a.expr.type === 'default' && !a.expr.col;
      return { ci, c: isDefault ? null : compileExpr(a.expr, dscope) };
    });
  }

  let affected = 0, dups = 0, inserted = 0;
  let firstAuto = null, lastExplicitAuto = null;
  const aiCol = cols.findIndex((c) => c.autoIncrement);
  const noAutoOnZero = cx.session.sqlModeHas('NO_AUTO_VALUE_ON_ZERO');
  cx.touch(table);
  const compiledRows = rowsIn.map((r) => (r.exprs ? r.exprs.map((e) => (e.type === 'default' && !e.col ? null : compileExpr(e, scope))) : null));

  rowsIn.forEach((rin, ri) => {
    sctx.row = ri + 1;
    const row = new Array(cols.length).fill(undefined);
    const env = { rows: [], sess: cx.session, insertVals: row };
    // wartości podane jawnie
    targetIdx.forEach((ci, k) => {
      const col = cols[ci];
      let v, t;
      if (rin.consts) { v = rin.consts[k]; t = rin.types[k]; }
      else {
        const c = compiledRows[ri][k];
        if (c === null) { // DEFAULT
          const d = columnDefault(col, cx);
          if (col.autoIncrement) { row[ci] = null; return; }
          if (!d) {
            if (strict && !st.ignore) throw err(1364, col.name);
            warn(1364, `Field '${col.name}' doesn't have a default value`);
            row[ci] = implicitDefault(col); return;
          }
          row[ci] = d.v; return;
        }
        v = c.f(env); t = c.t;
      }
      if (v === null) {
        if (col.autoIncrement) { row[ci] = null; return; }
        if (!col.nullable) {
          if (isTimestampAuto(col)) { row[ci] = currentDateTimeStr(col.type.fsp || 0); return; }
          const single = rowsIn.length === 1 && !fromQuery;
          if ((strict && !st.ignore) || (single && !st.ignore)) throw err(1048, col.name);
          warn(1048, `Column '${col.name}' cannot be null`);
          row[ci] = implicitDefault(col); return;
        }
        row[ci] = null; return;
      }
      row[ci] = storeValue(col, v, t, sctx);
    });
    // wartości domyślne pozostałych kolumn
    cols.forEach((col, ci) => {
      if (row[ci] !== undefined) return;
      if (col.autoIncrement) { row[ci] = null; return; }
      const d = columnDefault(col, cx);
      if (d) { row[ci] = d.v; return; }
      if (col.nullable) { row[ci] = null; return; }
      if (strict && !st.ignore) throw err(1364, col.name);
      warn(1364, `Field '${col.name}' doesn't have a default value`);
      row[ci] = implicitDefault(col);
    });
    // AUTO_INCREMENT
    if (aiCol >= 0) {
      const v = row[aiCol];
      if (v === null || (v === 0 && !noAutoOnZero) || (v instanceof Dec && v.isZero() && !noAutoOnZero)) {
        const nv = table.autoInc;
        const col = cols[aiCol];
        row[aiCol] = col.type.base === 'decimal' ? Dec.fromInt(nv) : col.type.base === 'float' || col.type.base === 'double' ? nv : nv;
        const { max } = intMax(col);
        if (nv > max) throw err(1264, col.name, ri + 1);
        table.autoInc = nv + 1;
        if (firstAuto === null) firstAuto = nv;
      } else {
        const n = typeof v === 'number' ? Math.floor(v) : v instanceof Dec ? Number(v.floor().i) : Number(v);
        if (n >= table.autoInc) table.autoInc = n + 1;
        lastExplicitAuto = n;
      }
    }
    if (table.checks.length || cols.some((c) => c.check)) checkConstraints(table, row, cx);
    // duplikaty
    let dup = table.findDuplicate(row);
    if (dup) {
      if (st.replace) {
        while (dup) {
          const other = dup.other;
          onParentDelete(table, [other], cx);
          table.deleteRow(other);
          affected++;
          dup = table.findDuplicate(row);
        }
      } else if (onDup) {
        const old = dup.other;
        const nr = old.slice();
        const denv = { rows: [nr], sess: cx.session, newRow: row };
        const explicit = new Set();
        sctx.row = ri + 1;
        for (const a of onDup) {
          const col = cols[a.ci];
          let v, t;
          if (!a.c) { const d = columnDefault(col, cx); v = d ? d.v : null; t = col.st; }
          else { v = a.c.f(denv); t = a.c.t; }
          if (v === null && !col.nullable) {
            if (isTimestampAuto(col)) v = currentDateTimeStr(col.type.fsp || 0);
            else if (strict && !st.ignore) throw err(1048, col.name);
            else { warn(1048, `Column '${col.name}' cannot be null`); v = implicitDefault(col); }
            nr[a.ci] = v;
          } else nr[a.ci] = v === null ? null : storeValue(col, v, t, sctx);
          explicit.add(a.ci);
        }
        const changed = cols.some((c, ci) => !valuesEqual(c, old[ci], nr[ci]));
        if (changed) {
          cols.forEach((c, ci) => { if (c.onUpdate && !explicit.has(ci)) nr[ci] = currentDateTimeStr(c.type.fsp || 0); });
          const d2 = table.findDuplicate(nr, old);
          if (d2) throw err(1062, ...table.dupMessageArgs(d2.u, nr));
          checkChildRow(table, nr, cx);
          onParentUpdate(table, old, nr, cx);
          table.replaceRow(old, nr);
          affected += 2;
        }
        dups++;
        return;
      } else if (st.ignore) {
        warn(1062, `Duplicate entry '${table.dupMessageArgs(dup.u, row)[0]}' for key '${table.dupMessageArgs(dup.u, row)[1]}'`);
        dups++;
        return;
      } else {
        throw err(1062, ...table.dupMessageArgs(dup.u, row));
      }
    }
    try {
      checkChildRow(table, row, cx);
    } catch (e) {
      if (st.ignore && e.code === 1452) { warn(1452, e.message); return; }
      throw e;
    }
    table.insertRow(row);
    affected++;
    inserted++;
  });
  RT.divZeroIsError = false;
  const insertId = firstAuto !== null ? firstAuto : 0;
  if (firstAuto !== null) cx.session.lastInsertId = firstAuto;
  const multi = rowsIn.length > 1 || fromQuery;
  const res = { affectedRows: affected, insertId: insertId || (lastExplicitAuto && rowsIn.length === 1 ? lastExplicitAuto : 0) };
  if (multi) res.info = `Records: ${rowsIn.length}  Duplicates: ${dups}  Warnings: ${RT.warnings.length}`;
  return res;
}

function intMax(col) {
  const m = { tinyint: [127, 255], smallint: [32767, 65535], mediumint: [8388607, 16777215], int: [2147483647, 4294967295], bigint: [9223372036854775807, 18446744073709551615] }[col.type.base];
  if (!m) return { max: Infinity };
  return { max: col.type.unsigned ? m[1] : m[0] };
}

// ---------------------------------------------------------------- UPDATE
export function execUpdate(st, cx) {
  const state = { sources: [] };
  const tree = buildFrom(st.tables, cx, state);
  compileJoins(tree, cx, null, state.sources);
  const sources = state.sources;
  const single = sources.length === 1;
  const scope = new Scope({ sources, cx, clause: 'field list' });
  // cele przypisań
  const assigns = st.set.map((a) => {
    const n = a.col;
    const r = resolveTarget(scope, n);
    if (!r) throw err(1054, [n.db, n.table, n.name].filter(Boolean).join('.'), 'field list');
    const src = r.src;
    if (src.kind !== 'table') throw err(1288, src.alias, 'UPDATE');
    cx.session.checkTablePriv('UPDATE', src.db, src.tableName, [src.cols[r.ci].name]);
    return { src, ci: r.ci, expr: a.expr };
  });
  for (const s of sources) if (s.kind === 'table') cx.session.checkTablePriv('SELECT', s.db, s.tableName, null, true);
  const compiled = assigns.map((a) => ({ ...a, c: a.expr.type === 'default' && !a.expr.col ? null : compileExpr(a.expr, scope) }));
  let where = null;
  if (st.where) { scope.clause = 'where clause'; where = compileExpr(st.where, scope); }
  let order = null;
  if (st.orderBy) {
    if (!single) throw err(1221, 'UPDATE', 'ORDER BY');
    scope.clause = 'order clause';
    order = st.orderBy.map((o) => ({ c: compileExpr(o.expr, scope), desc: o.desc }));
  }
  if (st.limit && !single) throw err(1221, 'UPDATE', 'LIMIT');
  const limit = st.limit ? Number(st.limit.count.value) : null;

  const strict = strictNow(cx);
  RT.divZeroIsError = strict && !st.ignore && cx.session.sqlModeHas('ERROR_FOR_DIVISION_BY_ZERO');
  const iterate = makeIterator(tree);
  const env = { rows: new Array(sources.length), sess: cx.session };
  const ctx = { leafRows: new Map(), hash: new Map() };
  const matchedTuples = [];
  iterate(env, () => {
    if (where && truth(where.f(env), where.t) !== true) return true;
    matchedTuples.push(env.rows.slice());
    return true;
  }, ctx);
  let tuples = matchedTuples;
  if (order) {
    const keyed = tuples.map((t) => { env.rows = t; return { t, k: order.map((o) => o.c.f(env)) }; });
    const cmps = order.map((o) => sortComparator(o.c.t));
    keyed.sort((a, b) => { for (let i = 0; i < cmps.length; i++) { const r = cmps[i](a.k[i], b.k[i]); if (r) return order[i].desc ? -r : r; } return 0; });
    tuples = keyed.map((x) => x.t);
  }
  if (limit !== null) tuples = tuples.slice(0, limit);

  const targets = [...new Set(compiled.map((a) => a.src))];
  for (const s of targets) cx.touch(s.table);
  const done = new Map(targets.map((s) => [s, new Set()]));
  const current = new Map(); // oryginalny wiersz -> bieżąca wersja
  let matched = 0, changed = 0;
  const sctxs = new Map(targets.map((s) => [s, new StoreContext({ strict, db: s.db, table: s.tableName, ignore: st.ignore })]));
  let rowNo = 0;
  for (const tup of tuples) {
    rowNo++;
    const rowEnv = { rows: tup.map((r) => (r && current.has(r) ? current.get(r) : r)), sess: cx.session };
    for (const s of targets) {
      const orig = tup[s.idx];
      if (!orig) continue;
      if (done.get(s).has(orig)) continue;
      done.get(s).add(orig);
      const table = s.table;
      const old = current.get(orig) || orig;
      if (!table.rows.includes(old)) continue; // usunięty kaskadą
      matched++;
      const nr = old.slice();
      rowEnv.rows[s.idx] = nr;
      const sctx = sctxs.get(s);
      sctx.row = rowNo;
      const explicit = new Set();
      for (const a of compiled) {
        if (a.src !== s) continue;
        const col = table.columns[a.ci];
        let v, t;
        if (!a.c) { const d = columnDefault(col, cx); v = d ? d.v : (col.nullable ? null : implicitDefault(col)); t = col.st; }
        else { v = a.c.f(rowEnv); t = a.c.t; }
        if (v === null && !col.nullable) {
          if (isTimestampAuto(col)) v = currentDateTimeStr(col.type.fsp || 0);
          else if (strict && !st.ignore) throw err(1048, col.name);
          else { warn(1048, `Column '${col.name}' cannot be null`); v = implicitDefault(col); }
          nr[a.ci] = v;
        } else nr[a.ci] = v === null ? null : storeValue(col, v, t, sctx);
        explicit.add(a.ci);
      }
      const isChanged = table.columns.some((c, ci) => !valuesEqual(c, old[ci], nr[ci]));
      if (!isChanged) { rowEnv.rows[s.idx] = old; continue; }
      table.columns.forEach((c, ci) => { if (c.onUpdate && !explicit.has(ci)) nr[ci] = currentDateTimeStr(c.type.fsp || 0); });
      if (table.checks.length || table.columns.some((c) => c.check)) checkConstraints(table, nr, cx);
      const dup = table.findDuplicate(nr, old);
      if (dup) {
        if (st.ignore) { const a = table.dupMessageArgs(dup.u, nr); warn(1062, `Duplicate entry '${a[0]}' for key '${a[1]}'`); rowEnv.rows[s.idx] = old; continue; }
        throw err(1062, ...table.dupMessageArgs(dup.u, nr));
      }
      try {
        const changedCols = new Set(table.columns.map((c, ci) => (valuesEqual(c, old[ci], nr[ci]) ? null : c.name.toLowerCase())).filter(Boolean));
        checkChildRow(table, nr, cx, (fk) => fk.columns.some((c) => changedCols.has(c.toLowerCase())));
        onParentUpdate(table, old, nr, cx);
      } catch (e) {
        if (st.ignore && (e.code === 1452 || e.code === 1451)) { warn(e.code, e.message); rowEnv.rows[s.idx] = old; continue; }
        throw e;
      }
      table.replaceRow(old, nr);
      current.set(orig, nr);
      changed++;
    }
  }
  RT.divZeroIsError = false;
  return { affectedRows: changed, info: `Rows matched: ${matched}  Changed: ${changed}  Warnings: ${RT.warnings.length}` };
}

// cel przypisania w UPDATE (kolumna tabeli bazowej)
function resolveTarget(scope, n) {
  const lc = n.name.toLowerCase();
  const tlc = n.table ? n.table.toLowerCase() : null;
  const hits = [];
  for (const src of scope.sources) {
    if (tlc && src.aliasLc !== tlc) continue;
    if (n.db && src.db !== n.db.toLowerCase()) continue;
    const ci = src.colIndex.get(lc);
    if (ci !== undefined) hits.push({ src, ci });
  }
  if (hits.length > 1) throw err(1052, n.name, 'field list');
  return hits[0] || null;
}

// ---------------------------------------------------------------- DELETE
export function execDelete(st, cx) {
  if (!st.multi) {
    const table = resolveBaseTable(st.table, cx, 'DELETE');
    cx.session.checkTablePriv('DELETE', table.db, table.name);
    const src = makeSource({ idx: 0, alias: table.name, db: table.db, tableName: table.name, kind: 'table', table, cols: table.columns.map((c) => ({ name: c.name, t: c.st, def: c })) });
    const scope = new Scope({ sources: [src], cx, clause: 'where clause' });
    const where = st.where ? compileExpr(st.where, scope) : null;
    let order = null;
    if (st.orderBy) { scope.clause = 'order clause'; order = st.orderBy.map((o) => ({ c: compileExpr(o.expr, scope), desc: o.desc })); }
    const limit = st.limit ? Number(st.limit.count.value) : null;
    const env = { rows: [null], sess: cx.session };
    RT.divZeroIsError = cx.session.isStrict() && cx.session.sqlModeHas('ERROR_FOR_DIVISION_BY_ZERO');
    let rows = table.rows.filter((r) => { env.rows[0] = r; return !where || truth(where.f(env), where.t) === true; });
    if (order) {
      const cmps = order.map((o) => sortComparator(o.c.t));
      const keyed = rows.map((r) => { env.rows[0] = r; return { r, k: order.map((o) => o.c.f(env)) }; });
      keyed.sort((a, b) => { for (let i = 0; i < cmps.length; i++) { const x = cmps[i](a.k[i], b.k[i]); if (x) return order[i].desc ? -x : x; } return 0; });
      rows = keyed.map((x) => x.r);
    }
    if (limit !== null) rows = rows.slice(0, limit);
    RT.divZeroIsError = false;
    cx.touch(table);
    let n = 0;
    for (const r of rows) {
      if (!table.rows.includes(r)) continue;
      try {
        onParentDelete(table, [r], cx);
      } catch (e) {
        if (st.ignore && e.code === 1451) { warn(1451, e.message); continue; }
        throw e;
      }
      table.deleteRow(r);
      n++;
    }
    return { affectedRows: n };
  }
  // wielotabelowy
  const state = { sources: [] };
  const tree = buildFrom(st.tables, cx, state);
  compileJoins(tree, cx, null, state.sources);
  const sources = state.sources;
  const targets = st.targets.map((t) => {
    const lc = t.name.toLowerCase();
    const s = sources.find((x) => x.aliasLc === lc && (!t.db || x.db === t.db.toLowerCase()));
    if (!s) throw err(1109, t.name, 'MULTI DELETE');
    if (s.kind !== 'table') throw err(1288, s.alias, 'DELETE');
    cx.session.checkTablePriv('DELETE', s.db, s.tableName);
    return s;
  });
  const scope = new Scope({ sources, cx, clause: 'where clause' });
  const where = st.where ? compileExpr(st.where, scope) : null;
  const iterate = makeIterator(tree);
  const env = { rows: new Array(sources.length), sess: cx.session };
  const toDel = new Map(targets.map((s) => [s, new Set()]));
  iterate(env, () => {
    if (where && truth(where.f(env), where.t) !== true) return true;
    for (const s of targets) { const r = env.rows[s.idx]; if (r) toDel.get(s).add(r); }
    return true;
  }, { leafRows: new Map(), hash: new Map() });
  let n = 0;
  for (const s of targets) {
    cx.touch(s.table);
    for (const r of toDel.get(s)) {
      if (!s.table.rows.includes(r)) continue;
      onParentDelete(s.table, [r], cx);
      s.table.deleteRow(r);
      n++;
    }
  }
  void leaves;
  return { affectedRows: n };
}

// ---------------------------------------------------------------- TRUNCATE
export function execTruncate(st, cx) {
  const table = resolveBaseTable(st.table, cx, 'TRUNCATE');
  cx.session.checkTablePriv('DROP', table.db, table.name);
  if (cx.session.fkChecks()) {
    const refs = referencingFks(cx.server, table).filter((r) => r.child !== table);
    if (refs.length) {
      const { child, fk } = refs[0];
      throw err(1701, `${qi(child.db)}.${qi(child.name)}, ${fkText(fk, child.db, { qualifyRef: true })}`);
    }
  }
  cx.commitImplicit();
  table.rows = [];
  table._idx = null;
  table.autoInc = 1;
  table.touch();
  return { affectedRows: 0 };
}

export { toStr, toInteger, printForError, DT };
