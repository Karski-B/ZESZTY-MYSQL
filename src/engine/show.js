// SHOW …, DESCRIBE, EXPLAIN, ANALYZE/CHECK/OPTIMIZE/REPAIR TABLE oraz kanoniczny zapis definicji widoków.

import { err, notSupported } from './errors.js';
import { parseStatement } from './parser.js';
import { planQuery } from './select.js';
import { Scope, makeSource, compileExpr, truth } from './compile.js';
import { typeToString, STRING_BASES } from './types.js';
import { compileLike, charsetOfCollation } from './collation.js';
import { printExpr, qi, qsShow } from './printer.js';
import { showCreateTable, keyFlags, describeDefault, describeExtra } from './ddl.js';
import { SYSVARS, showSysVar } from './sysvars.js';
import { indexRows, tableStats, fmtDateTime, ENGINE_ROWS, PLUGIN_ROWS, charsetRows, collationRows } from './infoschema.js';
import * as ADMIN from './admin.js';

const lc = (s) => String(s).toLowerCase();
const S = (name) => ({ name, t: { k: 'str', coll: 'utf8_general_ci' } });
const I = (name) => ({ name, t: { k: 'int' } });

// ---------------------------------------------------------------- filtrowanie LIKE / WHERE
function filtered(columns, rows, st, cx, likeCol = 0) {
  let out = rows;
  if (st.like !== undefined && st.like !== null) {
    const m = compileLike(st.like, 'utf8_general_ci');
    out = out.filter((r) => r[likeCol] !== null && m(String(r[likeCol])));
  }
  if (st.where) {
    const src = makeSource({ idx: 0, alias: 'show', cols: columns.map((c) => ({ name: c.name, t: c.t })) , kind: 'derived' });
    const scope = new Scope({ sources: [src], cx, clause: 'where clause' });
    const c = compileExpr(st.where, scope);
    out = out.filter((r) => truth(c.f({ rows: [r], sess: cx.session }), c.t) === true);
  }
  return { columns, rows: out };
}

function resolveTableRef(ref, cx) {
  const db = lc(ref.db || cx.session.currentDb || '');
  if (!db) throw err(1046);
  const name = lc(ref.name);
  const dbo = cx.server.getDb(db);
  const obj = dbo ? dbo.tables.get(name) : null;
  if (!obj) throw err(1146, db, name);
  if (db !== 'information_schema' && !cx.session.privs.hasAnyOnTable(db, name)) throw err(1142, 'SELECT', cx.session.user, cx.session.host, name);
  return { db, name, obj };
}

function checkDbAccess(db, cx) {
  const d = cx.server.getDb(db);
  if (!d) throw err(1049, db);
  if (d.name !== 'information_schema' && !cx.session.privs.hasAnyInDb(d.name)) throw err(1044, cx.session.user, cx.session.host, d.name);
  return d;
}

// ================================================================ SHOW
export function execShow(st, cx) {
  const s = cx.session;
  const server = cx.server;
  switch (st.what) {
    case 'databases': {
      const canAll = s.privs.hasGlobal('SHOW DATABASES');
      const dbs = [...server.databases.values()].filter((d) => canAll || d.name === 'information_schema' || s.privs.hasAnyInDb(d.name)).map((d) => d.name).sort();
      const col = S(st.like !== undefined && st.like !== null ? `Database (${st.like})` : 'Database');
      return filtered([col], dbs.map((n) => [n]), st, cx);
    }
    case 'tables': {
      const db = lc(st.db || s.currentDb || '');
      if (!db) throw err(1046);
      const d = checkDbAccess(db, cx);
      const names = [...d.tables.values()].filter((t) => d.name === 'information_schema' || s.privs.hasAnyOnTable(d.name, t.name))
        .map((t) => [t.name, t.kind === 'VIEW' ? 'VIEW' : t.kind === 'VIRTUAL' ? t.tableType : 'BASE TABLE'])
        .sort((a, b) => (lc(a[0]) < lc(b[0]) ? -1 : lc(a[0]) > lc(b[0]) ? 1 : 0));
      const base = `Tables_in_${d.name}`;
      const cols = [S(st.like !== undefined && st.like !== null ? `${base} (${st.like})` : base)];
      if (st.full) cols.push(S('Table_type'));
      return filtered(cols, names.map((r) => (st.full ? r : [r[0]])), st, cx);
    }
    case 'columns': return showColumns(st.table, cx, { full: st.full, like: st.like, where: st.where });
    case 'index': {
      const { obj, name } = resolveTableRef(st.table, cx);
      const cols = [S('Table'), I('Non_unique'), S('Key_name'), I('Seq_in_index'), S('Column_name'), S('Collation'), I('Cardinality'), I('Sub_part'), S('Packed'), S('Null'), S('Index_type'), S('Comment'), S('Index_comment')];
      const rows = obj.kind === 'BASE TABLE' ? indexRows(obj).map((r) => [name, r.nonUnique, r.keyName, r.seq, r.column, r.collation, r.cardinality, r.subPart, null, r.nullable, r.indexType, '', r.indexComment]) : [];
      return filtered(cols, rows, st, cx);
    }
    case 'create_table': {
      const { obj, name, db } = resolveTableRef(st.table, cx);
      if (obj.kind === 'VIEW') return showCreateView(obj, cx);
      if (obj.kind === 'VIRTUAL') return { columns: [S('Table'), S('Create Table')], rows: [[obj.name, virtualCreate(obj)]] };
      void db;
      return { columns: [S('Table'), S('Create Table')], rows: [[name, showCreateTable(obj)]] };
    }
    case 'create_view': {
      const { obj, name, db } = resolveTableRef(st.table, cx);
      if (obj.kind !== 'VIEW') throw err(1347, db, name, 'VIEW');
      return showCreateView(obj, cx);
    }
    case 'create_db': {
      const d = checkDbAccess(lc(st.db), cx);
      const cs = charsetOfCollation(d.collation);
      let txt = `CREATE DATABASE ${qi(d.name)} /*!40100 DEFAULT CHARACTER SET ${cs} COLLATE ${d.collation} */`;
      if (d.comment) txt += ` COMMENT ${qsShow(d.comment)}`;
      return { columns: [S('Database'), S('Create Database')], rows: [[d.name, txt]] };
    }
    case 'create_user': {
      const u = st.user.current ? { user: s.account.user, host: s.account.host } : { user: st.user.user, host: lc(st.user.host) };
      const self = u.user === s.account.user && u.host === s.account.host;
      if (!self && !s.privs.hasDbPriv('SELECT', 'mysql')) throw err(1044, s.user, s.host, 'mysql');
      const a = ADMIN.findAccount(server, u.user, u.host);
      if (!a) throw err(1396, 'SHOW CREATE USER', ADMIN.acct(u.user, u.host));
      let txt = `CREATE USER ${qi(a.user)}@${qi(a.host)}`;
      if (a.plugin === 'mysql_native_password') { if (a.auth) txt += ` IDENTIFIED BY PASSWORD '${a.auth}'`; }
      else txt += ` IDENTIFIED VIA ${a.plugin}`;
      if (a.locked) txt += ' ACCOUNT LOCK PASSWORD EXPIRE';
      return { columns: [S(`CREATE USER for ${a.user}@${a.host}`)], rows: [[txt]] };
    }
    case 'grants': return ADMIN.execShowGrants(st, cx);
    case 'variables': {
      const names = Object.keys(SYSVARS).sort();
      const rows = names.map((n) => [n, showSysVar(SYSVARS[n], st.global ? server.getGlobalVar(n) : s.getSysVarRaw(n))]);
      return filtered([S('Variable_name'), S('Value')], rows, st, cx);
    }
    case 'status': return filtered([S('Variable_name'), S('Value')], server.statusRows(s).map(([k, v]) => [k, String(v)]), st, cx);
    case 'warnings': case 'errors': {
      let list = s.diagnostics.filter((d) => st.what === 'warnings' || d.level === 'Error');
      if (st.limit) {
        const off = st.limit.offset ? Number(st.limit.offset.value) : 0;
        const cnt = Number(st.limit.count.value);
        list = list.slice(off, off + cnt);
      }
      return { columns: [S('Level'), I('Code'), S('Message')], rows: list.map((d) => [d.level, d.code, d.message]) };
    }
    case 'count_warnings': return { columns: [I('@@session.warning_count')], rows: [[s.diagnostics.length]] };
    case 'count_errors': return { columns: [I('@@session.error_count')], rows: [[s.diagnostics.filter((d) => d.level === 'Error').length]] };
    case 'table_status': {
      const db = lc(st.db || s.currentDb || '');
      if (!db) throw err(1046);
      const d = checkDbAccess(db, cx);
      const cols = [S('Name'), S('Engine'), I('Version'), S('Row_format'), I('Rows'), I('Avg_row_length'), I('Data_length'), I('Max_data_length'), I('Index_length'), I('Data_free'), I('Auto_increment'), S('Create_time'), S('Update_time'), S('Check_time'), S('Collation'), I('Checksum'), S('Create_options'), S('Comment'), I('Max_index_length'), S('Temporary')];
      const rows = [];
      for (const t of [...d.tables.values()].sort((a, b) => (a.name < b.name ? -1 : 1))) {
        if (d.name !== 'information_schema' && !s.privs.hasAnyOnTable(d.name, t.name)) continue;
        if (t.kind === 'VIEW') { rows.push([t.name, null, null, null, null, null, null, null, null, null, null, null, null, null, null, null, null, 'VIEW', null, null]); continue; }
        if (t.kind === 'VIRTUAL') { rows.push([t.name, t.engine, 11, 'Fixed', 0, 0, 0, 0, 0, 0, null, null, null, null, 'utf8_general_ci', null, '', '', 0, 'N']); continue; }
        const stt = tableStats(t);
        const ai = t.columns.some((c) => c.autoIncrement) ? t.autoInc : null;
        rows.push([t.name, t.engine, 10, stt.rowFormat, stt.rows, stt.avg, stt.data, stt.maxData, stt.index, stt.free, ai, fmtDateTime(t.createTime), fmtDateTime(t.updateTime), null, t.collation, null, '', t.comment, 0, 'N']);
      }
      return filtered(cols, rows, st, cx);
    }
    case 'engines': return { columns: [S('Engine'), S('Support'), S('Comment'), S('Transactions'), S('XA'), S('Savepoints')], rows: ENGINE_ROWS.map((r) => r.slice()) };
    case 'charset': return filtered([S('Charset'), S('Description'), S('Default collation'), I('Maxlen')], charsetRows().map((r) => [r.name, r.desc, r.def, r.maxlen]), st, cx);
    case 'collation': return filtered([S('Collation'), S('Charset'), I('Id'), S('Default'), S('Compiled'), I('Sortlen')], collationRows().map((r) => [r.name, r.charset, r.id, r.isDefault ? 'Yes' : '', 'Yes', r.sortlen]), st, cx);
    case 'processlist': {
      const rows = server.processList(s).map((p) => [p.id, p.user, p.host, p.db, p.command, p.time, p.state, p.info && !st.full ? p.info.slice(0, 100) : p.info, '0.000']);
      return { columns: [I('Id'), S('User'), S('Host'), S('db'), S('Command'), I('Time'), S('State'), S('Info'), S('Progress')], rows };
    }
    case 'privileges': return { columns: [S('Privilege'), S('Context'), S('Comment')], rows: PRIVILEGE_ROWS.map((r) => r.slice()) };
    case 'plugins': return { columns: [S('Name'), S('Status'), S('Type'), S('Library'), S('License')], rows: PLUGIN_ROWS.map((r) => [r[0], r[1], r[2], null, 'GPL']) };
    case 'open_tables': return { columns: [S('Database'), S('Table'), I('In_use'), I('Name_locked')], rows: [] };
    case 'empty_triggers': return { columns: ['Trigger', 'Event', 'Table', 'Statement', 'Timing', 'Created', 'sql_mode', 'Definer', 'character_set_client', 'collation_connection', 'Database Collation'].map(S), rows: [] };
    case 'empty_events': return { columns: ['Db', 'Name', 'Definer', 'Time zone', 'Type', 'Execute at', 'Interval value', 'Interval field', 'Starts', 'Ends', 'Status', 'Originator', 'character_set_client', 'collation_connection', 'Database Collation'].map(S), rows: [] };
    case 'empty_routines': return { columns: ['Db', 'Name', 'Type', 'Definer', 'Modified', 'Created', 'Security_type', 'Comment', 'character_set_client', 'collation_connection', 'Database Collation'].map(S), rows: [] };
    case 'empty': return { columns: [], rows: [] };
    default: throw notSupported('SHOW ' + st.what);
  }
}

const PRIVILEGE_ROWS = [
  ['Alter', 'Tables', 'To alter the table'], ['Alter routine', 'Functions,Procedures', 'To alter or drop stored functions/procedures'],
  ['Create', 'Databases,Tables,Indexes', 'To create new databases and tables'], ['Create routine', 'Databases', 'To use CREATE FUNCTION/PROCEDURE'],
  ['Create temporary tables', 'Databases', 'To use CREATE TEMPORARY TABLE'], ['Create view', 'Tables', 'To create new views'],
  ['Create user', 'Server Admin', 'To create new users'], ['Delete', 'Tables', 'To delete existing rows'],
  ['Delete history', 'Tables', 'To delete versioning table historical rows'], ['Drop', 'Databases,Tables', 'To drop databases, tables, and views'],
  ['Event', 'Server Admin', 'To create, alter, drop and execute events'], ['Execute', 'Functions,Procedures', 'To execute stored routines'],
  ['File', 'File access on server', 'To read and write files on the server'], ['Grant option', 'Databases,Tables,Functions,Procedures', 'To give to other users those privileges you possess'],
  ['Index', 'Tables', 'To create or drop indexes'], ['Insert', 'Tables', 'To insert data into tables'],
  ['Lock tables', 'Databases', 'To use LOCK TABLES (together with SELECT privilege)'], ['Process', 'Server Admin', 'To view the plain text of currently executing queries'],
  ['Proxy', 'Server Admin', 'To make proxy user possible'], ['References', 'Databases,Tables', 'To have references on tables'],
  ['Reload', 'Server Admin', 'To reload or refresh tables, logs and privileges'], ['Replication client', 'Server Admin', 'To ask where the slave or master servers are'],
  ['Replication slave', 'Server Admin', 'To read binary log events from the master'], ['Select', 'Tables', 'To retrieve rows from table'],
  ['Show databases', 'Server Admin', 'To see all databases with SHOW DATABASES'], ['Show view', 'Tables', 'To see views with SHOW CREATE VIEW'],
  ['Shutdown', 'Server Admin', 'To shut down the server'], ['Super', 'Server Admin', 'To use KILL thread, SET GLOBAL, CHANGE MASTER, etc.'],
  ['Trigger', 'Tables', 'To use triggers'], ['Create tablespace', 'Server Admin', 'To create/alter/drop tablespaces'],
  ['Update', 'Tables', 'To update existing rows'], ['Usage', 'Server Admin', 'No privileges - allow connect only'],
];

function virtualCreate(v) {
  const cols = v.columns.map((c) => `  ${qi(c.name)} ${c.type}${c.nullable ? ' DEFAULT NULL' : ` NOT NULL${c.default !== null ? ` DEFAULT ${/^(int|bigint)/.test(c.type) ? c.default : qsShow(c.default)}` : ''}`}`);
  return `CREATE TEMPORARY TABLE ${qi(v.name)} (\n${cols.join(',\n')}\n) ENGINE=${v.engine || 'MEMORY'} DEFAULT CHARSET=utf8`;
}

// ---------------------------------------------------------------- SHOW COLUMNS / DESCRIBE
function showColumns(ref, cx, { full = false, like, where, colFilter } = {}) {
  const { obj, db, name } = resolveTableRef(ref, cx);
  const cols = [S('Field'), S('Type')];
  if (full) cols.push(S('Collation'));
  cols.push(S('Null'), S('Key'), S('Default'), S('Extra'));
  if (full) cols.push(S('Privileges'), S('Comment'));
  let rows;
  if (obj.kind === 'BASE TABLE') {
    const kf = keyFlags(obj);
    rows = obj.columns.map((c) => {
      const r = [c.name, typeToString(c.type)];
      if (full) r.push(STRING_BASES.has(c.type.base) && c.collation !== 'binary' ? c.collation : null);
      // brak wartości domyślnej = NULL SQL (w information_schema.COLUMNS jest napis 'NULL')
      r.push(c.nullable ? 'YES' : 'NO', kf(c.name), describeDefault(c), describeExtra(c));
      if (full) r.push('select,insert,update,references', c.comment);
      return r;
    });
  } else if (obj.kind === 'VIEW') {
    rows = viewColumnsInfo(obj, cx).map((c) => {
      const r = [c.name, c.type];
      if (full) r.push(c.collation);
      r.push(c.nullable ? 'YES' : 'NO', '', c.default === 'NULL' ? null : c.default, '');
      if (full) r.push('select,insert,update,references', '');
      return r;
    });
  } else {
    rows = obj.columns.map((c) => {
      const r = [c.name, c.type];
      if (full) r.push(c.t.k === 'str' ? 'utf8_general_ci' : null);
      r.push(c.nullable ? 'YES' : 'NO', '', c.nullable ? null : c.default, '');
      if (full) r.push('select', '');
      return r;
    });
  }
  void db; void name;
  if (colFilter !== undefined && colFilter !== null) {
    const m = compileLike(colFilter, 'utf8_general_ci');
    rows = rows.filter((r) => m(r[0]));
  }
  return filtered(cols, rows, { like, where }, cx);
}

export function execDescribe(st, cx) {
  return showColumns(st.table, cx, { colFilter: st.column });
}

// ---------------------------------------------------------------- EXPLAIN (uproszczony plan)
export function execExplain(st, cx) {
  const q = st.stmt;
  const cols = [I('id'), S('select_type'), S('table'), S('type'), S('possible_keys'), S('key'), S('key_len'), S('ref'), S('rows'), S('Extra')];
  if (!['select', 'union'].includes(q.type)) {
    if (['update', 'delete', 'insert'].includes(q.type)) {
      const t = q.table || (q.tables && q.tables[0]) || null;
      const name = t ? (t.name || '') : '';
      return { columns: cols, rows: [[1, 'SIMPLE', name, q.type === 'insert' ? null : 'ALL', null, null, null, null, null, q.where ? 'Using where' : null]] };
    }
    throw notSupported('EXPLAIN dla tej instrukcji');
  }
  const plan = planQuery(q, cx, null);
  const rows = [];
  const sels = q.type === 'union' ? q.selects : [q];
  sels.forEach((sel, si) => {
    const id = si + 1;
    const stype = q.type === 'union' ? (si === 0 ? 'PRIMARY' : 'UNION') : 'SIMPLE';
    const p = q.type === 'union' ? null : plan;
    const srcs = p && p.sources ? p.sources : [];
    if (!sel.from || !srcs.length) { rows.push([id, stype, null, null, null, null, null, null, null, sel.from ? null : 'No tables used']); return; }
    const whereCols = new Set();
    const collect = (n) => { if (!n || typeof n !== 'object') return; if (n.type === 'col' && n._res) whereCols.add(lc(n._res.alias) + '.' + lc(n._res.name)); for (const k of Object.keys(n)) if (k !== '_res' && n[k] && typeof n[k] === 'object') collect(n[k]); };
    collect(sel.where);
    for (const f of sel.from) collect(f);
    srcs.forEach((src, i) => {
      const t = src.table;
      let possible = null;
      if (t) {
        const ks = t.indexes.filter((ix) => ix.columns.length && whereCols.has(lc(src.alias) + '.' + lc(ix.columns[0].name))).map((ix) => (ix.kind === 'PRIMARY' ? 'PRIMARY' : ix.name));
        possible = ks.length ? ks.join(',') : null;
      }
      const n = t ? t.rows.length : 0;
      const extra = [];
      if (sel.where) extra.push('Using where');
      if (i > 0) extra.push('Using join buffer (flat, BNL join)');
      rows.push([id, stype, src.alias, 'ALL', possible, null, null, null, String(n), extra.length ? extra.join('; ') : null]);
    });
  });
  if (q.type === 'union') rows.push([null, 'UNION RESULT', `<union${sels.map((_, i) => i + 1).join(',')}>`, 'ALL', null, null, null, null, null, null]);
  return { columns: cols, rows };
}

// ---------------------------------------------------------------- ANALYZE / CHECK / OPTIMIZE / REPAIR / CHECKSUM TABLE
export function execTableMaint(st, cx) {
  const op = st.op;
  if (op === 'checksum') {
    const rows = st.tables.map((r) => {
      const db = lc(r.db || cx.session.currentDb || '');
      const t = cx.server.getTableOrView(db, r.name);
      if (!t || t.kind !== 'BASE TABLE') return [`${db}.${lc(r.name)}`, null];
      let h = 0;
      for (const row of t.rows) for (const v of row) { const s = v === null ? '\u0000' : String(v); for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0; }
      return [`${db}.${t.name}`, t.rows.length ? h : 0];
    });
    return { columns: [S('Table'), I('Checksum')], rows };
  }
  const out = [];
  for (const r of st.tables) {
    const db = lc(r.db || cx.session.currentDb || '');
    if (!db) throw err(1046);
    const name = lc(r.name);
    const label = `${db}.${name}`;
    const t = cx.server.getTableOrView(db, name);
    if (!t) { out.push([label, op, 'Error', `Table '${db}.${name}' doesn't exist`], [label, op, 'status', 'Operation failed']); continue; }
    cx.session.checkTablePriv(op === 'check' || op === 'analyze' ? 'SELECT' : 'INSERT', db, name);
    if (t.kind === 'VIEW') { out.push([label, op, 'status', 'OK']); continue; }
    const inno = t.engine === 'InnoDB';
    if (op === 'optimize' && inno) out.push([label, op, 'note', 'Table does not support optimize, doing recreate + analyze instead'], [label, op, 'status', 'OK']);
    else if (op === 'repair' && inno) out.push([label, op, 'note', "The storage engine for the table doesn't support repair"]);
    else if (op === 'analyze') out.push([label, op, 'status', 'Engine-independent statistics collected'], [label, op, 'status', 'OK']);
    else out.push([label, op, 'status', op === 'analyze' && !inno ? 'Table is already up to date' : 'OK']);
  }
  return { columns: [S('Table'), S('Op'), S('Msg_type'), S('Msg_text')], rows: out };
}

// ================================================================ widoki: kanoniczna definicja (SHOW CREATE VIEW, information_schema.VIEWS)
function planView(view, cx) {
  const ast = parseStatement(view.queryText);
  const vcx = { ...cx, session: cx.session.withDb(view.db), ctes: null };
  const plan = planQuery(ast, vcx, null);
  return { ast, plan };
}

export function viewDefinition(view, cx, { forIS = false } = {}) {
  let ast;
  try { ast = planView(view, cx).ast; } catch (e) { return view.queryText; }
  const ctx = { forIS, viewDb: view.db };
  return printQ(ast, ctx, view.columnNames || null);
}

function showCreateView(view, cx) {
  let def;
  try { def = viewDefinition(view, cx); } catch (e) { def = view.queryText; }
  const [u, h] = String(view.definer).split('@');
  const txt = `CREATE ALGORITHM=${view.algorithm} DEFINER=${qi(u)}@${qi(h)} SQL SECURITY ${view.security} VIEW ${qi(view.name)} AS ${def}${view.checkOption && view.checkOption !== 'NONE' ? ` WITH ${view.checkOption} CHECK OPTION` : ''}`;
  return { columns: [S('View'), S('Create View'), S('character_set_client'), S('collation_connection')], rows: [[view.name, txt, 'utf8mb4', 'utf8mb4_general_ci']] };
}

// typy kolumn widoku (DESCRIBE widoku)
export function viewColumnsInfo(view, cx) {
  const { plan } = planView(view, cx);
  const names = view.columnNames || plan.columns.map((c) => c.name);
  return plan.columns.map((c, i) => {
    const def = c.def && c.def.type ? c.def : null;
    if (def) return { name: names[i], type: typeToString(def.type), nullable: def.nullable, default: describeDefault(def) === null && def.nullable ? 'NULL' : describeDefault(def), collation: def.collation || null, dataType: def.type.base };
    const t = c.t || { k: 'str' };
    let type;
    switch (t.k) {
      case 'int': type = 'bigint(21)'; break;
      case 'dec': type = `decimal(${Math.min(65, t.prec || 10)},${t.scale || 0})`; break;
      case 'dbl': type = 'double'; break;
      case 'flt': type = 'float'; break;
      case 'date': type = 'date'; break;
      case 'datetime': type = t.fsp ? `datetime(${t.fsp})` : 'datetime'; break;
      case 'time': type = 'time'; break;
      case 'year': type = 'year(4)'; break;
      case 'null': type = 'binary(0)'; break;
      default: type = t.len && t.len <= 16383 ? `varchar(${t.len})` : t.len ? 'longtext' : 'varchar(255)';
    }
    return { name: names[i], type, nullable: true, default: 'NULL', collation: t.k === 'str' ? (t.coll || 'utf8mb4_general_ci') : null, dataType: type.replace(/\(.*$/, '') };
  });
}

function colText(ctx, n, items) {
  if (n._selIdx !== undefined && items && items[n._selIdx] !== undefined) return items[n._selIdx];
  const r = n._res;
  if (!r) return [n.table, n.name].filter(Boolean).map(qi).join('.');
  if (ctx.forIS && (r.kind === 'table' || r.kind === 'view') && r.table && lc(r.alias) === lc(r.table)) return `${qi(r.db)}.${qi(r.table)}.${qi(r.name)}`;
  return `${qi(r.alias)}.${qi(r.name)}`;
}

function printQ(q, ctx, names = null) {
  if (q.type === 'union') {
    let s = '';
    q.selects.forEach((sel, i) => {
      const part = printQ(sel, ctx, i === 0 ? names : null);
      s += i === 0 ? part : ` union ${q.ops[i - 1] === 'ALL' ? 'all ' : ''}${part}`;
    });
    const E = (n) => printExpr(n, { col: (c) => colText(ctx, c, null), subquery: (sq) => printQ(sq, ctx) });
    if (q.orderBy) s += ' order by ' + q.orderBy.map((o) => E(o.expr) + (o.desc ? ' desc' : '')).join(',');
    if (q.limit) s += ' limit ' + (q.limit.offset ? E(q.limit.offset) + ',' : '') + E(q.limit.count);
    return s;
  }
  if (q.type === 'values') return 'values ' + q.rows.map((r) => '(' + r.map((e) => printExpr(e)).join(',') + ')').join(',');
  const itemTexts = [];
  const parts = [];
  let k = 0;
  const E0 = (n) => printExpr(n, { col: (c) => colText(ctx, c, itemTexts), subquery: (sq) => printQ(sq, ctx) });
  for (const it of q.items) {
    if (it.star) {
      for (const e of it._expanded || []) {
        const fake = { type: 'col', name: e.name, _res: e };
        const txt = colText(ctx, fake, null);
        itemTexts.push(txt);
        parts.push(`${txt} AS ${qi(names ? names[k] : e.name)}`);
        k++;
      }
      continue;
    }
    const txt = E0(it.expr);
    itemTexts.push(txt);
    const nm = names ? names[k] : it.alias !== null && it.alias !== undefined ? it.alias : it.expr.type === 'col' ? it.expr.name : it.text;
    parts.push(`${txt} AS ${qi(nm)}`);
    k++;
  }
  let s = 'select ' + (q.distinct ? 'distinct ' : '') + parts.join(',');
  if (q.from) s += ' from ' + printFrom(q.from, ctx, E0);
  if (q.where) s += ' where ' + E0(q.where);
  if (q.groupBy) s += ' group by ' + q.groupBy.map((g) => (g.expr.type === 'num' && itemTexts[Number(g.expr.value) - 1] ? itemTexts[Number(g.expr.value) - 1] : E0(g.expr)) + (g.desc ? ' desc' : '')).join(',');
  if (q.having) s += ' having ' + E0(q.having);
  if (q.orderBy) s += ' order by ' + q.orderBy.map((o) => (o.expr.type === 'num' && itemTexts[Number(o.expr.value) - 1] ? itemTexts[Number(o.expr.value) - 1] : E0(o.expr)) + (o.desc ? ' desc' : '')).join(',');
  if (q.limit) s += ' limit ' + (q.limit.offset ? E0(q.limit.offset) + ',' : '') + E0(q.limit.count);
  return s;
}

function printFrom(list, ctx, E) {
  let node = list[0];
  for (let i = 1; i < list.length; i++) node = { type: 'join', kind: 'cross', left: node, right: list[i] };
  return printRef(node, ctx, E, true);
}
function printRef(r, ctx, E, top) {
  if (r.type === 'table') {
    const db = lc(r.db || ctx.viewDb);
    let s = ctx.forIS || db !== ctx.viewDb ? `${qi(db)}.${qi(lc(r.name))}` : qi(lc(r.name));
    if (r.alias && lc(r.alias) !== lc(r.name)) s += ' ' + qi(r.alias);
    return s;
  }
  if (r.type === 'derived') return `(${printQ(r.query, ctx)}) ${qi(r.alias)}`;
  if (r.type === 'join') {
    let L = r.left, R = r.right, kind = r.kind;
    if (kind === 'right') { [L, R] = [R, L]; kind = 'left'; }
    let s = `${printRef(L, ctx, E, false)} ${kind === 'left' ? 'left join' : 'join'} ${printRef(R, ctx, E, false)}`;
    if (r.on) s += ` on(${E(r.on)})`;
    else if (r._usingCols && r._usingCols.length) s += ` on(${r._usingCols.map((u) => `${qi(u.L)}.${qi(u.name)} = ${qi(u.R)}.${qi(u.name)}`).join(' and ')})`;
    return top && ctx.forIS ? s : `(${s})`;
  }
  return '?';
}
