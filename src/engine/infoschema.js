// Wirtualne bazy systemowe: information_schema, performance_schema i tabele bazy mysql (user, db, tables_priv…).

import { Database } from './catalog.js';
import { COLLATIONS, CHARSET_DEFAULT_COLLATION, CHARSET_DESCRIPTIONS, charsetOfCollation } from './collation.js';
import { typeToString, STRING_BASES, INT_INFO } from './types.js';
import { keyFlags, describeDefault, describeExtra } from './ddl.js';
import { SYSVARS, showSysVar } from './sysvars.js';
import { PRIV_ORDER, LEVEL_PRIVS } from './admin.js';
import { printExpr, fkText } from './printer.js';

// ---------------------------------------------------------------- typy kolumn wirtualnych
// kod: v64 = varchar(64), l = longtext, bu = bigint(21) unsigned, b = bigint(21), i = int(11), dt = datetime, c1 = char(1), e = enum('N','Y')
function parseCol(spec) {
  const [name, code0] = spec.split(':');
  const nullable = code0.endsWith('?');
  const code = nullable ? code0.slice(0, -1) : code0;
  let type, t;
  const m = /^v(\d+)$/.exec(code);
  if (m) { type = `varchar(${m[1]})`; t = { k: 'str', coll: 'utf8_general_ci', coer: 2, len: +m[1] }; }
  else if (/^c(\d+)$/.test(code)) { const n = code.slice(1); type = `char(${n})`; t = { k: 'str', coll: 'utf8_general_ci', coer: 2, len: +n }; }
  else if (code === 'l') { type = 'longtext'; t = { k: 'str', coll: 'utf8_general_ci', coer: 2 }; }
  else if (code === 'bu') { type = 'bigint(21) unsigned'; t = { k: 'int', unsigned: true }; }
  else if (code === 'b') { type = 'bigint(21)'; t = { k: 'int' }; }
  else if (code === 'i') { type = 'int(11)'; t = { k: 'int' }; }
  else if (code === 'iu') { type = 'int(10) unsigned'; t = { k: 'int', unsigned: true }; }
  else if (code === 'dt') { type = 'datetime'; t = { k: 'datetime', fsp: 0 }; }
  else if (code === 'ts') { type = 'timestamp'; t = { k: 'datetime', fsp: 0 }; }
  else if (code === 'e') { type = "enum('N','Y')"; t = { k: 'str', coll: 'utf8_general_ci', coer: 2, enumValues: ['N', 'Y'] }; }
  else if (code === 'dec') { type = 'decimal(12,6)'; t = { k: 'dec', scale: 6, prec: 12 }; }
  else throw new Error('bad col code ' + code);
  return { name, type, t, nullable, default: nullable ? null : (t.k === 'int' || t.k === 'dec' ? '0' : t.k === 'datetime' ? null : '') };
}

function vtable(db, name, cols, rows, extra = {}) {
  return { kind: 'VIRTUAL', db, name, columns: cols.trim().split(/\s+/).map(parseCol), rows: rows || (() => []), tableType: 'SYSTEM VIEW', engine: 'MEMORY', ...extra };
}

const lc = (s) => String(s).toLowerCase();
const yn = (b) => (b ? 'YES' : 'NO');
const grantee = (u, h) => `'${u}'@'${h}'`;

const COLL_ID = { utf8mb4_general_ci: 45, utf8mb4_bin: 46, utf8mb4_unicode_ci: 224, utf8mb4_polish_ci: 229, utf8mb4_unicode_520_ci: 246, utf8mb4_general_nopad_ci: 1069, utf8mb4_nopad_bin: 1070,
  utf8_general_ci: 33, utf8_bin: 83, utf8_unicode_ci: 192, utf8_polish_ci: 197, utf8_unicode_520_ci: 214, latin1_swedish_ci: 8, latin1_general_ci: 48, latin1_general_cs: 49, latin1_bin: 47,
  latin2_general_ci: 9, latin2_bin: 77, cp1250_general_ci: 26, cp1250_polish_ci: 99, cp1250_bin: 66, ascii_general_ci: 11, ascii_bin: 65, ucs2_general_ci: 35, ucs2_bin: 90, utf16_general_ci: 54, utf16_bin: 55, binary: 63 };
export const CHARSET_MAXLEN = { utf8mb4: 4, utf8: 3, latin1: 1, latin2: 1, cp1250: 1, ascii: 1, binary: 1, ucs2: 2, utf16: 4 };
export function collationRows() {
  return COLLATIONS.map((c) => {
    const cs = charsetOfCollation(c);
    return { name: c, charset: cs, id: COLL_ID[c] || 0, isDefault: CHARSET_DEFAULT_COLLATION[cs] === c, sortlen: /unicode|polish/.test(c) ? 8 : 1 };
  });
}
export function charsetRows() {
  return Object.keys(CHARSET_DESCRIPTIONS).map((cs) => ({ name: cs, def: CHARSET_DEFAULT_COLLATION[cs], desc: CHARSET_DESCRIPTIONS[cs], maxlen: CHARSET_MAXLEN[cs] || 1 }));
}

// ---------------------------------------------------------------- statystyki tabel (przybliżone jak w InnoDB)
export function tableStats(t) {
  const n = t.rows.length;
  let bytes = 0;
  for (const r of t.rows) for (const v of r) bytes += v === null ? 1 : typeof v === 'string' ? v.length + 2 : 8;
  if (t.engine === 'InnoDB') {
    const data = Math.max(1, Math.ceil(bytes / 16384)) * 16384;
    const secondary = t.indexes.filter((ix) => ix.kind !== 'PRIMARY').length;
    return { rows: n, avg: n ? Math.floor(data / n) : 0, data, maxData: 0, index: secondary * 16384, free: 0, rowFormat: 'Dynamic' };
  }
  const data = bytes + n * 4;
  return { rows: n, avg: n ? Math.floor(data / n) : 0, data, maxData: t.engine === 'MyISAM' || t.engine === 'Aria' ? 281474976710655 : 0, index: t.indexes.length ? 1024 * t.indexes.length : 1024, free: 0, rowFormat: t.engine === 'MEMORY' ? 'Fixed' : 'Dynamic' };
}

export function fmtDateTime(d) {
  if (!d) return null;
  const p = (x) => String(x).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

// ---------------------------------------------------------------- typy kolumn dla information_schema.COLUMNS
const INT_PREC = { tinyint: 3, smallint: 5, mediumint: 7, int: 10, bigint: 19 };
export function columnInfo(c) {
  const b = c.type.base;
  const ty = c.type;
  const info = { dataType: b, charMax: null, octetMax: null, numPrec: null, numScale: null, dtPrec: null, charset: null, collation: null };
  if (STRING_BASES.has(b)) {
    const cs = c.collation ? charsetOfCollation(c.collation) : 'binary';
    const ml = CHARSET_MAXLEN[cs] || 1;
    let n;
    if (b === 'char' || b === 'varchar' || b === 'binary' || b === 'varbinary') n = ty.len;
    else if (b === 'tinytext' || b === 'tinyblob') n = 255;
    else if (b === 'text' || b === 'blob') n = 65535;
    else if (b === 'mediumtext' || b === 'mediumblob') n = 16777215;
    else if (b === 'longtext' || b === 'longblob') n = 4294967295;
    else if (b === 'enum' || b === 'set') n = b === 'enum' ? Math.max(0, ...ty.values.map((v) => Array.from(v).length)) : ty.values.reduce((s, v) => s + Array.from(v).length, 0) + Math.max(0, ty.values.length - 1);
    if (/text|blob/.test(b)) { info.charMax = Math.floor(n / (/blob/.test(b) ? 1 : 1)); info.octetMax = n; if (/text/.test(b)) info.charMax = Math.floor(n / ml); }
    else { info.charMax = n; info.octetMax = n * (/binary|blob/.test(b) ? 1 : ml); }
    if (c.collation && c.collation !== 'binary') { info.charset = cs; info.collation = c.collation; }
  } else if (INT_INFO[b]) { info.numPrec = INT_PREC[b] + (b === 'bigint' && ty.unsigned ? 1 : 0); info.numScale = 0; }
  else if (b === 'decimal') { info.numPrec = ty.prec; info.numScale = ty.scale; }
  else if (b === 'float') { info.numPrec = ty.prec || 12; info.numScale = ty.scale !== null && ty.scale !== undefined ? ty.scale : null; }
  else if (b === 'double') { info.numPrec = ty.prec || 22; info.numScale = ty.scale !== null && ty.scale !== undefined ? ty.scale : null; }
  else if (b === 'bit') { info.numPrec = ty.len || 1; }
  else if (b === 'datetime' || b === 'timestamp' || b === 'time') info.dtPrec = ty.fsp || 0;
  return info;
}

// ---------------------------------------------------------------- information_schema
export function buildInformationSchema(server) {
  const IS = 'information_schema';
  const db = new Database(IS, 'utf8_general_ci');
  db.system = true;
  const add = (name, cols, rows, extra) => db.tables.set(lc(name), vtable(IS, name, cols, rows, extra));
  const visibleDbs = (s) => [...server.databases.values()].filter((d) => d.name === IS || s.privs.hasAnyInDb(d.name)).sort((a, b) => (a.name < b.name ? -1 : 1));
  const visibleTables = (s) => {
    const out = [];
    for (const d of visibleDbs(s)) for (const t of d.tables.values()) if (d.name === IS || s.privs.hasAnyOnTable(d.name, t.name)) out.push([d, t]);
    return out;
  };

  add('SCHEMATA', 'CATALOG_NAME:v512 SCHEMA_NAME:v64 DEFAULT_CHARACTER_SET_NAME:v32 DEFAULT_COLLATION_NAME:v32 SQL_PATH:v512?', (s) =>
    visibleDbs(s).map((d) => ['def', d.name, charsetOfCollation(d.collation), d.collation, null]));

  add('TABLES', 'TABLE_CATALOG:v512 TABLE_SCHEMA:v64 TABLE_NAME:v64 TABLE_TYPE:v64 ENGINE:v64? VERSION:bu? ROW_FORMAT:v10? TABLE_ROWS:bu? AVG_ROW_LENGTH:bu? DATA_LENGTH:bu? MAX_DATA_LENGTH:bu? INDEX_LENGTH:bu? DATA_FREE:bu? AUTO_INCREMENT:bu? CREATE_TIME:dt? UPDATE_TIME:dt? CHECK_TIME:dt? TABLE_COLLATION:v32? CHECKSUM:bu? CREATE_OPTIONS:v2048? TABLE_COMMENT:v2048 MAX_INDEX_LENGTH:bu? TEMPORARY:v1?', (s) =>
    visibleTables(s).map(([d, t]) => {
      if (t.kind === 'VIEW') return ['def', d.name, t.name, 'VIEW', null, null, null, null, null, null, null, null, null, null, null, null, null, null, null, null, 'VIEW', null, null];
      if (t.kind === 'VIRTUAL') return ['def', d.name, t.name, t.tableType, t.engine, 11, 'Fixed', null, 0, 0, 0, 0, 0, null, null, null, null, 'utf8_general_ci', null, '', '', 0, 'Y'];
      const st = tableStats(t);
      const ai = t.columns.some((c) => c.autoIncrement) ? t.autoInc : null;
      return ['def', d.name, t.name, 'BASE TABLE', t.engine, 10, st.rowFormat, st.rows, st.avg, st.data, st.maxData, st.index, st.free, ai, fmtDateTime(t.createTime), fmtDateTime(t.updateTime), null, t.collation, null, '', t.comment, 0, 'N'];
    }));

  add('COLUMNS', 'TABLE_CATALOG:v512 TABLE_SCHEMA:v64 TABLE_NAME:v64 COLUMN_NAME:v64 ORDINAL_POSITION:bu COLUMN_DEFAULT:l? IS_NULLABLE:v3 DATA_TYPE:v64 CHARACTER_MAXIMUM_LENGTH:bu? CHARACTER_OCTET_LENGTH:bu? NUMERIC_PRECISION:bu? NUMERIC_SCALE:bu? DATETIME_PRECISION:bu? CHARACTER_SET_NAME:v32? COLLATION_NAME:v32? COLUMN_TYPE:l COLUMN_KEY:v3 EXTRA:v30 PRIVILEGES:v80 COLUMN_COMMENT:v1024 IS_GENERATED:v6 GENERATION_EXPRESSION:l?', (s) => {
    const out = [];
    for (const [d, t] of visibleTables(s)) {
      if (t.kind === 'BASE TABLE') {
        const kf = keyFlags(t);
        t.columns.forEach((c, i) => {
          const ci = columnInfo(c);
          out.push(['def', d.name, t.name, c.name, i + 1, columnDefaultIS(c), yn(c.nullable), ci.dataType, ci.charMax, ci.octetMax, ci.numPrec, ci.numScale, ci.dtPrec, ci.charset, ci.collation, typeToString(c.type), kf(c.name), describeExtra(c), 'select,insert,update,references', c.comment, 'NEVER', null]);
        });
      } else if (t.kind === 'VIRTUAL') {
        t.columns.forEach((c, i) => {
          const str = c.t.k === 'str';
          out.push(['def', d.name, t.name, c.name, i + 1, c.default === null ? (c.nullable ? 'NULL' : null) : `'${c.default}'`, yn(c.nullable), c.type.replace(/\(.*$/, ''), str ? c.t.len || 4294967295 : null, str ? (c.t.len || 4294967295) * 3 : null, c.t.k === 'int' ? 20 : null, c.t.k === 'int' ? 0 : null, c.t.k === 'datetime' ? 0 : null, str ? 'utf8' : null, str ? 'utf8_general_ci' : null, c.type, '', '', 'select', '', 'NEVER', null]);
        });
      } else if (t.kind === 'VIEW' && s.viewColumns) {
        const cols = s.viewColumns(t);
        cols.forEach((c, i) => out.push(['def', d.name, t.name, c.name, i + 1, null, 'YES', c.dataType || 'varchar', null, null, null, null, null, null, null, c.type || '', '', '', 'select,insert,update,references', '', 'NEVER', null]));
      }
    }
    return out;
  });

  add('VIEWS', 'TABLE_CATALOG:v512 TABLE_SCHEMA:v64 TABLE_NAME:v64 VIEW_DEFINITION:l CHECK_OPTION:v8 IS_UPDATABLE:v3 DEFINER:v189 SECURITY_TYPE:v7 CHARACTER_SET_CLIENT:v32 COLLATION_CONNECTION:v32 ALGORITHM:v10', (s) =>
    visibleTables(s).filter(([, t]) => t.kind === 'VIEW').map(([d, t]) => ['def', d.name, t.name, s.viewDefinition ? s.viewDefinition(t) : t.queryText, t.checkOption || 'NONE', 'YES', t.definer.replace(/^(.*)@(.*)$/, '$1@$2'), t.security, 'utf8mb4', 'utf8mb4_general_ci', t.algorithm]));

  add('STATISTICS', 'TABLE_CATALOG:v512 TABLE_SCHEMA:v64 TABLE_NAME:v64 NON_UNIQUE:b INDEX_SCHEMA:v64 INDEX_NAME:v64 SEQ_IN_INDEX:b COLUMN_NAME:v64 COLLATION:v1? CARDINALITY:b? SUB_PART:b? PACKED:v10? NULLABLE:v3 INDEX_TYPE:v16 COMMENT:v16? INDEX_COMMENT:v1024', (s) => {
    const out = [];
    for (const [d, t] of visibleTables(s)) {
      if (t.kind !== 'BASE TABLE') continue;
      for (const r of indexRows(t)) out.push(['def', d.name, t.name, r.nonUnique, d.name, r.keyName, r.seq, r.column, r.collation, r.cardinality, r.subPart, null, r.nullable, r.indexType, '', r.indexComment]);
    }
    return out;
  });

  add('KEY_COLUMN_USAGE', 'CONSTRAINT_CATALOG:v512 CONSTRAINT_SCHEMA:v64 CONSTRAINT_NAME:v64 TABLE_CATALOG:v512 TABLE_SCHEMA:v64 TABLE_NAME:v64 COLUMN_NAME:v64 ORDINAL_POSITION:b POSITION_IN_UNIQUE_CONSTRAINT:b? REFERENCED_TABLE_SCHEMA:v64? REFERENCED_TABLE_NAME:v64? REFERENCED_COLUMN_NAME:v64?', (s) => {
    const out = [];
    for (const [d, t] of visibleTables(s)) {
      if (t.kind !== 'BASE TABLE') continue;
      for (const ix of t.indexes) if (ix.kind === 'PRIMARY' || ix.kind === 'UNIQUE') ix.columns.forEach((c, i) => out.push(['def', d.name, ix.name, 'def', d.name, t.name, colName(t, c.name), i + 1, null, null, null, null]));
      for (const fk of t.fks) fk.columns.forEach((c, i) => out.push(['def', d.name, fk.name, 'def', d.name, t.name, colName(t, c), i + 1, i + 1, lc(fk.refDb || d.name), lc(fk.refTable), fk.refColumns[i]]));
    }
    return out;
  });

  add('REFERENTIAL_CONSTRAINTS', 'CONSTRAINT_CATALOG:v512 CONSTRAINT_SCHEMA:v64 CONSTRAINT_NAME:v64 UNIQUE_CONSTRAINT_CATALOG:v512 UNIQUE_CONSTRAINT_SCHEMA:v64 UNIQUE_CONSTRAINT_NAME:v64? MATCH_OPTION:v64 UPDATE_RULE:v64 DELETE_RULE:v64 TABLE_NAME:v64 REFERENCED_TABLE_NAME:v64', (s) => {
    const out = [];
    for (const [d, t] of visibleTables(s)) {
      if (t.kind !== 'BASE TABLE') continue;
      for (const fk of t.fks) {
        const ref = server.getTableOrView(lc(fk.refDb || d.name), lc(fk.refTable));
        let uname = null;
        if (ref && ref.kind === 'BASE TABLE') {
          const ix = ref.indexes.find((x) => (x.kind === 'PRIMARY' || x.kind === 'UNIQUE') && x.columns.length === fk.refColumns.length && x.columns.every((c, i) => lc(c.name) === lc(fk.refColumns[i])));
          uname = ix ? ix.name : null;
        }
        out.push(['def', d.name, fk.name, 'def', lc(fk.refDb || d.name), uname, 'NONE', fk.onUpdate || 'RESTRICT', fk.onDelete || 'RESTRICT', t.name, lc(fk.refTable)]);
      }
    }
    return out;
  });

  add('TABLE_CONSTRAINTS', 'CONSTRAINT_CATALOG:v512 CONSTRAINT_SCHEMA:v64 CONSTRAINT_NAME:v64 TABLE_SCHEMA:v64 TABLE_NAME:v64 CONSTRAINT_TYPE:v64', (s) => {
    const out = [];
    for (const [d, t] of visibleTables(s)) {
      if (t.kind !== 'BASE TABLE') continue;
      for (const ix of t.indexes) if (ix.kind === 'PRIMARY' || ix.kind === 'UNIQUE') out.push(['def', d.name, ix.name, d.name, t.name, ix.kind === 'PRIMARY' ? 'PRIMARY KEY' : 'UNIQUE']);
      for (const fk of t.fks) out.push(['def', d.name, fk.name, d.name, t.name, 'FOREIGN KEY']);
      for (const c of t.columns) if (c.check) out.push(['def', d.name, c.name, d.name, t.name, 'CHECK']);
      for (const c of t.checks) out.push(['def', d.name, c.name, d.name, t.name, 'CHECK']);
    }
    return out;
  });

  add('CHECK_CONSTRAINTS', 'CONSTRAINT_CATALOG:v512 CONSTRAINT_SCHEMA:v64 TABLE_NAME:v64 CONSTRAINT_NAME:v64 CHECK_CLAUSE:v64', (s) => {
    const out = [];
    for (const [d, t] of visibleTables(s)) {
      if (t.kind !== 'BASE TABLE') continue;
      for (const c of t.columns) if (c.check) out.push(['def', d.name, t.name, c.name, printExpr(c.check.expr)]);
      for (const c of t.checks) out.push(['def', d.name, t.name, c.name, printExpr(c.expr)]);
    }
    return out;
  });

  add('USER_PRIVILEGES', 'GRANTEE:v190 TABLE_CATALOG:v512 PRIVILEGE_TYPE:v64 IS_GRANTABLE:v3', (s) => {
    const out = [];
    for (const a of server.users) {
      if (!s.privs.hasDbPriv('SELECT', 'mysql') && !(a.user === s.account.user && a.host === s.account.host)) continue;
      const privs = PRIV_ORDER.filter((p) => p !== 'GRANT OPTION' && a.global.has(p));
      if (!privs.length) out.push([grantee(a.user, a.host), 'def', 'USAGE', yn(a.grant)]);
      for (const p of privs) out.push([grantee(a.user, a.host), 'def', p, yn(a.grant)]);
    }
    return out;
  });
  add('SCHEMA_PRIVILEGES', 'GRANTEE:v190 TABLE_CATALOG:v512 TABLE_SCHEMA:v64 PRIVILEGE_TYPE:v64 IS_GRANTABLE:v3', (s) => {
    const out = [];
    for (const g of server.dbGrants) {
      if (!s.privs.hasDbPriv('SELECT', 'mysql') && !(g.user === s.account.user && g.host === s.account.host)) continue;
      for (const p of PRIV_ORDER) if (g.privs.has(p)) out.push([grantee(g.user, g.host), 'def', g.db, p, yn(g.grant)]);
    }
    return out;
  });
  add('TABLE_PRIVILEGES', 'GRANTEE:v190 TABLE_CATALOG:v512 TABLE_SCHEMA:v64 TABLE_NAME:v64 PRIVILEGE_TYPE:v64 IS_GRANTABLE:v3', (s) => {
    const out = [];
    for (const g of server.tableGrants) {
      if (!s.privs.hasDbPriv('SELECT', 'mysql') && !(g.user === s.account.user && g.host === s.account.host)) continue;
      for (const p of PRIV_ORDER) if (g.privs.has(p)) out.push([grantee(g.user, g.host), 'def', g.db, g.table, p, yn(g.grant)]);
    }
    return out;
  });
  add('COLUMN_PRIVILEGES', 'GRANTEE:v190 TABLE_CATALOG:v512 TABLE_SCHEMA:v64 TABLE_NAME:v64 COLUMN_NAME:v64 PRIVILEGE_TYPE:v64 IS_GRANTABLE:v3', (s) => {
    const out = [];
    for (const g of server.tableGrants) {
      if (!s.privs.hasDbPriv('SELECT', 'mysql') && !(g.user === s.account.user && g.host === s.account.host)) continue;
      for (const p of PRIV_ORDER) if (g.cols.has(p)) for (const c of g.cols.get(p)) out.push([grantee(g.user, g.host), 'def', g.db, g.table, c, p, yn(g.grant)]);
    }
    return out;
  });

  add('CHARACTER_SETS', 'CHARACTER_SET_NAME:v32 DEFAULT_COLLATE_NAME:v32 DESCRIPTION:v60 MAXLEN:b', () => charsetRows().map((r) => [r.name, r.def, r.desc, r.maxlen]));
  add('COLLATIONS', 'COLLATION_NAME:v32 CHARACTER_SET_NAME:v32 ID:b IS_DEFAULT:v3 IS_COMPILED:v3 SORTLEN:b', () => collationRows().map((r) => [r.name, r.charset, r.id, r.isDefault ? 'Yes' : '', 'Yes', r.sortlen]));
  add('COLLATION_CHARACTER_SET_APPLICABILITY', 'COLLATION_NAME:v32 CHARACTER_SET_NAME:v32', () => collationRows().map((r) => [r.name, r.charset]));
  add('ENGINES', 'ENGINE:v64 SUPPORT:v8 COMMENT:v160 TRANSACTIONS:v3? XA:v3? SAVEPOINTS:v3?', () => ENGINE_ROWS.map((r) => r.slice()));
  add('PROCESSLIST', 'ID:b USER:v128 HOST:v64 DB:v64? COMMAND:v16 TIME:i STATE:v64? INFO:l? TIME_MS:dec STAGE:b MAX_STAGE:b PROGRESS:dec MEMORY_USED:b MAX_MEMORY_USED:b EXAMINED_ROWS:i QUERY_ID:bu INFO_BINARY:l? TID:bu', (s) =>
    server.processList(s).map((p) => [p.id, p.user, p.host, p.db, p.command, p.time, p.state, p.info, '0.000', 0, 0, '0.000', 0, 0, 0, p.id * 3, p.info, p.id + 1000]));
  add('SESSION_VARIABLES', 'VARIABLE_NAME:v64 VARIABLE_VALUE:v2048', (s) => Object.keys(SYSVARS).sort().map((n) => [n.toUpperCase(), showSysVar(SYSVARS[n], s.getSysVarRaw(n))]));
  add('GLOBAL_VARIABLES', 'VARIABLE_NAME:v64 VARIABLE_VALUE:v2048', () => Object.keys(SYSVARS).sort().map((n) => [n.toUpperCase(), showSysVar(SYSVARS[n], server.getGlobalVar(n))]));
  add('SESSION_STATUS', 'VARIABLE_NAME:v64 VARIABLE_VALUE:v2048', (s) => server.statusRows(s).map(([k, v]) => [k.toUpperCase(), String(v)]));
  add('GLOBAL_STATUS', 'VARIABLE_NAME:v64 VARIABLE_VALUE:v2048', (s) => server.statusRows(s).map(([k, v]) => [k.toUpperCase(), String(v)]));
  add('ROUTINES', 'SPECIFIC_NAME:v64 ROUTINE_CATALOG:v512 ROUTINE_SCHEMA:v64 ROUTINE_NAME:v64 ROUTINE_TYPE:v13 DATA_TYPE:v64 ROUTINE_DEFINITION:l? DEFINER:v189 CREATED:dt LAST_ALTERED:dt');
  add('TRIGGERS', 'TRIGGER_CATALOG:v512 TRIGGER_SCHEMA:v64 TRIGGER_NAME:v64 EVENT_MANIPULATION:v6 EVENT_OBJECT_SCHEMA:v64 EVENT_OBJECT_TABLE:v64 ACTION_STATEMENT:l ACTION_TIMING:v6 DEFINER:v189');
  add('EVENTS', 'EVENT_CATALOG:v64 EVENT_SCHEMA:v64 EVENT_NAME:v64 DEFINER:v189 EVENT_BODY:v8 EVENT_DEFINITION:l STATUS:v18');
  add('PARTITIONS', 'TABLE_CATALOG:v512 TABLE_SCHEMA:v64 TABLE_NAME:v64 PARTITION_NAME:v64? TABLE_ROWS:bu', (s) =>
    visibleTables(s).filter(([, t]) => t.kind === 'BASE TABLE').map(([d, t]) => ['def', d.name, t.name, null, t.rows.length]));
  add('PLUGINS', 'PLUGIN_NAME:v64 PLUGIN_VERSION:v20 PLUGIN_STATUS:v16 PLUGIN_TYPE:v80 PLUGIN_LIBRARY:v64? PLUGIN_LICENSE:v80', () => PLUGIN_ROWS.map((r) => [r[0], '1.0', r[1], r[2], null, 'GPL']));
  add('KEYWORDS', 'WORD:v64?');
  add('USER_STATISTICS', 'USER:v128 TOTAL_CONNECTIONS:i');
  return db;
}

function colName(t, n) { const c = t.col(n); return c ? c.name : n; }

export function indexRows(t) {
  const out = [];
  for (const ix of t.indexes) {
    ix.columns.forEach((kc, i) => {
      const c = t.col(kc.name);
      out.push({
        nonUnique: ix.kind === 'PRIMARY' || ix.kind === 'UNIQUE' ? 0 : 1, keyName: ix.kind === 'PRIMARY' ? 'PRIMARY' : ix.name, seq: i + 1,
        column: c ? c.name : kc.name, collation: ix.kind === 'FULLTEXT' ? null : kc.desc ? 'D' : 'A', cardinality: cardinality(t, ix, i),
        subPart: kc.len || null, nullable: c && c.nullable ? 'YES' : '', indexType: ix.kind === 'FULLTEXT' ? 'FULLTEXT' : 'BTREE', indexComment: ix.comment || '',
      });
    });
  }
  return out;
}
function cardinality(t, ix, i) {
  if (ix.kind === 'FULLTEXT') return null;
  if ((ix.kind === 'PRIMARY' || ix.kind === 'UNIQUE') && i === ix.columns.length - 1) return t.rows.length;
  const cis = ix.columns.slice(0, i + 1).map((kc) => t.colIndex(kc.name));
  const seen = new Set();
  for (const r of t.rows) seen.add(cis.map((ci) => (r[ci] === null ? '\u0000N' : String(r[ci]).toLowerCase())).join('\u0001'));
  return seen.size;
}

// COLUMN_DEFAULT w information_schema (MariaDB 10.2+): literały w apostrofach, NULL jako 'NULL'
function columnDefaultIS(c) {
  if (c.autoIncrement) return null;
  const d = c.default || { kind: 'none' };
  if (d.kind === 'null') return 'NULL';
  if (d.kind === 'none') return null;
  if (d.kind === 'now') return describeDefault(c);
  if (d.kind === 'expr') return describeDefault(c);
  const v = describeDefault(c);
  if (v === null) return 'NULL';
  if (STRING_BASES.has(c.type.base) || ['date', 'datetime', 'timestamp', 'time'].includes(c.type.base)) return `'${String(v).replace(/'/g, "''")}'`;
  return v;
}

export const ENGINE_ROWS = [
  ['CSV', 'YES', 'Stores tables as CSV files', 'NO', 'NO', 'NO'],
  ['MRG_MyISAM', 'YES', 'Collection of identical MyISAM tables', 'NO', 'NO', 'NO'],
  ['MEMORY', 'YES', 'Hash based, stored in memory, useful for temporary tables', 'NO', 'NO', 'NO'],
  ['Aria', 'YES', 'Crash-safe tables with MyISAM heritage. Used for internal temporary tables and privilege tables', 'NO', 'NO', 'NO'],
  ['MyISAM', 'YES', 'Non-transactional engine with good performance and small data footprint', 'NO', 'NO', 'NO'],
  ['SEQUENCE', 'YES', 'Generated tables filled with sequential values', 'YES', 'NO', 'YES'],
  ['InnoDB', 'DEFAULT', 'Supports transactions, row-level locking, foreign keys and encryption for tables', 'YES', 'YES', 'YES'],
  ['PERFORMANCE_SCHEMA', 'YES', 'Performance Schema', 'NO', 'NO', 'NO'],
];
const PLUGIN_ROWS = [['binlog', 'ACTIVE', 'STORAGE ENGINE'], ['mysql_native_password', 'ACTIVE', 'AUTHENTICATION'], ['mysql_old_password', 'ACTIVE', 'AUTHENTICATION'],
  ['CSV', 'ACTIVE', 'STORAGE ENGINE'], ['MEMORY', 'ACTIVE', 'STORAGE ENGINE'], ['Aria', 'ACTIVE', 'STORAGE ENGINE'], ['MyISAM', 'ACTIVE', 'STORAGE ENGINE'],
  ['MRG_MyISAM', 'ACTIVE', 'STORAGE ENGINE'], ['InnoDB', 'ACTIVE', 'STORAGE ENGINE'], ['PERFORMANCE_SCHEMA', 'ACTIVE', 'STORAGE ENGINE'], ['SEQUENCE', 'ACTIVE', 'STORAGE ENGINE'],
  ['user_variables', 'ACTIVE', 'INFORMATION SCHEMA'], ['unix_socket', 'ACTIVE', 'AUTHENTICATION'], ['FEEDBACK', 'DISABLED', 'INFORMATION SCHEMA']];
export { PLUGIN_ROWS };

// ---------------------------------------------------------------- performance_schema (w XAMPP wyłączony – puste tabele)
export function buildPerformanceSchema() {
  const PS = 'performance_schema';
  const db = new Database(PS, 'utf8_general_ci');
  db.system = true;
  const names = ['accounts', 'cond_instances', 'events_stages_current', 'events_stages_history', 'events_statements_current', 'events_statements_history',
    'events_waits_current', 'events_waits_history', 'file_instances', 'hosts', 'mutex_instances', 'objects_summary_global_by_type', 'performance_timers',
    'rwlock_instances', 'session_account_connect_attrs', 'session_connect_attrs', 'setup_actors', 'setup_consumers', 'setup_instruments', 'setup_objects',
    'setup_timers', 'socket_instances', 'table_io_waits_summary_by_table', 'table_lock_waits_summary_by_table', 'threads', 'users'];
  for (const n of names) db.tables.set(n, { ...vtable(PS, n, 'NAME:v64 VALUE:b?'), tableType: 'BASE TABLE', engine: 'PERFORMANCE_SCHEMA' });
  return db;
}

// ---------------------------------------------------------------- baza mysql (tabele uprawnień jako widoki na stan serwera)
const USER_PRIV_COLS = [['Select_priv', 'SELECT'], ['Insert_priv', 'INSERT'], ['Update_priv', 'UPDATE'], ['Delete_priv', 'DELETE'], ['Create_priv', 'CREATE'],
  ['Drop_priv', 'DROP'], ['Reload_priv', 'RELOAD'], ['Shutdown_priv', 'SHUTDOWN'], ['Process_priv', 'PROCESS'], ['File_priv', 'FILE'], ['Grant_priv', 'GRANT OPTION'],
  ['References_priv', 'REFERENCES'], ['Index_priv', 'INDEX'], ['Alter_priv', 'ALTER'], ['Show_db_priv', 'SHOW DATABASES'], ['Super_priv', 'SUPER'],
  ['Create_tmp_table_priv', 'CREATE TEMPORARY TABLES'], ['Lock_tables_priv', 'LOCK TABLES'], ['Execute_priv', 'EXECUTE'], ['Repl_slave_priv', 'REPLICATION SLAVE'],
  ['Repl_client_priv', 'REPLICATION CLIENT'], ['Create_view_priv', 'CREATE VIEW'], ['Show_view_priv', 'SHOW VIEW'], ['Create_routine_priv', 'CREATE ROUTINE'],
  ['Alter_routine_priv', 'ALTER ROUTINE'], ['Create_user_priv', 'CREATE USER'], ['Event_priv', 'EVENT'], ['Trigger_priv', 'TRIGGER'],
  ['Create_tablespace_priv', 'CREATE TABLESPACE'], ['Delete_history_priv', 'DELETE HISTORY']];
const DB_PRIV_COLS = USER_PRIV_COLS.filter(([, p]) => LEVEL_PRIVS.db.includes(p) || p === 'GRANT OPTION');
const TABLE_PRIV_SET = ['Select', 'Insert', 'Update', 'Delete', 'Create', 'Drop', 'Grant', 'References', 'Index', 'Alter', 'Create View', 'Show view', 'Trigger', 'Delete versioning rows'];
const TP_MAP = { SELECT: 'Select', INSERT: 'Insert', UPDATE: 'Update', DELETE: 'Delete', CREATE: 'Create', DROP: 'Drop', 'GRANT OPTION': 'Grant', REFERENCES: 'References', INDEX: 'Index', ALTER: 'Alter', 'CREATE VIEW': 'Create View', 'SHOW VIEW': 'Show view', TRIGGER: 'Trigger', 'DELETE HISTORY': 'Delete versioning rows' };
void TABLE_PRIV_SET;

export function buildMysqlDb(server) {
  const M = 'mysql';
  const db = new Database(M, 'utf8mb4_general_ci');
  db.system = true;
  const add = (name, cols, rows, extra = {}) => db.tables.set(name, { ...vtable(M, name, cols, rows), tableType: 'BASE TABLE', engine: 'Aria', ...extra });
  const userCols = 'Host:c60 User:c80 Password:c41 ' + USER_PRIV_COLS.map(([c]) => `${c}:e`).join(' ') +
    ' ssl_type:v9 ssl_cipher:l x509_issuer:l x509_subject:l max_questions:bu max_updates:bu max_connections:bu max_user_connections:b plugin:c64 authentication_string:l password_expired:v1 is_role:v1 default_role:c80 max_statement_time:dec';
  add('user', userCols, () => server.users.map((a) => [a.host, a.user, a.plugin === 'mysql_native_password' ? a.auth : '',
    ...USER_PRIV_COLS.map(([, p]) => (p === 'GRANT OPTION' ? (a.grant ? 'Y' : 'N') : a.global.has(p) ? 'Y' : 'N')),
    '', '', '', '', 0, 0, 0, 0, a.plugin, a.auth, 'N', 'N', '', '0.000000']), { tableType: 'VIEW', engine: null });
  add('global_priv', 'Host:c60 User:c80 Priv:l', () => server.users.map((a) => {
    let bits = 0n;
    PRIV_ORDER.forEach((p, i) => { if ((p === 'GRANT OPTION' && a.grant) || a.global.has(p)) bits |= 1n << BigInt(i); });
    const priv = { access: Number(bits) };
    if (a.auth || a.plugin !== 'mysql_native_password') { priv.plugin = a.plugin; priv.authentication_string = a.auth; }
    priv.password_last_changed = Math.floor(a.created / 1000);
    return [a.host, a.user, JSON.stringify(priv)];
  }));
  add('db', 'Host:c60 Db:c64 User:c80 ' + DB_PRIV_COLS.map(([c]) => `${c}:e`).join(' '), () => server.dbGrants.map((g) => [g.host, g.db, g.user,
    ...DB_PRIV_COLS.map(([, p]) => (p === 'GRANT OPTION' ? (g.grant ? 'Y' : 'N') : g.privs.has(p) ? 'Y' : 'N'))]));
  add('tables_priv', 'Host:c60 Db:c64 User:c80 Table_name:c64 Grantor:c141 Timestamp:ts Table_priv:v200 Column_priv:v40', () => server.tableGrants.map((g) => [g.host, g.db, g.user, g.table, 'root@localhost', '2026-01-01 00:00:00',
    [...PRIV_ORDER.filter((p) => g.privs.has(p)), ...(g.grant ? ['GRANT OPTION'] : [])].map((p) => TP_MAP[p]).filter(Boolean).join(','),
    ['SELECT', 'INSERT', 'UPDATE', 'REFERENCES'].filter((p) => g.cols.has(p)).map((p) => TP_MAP[p]).join(',')]));
  add('columns_priv', 'Host:c60 Db:c64 User:c80 Table_name:c64 Column_name:c64 Timestamp:ts Column_priv:v40', () => {
    const out = [];
    for (const g of server.tableGrants) {
      const byCol = new Map();
      for (const [p, cols] of g.cols) for (const c of cols) { const k = c; if (!byCol.has(k)) byCol.set(k, []); byCol.get(k).push(TP_MAP[p]); }
      for (const [c, ps] of byCol) out.push([g.host, g.db, g.user, g.table, c, '2026-01-01 00:00:00', ps.join(',')]);
    }
    return out;
  });
  add('proxies_priv', 'Host:c60 User:c80 Proxied_host:c60 Proxied_user:c80 With_grant:i Grantor:c141 Timestamp:ts', () =>
    server.users.filter((a) => a.proxy).map((a) => [a.host, a.user, '', '', 1, '', '2026-01-01 00:00:00']));
  const empty = 'column_stats event func general_log gtid_slave_pos help_category help_keyword help_relation help_topic index_stats innodb_index_stats innodb_table_stats plugin proc procs_priv roles_mapping servers slow_log table_stats time_zone time_zone_leap_second time_zone_name time_zone_transition time_zone_transition_type transaction_registry';
  for (const n of empty.split(' ')) add(n, 'name:v64 value:l?', null, { engine: /innodb|gtid|transaction/.test(n) ? 'InnoDB' : n.endsWith('_log') ? 'CSV' : 'Aria' });
  return db;
}

export { fkText };
