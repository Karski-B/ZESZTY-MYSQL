// DDL: CREATE/ALTER/DROP DATABASE, TABLE, INDEX, VIEW, RENAME TABLE oraz SHOW CREATE TABLE / DESCRIBE.
// Zachowanie jak MariaDB 10.4 (XAMPP 8.2): InnoDB, explicit_defaults_for_timestamp=OFF, lower_case_table_names=1.

import { err, notSupported, SqlError } from './errors.js';
import { Column, Table, View } from './catalog.js';
import {
  RT, warn, note, storeValue, StoreContext, implicitDefault, typeToString, INT_INFO, STRING_BASES, BINARY_BASES,
  groupKeyFn, formatDouble, formatFloat, toFixedExact, parseNumPrefix,
} from './types.js';
import { CHARSET_DEFAULT_COLLATION, normalizeCharset, normalizeCollation, charsetOfCollation, isKnownCollation, isKnownCharset, getCollation } from './collation.js';
import { qi, qsShow, fkText, printExpr } from './printer.js';
import { planQuery } from './select.js';
import { Scope, makeSource, compileExpr, truth } from './compile.js';
import { referencingFks, resolveBaseTable, columnDefault, execInsert } from './dml.js';
import { Dec } from './decimal.js';
import * as DT from './datetime.js';

const MB = { utf8mb4: 4, utf8: 3, latin1: 1, latin2: 1, cp1250: 1, ascii: 1, binary: 1, ucs2: 2, utf16: 4 };
const ENGINES = { innodb: 'InnoDB', myisam: 'MyISAM', memory: 'MEMORY', heap: 'MEMORY', aria: 'Aria', csv: 'CSV', archive: 'ARCHIVE', blackhole: 'BLACKHOLE', mrg_myisam: 'MRG_MyISAM', merge: 'MRG_MyISAM' };
const TEXT_TYPES = new Set(['tinytext', 'text', 'mediumtext', 'longtext', 'tinyblob', 'blob', 'mediumblob', 'longblob']);
const lc = (s) => String(s).toLowerCase();
const ZERO_DT = '0000-00-00 00:00:00';

// ---------------------------------------------------------------- pomocnicze
export function resolveDbName(name, cx) {
  const db = name || cx.session.currentDb;
  if (!db) throw err(1046);
  return lc(db);
}

function checkIdent(name, kind) {
  if (Array.from(name).length > 64) throw err(1059, name);
  if (name === '' || / $/.test(name)) {
    if (kind === 'table') throw err(1103, name);
    if (kind === 'db') throw err(1102, name);
    throw err(1166, name);
  }
}

function getWritableDb(db, cx, priv, table = null) {
  const dbo = cx.server.getDb(db);
  if (!dbo) throw err(1049, db);
  if (dbo.name === 'information_schema') throw err(1044, cx.session.user, cx.session.host, 'information_schema');
  if (dbo.name === 'performance_schema') throw err(1142, priv, cx.session.user, cx.session.host, table || '');
  cx.session.checkDbPriv(priv, db, table);
  return dbo;
}

function normEngine(name, tableName, cx) {
  const e = ENGINES[lc(name)];
  if (e) return e;
  if (cx.session.sqlModeHas('NO_ENGINE_SUBSTITUTION')) throw err(1286, name);
  warn(1286, `Unknown storage engine '${name}'`);
  warn(1266, `Using storage engine InnoDB for table '${tableName}'`);
  return 'InnoDB';
}

function tableCollationFromOptions(o, fallback) {
  let cs = o.charset ? normalizeCharset(o.charset) : null;
  let coll = o.collation ? normalizeCollation(o.collation) : null;
  if (cs === 'default') cs = null;
  if (cs && !isKnownCharset(cs)) throw err(1115, o.charset);
  if (coll && !isKnownCollation(coll)) throw err(1273, o.collation);
  if (coll && cs && charsetOfCollation(coll) !== cs) throw err(1253, coll, cs);
  if (coll) return coll;
  if (cs) return CHARSET_DEFAULT_COLLATION[cs];
  return fallback;
}

// ---------------------------------------------------------------- kolumny
function resolveColCollation(type, tableColl) {
  const b = type.base;
  if (!STRING_BASES.has(b)) return null;
  if (BINARY_BASES.has(b)) return 'binary';
  let cs = type.charset ? normalizeCharset(type.charset) : null;
  let coll = type.collation ? normalizeCollation(type.collation) : null;
  if (cs === 'default') cs = null;
  if (cs && cs !== 'binary' && !isKnownCharset(cs)) throw err(1115, type.charset);
  if (coll && !isKnownCollation(coll)) throw err(1273, type.collation);
  if (cs === 'binary') return 'binary';
  if (coll && cs && charsetOfCollation(coll) !== cs) throw err(1253, coll, cs);
  if (!coll) {
    const base = cs || charsetOfCollation(tableColl);
    if (type.binaryCollation) coll = base === 'binary' ? 'binary' : `${base}_bin`;
    else coll = cs ? CHARSET_DEFAULT_COLLATION[cs] : tableColl;
  }
  return coll;
}

function validateType(type, name, coll, cx) {
  const b = type.base;
  if (INT_INFO[b]) {
    if (type.len !== null && type.len !== undefined && type.len > 255) throw err(1439, name, 255);
    if (type.len === 0) type.len = null;
  } else if (b === 'bit') {
    if (type.len > 64) throw err(1439, name, 64);
    if (!type.len) type.len = 1;
  } else if (b === 'decimal') {
    if (type.prec > 65) throw err(1426, type.prec, name, 65);
    if (type.scale > 38) throw err(1425, type.scale, name, 38);
    if (type.scale > type.prec) throw err(1427, name);
    if (type.prec === 0) type.prec = 1;
  } else if (b === 'float' || b === 'double') {
    if (type.prec !== null && type.prec !== undefined) {
      if (type.prec > 255) throw err(1439, name, 255);
      if (type.scale > 30) throw err(1425, type.scale, name, 30);
      if (type.scale > type.prec) throw err(1427, name);
    }
  } else if (b === 'char' || b === 'binary') {
    if (type.len > 255) throw err(1074, name, 255);
  } else if (b === 'varchar' || b === 'varbinary') {
    const mb = b === 'varbinary' ? 1 : (MB[charsetOfCollation(coll || 'utf8mb4_general_ci')] || 4);
    const max = Math.floor(65532 / mb);
    if (type.len > max) {
      if (cx.session.isStrict()) throw err(1074, name, max);
      const bytes = type.len * mb;
      const tb = bytes <= 65535 ? 'text' : bytes <= 16777215 ? 'mediumtext' : 'longtext';
      type.base = b === 'varbinary' ? tb.replace('text', 'blob') : tb;
      type.len = null;
      note(1246, `Converting column '${name}' from ${b === 'varbinary' ? 'VARBINARY' : 'VARCHAR'} to ${b === 'varbinary' ? 'BLOB' : 'TEXT'}`);
    }
  } else if (b === 'datetime' || b === 'timestamp' || b === 'time') {
    if (type.fsp > 6) throw err(1426, type.fsp, name, 6);
  } else if (b === 'enum' || b === 'set') {
    const c = getCollation(coll || 'utf8mb4_general_ci');
    const seen = new Set();
    for (const v of type.values) {
      const k = c.key(b === 'set' ? v : v.replace(/ +$/, ''));
      if (seen.has(k)) {
        if (cx.session.isStrict()) throw err(1291, name, v, b.toUpperCase());
        note(1291, `Column '${name}' has duplicated value '${v}' in ${b.toUpperCase()}`);
      }
      seen.add(k);
    }
    if (b === 'set' && type.values.length > 64) throw err(1097, name);
  } else if (b === 'year') {
    type.len = 4;
  }
}

function isConstLiteral(e) {
  while (e && e.type === 'paren') e = e.expr;
  return e && ['num', 'str', 'hex', 'bitlit', 'bool', 'null'].includes(e.type);
}
function unparen(e) { while (e && e.type === 'paren') e = e.expr; return e; }
function negLiteral(e) {
  e = unparen(e);
  return e && e.type === 'unary' && e.op === '-' && unparen(e.expr) && unparen(e.expr).type === 'num';
}

function literalDefault(expr, col, cx) {
  const scope = new Scope({ sources: [], cx, clause: 'field list' });
  const c = compileExpr(expr, scope);
  const v = c.f({ rows: [], sess: cx.session });
  if (v === null) {
    if (!col.nullable) throw err(1067, col.name);
    return null;
  }
  const saved = RT.warnings.length;
  let out;
  try {
    out = storeValue(col, v, c.t, new StoreContext({ strict: true, db: '', table: '' }));
  } catch (e) {
    RT.warnings.length = saved;
    throw err(1067, col.name);
  }
  RT.warnings.length = saved;
  const b = col.type.base;
  if ((b === 'date' || b === 'datetime' || b === 'timestamp') && typeof out === 'string') {
    const zero = /^0000-00-00/.test(out);
    const zeroIn = !zero && (out.slice(5, 7) === '00' || out.slice(8, 10) === '00');
    if ((zero && cx.session.sqlModeHas('NO_ZERO_DATE')) || (zeroIn && cx.session.sqlModeHas('NO_ZERO_IN_DATE'))) throw err(1067, col.name);
  }
  return out;
}

function buildDefault(def, col, cx) {
  const d = def.default;
  if (!d) return col.nullable && !col.autoIncrement ? { kind: 'null' } : { kind: 'none' };
  if (col.autoIncrement) throw err(1067, col.name);
  switch (d.kind) {
    case 'null':
      if (!col.nullable) throw err(1067, col.name);
      return { kind: 'null' };
    case 'now': {
      const b = col.type.base;
      if (!(b === 'timestamp' || b === 'datetime' || b === 'date' || b === 'time')) throw err(1067, col.name);
      return { kind: 'now' };
    }
    case 'literal': return { kind: 'literal', value: literalDefault(d.expr, col, cx) };
    case 'expr': {
      if (isConstLiteral(d.expr) || negLiteral(d.expr)) {
        const v = literalDefault(unparen(d.expr), col, cx);
        return v === null ? { kind: 'null' } : { kind: 'literal', value: v };
      }
      // sprawdzenie, czy wyrażenie da się skompilować (funkcje, operatory)
      const scope = new Scope({ sources: [], cx, clause: 'DEFAULT' });
      compileExpr(d.expr, scope);
      return { kind: 'expr', expr: d.expr, text: printExpr(d.expr) };
    }
    default: return { kind: 'none' };
  }
}

export function buildColumn(def, tableColl, cx) {
  checkIdent(def.name, 'column');
  const type = { ...def.type, values: def.type.values ? [...def.type.values] : null };
  if (type.charset && normalizeCharset(type.charset) === 'binary') {
    const conv = { char: 'binary', varchar: 'varbinary', tinytext: 'tinyblob', text: 'blob', mediumtext: 'mediumblob', longtext: 'longblob' };
    if (conv[type.base]) type.base = conv[type.base];
  }
  const collation = resolveColCollation(type, tableColl);
  delete type.charset; delete type.collation; delete type.binaryCollation; delete type.serial;
  validateType(type, def.name, collation, cx);
  const col = new Column({
    name: def.name, type, nullable: def.nullable !== false, autoIncrement: !!def.autoIncrement, onUpdate: !!def.onUpdate,
    comment: def.comment || '', collation, invisible: !!def.invisible,
  });
  // TIMESTAMP bez jawnego NULL jest NOT NULL (explicit_defaults_for_timestamp=OFF)
  if (type.base === 'timestamp' && def.explicitNull !== true) col.nullable = false;
  if (col.autoIncrement) {
    if (!(INT_INFO[type.base] || type.base === 'float' || type.base === 'double')) throw err(1063, def.name);
    col.nullable = false;
  }
  if (col.onUpdate && !(type.base === 'timestamp' || type.base === 'datetime')) throw err(1294, def.name);
  col.default = buildDefault(def, col, cx);
  if (def.check) col.check = { expr: def.check.expr, text: def.check.text, name: def.name };
  col._new = true;
  return col;
}

function copyColumn(c) {
  const n = new Column({
    name: c.name, type: { ...c.type, values: c.type.values ? [...c.type.values] : null }, nullable: c.nullable,
    default: { ...c.default }, autoIncrement: c.autoIncrement, onUpdate: c.onUpdate, comment: c.comment,
    collation: c.collation, invisible: c.invisible,
  });
  if (c.check) n.check = { expr: c.check.expr, text: c.check.text, name: c.check.name };
  return n;
}

function cloneSchema(t) {
  const n = new Table(t.db, t.name);
  n.columns = t.columns.map(copyColumn);
  n.indexes = t.indexes.map((ix) => ({ ...ix, columns: ix.columns.map((c) => ({ ...c })) }));
  n.fks = t.fks.map((fk) => ({ ...fk, columns: [...fk.columns], refColumns: [...fk.refColumns] }));
  n.checks = t.checks.map((c) => ({ name: c.name, text: c.text, expr: c.expr }));
  n.engine = t.engine; n.collation = t.collation; n.comment = t.comment; n.autoInc = t.autoInc; n.rowFormat = t.rowFormat;
  n.createTime = t.createTime;
  return n;
}

// pierwsza kolumna TIMESTAMP: DEFAULT current_timestamp() ON UPDATE current_timestamp()
function applyTimestampRules(t) {
  const first = t.columns.find((c) => c.type.base === 'timestamp');
  if (first && !first.nullable && first.default.kind === 'none' && !first.onUpdate && !first.autoIncrement) {
    first.default = { kind: 'now' };
    first.onUpdate = true;
  }
  for (const c of t.columns) {
    if (c.type.base === 'timestamp' && !c.nullable && c.default.kind === 'none' && !c.autoIncrement) {
      c.default = { kind: 'literal', value: c.type.fsp ? ZERO_DT + '.' + '0'.repeat(c.type.fsp) : ZERO_DT };
    }
  }
}

function validateAutoInc(t) {
  const ai = t.columns.filter((c) => c.autoIncrement);
  if (ai.length > 1) throw err(1075);
  if (ai.length === 1) {
    const n = lc(ai[0].name);
    if (!t.indexes.some((ix) => ix.kind !== 'FULLTEXT' && ix.columns.length && lc(ix.columns[0].name) === n)) throw err(1075);
  }
}

// ---------------------------------------------------------------- indeksy
function autoIndexName(t, base) {
  const used = (n) => lc(n) === 'primary' || t.indexes.some((ix) => lc(ix.name) === lc(n));
  if (!used(base)) return base;
  for (let i = 2; i < 100; i++) if (!used(`${base}_${i}`)) return `${base}_${i}`;
  throw err(1061, base);
}

export function addIndex(t, key, cx, { ifNotExists = false } = {}) {
  const kind = key.kind;
  if (key.columns.length > 32) throw err(1070);
  const cols = key.columns.map((kc) => {
    const col = t.col(kc.name);
    if (!col) throw err(1072, kc.name);
    return { name: col.name, len: kc.len || null, desc: !!kc.desc, col };
  });
  const seen = new Set();
  for (const c of cols) { const l = lc(c.name); if (seen.has(l)) throw err(1060, c.name); seen.add(l); }
  for (const c of cols) {
    const b = c.col.type.base;
    const isStr = STRING_BASES.has(b) && b !== 'enum' && b !== 'set';
    if (c.len !== null) {
      if (!isStr) throw err(1089);
      if ((b === 'char' || b === 'varchar' || b === 'binary' || b === 'varbinary') && c.len > c.col.type.len) throw err(1089);
    } else if (TEXT_TYPES.has(b) && kind !== 'FULLTEXT' && kind !== 'UNIQUE') throw err(1170, c.name);
    if (kind === 'FULLTEXT' && !(b === 'char' || b === 'varchar' || b.endsWith('text'))) throw err(1283, c.name);
    if (kind === 'SPATIAL') throw notSupported('indeksy SPATIAL');
  }
  const plain = cols.map((c) => ({ name: c.name, len: c.len, desc: c.desc }));
  if (kind === 'PRIMARY') {
    if (t.primary) throw err(1068);
    for (const c of cols) {
      c.col.nullable = false;
      if (c.col.default.kind === 'null') c.col.default = { kind: 'none' };
    }
    t.indexes.push({ name: 'PRIMARY', kind, columns: plain, comment: key.comment || '' });
    return 'PRIMARY';
  }
  let name = key.name;
  if (name) {
    if (lc(name) === 'primary') throw err(1280, name);
    if (t.indexes.some((ix) => lc(ix.name) === lc(name))) {
      if (ifNotExists) { note(1061, `Duplicate key name '${name}'`); return null; }
      throw err(1061, name);
    }
  } else name = autoIndexName(t, cols[0].name);
  const sig = (ix) => ix.columns.map((c) => lc(c.name) + ':' + (c.len || '')).join(',');
  const mySig = sig({ columns: plain });
  if (t.indexes.some((ix) => sig(ix) === mySig && (ix.kind === kind || (ix.kind === 'PRIMARY' && kind === 'UNIQUE')))) {
    note(1831, `Duplicate index ${qi(name)}. This is deprecated and will be disallowed in a future release`);
  }
  t.indexes.push({ name, kind, columns: plain, comment: key.comment || '' });
  return name;
}

function indexRank(t, ix) {
  if (ix.kind === 'PRIMARY') return 0;
  if (ix.kind === 'UNIQUE') return ix.columns.every((c) => { const col = t.col(c.name); return col && !col.nullable && !c.len; }) ? 1 : 2;
  if (ix.kind === 'FULLTEXT') return 4;
  return 3;
}
function sortIndexes(t) {
  const arr = t.indexes.map((ix, i) => ({ ix, i, r: indexRank(t, ix) }));
  arr.sort((a, b) => a.r - b.r || a.i - b.i);
  t.indexes = arr.map((x) => x.ix);
}

function hasIndexPrefix(t, colNames, exceptIx = null) {
  return t.indexes.some((ix) => ix !== exceptIx && ix.kind !== 'FULLTEXT' && ix.columns.length >= colNames.length &&
    colNames.every((n, i) => lc(ix.columns[i].name) === lc(n) && !ix.columns[i].len));
}

// ---------------------------------------------------------------- klucze obce
function fkTypesCompatible(c, p) {
  const a = c.type, b = p.type;
  if (INT_INFO[a.base] || INT_INFO[b.base]) return a.base === b.base && !!a.unsigned === !!b.unsigned;
  if (a.base === 'decimal' || b.base === 'decimal') return a.base === b.base && a.prec === b.prec && a.scale === b.scale && !!a.unsigned === !!b.unsigned;
  const sa = a.base === 'char' || a.base === 'varchar', sb = b.base === 'char' || b.base === 'varchar';
  if (sa || sb) return sa && sb && c.collation === p.collation;
  const ba = a.base === 'binary' || a.base === 'varbinary', bb = b.base === 'binary' || b.base === 'varbinary';
  if (ba || bb) return ba && bb;
  if (TEXT_TYPES.has(a.base) || TEXT_TYPES.has(b.base)) return false;
  if (a.base === 'enum' || a.base === 'set') return a.base === b.base && JSON.stringify(a.values) === JSON.stringify(b.values);
  return a.base === b.base;
}

function constraintNameTaken(server, db, name, t, original) {
  const n = lc(name);
  if (t.fks.some((fk) => lc(fk.name) === n)) return true;
  const dbo = server.getDb(db);
  if (!dbo) return false;
  for (const other of dbo.tables.values()) {
    if (other.kind !== 'BASE TABLE' || other === original || other === t) continue;
    if (other.fks.some((fk) => lc(fk.name) === n)) return true;
  }
  return false;
}
function nextFkName(t, server, original) {
  let max = 0;
  const re = new RegExp('^' + t.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '_ibfk_(\\d+)$', 'i');
  for (const fk of t.fks) { const m = re.exec(fk.name); if (m) max = Math.max(max, +m[1]); }
  let n = max + 1;
  while (constraintNameTaken(server, t.db, `${t.name}_ibfk_${n}`, t, original)) n++;
  return `${t.name}_ibfk_${n}`;
}

function addForeignKey(t, fk, cx, { ddlName, original = null, ifNotExists = false }) {
  // błąd 1005 jak w InnoDB: przed nim ostrzeżenie 150 z przyczyną, po nim ostrzeżenie 1215
  const ref = fk.name ? qi(fk.name) : `(${fk.columns.join(', ')})`;
  const head = `${original ? 'Alter' : 'Create'}  table ${qi(t.db)}.${qi(t.name)}`;
  const fail = (errno, reason = null, noWith = false) => {
    if (reason) warn(150, `${head} ${noWith ? '' : 'with '}foreign key ${ref} constraint failed. ${reason}`);
    const e = err(1005, ddlName, errno === 121 ? '121 "Duplicate key on write or update"' : '150 "Foreign key constraint is incorrectly formed"');
    e.afterWarnings = [{ level: 'Warning', code: 1215, message: `Cannot add foreign key constraint for ${qi(t.name)}` }];
    return e;
  };
  if (t.engine !== 'InnoDB') return null; // MyISAM i inne silniki ignorują klucze obce
  if (fk.name && ifNotExists && t.fks.some((x) => lc(x.name) === lc(fk.name))) {
    note(1826, `Duplicate foreign key constraint name '${fk.name}'`);
    return null;
  }
  const childCols = fk.columns.map((n) => { const c = t.col(n); if (!c) throw err(1072, n); return c; });
  if (fk.refColumns.length && fk.refColumns.length !== fk.columns.length) {
    throw err(1239, fk.name || 'foreign key without name', "Key reference and table reference don't match");
  }
  const refDb = lc(fk.refDb || t.db);
  const refTable = lc(fk.refTable);
  const selfRef = refDb === t.db && refTable === t.name;
  let parent = selfRef ? t : null;
  if (!parent) {
    const d = cx.server.getDb(refDb);
    parent = d ? d.tables.get(refTable) || null : null;
  }
  const checks = cx.session.fkChecks();
  let refColumns = fk.refColumns.slice();
  if (!parent || parent.kind !== 'BASE TABLE') {
    if (checks) throw fail(150, `Referenced table ${qi(refDb)}.${qi(refTable)} not found in the data dictionary.`);
  } else {
    if (!refColumns.length) throw fail(150);
    const pcols = refColumns.map((n) => parent.col(n));
    const missing = refColumns.findIndex((n, i) => !pcols[i]);
    if (missing >= 0) throw fail(150, `Column ${refColumns[missing]} was not found.`, true);
    refColumns = pcols.map((c) => c.name);
    if (parent.engine !== 'InnoDB') throw fail(150);
    if (!hasIndexPrefix(parent, refColumns)) throw fail(150, 'There is no index in the referenced table where the referenced columns appear as the first columns.');
    for (let i = 0; i < childCols.length; i++) if (!fkTypesCompatible(childCols[i], pcols[i])) throw fail(150, `Field type or character set for column '${childCols[i].name}' does not match referenced column '${pcols[i].name}'.`);
  }
  const notNullSetNull = (fk.onDelete === 'SET NULL' || fk.onUpdate === 'SET NULL') ? childCols.find((c) => !c.nullable) : null;
  if (notNullSetNull) throw fail(150, `You have defined a SET NULL condition but column '${notNullSetNull.name}' is defined as NOT NULL.`);
  if (fk.onDelete === 'SET DEFAULT' || fk.onUpdate === 'SET DEFAULT') throw fail(150);
  let name = fk.name;
  if (name) {
    // ta sama nazwa dwa razy w jednym CREATE TABLE: errno 150; nazwa zajęta w innej tabeli: errno 121
    if (!original && t.fks.some((x) => lc(x.name) === lc(name))) throw fail(150);
    if (constraintNameTaken(cx.server, t.db, name, t, original)) throw fail(121);
  } else name = nextFkName(t, cx.server, original);
  if (!hasIndexPrefix(t, childCols.map((c) => c.name))) {
    let ixName = fk.indexName || fk.name || null;
    if (ixName && t.indexes.some((ix) => lc(ix.name) === lc(ixName))) ixName = null;
    addIndex(t, { kind: 'INDEX', name: ixName, columns: childCols.map((c) => ({ name: c.name })) }, cx);
  }
  const rec = { name, columns: childCols.map((c) => c.name), refDb, refTable, refColumns, onDelete: fk.onDelete || 'RESTRICT', onUpdate: fk.onUpdate || 'RESTRICT' };
  t.fks.push(rec);
  return rec;
}

// ---------------------------------------------------------------- CHECK
function tableScope(t, cx, clause = 'CHECK') {
  const src = makeSource({ idx: 0, alias: t.name, db: t.db, tableName: t.name, cols: t.columns.map((c) => ({ name: c.name, t: c.st, def: c })) });
  return new Scope({ sources: [src], cx, clause });
}
function compileCheck(t, expr, cx) {
  const scope = tableScope(t, cx, 'CHECK');
  return compileExpr(expr, scope);
}
function addCheck(t, chk, cx) {
  let name = chk.name;
  if (name) {
    if (t.checks.some((c) => lc(c.name) === lc(name))) throw err(1826, name);
  } else {
    let n = 1;
    while (t.checks.some((c) => lc(c.name) === `constraint_${n}`)) n++;
    name = `CONSTRAINT_${n}`;
  }
  compileCheck(t, chk.expr, cx);
  const rec = { name, text: printExpr(chk.expr), expr: chk.expr };
  t.checks.push(rec);
  return rec;
}

function exprColumns(e, out = new Set()) {
  if (!e || typeof e !== 'object') return out;
  if (Array.isArray(e)) { e.forEach((x) => exprColumns(x, out)); return out; }
  if (e.type === 'col') out.add(lc(e.name));
  for (const k of Object.keys(e)) if (k !== 'type' && e[k] && typeof e[k] === 'object') exprColumns(e[k], out);
  return out;
}
function renameInExpr(e, from, to) {
  if (!e || typeof e !== 'object') return;
  if (Array.isArray(e)) { e.forEach((x) => renameInExpr(x, from, to)); return; }
  if (e.type === 'col' && lc(e.name) === lc(from)) e.name = to;
  for (const k of Object.keys(e)) if (e[k] && typeof e[k] === 'object') renameInExpr(e[k], from, to);
}

// ---------------------------------------------------------------- CREATE / DROP / ALTER DATABASE
export function execCreateDb(st, cx) {
  checkIdent(st.name, 'db');
  const name = lc(st.name);
  cx.session.checkDbPriv('CREATE', name);
  cx.commitImplicit();
  if (cx.server.getDb(name)) {
    if (st.ifNotExists) { note(1007, `Can't create database '${name}'; database exists`); return { affectedRows: 0 }; }
    if (st.orReplace && !cx.server.getDb(name).system) execDropDb({ name, ifExists: true }, cx);
    else throw err(1007, name);
  }
  const coll = tableCollationFromOptions(st, cx.server.defaultCollation);
  cx.server.createDatabase(name, coll);
  return { affectedRows: 1 };
}

export function execDropDb(st, cx) {
  const name = lc(st.name);
  const dbo = cx.server.getDb(name);
  if (dbo && (dbo.name === 'information_schema' || dbo.name === 'performance_schema')) throw err(1044, cx.session.user, cx.session.host, dbo.name);
  if (dbo && dbo.name === 'mysql') throw notSupported('usuwanie systemowej bazy mysql (w prawdziwym XAMPP uszkodziłoby to serwer!)');
  cx.session.checkDbPriv('DROP', name);
  cx.commitImplicit();
  if (!dbo) {
    if (st.ifExists) { note(1008, `Can't drop database '${name}'; database doesn't exist`); return { affectedRows: 0 }; }
    throw err(1008, name);
  }
  const n = dbo.tables.size;
  // klucze obce z innych baz wskazujące na tabele tej bazy
  if (cx.session.fkChecks()) {
    for (const t of dbo.tables.values()) {
      if (t.kind !== 'BASE TABLE') continue;
      for (const r of referencingFks(cx.server, t)) if (r.child.db !== name) throw err(1451, '');
    }
  }
  cx.server.dropDatabase(name);
  if (cx.session.currentDb && lc(cx.session.currentDb) === name) cx.session.currentDb = null;
  return { affectedRows: n };
}

export function execAlterDb(st, cx) {
  const name = st.name ? lc(st.name) : cx.session.currentDb;
  if (!name) throw err(1046);
  const dbo = cx.server.getDb(name);
  if (!dbo) throw err(1049, name);
  if (dbo.system && dbo.name !== 'mysql') throw err(1044, cx.session.user, cx.session.host, dbo.name);
  cx.session.checkDbPriv('ALTER', name);
  cx.commitImplicit();
  if (st.charset || st.collation) dbo.collation = tableCollationFromOptions(st, dbo.collation);
  if (st.comment !== null && st.comment !== undefined) dbo.comment = st.comment;
  return { affectedRows: 1 };
}

// ---------------------------------------------------------------- CREATE TABLE
function columnFromResult(rc, tableColl) {
  const d = rc.def;
  if (d && d instanceof Column) {
    const c = copyColumn(d);
    c.name = rc.name;
    if (c.autoIncrement) { c.autoIncrement = false; c.default = { kind: 'literal', value: implicitDefault(c) }; }
    if (c.check) c.check = null;
    return c;
  }
  const t = rc.t || { k: 'str' };
  let type;
  switch (t.k) {
    case 'int': type = { base: t.big ? 'bigint' : 'int', len: null, unsigned: !!t.unsigned }; break;
    case 'dec': { const s = t.scale || 0; type = { base: 'decimal', prec: Math.min(65, Math.max(s + 1, (t.prec || 10))), scale: s, unsigned: false }; break; }
    case 'dbl': case 'flt': type = { base: 'double', prec: null, scale: null }; break;
    case 'date': type = { base: 'date' }; break;
    case 'datetime': type = { base: 'datetime', fsp: t.fsp || 0 }; break;
    case 'time': type = { base: 'time', fsp: t.fsp || 0 }; break;
    case 'year': type = { base: 'year', len: 4 }; break;
    case 'null': type = { base: 'binary', len: 0 }; break;
    default: {
      const len = t.len || 255;
      type = len > 16383 ? { base: 'longtext' } : { base: 'varchar', len };
    }
  }
  const coll = STRING_BASES.has(type.base) ? (BINARY_BASES.has(type.base) ? 'binary' : (t.coll && t.coll !== 'binary' ? t.coll : tableColl)) : null;
  const col = new Column({ name: rc.name, type, nullable: true, collation: coll });
  col.default = { kind: 'null' };
  return col;
}

export function execCreateTable(st, cx) {
  const db = resolveDbName(st.table.db, cx);
  checkIdent(st.table.name, 'table');
  const name = lc(st.table.name);
  const dbo = getWritableDb(db, cx, 'CREATE', name);
  cx.commitImplicit();
  if (dbo.tables.has(name)) {
    const ex = dbo.tables.get(name);
    if (st.ifNotExists) { note(1050, `Table '${st.table.name}' already exists`); return { affectedRows: 0 }; }
    if (st.orReplace) {
      if (ex.kind === 'VIEW') throw err(1347, db, name, 'BASE TABLE');
      execDropTable({ tables: [{ db, name }], ifExists: false }, cx);
    } else throw err(1050, st.table.name);
  }
  if (st.like) return createLike(st, cx, dbo, db, name);
  const t = new Table(db, name);
  t.engine = st.options.engine ? normEngine(st.options.engine, name, cx) : 'InnoDB';
  t.collation = tableCollationFromOptions(st.options, dbo.collation);
  t.comment = st.options.comment || '';
  if (st.options.rowFormat) t.rowFormat = String(st.options.rowFormat).toUpperCase();
  for (const cd of st.columns) {
    if (t.col(cd.name)) throw err(1060, cd.name);
    t.columns.push(buildColumn(cd, t.collation, cx));
  }
  let selPlan = null;
  if (st.query) {
    selPlan = planQuery(st.query, cx, null);
    const names = new Set();
    for (const rc of selPlan.columns) {
      if (names.has(lc(rc.name))) throw err(1060, rc.name);
      names.add(lc(rc.name));
      if (!t.col(rc.name)) {
        checkIdent(rc.name, 'column');
        t.columns.push(columnFromResult(rc, t.collation));
      }
    }
  }
  if (!t.columns.length) throw err(1113);
  for (const k of st.keys) addIndex(t, k, cx);
  validateAutoInc(t);
  applyTimestampRules(t);
  for (const c of st.checks) if (!c.column) addCheck(t, c, cx);
  for (const c of t.columns) if (c.check) compileCheck(t, c.check.expr, cx);
  const ddlName = `${qi(db)}.${qi(name)}`;
  for (const fk of st.fks) addForeignKey(t, fk, cx, { ddlName });
  sortIndexes(t);
  if (st.options.autoIncrement) t.autoInc = Math.max(1, st.options.autoIncrement);
  t.columns.forEach((c) => { delete c._new; });
  t.invalidateSchema();
  dbo.tables.set(name, t);
  cx.server.schemaChanged = true;
  if (selPlan) {
    try {
      const res = execInsert({ type: 'insert', table: { db, name }, columns: selPlan.columns.map((c) => c.name), query: st.query, ignore: !!st.ignore, replace: !!st.replace }, cx);
      return { affectedRows: res.affectedRows, info: res.info || `Records: ${res.affectedRows}  Duplicates: 0  Warnings: ${RT.warnings.length}` };
    } catch (e) {
      dbo.tables.delete(name);
      throw e;
    }
  }
  return { affectedRows: 0 };
}

function createLike(st, cx, dbo, db, name) {
  const sdb = resolveDbName(st.like.db, cx);
  const sname = lc(st.like.name);
  const src = cx.server.getTableOrView(sdb, sname, cx.session);
  if (!src) throw err(1146, sdb, sname);
  cx.session.checkTablePriv('SELECT', sdb, sname);
  let t;
  if (src.kind === 'BASE TABLE') {
    t = cloneSchema(src);
    t.db = db; t.name = name; t.fks = []; t.autoInc = 1; t.rows = []; t.createTime = new Date();
  } else {
    throw err(1347, sdb, sname, 'BASE TABLE');
  }
  t.invalidateSchema();
  dbo.tables.set(name, t);
  cx.server.schemaChanged = true;
  return { affectedRows: 0 };
}

// ---------------------------------------------------------------- DROP TABLE / VIEW
export function execDropTable(st, cx) {
  cx.commitImplicit();
  const missing = [];
  let fkError = null;
  for (const ref of st.tables) {
    const db = resolveDbName(ref.db, cx);
    const name = lc(ref.name);
    const dbo = cx.server.getDb(db);
    const obj = dbo ? dbo.tables.get(name) : null;
    if (dbo && (dbo.name === 'information_schema')) throw err(1044, cx.session.user, cx.session.host, dbo.name);
    if (!obj || obj.kind !== 'BASE TABLE') {
      if (obj && obj.kind === 'VIRTUAL') throw notSupported(`usuwanie tabel systemowych (${db}.${name})`);
      missing.push(`${db}.${name}`);
      continue;
    }
    cx.session.checkTablePriv('DROP', db, name);
    if (cx.session.fkChecks()) {
      const refs = referencingFks(cx.server, obj).filter((r) => r.child !== obj);
      if (refs.length) { fkError = fkError || err(1451, ''); continue; }
    }
    dbo.tables.delete(name);
    cx.server.schemaChanged = true;
  }
  if (missing.length) {
    if (st.ifExists) note(1051, `Unknown table '${missing.join(',')}'`);
    else if (!fkError) throw err(1051, missing.join(','));
  }
  if (fkError) throw fkError;
  return { affectedRows: 0 };
}

export function execDropView(st, cx) {
  cx.commitImplicit();
  const missing = [];
  for (const ref of st.tables) {
    const db = resolveDbName(ref.db, cx);
    const name = lc(ref.name);
    const dbo = cx.server.getDb(db);
    const obj = dbo ? dbo.tables.get(name) : null;
    if (!obj) { missing.push(`${db}.${name}`); continue; }
    if (obj.kind !== 'VIEW') throw err(1347, db, name, 'VIEW');
    cx.session.checkTablePriv('DROP', db, name);
    dbo.tables.delete(name);
    cx.server.schemaChanged = true;
  }
  if (missing.length) {
    if (st.ifExists) note(4092, `Unknown VIEW: '${missing.join(',')}'`);
    else throw err(4092, missing.join(','));
  }
  return { affectedRows: 0 };
}

// ---------------------------------------------------------------- RENAME TABLE
function renameObj(obj, fromDb, toDb, newName, cx) {
  const oldName = obj.name, oldDb = obj.db;
  fromDb.tables.delete(oldName);
  obj.name = newName;
  obj.db = toDb.name;
  toDb.tables.set(newName, obj);
  if (obj.kind === 'BASE TABLE') {
    for (const d of cx.server.databases.values()) {
      for (const t of d.tables.values()) {
        if (t.kind !== 'BASE TABLE') continue;
        for (const fk of t.fks) if (fk.refDb === oldDb && fk.refTable === oldName) { fk.refDb = toDb.name; fk.refTable = newName; }
      }
    }
    obj.invalidateSchema();
  }
  cx.server.schemaChanged = true;
}

export function execRenameTable(st, cx) {
  cx.commitImplicit();
  const done = [];
  try {
    for (const { from, to } of st.pairs) {
      const fdb = resolveDbName(from.db, cx), fname = lc(from.name);
      const tdb = resolveDbName(to.db, cx), tname = lc(to.name);
      const fd = cx.server.getDb(fdb);
      const obj = fd ? fd.tables.get(fname) : null;
      if (!obj || obj.kind === 'VIRTUAL') throw err(1146, fdb, fname);
      cx.session.checkTablePriv('ALTER', fdb, fname);
      cx.session.checkTablePriv('DROP', fdb, fname);
      const td = cx.server.getDb(tdb);
      if (!td || td.name === 'information_schema' || td.name === 'performance_schema') throw err(1049, tdb);
      checkIdent(to.name, 'table');
      if (td.tables.has(tname)) throw err(1050, to.name);
      if (obj.kind === 'VIEW' && fdb !== tdb) throw err(1450, fdb, tdb);
      renameObj(obj, fd, td, tname, cx);
      done.push({ obj, fd, td, fname });
    }
  } catch (e) {
    for (const d of done.reverse()) renameObj(d.obj, d.td, d.fd, d.fname, cx);
    throw e;
  }
  return { affectedRows: 0 };
}

// ---------------------------------------------------------------- CREATE / DROP INDEX
export function execCreateIndex(st, cx) {
  const spec = { op: 'add_key', key: { kind: st.kind, name: st.name, columns: st.columns }, ifNotExists: st.ifNotExists };
  return execAlterTable({ type: 'alter_table', table: st.table, specs: [spec], ignore: false }, cx, { privilege: 'INDEX' });
}
export function execDropIndex(st, cx) {
  const spec = lc(st.name) === 'primary' ? { op: 'drop_pk' } : { op: 'drop_index', name: st.name, ifExists: st.ifExists };
  return execAlterTable({ type: 'alter_table', table: st.table, specs: [spec], ignore: false }, cx, { privilege: 'INDEX' });
}

// ---------------------------------------------------------------- ALTER TABLE
function sameStorage(a, b) {
  const x = a.type, y = b.type;
  if (x.base !== y.base) return false;
  if (!!x.unsigned !== !!y.unsigned) return false;
  if ((x.len || null) !== (y.len || null) && !INT_INFO[x.base]) return false;
  if ((x.prec ?? null) !== (y.prec ?? null) || (x.scale ?? null) !== (y.scale ?? null)) return false;
  if ((x.fsp || 0) !== (y.fsp || 0)) return false;
  if (JSON.stringify(x.values || null) !== JSON.stringify(y.values || null)) return false;
  if ((a.collation || null) !== (b.collation || null)) return false;
  return true;
}

const ZERO_DATE_RE = /^0000-00-00/;
// InnoDB zmienia w miejscu: wydłużenie VARCHAR/VARBINARY, dopisanie wartości na końcu ENUM/SET
function extendsInPlace(a, b) {
  const x = a.type, y = b.type;
  if (x.base !== y.base || (a.collation || null) !== (b.collation || null)) return false;
  if ((x.base === 'varchar' || x.base === 'varbinary') && (y.len || 0) >= (x.len || 0)) return true;
  if ((x.base === 'enum' || x.base === 'set') && x.values && y.values && y.values.length >= x.values.length && x.values.every((v, i) => v === y.values[i])) return true;
  return false;
}

function tmpTableName(cx) {
  return `#sql-${(0x1f44).toString(16)}_${(cx.session.id || 8).toString(16)}`;
}

// konwersja wartości przy ALTER TABLE (inne komunikaty niż przy INSERT)
function alterStore(col, v, fromT, ctx) {
  const b = col.type.base;
  if (fromT && fromT.k === 'str' && typeof v === 'string' && (INT_INFO[b] || b === 'decimal' || b === 'float' || b === 'double' || b === 'year' || b === 'bit')) {
    const p = parseNumPrefix(v);
    if (p.empty || !p.complete) {
      const W = (INT_INFO[b] || b === 'year' || b === 'bit') ? 'INTEGER' : b === 'decimal' ? 'DECIMAL' : 'DOUBLE';
      const msg = `Truncated incorrect ${W} value: '${v}'`;
      if (p.trailingSpaces) warn(1292, msg, 'Note');
      else if (ctx.strict) throw new SqlError(1292, '22007', msg);
      else warn(1292, msg);
      v = p.empty ? '0' : p.text;
    }
  }
  return storeValue(col, v, fromT, ctx);
}

export function execAlterTable(st, cx, { privilege = 'ALTER' } = {}) {
  const db = resolveDbName(st.table.db, cx);
  const name = lc(st.table.name);
  const dbo = cx.server.getDb(db);
  const obj = dbo ? dbo.tables.get(name) : null;
  if (!obj) {
    if (dbo && dbo.name === 'information_schema') throw err(1044, cx.session.user, cx.session.host, 'information_schema');
    throw err(1146, db, name);
  }
  if (obj.kind === 'VIRTUAL') throw notSupported(`zmiana struktury tabel systemowych (${db}.${name})`);
  if (obj.kind === 'VIEW') throw err(1347, db, name, 'BASE TABLE');
  const table = obj;
  cx.session.checkTablePriv(privilege, db, name);
  cx.commitImplicit();
  const nt = cloneSchema(table);
  nt.columns.forEach((c, i) => { c._src = i; });
  let copy = false, renameTo = null, orderBy = null, onlyRename = st.specs.length > 0;
  const addFks = [], addChecks = [];
  const tmp = tmpTableName(cx);
  const findCol = (n) => nt.columns.findIndex((c) => lc(c.name) === lc(n));
  const placeColumn = (col, pos, curIdx = -1) => {
    if (curIdx >= 0) nt.columns.splice(curIdx, 1);
    if (pos && pos.first) nt.columns.unshift(col);
    else if (pos && pos.after) {
      const i = findCol(pos.after);
      if (i < 0) throw err(1054, pos.after, nt.name);
      nt.columns.splice(i + 1, 0, col);
    } else if (curIdx >= 0) nt.columns.splice(curIdx, 0, col);
    else nt.columns.push(col);
  };
  const addInlineKeys = (cd, col) => {
    if (cd.inlinePrimary) addIndex(nt, { kind: 'PRIMARY', name: 'PRIMARY', columns: [{ name: col.name }] }, cx);
    if (cd.inlineUnique) addIndex(nt, { kind: 'UNIQUE', name: null, columns: [{ name: col.name }] }, cx);
  };
  const droppedCols = [];
  // Czy MariaDB kopiuje tabelę (ALGORITHM=COPY -> "N rows affected"), czy zmienia ją w miejscu (0 rows)?
  // Reguły sprawdzone na serwerze: InnoDB robi w miejscu prawie wszystko poza zmianą typu kolumny,
  // ADD CHECK, ADD FOREIGN KEY (przy foreign_key_checks=1), DROP PRIMARY KEY, CONVERT i zmianą silnika;
  // MyISAM/Aria kopiują przy każdej zmianie danych lub indeksów.
  const inno = table.engine === 'InnoDB';

  for (const sp of st.specs) {
    if (sp.op !== 'rename') onlyRename = false;
    switch (sp.op) {
      case 'add_column': case 'add_columns': {
        const list = sp.op === 'add_column' ? [{ cd: sp.column, pos: sp.position }] : sp.columns.map((cd) => ({ cd, pos: null }));
        for (const { cd, pos } of list) {
          if (findCol(cd.name) >= 0) {
            if (sp.ifNotExists) { note(1060, `Duplicate column name '${cd.name}'`); continue; }
            throw err(1060, cd.name);
          }
          const col = buildColumn(cd, nt.collation, cx);
          col._src = null;
          placeColumn(col, pos);
          addInlineKeys(cd, col);
          if (!inno) copy = true;
        }
        break;
      }
      case 'drop_column': {
        const i = findCol(sp.name);
        if (i < 0) {
          if (sp.ifExists) { note(1091, `Can't DROP COLUMN \`${sp.name}\`; check that it exists`); break; }
          throw err(1091, 'COLUMN', sp.name);
        }
        if (nt.columns.length === 1) throw err(1090);
        const col = nt.columns[i];
        const l = lc(col.name);
        nt.columns.splice(i, 1);
        droppedCols.push(col.name);
        if (!inno) copy = true;
        for (const ix of nt.indexes) ix.columns = ix.columns.filter((c) => lc(c.name) !== l);
        nt.indexes = nt.indexes.filter((ix) => ix.columns.length);
        // CHECK odwołujące się tylko do tej kolumny znikają razem z nią
        nt.checks = nt.checks.filter((c) => {
          const cols = exprColumns(c.expr);
          if (!cols.has(l)) return true;
          if (cols.size === 1) return false;
          throw err(1054, col.name, 'CHECK');
        });
        break;
      }
      case 'modify': case 'change': {
        const oldName = sp.op === 'change' ? sp.oldName : sp.name;
        const i = findCol(oldName);
        if (i < 0) {
          if (sp.ifExists) { note(1054, `Unknown column '${oldName}' in '${nt.name}'`); break; }
          throw err(1054, oldName, nt.name);
        }
        const old = nt.columns[i];
        const newName = sp.op === 'change' ? sp.name : old.name;
        if (lc(newName) !== lc(old.name) && findCol(newName) >= 0) throw err(1060, newName);
        const cd = { ...sp.column, name: newName };
        const col = buildColumn(cd, nt.collation, cx);
        col._src = old._src;
        col._was = old;
        if (!sameStorage(old, col) || (old.nullable && !col.nullable)) {
          if (!sameStorage(old, col) && !(inno && extendsInPlace(old, col))) copy = true;
          col._convert = true;
        }
        if (!inno && (old.nullable !== col.nullable || sp.position || !sameStorage(old, col))) copy = true;
        if (col.autoIncrement && !old.autoIncrement) col._newAuto = true;
        nt.columns[i] = col;
        if (sp.position) placeColumn(col, sp.position, i);
        if (lc(newName) !== lc(old.name)) {
          for (const ix of nt.indexes) for (const c of ix.columns) if (lc(c.name) === lc(old.name)) c.name = newName;
          for (const fk of nt.fks) fk.columns = fk.columns.map((c) => (lc(c) === lc(old.name) ? newName : c));
          for (const c of nt.checks) { renameInExpr(c.expr, old.name, newName); c.text = printExpr(c.expr); }
          for (const fk of nt.fks) if (fk.refDb === nt.db && fk.refTable === nt.name) fk.refColumns = fk.refColumns.map((c) => (lc(c) === lc(old.name) ? newName : c));
        }
        addInlineKeys(sp.column, col);
        break;
      }
      case 'set_default': case 'drop_default': {
        const i = findCol(sp.name);
        if (i < 0) throw err(1054, sp.name, nt.name);
        const col = nt.columns[i];
        if (sp.op === 'set_default') {
          const saveAi = col.autoIncrement;
          col.default = buildDefault({ default: sp.default }, col, cx);
          col.autoIncrement = saveAi;
        } else col.default = col.nullable ? { kind: 'null' } : { kind: 'none' };
        break;
      }
      case 'add_key': addIndex(nt, sp.key, cx, { ifNotExists: sp.ifNotExists }); if (!inno) copy = true; break;
      case 'add_fk': addFks.push(sp); if (!inno || cx.session.fkChecks()) copy = true; break;
      case 'add_check': addChecks.push(sp.check); copy = true; break;
      case 'drop_pk': {
        const i = nt.indexes.findIndex((ix) => ix.kind === 'PRIMARY');
        if (i < 0) throw err(1091, 'INDEX', 'PRIMARY');
        nt.indexes.splice(i, 1);
        copy = true;
        break;
      }
      case 'drop_index': {
        if (lc(sp.name) === 'primary') {
          const i = nt.indexes.findIndex((ix) => ix.kind === 'PRIMARY');
          if (i < 0) throw err(1091, 'INDEX', 'PRIMARY');
          nt.indexes.splice(i, 1);
          copy = true;
          break;
        }
        if (!inno) copy = true;
        const i = nt.indexes.findIndex((ix) => lc(ix.name) === lc(sp.name));
        if (i < 0) {
          if (sp.ifExists) { note(1091, `Can't DROP INDEX \`${sp.name}\`; check that it exists`); break; }
          throw err(1091, 'INDEX', sp.name);
        }
        nt.indexes.splice(i, 1);
        break;
      }
      case 'drop_fk': {
        const i = nt.fks.findIndex((fk) => lc(fk.name) === lc(sp.name));
        if (i < 0) {
          if (sp.ifExists) { note(1091, `Can't DROP FOREIGN KEY \`${sp.name}\`; check that it exists`); break; }
          throw err(1091, 'FOREIGN KEY', sp.name);
        }
        nt.fks.splice(i, 1);
        break;
      }
      case 'drop_constraint': {
        let i = nt.checks.findIndex((c) => lc(c.name) === lc(sp.name));
        if (i >= 0) { nt.checks.splice(i, 1); break; }
        i = nt.fks.findIndex((fk) => lc(fk.name) === lc(sp.name));
        if (i >= 0) { nt.fks.splice(i, 1); break; }
        const ci = nt.columns.findIndex((c) => c.check && lc(c.name) === lc(sp.name));
        if (ci >= 0) { nt.columns[ci].check = null; break; }
        if (sp.ifExists) { note(1091, `Can't DROP CONSTRAINT \`${sp.name}\`; check that it exists`); break; }
        throw err(1091, 'CONSTRAINT', sp.name);
      }
      case 'rename': renameTo = sp.to; break;
      case 'order_by': {
        for (const c of sp.columns) if (findCol(c) < 0) throw err(1054, c, 'order clause');
        orderBy = sp.columns;
        copy = true;
        break;
      }
      case 'convert': {
        const coll = tableCollationFromOptions({ charset: sp.charset, collation: sp.collation }, nt.collation);
        nt.collation = coll;
        for (const c of nt.columns) {
          if (STRING_BASES.has(c.type.base) && !BINARY_BASES.has(c.type.base) && c.collation !== coll) { c.collation = coll; c._convert = true; copy = true; }
        }
        break;
      }
      case 'options': {
        const o = sp.options;
        if (o.engine) { const e = normEngine(o.engine, nt.name, cx); if (e !== nt.engine) { nt.engine = e; copy = true; } }
        if (o.charset || o.collation) nt.collation = tableCollationFromOptions(o, nt.collation);
        if (o.comment !== undefined) nt.comment = o.comment;
        if (o.autoIncrement) { nt._setAutoInc = o.autoIncrement; if (!inno) copy = true; }
        if (o.rowFormat) { nt.rowFormat = String(o.rowFormat).toUpperCase(); if (!inno) copy = true; }
        break;
      }
      case 'noop': break;
      default: throw notSupported(`ALTER TABLE ${sp.op}`);
    }
  }

  // kolumny klucza głównego zawsze NOT NULL
  const pk = nt.indexes.find((ix) => ix.kind === 'PRIMARY');
  if (pk) {
    for (const kc of pk.columns) {
      const c = nt.col(kc.name);
      if (c && c.nullable) { c.nullable = false; if (c.default.kind === 'null') c.default = { kind: 'none' }; if (c._src !== null && c._src !== undefined) c._convert = true; }
    }
  }
  validateAutoInc(nt);
  applyTimestampRules(nt);
  // klucze obce i kolumny usuwane
  for (const fk of nt.fks) {
    for (const c of fk.columns) if (!nt.col(c)) throw err(1828, c, fk.name);
  }
  for (const r of referencingFks(cx.server, table)) {
    if (r.child === table) continue;
    for (const c of r.fk.refColumns) {
      if (!nt.col(c)) throw err(1829, c, r.fk.name, `${r.child.db}.${r.child.name}`);
    }
  }
  // nowe klucze obce
  const ddlName = `${qi(db)}.${qi(tmp)}`;
  const newFks = [];
  for (const sp of addFks) { const rec = addForeignKey(nt, sp.fk, cx, { ddlName, original: table, ifNotExists: sp.ifNotExists }); if (rec) newFks.push(rec); }
  const newChecks = addChecks.map((c) => addCheck(nt, c, cx));
  for (const c of nt.columns) if (c.check && c._new) compileCheck(nt, c.check.expr, cx);
  // indeksy wymagane przez klucze obce (własne i wskazujące na tę tabelę)
  if (cx.session.fkChecks()) {
    for (const fk of nt.fks) {
      if (!hasIndexPrefix(nt, fk.columns)) {
        const was = table.indexes.find((ix) => ix.columns.length >= fk.columns.length && fk.columns.every((c, k) => lc(ix.columns[k].name) === lc(c)));
        throw err(1553, was ? was.name : fk.columns[0]);
      }
      if (fk.refDb === nt.db && fk.refTable === nt.name && !hasIndexPrefix(nt, fk.refColumns)) throw err(1553, fk.refColumns[0]);
    }
    for (const r of referencingFks(cx.server, table)) {
      if (r.child === table) continue;
      if (!hasIndexPrefix(nt, r.fk.refColumns)) {
        const was = table.indexes.find((ix) => r.fk.refColumns.every((c, k) => ix.columns[k] && lc(ix.columns[k].name) === lc(c)));
        throw err(1553, was ? was.name : r.fk.refColumns[0]);
      }
      // zgodność typów po zmianie
      for (let k = 0; k < r.fk.refColumns.length; k++) {
        const pc = nt.col(r.fk.refColumns[k]);
        const cc = r.child.col(r.fk.columns[k]);
        if (pc && cc && pc._convert && !fkTypesCompatible(cc, pc)) throw err(1833, pc.name, r.fk.name, `${r.child.db}.${r.child.name}`);
      }
    }
    for (const fk of nt.fks) {
      if (newFks.includes(fk)) continue;
      const parent = fk.refDb === nt.db && fk.refTable === nt.name ? nt : (cx.server.getDb(fk.refDb) || { tables: new Map() }).tables.get(fk.refTable);
      if (!parent || parent.kind !== 'BASE TABLE') continue;
      for (let k = 0; k < fk.columns.length; k++) {
        const cc = nt.col(fk.columns[k]);
        const pc = parent.col(fk.refColumns[k]);
        if (cc && pc && (cc._convert || pc._convert) && !fkTypesCompatible(cc, pc)) throw err(1832, cc.name, fk.name);
      }
    }
  }
  sortIndexes(nt);

  // ---- przebudowa wierszy
  const strict = cx.session.isStrict() && !st.ignore;
  const ctx = new StoreContext({ strict, db: nt.db, table: nt.name });
  ctx.alter = true;
  const srcCols = table.columns;
  const newRows = [];
  const aiCol = nt.columns.findIndex((c) => c.autoIncrement);
  let maxAi = 0;
  const pendingAi = [];
  for (let ri = 0; ri < table.rows.length; ri++) {
    const row = table.rows[ri];
    ctx.row = ri + 1;
    const nr = new Array(nt.columns.length);
    for (let ci = 0; ci < nt.columns.length; ci++) {
      const c = nt.columns[ci];
      if (c._src === null || c._src === undefined) {
        if (c.autoIncrement) { nr[ci] = null; continue; }
        const d = columnDefault(c, cx);
        nr[ci] = d ? d.v : (c.nullable ? null : implicitDefault(c));
        continue;
      }
      let v = row[c._src];
      if (v === null) {
        if (!c.nullable && !c.autoIncrement) {
          if (strict) throw err(1265, c.name, ri + 1);
          warn(1265, `Data truncated for column '${c.name}' at row ${ri + 1}`);
          v = implicitDefault(c);
        }
        nr[ci] = v;
        continue;
      }
      nr[ci] = c._convert && !sameStorage(srcCols[c._src], c) ? alterStore(c, v, srcCols[c._src].st, ctx) : v;
      // kopiowanie tabeli zapisuje każdą wartość od nowa: zerowa data przy NO_ZERO_DATE daje ostrzeżenie 1264
      if (copy && !c._convert && RT.noZeroDate && typeof v === 'string' && ZERO_DATE_RE.test(v) && (c.type.base === 'date' || c.type.base === 'datetime' || c.type.base === 'timestamp')) {
        if (strict) throw err(1264, c.name, ri + 1);
        warn(1264, `Out of range value for column '${c.name}' at row ${ri + 1}`);
      }
    }
    if (aiCol >= 0) {
      const v = nr[aiCol];
      if (v === null || (v === 0 && !cx.session.sqlModeHas('NO_AUTO_VALUE_ON_ZERO')) || (nt.columns[aiCol]._newAuto && v === 0)) pendingAi.push(nr);
      else if (typeof v === 'number') maxAi = Math.max(maxAi, v);
      else if (v instanceof Dec) maxAi = Math.max(maxAi, v.toNumber());
    }
    newRows.push(nr);
  }
  if (aiCol >= 0) {
    let next = maxAi + 1;
    for (const nr of pendingAi) nr[aiCol] = next++;
    maxAi = Math.max(maxAi, next - 1);
  }
  // unikalność
  const finalCols = nt.columns;
  let duplicates = 0;
  let rowsOut = newRows;
  for (const ix of nt.indexes) {
    if (ix.kind !== 'PRIMARY' && ix.kind !== 'UNIQUE') continue;
    const cis = ix.columns.map((kc) => finalCols.findIndex((c) => lc(c.name) === lc(kc.name)));
    const fns = cis.map((ci, k) => {
      const base = groupKeyFn(finalCols[ci].st);
      const len = ix.columns[k].len;
      return len ? (v) => (v === null ? null : base(Array.from(String(v)).slice(0, len).join(''))) : base;
    });
    const seen = new Set();
    const kept = [];
    for (const r of rowsOut) {
      const parts = cis.map((ci, k) => (r[ci] === null ? null : fns[k](r[ci])));
      if (parts.some((p) => p === null)) { kept.push(r); continue; }
      const key = parts.join('\u0001');
      if (seen.has(key)) {
        if (st.ignore) { duplicates++; continue; }
        const vals = cis.map((ci, k) => {
          let s = r[ci] instanceof Dec ? r[ci].toString() : String(r[ci]);
          if (ix.columns[k].len) s = Array.from(s).slice(0, ix.columns[k].len).join('');
          return s;
        });
        throw err(1062, vals.join('-'), ix.kind === 'PRIMARY' ? 'PRIMARY' : ix.name);
      }
      seen.add(key);
      kept.push(r);
    }
    rowsOut = kept;
  }
  // nowe ograniczenia CHECK i klucze obce wobec istniejących danych
  const finalTable = nt;
  finalTable.rows = rowsOut;
  finalTable.invalidateSchema();
  const checksToTest = [...newChecks];
  for (const c of nt.columns) if (c.check && (c._new || c._convert)) checksToTest.push({ name: `${nt.name}.${c.name}`, expr: c.check.expr });
  if (checksToTest.length) {
    const scope = tableScope(nt, cx, 'CHECK');
    for (const chk of checksToTest) {
      const f = compileExpr(chk.expr, scope);
      for (const r of rowsOut) {
        if (truth(f.f({ rows: [r], sess: cx.session }), f.t) === false) throw err(4025, qi(chk.name), `${qi(nt.db)}.${qi(nt.name)}`);
      }
    }
  }
  if (newFks.length && cx.session.fkChecks() && rowsOut.length) {
    for (const fk of newFks) {
      const parent = fk.refDb === nt.db && fk.refTable === nt.name ? nt : cx.server.getDb(fk.refDb).tables.get(fk.refTable);
      const cis = fk.columns.map((c) => nt.colIndex(c));
      const pcis = fk.refColumns.map((c) => parent.colIndex(c));
      const pfns = fk.refColumns.map((c) => groupKeyFn(parent.col(c).st));
      const keys = new Set();
      for (const pr of parent === nt ? rowsOut : parent.rows) {
        const parts = pcis.map((ci, k) => (pr[ci] === null ? null : pfns[k](pr[ci])));
        if (!parts.some((p) => p === null)) keys.add(parts.join('\u0001'));
      }
      for (const r of rowsOut) {
        const vals = cis.map((ci) => r[ci]);
        if (vals.some((v) => v === null)) continue;
        const key = vals.map((v, k) => pfns[k](v)).join('\u0001');
        if (!keys.has(key)) throw err(1452, `${qi(nt.db)}.${qi(tmp)}, ${fkText(fk, nt.db)}`);
      }
    }
  }
  // ORDER BY
  if (orderBy) {
    if (nt.primary || nt.indexes.some((ix) => ix.kind === 'UNIQUE' && ix.columns.every((kc) => { const c = nt.col(kc.name); return c && !c.nullable; }))) {
      warn(1105, `ORDER BY ignored as there is a user-defined clustered index in the table '${nt.name}'`);
    } else {
      const cis = orderBy.map((n) => nt.colIndex(n));
      const cmps = cis.map((ci) => { const t = nt.columns[ci].st; return (a, b) => (a === b ? 0 : a === null ? -1 : b === null ? 1 : (groupKeyFn(t)(a) < groupKeyFn(t)(b) ? -1 : groupKeyFn(t)(a) > groupKeyFn(t)(b) ? 1 : 0)); });
      rowsOut.sort((a, b) => { for (let i = 0; i < cis.length; i++) { const r = cmps[i](a[cis[i]], b[cis[i]]); if (r) return r; } return 0; });
    }
  }

  // ---- zatwierdzenie: podmiana schematu w istniejącym obiekcie tabeli
  for (const c of nt.columns) { delete c._src; delete c._was; delete c._convert; delete c._new; delete c._newAuto; }
  table.columns = nt.columns;
  table.indexes = nt.indexes;
  table.fks = nt.fks;
  table.checks = nt.checks;
  table.engine = nt.engine;
  table.collation = nt.collation;
  table.comment = nt.comment;
  table.rowFormat = nt.rowFormat;
  table.rows = rowsOut;
  if (aiCol >= 0) table.autoInc = Math.max(table.autoInc, maxAi + 1);
  if (nt._setAutoInc) table.autoInc = Math.max(nt._setAutoInc, aiCol >= 0 ? maxAi + 1 : 1);
  table.invalidateSchema();
  table.resortRows();
  table.touch();
  cx.server.schemaChanged = true;
  if (renameTo) {
    const tdb = resolveDbName(renameTo.db, cx);
    const tname = lc(renameTo.name);
    if (tdb !== table.db || tname !== table.name) {
      const td = cx.server.getDb(tdb);
      if (!td) throw err(1049, tdb);
      checkIdent(renameTo.name, 'table');
      if (td.tables.has(tname)) throw err(1050, renameTo.name);
      renameObj(table, dbo, td, tname, cx);
    }
  }
  const n = copy ? table.rows.length + duplicates : 0;
  if (onlyRename) return { affectedRows: 0 };
  return { affectedRows: copy ? n - duplicates : 0, info: `Records: ${n}  Duplicates: ${duplicates}  Warnings: ${RT.warnings.length}` };
}

// ---------------------------------------------------------------- widoki
export function execCreateView(st, cx) {
  const db = resolveDbName(st.name.db, cx);
  checkIdent(st.name.name, 'table');
  const name = lc(st.name.name);
  const dbo = getWritableDb(db, cx, 'CREATE VIEW', name);
  cx.commitImplicit();
  const existing = dbo.tables.get(name);
  if (st.alter && (!existing || existing.kind !== 'VIEW')) {
    if (existing) throw err(1347, db, name, 'VIEW');
    throw err(1146, db, name);
  }
  if (existing) {
    if (existing.kind !== 'VIEW') throw err(1050, st.name.name);
    if (st.ifNotExists) { note(1050, `Table '${st.name.name}' already exists`); return { affectedRows: 0 }; }
    if (!st.orReplace) throw err(1050, st.name.name);
  }
  if (containsVar(st.query)) throw err(1351);
  const plan = planQuery(st.query, cx, null);
  const names = st.columns || plan.columns.map((c) => c.name);
  if (st.columns && st.columns.length !== plan.columns.length) throw err(1353);
  const seen = new Set();
  for (const nm of names) { const l = lc(nm); if (seen.has(l)) throw err(1060, nm); seen.add(l); }
  const v = new View(db, name);
  v.queryText = st.queryText;
  v.columnNames = st.columns || null;
  v.definer = `${cx.session.user}@${cx.session.host}`;
  if (existing && existing.kind === 'VIEW') v.createTime = existing.createTime;
  dbo.tables.set(name, v);
  cx.server.schemaChanged = true;
  return { affectedRows: 0 };
}
function containsVar(n) {
  if (!n || typeof n !== 'object') return false;
  if (Array.isArray(n)) return n.some(containsVar);
  if (n.type === 'var' || n.type === 'assign') return true;
  return Object.keys(n).some((k) => n[k] && typeof n[k] === 'object' && containsVar(n[k]));
}

// ---------------------------------------------------------------- SHOW CREATE TABLE / DESCRIBE
function literalSql(c, v) {
  const b = c.type.base;
  if (v === null) return 'NULL';
  if (INT_INFO[b] || b === 'year') return String(v);
  if (b === 'bit') return `b'${Number(v).toString(2)}'`;
  if (b === 'decimal') return v instanceof Dec ? v.toString() : String(v);
  if (b === 'float') return c.type.scale !== null && c.type.scale !== undefined ? toFixedExact(v, c.type.scale) : formatFloat(v);
  if (b === 'double') return c.type.scale !== null && c.type.scale !== undefined ? toFixedExact(v, c.type.scale) : formatDouble(v);
  return qsShow(v);
}
function nowSql(c) { return `current_timestamp(${c.type.fsp ? c.type.fsp : ''})`; }

export function defaultSql(c) {
  if (c.autoIncrement) return null;
  const d = c.default || { kind: 'none' };
  switch (d.kind) {
    case 'null': return 'NULL';
    case 'literal': return literalSql(c, d.value);
    case 'now': return nowSql(c);
    case 'expr': return d.expr && d.expr.type === 'func' ? printExpr(d.expr) : `(${d.text || printExpr(d.expr)})`;
    default: return null;
  }
}

export function columnSql(c, t) {
  let s = `${qi(c.name)} ${typeToString(c.type)}`;
  if (c.collation && c.collation !== 'binary' && STRING_BASES.has(c.type.base)) {
    const cs = charsetOfCollation(c.collation);
    // MariaDB 10.4.27+ (MDEV-29446): pełna informacja tylko, gdy collation kolumny różni się od collation tabeli
    if (c.collation !== t.collation) s += ` CHARACTER SET ${cs} COLLATE ${c.collation}`;
  }
  if (!c.nullable) s += ' NOT NULL';
  else if (c.type.base === 'timestamp') s += ' NULL';
  if (c.invisible) s += ' INVISIBLE';
  const d = defaultSql(c);
  if (d !== null) s += ' DEFAULT ' + d;
  if (c.onUpdate) s += ' ON UPDATE ' + nowSql(c);
  if (c.autoIncrement) s += ' AUTO_INCREMENT';
  if (c.comment) s += ' COMMENT ' + qsShow(c.comment);
  if (c.check) s += ` CHECK (${printExpr(c.check.expr)})`;
  return s;
}

export function indexSql(ix) {
  const cols = ix.columns.map((c) => qi(c.name) + (c.len ? `(${c.len})` : '')).join(',');
  let s;
  if (ix.kind === 'PRIMARY') s = `PRIMARY KEY (${cols})`;
  else if (ix.kind === 'UNIQUE') s = `UNIQUE KEY ${qi(ix.name)} (${cols})`;
  else if (ix.kind === 'FULLTEXT') s = `FULLTEXT KEY ${qi(ix.name)} (${cols})`;
  else s = `KEY ${qi(ix.name)} (${cols})`;
  if (ix.comment) s += ` COMMENT ${qsShow(ix.comment)}`;
  return s;
}

export function showCreateTable(t, { autoInc = true } = {}) {
  const parts = t.columns.map((c) => '  ' + columnSql(c, t));
  for (const ix of t.indexes) parts.push('  ' + indexSql(ix));
  for (const fk of [...t.fks].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))) parts.push('  ' + fkText(fk, t.db));
  for (const c of t.checks) parts.push(`  CONSTRAINT ${qi(c.name)} CHECK (${printExpr(c.expr)})`);
  let s = `CREATE TABLE ${qi(t.name)} (\n${parts.join(',\n')}\n) ENGINE=${t.engine}`;
  if (autoInc && t.autoInc > 1 && t.columns.some((c) => c.autoIncrement)) s += ` AUTO_INCREMENT=${t.autoInc}`;
  const cs = charsetOfCollation(t.collation);
  s += ` DEFAULT CHARSET=${cs} COLLATE=${t.collation}`;
  if (t.rowFormat) s += ` ROW_FORMAT=${t.rowFormat}`;
  if (t.comment) s += ` COMMENT=${qsShow(t.comment)}`;
  return s;
}

// klucze w DESCRIBE: PRI / UNI / MUL
export function keyFlags(t) {
  const pri = new Set(), uni = new Set(), mul = new Set();
  let clustered = t.indexes.find((ix) => ix.kind === 'PRIMARY') || null;
  if (!clustered) clustered = t.indexes.find((ix) => ix.kind === 'UNIQUE' && ix.columns.every((kc) => { const c = t.col(kc.name); return c && !c.nullable && !kc.len; })) || null;
  for (const ix of t.indexes) {
    if (ix === clustered) { ix.columns.forEach((c) => pri.add(lc(c.name))); continue; }
    if (!ix.columns.length) continue;
    const first = lc(ix.columns[0].name);
    if (ix.kind === 'UNIQUE' && ix.columns.length === 1) uni.add(first);
    else mul.add(first);
  }
  return (name) => { const l = lc(name); return pri.has(l) ? 'PRI' : uni.has(l) ? 'UNI' : mul.has(l) ? 'MUL' : ''; };
}

export function describeDefault(c) {
  if (c.autoIncrement) return null;
  const d = c.default || { kind: 'none' };
  switch (d.kind) {
    case 'literal': {
      const s = literalSql(c, d.value);
      return s.startsWith("'") ? d.value === null ? null : String(d.value) : s;
    }
    case 'now': return nowSql(c);
    case 'expr': return d.text || printExpr(d.expr);
    default: return null;
  }
}
export function describeExtra(c) {
  const parts = [];
  if (c.autoIncrement) parts.push('auto_increment');
  if (c.onUpdate) parts.push('on update ' + nowSql(c));
  if (c.invisible) parts.push('INVISIBLE');
  return parts.join(' ');
}

export { checkIdent, sortIndexes, fkTypesCompatible, hasIndexPrefix, cloneSchema, copyColumn };
