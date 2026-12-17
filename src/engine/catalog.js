// Katalog: bazy danych, tabele (wiersze, indeksy, klucze obce), widoki.

import { getCollation, CHARSET_DEFAULT_COLLATION, charsetOfCollation } from './collation.js';
import { columnStaticType, groupKeyFn, makeComparator, toStr, STRING_BASES, BINARY_BASES } from './types.js';
import { Dec } from './decimal.js';

export class Column {
  constructor(def) {
    this.name = def.name;
    this.type = def.type; // { base, len, prec, scale, unsigned, zerofill, values, fsp, json }
    this.nullable = def.nullable !== false;
    this.default = def.default || { kind: 'none' }; // none | null | literal(value) | now | expr(text, expr)
    this.autoIncrement = !!def.autoIncrement;
    this.onUpdate = !!def.onUpdate;
    this.comment = def.comment || '';
    this.collation = def.collation || null;
    this.invisible = !!def.invisible;
    this.check = def.check || null; // { text, expr }
    this._st = null;
  }
  get isString() { return STRING_BASES.has(this.type.base); }
  get st() { if (!this._st) this._st = columnStaticType(this); return this._st; }
  invalidate() { this._st = null; }
}

export class Table {
  constructor(db, name) {
    this.db = db; // nazwa bazy (małe litery)
    this.name = name; // nazwa tabeli (małe litery – lower_case_table_names=1)
    this.kind = 'BASE TABLE';
    this.columns = [];
    this.indexes = []; // { name, kind: PRIMARY|UNIQUE|INDEX|FULLTEXT|SPATIAL, columns: [{name, len, desc}], comment }
    this.fks = []; // { name, columns, refDb, refTable, refColumns, onDelete, onUpdate }
    this.checks = []; // { name, text, expr }
    this.engine = 'InnoDB';
    this.collation = 'utf8mb4_general_ci';
    this.comment = '';
    this.autoInc = 1;
    this.rowFormat = null;
    this.createTime = new Date();
    this.updateTime = null;
    this.rows = [];
    this.version = 0;
    this.schemaVersion = 0;
    this._idx = null;
  }
  get charset() { return charsetOfCollation(this.collation); }
  colIndex(name) {
    const lc = String(name).toLowerCase();
    return this.columns.findIndex((c) => c.name.toLowerCase() === lc);
  }
  col(name) { const i = this.colIndex(name); return i >= 0 ? this.columns[i] : null; }
  get primary() { return this.indexes.find((i) => i.kind === 'PRIMARY') || null; }
  touch() { this.version++; this.updateTime = new Date(); }
  invalidateSchema() {
    this._idx = null;
    this._lk = null;
    this.schemaVersion++;
    this.columns.forEach((c) => c.invalidate());
    this.version++;
  }

  // ---- indeksy unikalne i porządek klastrowy (jak InnoDB)
  structures() {
    if (this._idx && this._idx.rowsRef === this.rows && this._idx.version === this.version) return this._idx;
    const s = { uniques: [], cluster: null, rowsRef: this.rows, version: this.version };
    for (const ix of this.indexes) {
      if (ix.kind !== 'PRIMARY' && ix.kind !== 'UNIQUE') continue;
      const cis = ix.columns.map((c) => this.colIndex(c.name));
      const fns = ix.columns.map((c, k) => {
        const col = this.columns[cis[k]];
        const base = groupKeyFn(col.st);
        if (c.len && col.isString) return (v) => (v === null ? base(v) : base(Array.from(String(v)).slice(0, c.len).join('')));
        return base;
      });
      const u = { ix, cis, fns, map: new Map() };
      for (const r of this.rows) {
        const k = uniqueKey(u, r);
        if (k !== null) u.map.set(k, r);
      }
      s.uniques.push(u);
    }
    // indeks klastrowy: PRIMARY albo pierwszy UNIQUE z kolumnami NOT NULL
    let cl = this.primary;
    if (!cl && this.engine === 'InnoDB') cl = this.indexes.find((ix) => ix.kind === 'UNIQUE' && ix.columns.every((c) => { const col = this.col(c.name); return col && !col.nullable && !c.len; })) || null;
    if (cl && this.engine === 'InnoDB') {
      const cis = cl.columns.map((c) => this.colIndex(c.name));
      const cmps = cis.map((ci) => { const t = this.columns[ci].st; return makeComparator(t, t); });
      s.cluster = { cis, cmp: (a, b) => { for (let i = 0; i < cis.length; i++) { const x = a[cis[i]], y = b[cis[i]]; if (x === y) continue; if (x === null) return -1; if (y === null) return 1; const r = cmps[i](x, y); if (r) return r; } return 0; } };
    }
    this._idx = s;
    return s;
  }
  // sprawdza duplikaty; zwraca { u, key } albo null
  findDuplicate(row, except = null) {
    const s = this.structures();
    for (const u of s.uniques) {
      const k = uniqueKey(u, row);
      if (k === null) continue;
      const other = u.map.get(k);
      if (other && other !== except) return { u, other };
    }
    return null;
  }
  dupMessageArgs(u, row) {
    const vals = u.cis.map((ci, k) => {
      const col = this.columns[ci];
      let s = toStr(row[ci], col.st);
      const len = u.ix.columns[k].len;
      if (len && s !== null) s = Array.from(s).slice(0, len).join('');
      return s === null ? 'NULL' : s;
    });
    return [vals.join('-'), u.ix.kind === 'PRIMARY' ? 'PRIMARY' : u.ix.name];
  }
  insertRow(row) {
    const s = this.structures();
    if (s.cluster) {
      // wstawienie w porządku klucza
      let lo = 0, hi = this.rows.length;
      const cmp = s.cluster.cmp;
      if (hi && cmp(this.rows[hi - 1], row) < 0) lo = hi;
      else {
        while (lo < hi) { const mid = (lo + hi) >> 1; if (cmp(this.rows[mid], row) < 0) lo = mid + 1; else hi = mid; }
      }
      this.rows.splice(lo, 0, row);
    } else this.rows.push(row);
    for (const u of s.uniques) { const k = uniqueKey(u, row); if (k !== null) u.map.set(k, row); }
    this.version++;
    s.version = this.version;
    this.updateTime = new Date();
  }
  deleteRow(row) {
    const s = this.structures();
    const i = this.rows.indexOf(row);
    if (i < 0) return;
    this.rows.splice(i, 1);
    for (const u of s.uniques) { const k = uniqueKey(u, row); if (k !== null && u.map.get(k) === row) u.map.delete(k); }
    this.version++;
    s.version = this.version;
    this.updateTime = new Date();
  }
  deleteRowsSet(set) {
    if (!set.size) return;
    this.rows = this.rows.filter((r) => !set.has(r));
    this._idx = null;
    this.version++;
    this.updateTime = new Date();
  }
  replaceRow(oldRow, newRow) {
    const s = this.structures();
    const i = this.rows.indexOf(oldRow);
    if (i < 0) return;
    for (const u of s.uniques) { const k = uniqueKey(u, oldRow); if (k !== null && u.map.get(k) === oldRow) u.map.delete(k); }
    if (s.cluster && s.cluster.cmp(oldRow, newRow) !== 0) {
      this.rows.splice(i, 1);
      this.version++;
      s.version = this.version;
      this.insertRow(newRow);
      return;
    }
    this.rows[i] = newRow;
    for (const u of s.uniques) { const k = uniqueKey(u, newRow); if (k !== null) u.map.set(k, newRow); }
    this.version++;
    s.version = this.version;
    this.updateTime = new Date();
  }
  resortRows() {
    this._idx = null;
    const s = this.structures();
    if (s.cluster) this.rows.sort(s.cluster.cmp);
    this._idx = null;
  }
  // indeks pomocniczy (dla kluczy obcych): Map klucz -> [wiersze]
  lookupIndex(cis, keyFns) {
    const sig = cis.join(',');
    this._lk = this._lk || new Map();
    let e = this._lk.get(sig);
    if (e && e.version === this.version && e.rowsRef === this.rows) return e.map;
    const map = new Map();
    for (const r of this.rows) {
      const parts = cis.map((ci, k) => keyFns[k](r[ci]));
      if (parts.some((p) => p === null)) continue;
      const key = parts.join('\u0001');
      let arr = map.get(key);
      if (!arr) map.set(key, (arr = []));
      arr.push(r);
    }
    e = { version: this.version, rowsRef: this.rows, map };
    this._lk.set(sig, e);
    return map;
  }
}

function uniqueKey(u, row) {
  const parts = [];
  for (let i = 0; i < u.cis.length; i++) {
    const v = row[u.cis[i]];
    if (v === null || v === undefined) return null;
    parts.push(u.fns[i](v));
  }
  return parts.join('\u0001');
}

export class View {
  constructor(db, name) {
    this.db = db;
    this.name = name;
    this.kind = 'VIEW';
    this.queryText = '';
    this.columnNames = null;
    this.algorithm = 'UNDEFINED';
    this.definer = 'root@localhost';
    this.security = 'DEFINER';
    this.checkOption = 'NONE';
    this.createTime = new Date();
  }
}

export class Database {
  constructor(name, collation = 'utf8mb4_general_ci') {
    this.name = name;
    this.collation = collation;
    this.tables = new Map(); // nazwa (małe litery) -> Table | View
    this.system = false;
  }
  get charset() { return charsetOfCollation(this.collation); }
}

export function defaultCollationOf(charset) { return CHARSET_DEFAULT_COLLATION[charset] || 'utf8mb4_general_ci'; }

// klonowanie wierszy (Dec niemutowalny – wystarczy płytka kopia)
export function cloneRow(r) { return r.slice(); }

// ---------------------------------------------------------------- serializacja (localStorage / klonowanie stanu)
export function serializeValue(v) {
  if (v instanceof Dec) return { $d: v.toString() };
  return v;
}
export function deserializeValue(v) {
  if (v && typeof v === 'object' && '$d' in v) return Dec.parse(v.$d);
  return v;
}

export function serializeTable(t) {
  if (t.kind === 'VIEW') {
    return { kind: 'VIEW', name: t.name, queryText: t.queryText, columnNames: t.columnNames, algorithm: t.algorithm, definer: t.definer, security: t.security, checkOption: t.checkOption, createTime: +t.createTime };
  }
  return {
    kind: 'BASE TABLE', name: t.name,
    columns: t.columns.map((c) => ({ name: c.name, type: c.type, nullable: c.nullable, default: serializeDefault(c.default), autoIncrement: c.autoIncrement, onUpdate: c.onUpdate, comment: c.comment, collation: c.collation, invisible: c.invisible, check: c.check ? { text: c.check.text } : null })),
    indexes: t.indexes, fks: t.fks, checks: t.checks.map((c) => ({ name: c.name, text: c.text })),
    engine: t.engine, collation: t.collation, comment: t.comment, autoInc: t.autoInc, rowFormat: t.rowFormat,
    createTime: +t.createTime, updateTime: t.updateTime ? +t.updateTime : null,
    rows: t.rows.map((r) => r.map(serializeValue)),
  };
}
function serializeDefault(d) {
  if (!d) return { kind: 'none' };
  if (d.kind === 'literal') return { kind: 'literal', value: serializeValue(d.value) };
  if (d.kind === 'expr') return { kind: 'expr', text: d.text };
  return { kind: d.kind };
}
export function deserializeTable(db, o, parseExpr) {
  if (o.kind === 'VIEW') {
    const v = new View(db, o.name);
    Object.assign(v, { queryText: o.queryText, columnNames: o.columnNames, algorithm: o.algorithm, definer: o.definer, security: o.security, checkOption: o.checkOption, createTime: new Date(o.createTime) });
    return v;
  }
  const t = new Table(db, o.name);
  t.columns = o.columns.map((c) => {
    const col = new Column({ ...c, default: deserializeDefault(c.default, parseExpr) });
    if (c.check && c.check.text) col.check = { text: c.check.text, expr: parseExpr(c.check.text) };
    return col;
  });
  t.indexes = o.indexes || [];
  t.fks = o.fks || [];
  t.checks = (o.checks || []).map((c) => ({ name: c.name, text: c.text, expr: parseExpr(c.text) }));
  t.engine = o.engine; t.collation = o.collation; t.comment = o.comment || ''; t.autoInc = o.autoInc || 1; t.rowFormat = o.rowFormat || null;
  t.createTime = new Date(o.createTime || Date.now());
  t.updateTime = o.updateTime ? new Date(o.updateTime) : null;
  t.rows = (o.rows || []).map((r) => r.map(deserializeValue));
  return t;
}
function deserializeDefault(d, parseExpr) {
  if (!d) return { kind: 'none' };
  if (d.kind === 'literal') return { kind: 'literal', value: deserializeValue(d.value) };
  if (d.kind === 'expr') return { kind: 'expr', text: d.text, expr: parseExpr(d.text) };
  return { kind: d.kind };
}

export { getCollation, BINARY_BASES };
