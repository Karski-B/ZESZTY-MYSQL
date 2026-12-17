// Serwer MariaDB (symulacja XAMPP 8.2.12): bazy, konta, sesje, transakcje i wykonywanie skryptów SQL.

import { SqlError, err, notSupported, hintFor } from './errors.js';
import { splitStatements } from './lexer.js';
import { parseStatement, parseExpression } from './parser.js';
import { planQuery } from './select.js';
import { Scope, compileExpr } from './compile.js';
import { RT, warn, note, toStr, convertTo, INT_INFO } from './types.js';
import { Database, serializeTable, deserializeTable } from './catalog.js';
import { printExpr, qi } from './printer.js';
import { Dec } from './decimal.js';
import { isKnownCollation, normalizeCollation, charsetOfCollation, CHARSET_DEFAULT_COLLATION } from './collation.js';
import * as DML from './dml.js';
import * as DDL from './ddl.js';
import * as ADMIN from './admin.js';
import { SYSVARS, sysVarDef, coerceSysVar, normalizeSqlMode, unsupportedModes, XAMPP_SQL_MODE } from './sysvars.js';
import { buildInformationSchema, buildPerformanceSchema, buildMysqlDb } from './infoschema.js';
import { execShow, execDescribe, execExplain, execTableMaint, viewDefinition, viewColumnsInfo } from './show.js';
import { mysqlPassword } from './functions.js';

const lc = (s) => String(s).toLowerCase();
const SYSTEM_DBS = new Set(['information_schema', 'performance_schema', 'mysql']);

// ================================================================ SERWER
export class Server {
  constructor() {
    this.databases = new Map();
    this.users = [];
    this.dbGrants = [];
    this.tableGrants = [];
    this.globalVars = new Map();
    this.defaultCollation = 'utf8mb4_general_ci';
    this.sessions = new Set();
    this.nextConnId = 8;
    this.startTime = Date.now();
    this.questions = 0;
    this.schemaChanged = false;
    this.databases.set('information_schema', buildInformationSchema(this));
    this.databases.set('performance_schema', buildPerformanceSchema());
    this.databases.set('mysql', buildMysqlDb(this));
  }

  // stan po świeżej instalacji XAMPP 8.2.12
  static createXampp() {
    const s = new Server();
    s.installXamppDefaults();
    return s;
  }

  installXamppDefaults() {
    const ALL = ADMIN.LEVEL_PRIVS.global;
    const t0 = Date.UTC(2023, 10, 21, 10, 0, 0);
    this.users = [
      ADMIN.newAccount('mariadb.sys', 'localhost', { created: t0 }),
      ADMIN.newAccount('pma', 'localhost', { created: t0 }),
      ADMIN.newAccount('root', '127.0.0.1', { global: ALL, grant: true, created: t0 }),
      ADMIN.newAccount('root', '::1', { global: ALL, grant: true, created: t0 }),
      ADMIN.newAccount('root', 'localhost', { global: ALL, grant: true, proxy: true, created: t0 }),
    ];
    this.users[0].locked = true;
    this.dbGrants = [{ user: 'pma', host: 'localhost', db: 'phpmyadmin', privs: new Set(['SELECT', 'INSERT', 'UPDATE', 'DELETE']), grant: false }];
    this.tableGrants = [];
    const root = this.createSession({ user: 'root', host: 'localhost', internal: true });
    root.execute(PHPMYADMIN_SQL, { stopOnError: true, internal: true });
    root.execute('CREATE DATABASE test', { internal: true });
    for (const db of ['phpmyadmin', 'test']) {
      const d = this.getDb(db);
      if (d) for (const t of d.tables.values()) { t.createTime = new Date(t0); t.updateTime = null; }
    }
    root.close();
    this.schemaChanged = false;
  }

  getDb(name) { return name === null || name === undefined ? null : this.databases.get(lc(name)) || null; }
  getTableOrView(db, name) {
    const d = this.getDb(db);
    if (!d) return null;
    return d.tables.get(lc(name)) || null;
  }
  createDatabase(name, coll) {
    const d = new Database(lc(name), coll || this.defaultCollation);
    d.createTime = new Date();
    this.databases.set(lc(name), d);
    this.schemaChanged = true;
    return d;
  }
  dropDatabase(name) {
    this.databases.delete(lc(name));
    this.dbGrants = this.dbGrants.filter((g) => g.db !== lc(name));
    this.tableGrants = this.tableGrants.filter((g) => g.db !== lc(name));
    this.schemaChanged = true;
  }
  userDatabases() { return [...this.databases.values()].filter((d) => !SYSTEM_DBS.has(d.name)); }

  getGlobalVar(name) {
    const n = lc(name);
    if (this.globalVars.has(n)) return this.globalVars.get(n);
    const d = SYSVARS[n];
    return d ? d.d : null;
  }

  // ---------------------------------------------------------------- połączenia
  createSession({ user = 'root', host = 'localhost', password = null, internal = false, kind = 'cli', checkPassword = false } = {}) {
    let account;
    if (checkPassword) {
      account = ADMIN.matchLogin(this, user, host);
      const pw = password || '';
      if (!account) throw err(1045, user, host, pw ? 'YES' : 'NO');
      if (account.locked) throw err(4151);
      const ok = account.plugin !== 'mysql_native_password' ? false : account.auth === '' ? pw === '' : mysqlPassword(pw) === account.auth;
      if (!ok) throw err(1045, user, host, pw ? 'YES' : 'NO');
    } else {
      account = ADMIN.findAccount(this, user, host) || ADMIN.matchLogin(this, user, host);
      if (!account) throw err(1045, user, host, 'NO');
    }
    const s = new Session(this, account, { user, host, kind, internal });
    if (!internal) this.sessions.add(s);
    return s;
  }

  processList(viewer) {
    const all = [...this.sessions].filter((s) => !s.closed);
    const canSeeAll = viewer.privs.hasGlobal('PROCESS');
    return all.filter((s) => canSeeAll || s.account === viewer.account).map((s) => ({
      id: s.id, user: s.user, host: s.host === 'localhost' ? `localhost:${50000 + s.id}` : s.host, db: s.currentDb,
      command: s === viewer ? 'Query' : 'Sleep', time: Math.floor((Date.now() - s.lastActive) / 1000) * (s === viewer ? 0 : 1),
      state: s === viewer ? 'Init' : '', info: s === viewer ? s.currentQuery : null,
    }));
  }

  statusRows(s) {
    const up = Math.floor((Date.now() - this.startTime) / 1000);
    return [['Aborted_clients', 0], ['Aborted_connects', 0], ['Bytes_received', this.questions * 64], ['Bytes_sent', this.questions * 512],
      ['Com_select', s ? s.counters.select : 0], ['Com_insert', s ? s.counters.insert : 0], ['Com_update', s ? s.counters.update : 0], ['Com_delete', s ? s.counters.delete : 0],
      ['Connections', this.nextConnId], ['Innodb_buffer_pool_pages_total', 1024], ['Max_used_connections', Math.max(1, this.sessions.size)],
      ['Open_tables', 40], ['Opened_tables', 60], ['Queries', this.questions], ['Questions', this.questions], ['Threads_connected', Math.max(1, this.sessions.size)],
      ['Threads_running', 1], ['Uptime', up], ['Uptime_since_flush_status', up]];
  }

  // ---------------------------------------------------------------- serializacja
  toJSON() {
    const dbs = [];
    for (const d of this.databases.values()) {
      if (SYSTEM_DBS.has(d.name)) continue;
      dbs.push({ name: d.name, collation: d.collation, comment: d.comment || '', createTime: d.createTime ? +d.createTime : null, tables: [...d.tables.values()].map(serializeTable) });
    }
    return {
      format: 'zeszty-mysql/1',
      databases: dbs,
      users: this.users.map((a) => ({ ...a, global: [...a.global] })),
      dbGrants: this.dbGrants.map((g) => ({ ...g, privs: [...g.privs] })),
      tableGrants: this.tableGrants.map((g) => ({ ...g, privs: [...g.privs], cols: [...g.cols].map(([p, set]) => [p, [...set]]) })),
      globalVars: [...this.globalVars],
      nextConnId: this.nextConnId,
    };
  }

  static fromJSON(o) {
    const s = new Server();
    s.loadJSON(o);
    return s;
  }

  loadJSON(o) {
    for (const k of [...this.databases.keys()]) if (!SYSTEM_DBS.has(k)) this.databases.delete(k);
    const parseExpr = (txt) => parseExpression(txt);
    for (const d of o.databases || []) {
      const db = new Database(d.name, d.collation);
      db.comment = d.comment || '';
      db.createTime = d.createTime ? new Date(d.createTime) : new Date();
      for (const t of d.tables) db.tables.set(t.name, deserializeTable(d.name, t, parseExpr));
      this.databases.set(d.name, db);
    }
    this.users = (o.users || []).map((a) => ({ ...a, global: new Set(a.global) }));
    this.dbGrants = (o.dbGrants || []).map((g) => ({ ...g, privs: new Set(g.privs) }));
    this.tableGrants = (o.tableGrants || []).map((g) => ({ ...g, privs: new Set(g.privs), cols: new Map((g.cols || []).map(([p, a]) => [p, new Set(a)])) }));
    this.globalVars = new Map(o.globalVars || []);
    this.nextConnId = o.nextConnId || 8;
    this.schemaChanged = true;
  }

  clone() {
    return Server.fromJSON(JSON.parse(JSON.stringify(this.toJSON())));
  }
}

// ================================================================ SESJA (połączenie klienta)
export class Session {
  constructor(server, account, { user, host, kind = 'cli', internal = false }) {
    this.server = server;
    this.account = account;
    this.user = user;
    this.host = host;
    this.kind = kind;
    this.internal = internal;
    this.id = server.nextConnId++;
    this.currentDb = null;
    this.vars = new Map();
    this.userVars = new Map();
    this.lastInsertId = 0;
    this.rowCount = -1;
    this.foundRows = 0;
    this.diagnostics = [];
    this.tx = null;
    this.timestampOverride = null;
    this.privs = ADMIN.makePrivChecker(server, () => this.account);
    this.counters = { select: 0, insert: 0, update: 0, delete: 0 };
    this.lastActive = Date.now();
    this.currentQuery = null;
    this.closed = false;
    for (const name of ['sql_mode', 'autocommit', 'foreign_key_checks', 'unique_checks', 'time_zone', 'div_precision_increment', 'group_concat_max_len',
      'character_set_client', 'character_set_connection', 'character_set_results', 'collation_connection', 'max_error_count', 'sql_safe_updates', 'lc_time_names',
      'tx_isolation', 'default_storage_engine', 'storage_engine', 'sql_select_limit', 'max_allowed_packet', 'wait_timeout', 'interactive_timeout', 'big_tables', 'sql_notes', 'old_passwords']) {
      this.vars.set(name, server.getGlobalVar(name));
    }
    if (kind === 'pma') this.vars.set('collation_connection', 'utf8mb4_unicode_ci');
  }

  // rozłączenie klienta wycofuje niezatwierdzoną transakcję (jak w MariaDB)
  close() { if (this.tx) this.rollback(); this.closed = true; this.server.sessions.delete(this); }

  // ---------------------------------------------------------------- tryby i zmienne
  get sqlMode() { return this.vars.get('sql_mode') || ''; }
  sqlModeHas(flag) { return (',' + this.sqlMode + ',').includes(',' + flag + ','); }
  isStrict() { return this.sqlModeHas('STRICT_TRANS_TABLES') || this.sqlModeHas('STRICT_ALL_TABLES'); }
  fkChecks() { return !!this.vars.get('foreign_key_checks'); }
  get autocommit() { return !!this.vars.get('autocommit'); }

  getSysVarRaw(name) {
    const n = lc(name);
    switch (n) {
      case 'last_insert_id': case 'identity': return this.lastInsertId;
      case 'insert_id': return this.vars.get('insert_id') || 0;
      case 'warning_count': return this.diagnostics.filter((d) => d.level !== 'Error').length + this.diagnostics.filter((d) => d.level === 'Error').length;
      case 'error_count': return this.diagnostics.filter((d) => d.level === 'Error').length;
      case 'pseudo_thread_id': return this.id;
      case 'in_transaction': return this.tx ? 1 : 0;
      case 'timestamp': return this.timestampOverride !== null ? this.timestampOverride : (RT.now || new Date()).getTime() / 1000;
      case 'character_set_database': { const d = this.server.getDb(this.currentDb); return d ? charsetOfCollation(d.collation) : 'utf8mb4'; }
      case 'collation_database': { const d = this.server.getDb(this.currentDb); return d ? d.collation : 'utf8mb4_general_ci'; }
      default:
        if (this.vars.has(n)) return this.vars.get(n);
        return this.server.getGlobalVar(n);
    }
  }

  // @@nazwa w wyrażeniach
  getSysVar(rawName) {
    let name = String(rawName);
    let scope = null;
    const m = /^(global|session|local)\.(.*)$/i.exec(name);
    if (m) { scope = lc(m[1]) === 'global' ? 'global' : 'session'; name = m[2]; }
    const n = lc(name);
    const d = sysVarDef(n);
    if (!d) throw err(1193, name);
    if (scope === 'session' && d.s === 'global') throw err(1238, n, 'GLOBAL');
    if (scope === 'global' && d.s === 'session') throw err(1238, n, 'SESSION');
    const v = scope === 'global' ? this.server.getGlobalVar(n) : this.getSysVarRaw(n);
    return sysVarValue(d, v);
  }

  // definicja/kolumny widoku dla information_schema
  viewDefinition(view) { try { return viewDefinition(view, makeCx(this, new Map()), { forIS: true }); } catch (e) { return view.queryText; } }
  viewColumns(view) { try { return viewColumnsInfo(view, makeCx(this, new Map())); } catch (e) { return []; } }

  withDb(db) {
    const s = Object.create(this);
    s.currentDb = db;
    return s;
  }

  // ---------------------------------------------------------------- uprawnienia
  isSuperRoot() { return this.account.global.has('SUPER') && this.account.grant; }
  hasGlobal(p) { return this.privs.hasGlobal(p); }
  hasDbPriv(p, db) { return this.privs.hasDbPriv(p, db); }
  hasTablePriv(p, db, t) { return this.privs.hasTablePriv(p, db, t); }

  checkDbPriv(priv, db, table = null) {
    if (lc(db) === 'information_schema') {
      if (priv === 'SELECT') return;
      throw err(1044, this.user, this.host, 'information_schema');
    }
    if (this.privs.hasDbPriv(priv, db)) return;
    if (table !== null && table !== undefined) {
      if (this.privs.hasTablePriv(priv, db, table)) return;
      throw err(1142, priv, this.user, this.host, table);
    }
    throw err(1044, this.user, this.host, lc(db));
  }

  // zwraca true (pełny dostęp), 'cols' (tylko wybrane kolumny) albo zgłasza błąd
  checkTablePriv(priv, db, table, cols = null, soft = false) {
    const d = lc(db);
    if (d === 'information_schema') {
      if (priv === 'SELECT') return true;
      throw err(1044, this.user, this.host, 'information_schema');
    }
    if (this.privs.hasTablePriv(priv, d, table)) return true;
    if (cols && cols.length) {
      for (const c of cols) if (!this.privs.hasColumnPriv(priv, d, table, c)) throw err(1143, priv, this.user, this.host, c, table);
      return true;
    }
    if (this.privs.hasAnyColumnPriv(priv, d, table)) return 'cols';
    if (soft) return false;
    throw err(1142, priv, this.user, this.host, table);
  }
  checkColumnPriv(priv, db, table, col) {
    if (!this.privs.hasColumnPriv(priv, lc(db), table, col)) throw err(1143, priv, this.user, this.host, col, table);
  }

  // ---------------------------------------------------------------- transakcje
  inTx() { return !!this.tx || !this.autocommit; }
  beginTx() { this.tx = { snaps: new Map(), nonTx: false }; }
  commit() { this.tx = null; }
  rollback() {
    let nonTx = false;
    if (this.tx) {
      for (const [table, rows] of this.tx.snaps) {
        if (table.engine !== 'InnoDB') { nonTx = true; continue; }
        restoreRows(table, rows);
      }
    }
    this.tx = null;
    return nonTx;
  }

  // ---------------------------------------------------------------- wykonywanie SQL
  execute(sql, opts = {}) {
    return executeScript(this, sql, opts);
  }
}

function restoreRows(table, rows) {
  table.rows = rows;
  table._idx = null;
  table.version++;
}

// wartość zmiennej systemowej jako (wartość, typ) dla wyrażeń
function sysVarValue(d, v) {
  if (v === null || v === undefined) return { value: null, t: { k: 'null' } };
  if (d.k === 'bool') return { value: v ? 1 : 0, t: { k: 'int' } };
  if (d.k === 'int' || d.k === 'timestamp') {
    if (typeof v === 'string' && /^\d+$/.test(v) && !Number.isSafeInteger(Number(v))) return { value: Dec.parse(v), t: { k: 'dec', scale: 0, prec: 20 } };
    if (d.k === 'timestamp' && !Number.isInteger(v)) return { value: Dec.parse(v.toFixed(6)), t: { k: 'dec', scale: 6, prec: 17 } };
    return { value: Number(v), t: { k: 'int', unsigned: true } };
  }
  return { value: String(v), t: { k: 'str', coll: 'utf8_general_ci', coer: 3 } };
}

// ================================================================ wykonywanie skryptu
export function executeScript(session, sql, { stopOnError = false, internal = false, delimiter = ';', onResult = null, maxRows = null } = {}) {
  const results = [];
  session.lastActive = Date.now();
  const { statements } = splitStatements(sql, delimiter);
  const real = statements.filter((s) => !s.empty);
  if (!real.length) {
    if (statements.length || sql.trim() === '' || true) {
      const r = errorResult(session, err(1065), sql.trim());
      results.push(r);
      if (onResult) onResult(r);
    }
    return results;
  }
  for (const st of real) {
    const r = executeOne(session, st.text, { internal, maxRows, line: st.line });
    results.push(r);
    if (onResult) onResult(r);
    if (r.kind === 'error' && stopOnError) break;
    if (r.quit) break;
  }
  return results;
}

function setupRuntime(session) {
  RT.warnings = [];
  RT.maxWarnings = Number(session.vars.get('max_error_count')) || 64;
  RT.now = session.timestampOverride !== null ? new Date(session.timestampOverride * 1000) : new Date();
  RT.runToken++;
  RT.collationConnection = session.vars.get('collation_connection') || 'utf8mb4_general_ci';
  RT.divZero = session.sqlModeHas('ERROR_FOR_DIVISION_BY_ZERO') ? 'warn' : 'none';
  RT.divZeroIsError = false;
  RT.divPrecisionIncrement = Number(session.vars.get('div_precision_increment'));
  RT.groupConcatMaxLen = Number(session.vars.get('group_concat_max_len'));
  RT.noZeroDate = session.sqlModeHas('NO_ZERO_DATE');
  RT.noZeroInDate = session.sqlModeHas('NO_ZERO_IN_DATE');
  RT.strict = session.isStrict();
  RT.lcTimeNames = session.vars.get('lc_time_names') || 'en_US';
  const tz = session.vars.get('time_zone') || 'SYSTEM';
  if (tz === 'SYSTEM') RT.timeZoneOffsetMin = null;
  else {
    const m = /^([+-])(\d{2}):(\d{2})$/.exec(tz);
    RT.timeZoneOffsetMin = m ? (m[1] === '-' ? -1 : 1) * (+m[2] * 60 + +m[3]) : null;
  }
}

function makeCx(session, stmtSnaps) {
  const server = session.server;
  const cx = {
    session,
    server,
    ctes: null,
    planSubquery(q, scope) { return planQuery(q, this, scope); },
    // tekst wyrażenia w komunikatach błędów: kolumny z nazwą bazy i tabeli, jak w MariaDB ('`t1`.`uu`.`a` - 5')
    printExpr: (n) => printExpr(n, { col: (c) => (c._res ? [c._res.db, c._res.alias, c._res.name] : [c.db, c.table, c.name]).filter(Boolean).map(qi).join('.') }),
    columnDefaultValue(def) { return DML.columnDefault(def, this); },
    touch(table) {
      if (!table || table.kind !== 'BASE TABLE') return;
      if (!stmtSnaps.has(table)) stmtSnaps.set(table, table.rows.slice());
      if (session.inTx()) {
        if (!session.tx) session.beginTx();
        if (!session.tx.snaps.has(table)) session.tx.snaps.set(table, stmtSnaps.get(table));
        if (table.engine !== 'InnoDB') session.tx.nonTx = true;
      }
    },
    commitImplicit() { session.commit(); },
  };
  return cx;
}

const RESULTSET_TYPES = new Set(['select', 'union', 'values']);

// Czy instrukcja odwołuje się do tabel? MariaDB czyści listę ostrzeżeń (SHOW WARNINGS) na początku
// tylko takich instrukcji; inne czyszczą ją dopiero przy pierwszym nowym ostrzeżeniu lub błędzie.
const TABLE_STMTS = new Set(['insert', 'update', 'delete', 'truncate', 'create_table', 'alter_table', 'drop_table', 'drop_view', 'create_view', 'create_index', 'drop_index', 'rename_table', 'describe', 'explain', 'table_maint']);
const SHOW_WITHOUT_TABLES = new Set(['create_db', 'create_user', 'grants', 'warnings', 'errors', 'count_warnings', 'count_errors', 'privileges', 'processlist', 'empty']);
const DIAGNOSTIC_SHOW = new Set(['warnings', 'errors', 'count_warnings', 'count_errors']);
function hasTableRef(o, depth = 0) {
  if (!o || typeof o !== 'object' || depth > 300) return false;
  if (Array.isArray(o)) { for (const x of o) if (hasTableRef(x, depth + 1)) return true; return false; }
  if (o.type === 'table' && typeof o.name === 'string') return true;
  for (const k in o) { const v = o[k]; if (v && typeof v === 'object' && hasTableRef(v, depth + 1)) return true; }
  return false;
}
export function stmtUsesTables(ast) {
  if (!ast) return false;
  if (TABLE_STMTS.has(ast.type)) return true;
  if (ast.type === 'show') return !SHOW_WITHOUT_TABLES.has(ast.what);
  if (ast.type === 'grant' || ast.type === 'revoke') return !!(ast.level && ast.level.kind === 'table');
  return hasTableRef(ast);
}

export function executeOne(session, text, { internal = false, maxRows = null } = {}) {
  const server = session.server;
  const t0 = performance.now();
  server.questions++;
  session.currentQuery = text;
  session.lastActive = Date.now();
  setupRuntime(session);
  const stmtSnaps = new Map();
  let ast = null;
  const dbBefore = session.currentDb;
  server.schemaChanged = false;
  try {
    ast = parseStatement(text);
    if (ast.type === 'empty') throw err(1065);
    const cx = makeCx(session, stmtSnaps);
    const out = dispatch(ast, cx, { internal, maxRows });
    const res = finishOk(session, out, text, ast);
    res.timeMs = performance.now() - t0;
    res.dbChanged = session.currentDb !== dbBefore;
    res.schemaChanged = server.schemaChanged;
    session.currentQuery = null;
    return res;
  } catch (e) {
    // wycofanie zmian instrukcji (InnoDB)
    for (const [table, rows] of stmtSnaps) if (table.engine === 'InnoDB') restoreRows(table, rows);
    if (session.tx && stmtSnaps.size) {
      // tabele dotknięte po raz pierwszy przez nieudaną instrukcję – usuń z migawek transakcji
      for (const [table] of stmtSnaps) if (session.tx.snaps.get(table) === stmtSnaps.get(table)) session.tx.snaps.delete(table);
    }
    const r = errorResult(session, e, text, ast);
    r.timeMs = performance.now() - t0;
    r.dbChanged = session.currentDb !== dbBefore;
    r.schemaChanged = server.schemaChanged;
    session.currentQuery = null;
    return r;
  }
}

function errorResult(session, e, text, ast = null) {
  if (!(e instanceof SqlError)) {
    console.error(e);
    e = new SqlError(1105, 'HY000', 'Symulator: błąd wewnętrzny – ' + (e && e.message ? e.message : String(e)));
  }
  const warnings = RT.warnings.slice();
  // ostrzeżenia zgłaszane po błędzie (np. 1215 po 1005 przy kluczu obcym)
  const after = e.afterWarnings || [];
  session.diagnostics = [...warnings, { level: 'Error', code: e.code, message: e.message }, ...after];
  warnings.push(...after);
  session.rowCount = -1;
  return {
    kind: 'error', sql: text, stmtType: ast ? ast.type : null,
    error: { code: e.code, sqlstate: e.sqlstate, message: e.message, hint: hintFor(e, text), simulator: e.code === 9001 },
    warnings,
  };
}

function finishOk(session, out, text, ast) {
  const warnings = RT.warnings.slice();
  const keepDiag = ast.type === 'show' && DIAGNOSTIC_SHOW.has(ast.what);
  // lista ostrzeżeń: nowe ostrzeżenia zastępują stare; bez nowych – czyszczona tylko przez instrukcje używające tabel
  if (!keepDiag && (warnings.length || stmtUsesTables(ast))) session.diagnostics = warnings;
  const res = { sql: text, stmtType: ast.type, warnings, warningCount: warnings.length };
  if (out && out.columns) {
    res.kind = 'resultset';
    res.columns = out.columns.map(columnMeta);
    res.rows = out.rows.map((r) => r.map((v, i) => (out.raw ? (v === null || v === undefined ? null : String(v)) : formatValue(v, out.columns[i].t))));
    res.rowCount = out.rows.length;
    if (out.totalRows !== undefined) res.totalRows = out.totalRows;
    if (out.source) res.source = out.source;
    if (!keepDiag) session.rowCount = -1;
  } else {
    res.kind = 'ok';
    res.affectedRows = out && out.affectedRows !== undefined ? out.affectedRows : 0;
    res.insertId = out && out.insertId ? out.insertId : 0;
    res.info = out && out.info ? out.info : null;
    if (out && out.message) res.message = out.message;
    if (out && out.quit) res.quit = true;
    session.rowCount = ['insert', 'update', 'delete'].includes(ast.type) ? res.affectedRows : ['create_table', 'drop_table', 'alter_table', 'create_db', 'drop_db', 'truncate'].includes(ast.type) ? 0 : -1;
  }
  return res;
}

// ---------------------------------------------------------------- metadane i formatowanie kolumn wyniku
const NUMERIC_K = new Set(['int', 'dec', 'dbl', 'flt']);
function columnMeta(c) {
  const t = c.t || { k: 'str' };
  const def = c.def && c.def.type ? c.def : null;
  const m = {
    name: c.name, orgName: c.orgName || '', table: c.table || '', orgTable: c.orgTable || '', db: c.db || '',
    k: t.k, numeric: NUMERIC_K.has(t.k) || t.k === 'year',
    typeName: def ? def.type.base : t.k === 'int' ? 'bigint' : t.k === 'dec' ? 'decimal' : t.k === 'dbl' ? 'double' : t.k === 'flt' ? 'float' : t.k === 'date' ? 'date' : t.k === 'datetime' ? 'datetime' : t.k === 'time' ? 'time' : t.k === 'year' ? 'year' : 'varchar',
    binary: t.coll === 'binary',
  };
  if (def) {
    m.notNull = !def.nullable;
    m.autoIncrement = !!def.autoIncrement;
  }
  return m;
}

const DISPLAY_W = { tinyint: [4, 3], smallint: [6, 5], mediumint: [9, 8], int: [11, 10], bigint: [20, 20] };
export function formatValue(v, t) {
  if (v === null || v === undefined) return null;
  let s = toStr(v, t);
  if (s === null) return null;
  const col = t && t.col;
  if (col && col.type && col.type.zerofill && /^\d+(\.\d+)?$/.test(s)) {
    let w;
    if (DISPLAY_W[col.type.base]) w = col.type.len || DISPLAY_W[col.type.base][1];
    else if (col.type.base === 'decimal') w = col.type.prec + (col.type.scale ? 1 : 0);
    else w = 0;
    if (s.length < w) s = '0'.repeat(w - s.length) + s;
  }
  return s;
}

// ================================================================ rozdzielanie instrukcji
function dispatch(ast, cx, opts) {
  const s = cx.session;
  switch (ast.type) {
    case 'select': case 'union': case 'values': return runQuery(ast, cx, opts);
    case 'insert': s.counters.insert++; return DML.execInsert(ast, cx);
    case 'update': s.counters.update++; return DML.execUpdate(ast, cx);
    case 'delete': s.counters.delete++; return DML.execDelete(ast, cx);
    case 'truncate': return DML.execTruncate(ast, cx);
    case 'create_table': guardSystemDb(ast.table.db, cx); return DDL.execCreateTable(ast, cx);
    case 'alter_table': guardSystemDb(ast.table.db, cx); return DDL.execAlterTable(ast, cx);
    case 'drop_table': ast.tables.forEach((t) => guardSystemDb(t.db, cx)); return DDL.execDropTable(ast, cx);
    case 'drop_view': return DDL.execDropView(ast, cx);
    case 'create_view': guardSystemDb(ast.name.db, cx); return DDL.execCreateView(ast, cx);
    case 'create_index': guardSystemDb(ast.table.db, cx); return DDL.execCreateIndex(ast, cx);
    case 'drop_index': guardSystemDb(ast.table.db, cx); return DDL.execDropIndex(ast, cx);
    case 'rename_table': ast.pairs.forEach((p) => { guardSystemDb(p.from.db, cx); guardSystemDb(p.to.db, cx); }); return DDL.execRenameTable(ast, cx);
    case 'create_db': return DDL.execCreateDb(ast, cx);
    case 'drop_db': return DDL.execDropDb(ast, cx);
    case 'alter_db': return DDL.execAlterDb(ast, cx);
    case 'use': return execUse(ast, cx);
    case 'set': return execSet(ast, cx);
    case 'set_names': return execSetNames(ast, cx);
    case 'set_password': return ADMIN.execSetPassword(ast, cx);
    case 'create_user': return ADMIN.execCreateUser(ast, cx);
    case 'drop_user': return ADMIN.execDropUser(ast, cx);
    case 'rename_user': return ADMIN.execRenameUser(ast, cx);
    case 'alter_user': return ADMIN.execAlterUser(ast, cx);
    case 'grant': return ADMIN.execGrant(ast, cx);
    case 'revoke': return ADMIN.execRevoke(ast, cx);
    case 'show': return execShow(ast, cx);
    case 'describe': return execDescribe(ast, cx);
    case 'explain': return execExplain(ast, cx);
    case 'table_maint': return execTableMaint(ast, cx);
    case 'transaction': return execTransaction(ast, cx);
    case 'do': {
      const scope = new Scope({ sources: [], cx, clause: 'field list' });
      for (const e of ast.exprs) compileExpr(e, scope).f({ rows: [], sess: s });
      return { affectedRows: 0 };
    }
    case 'help': return { columns: [{ name: 'name', t: { k: 'str' } }, { name: 'is_it_category', t: { k: 'str' } }], rows: [], raw: true };
    case 'noop': {
      if (ast.info === 'flush') return { affectedRows: 0 };
      return { affectedRows: 0 };
    }
    default: throw notSupported(`instrukcja ${ast.type}`);
  }
}

function guardSystemDb(db, cx) {
  const d = lc(db || cx.session.currentDb || '');
  if (d === 'mysql') throw notSupported('zmiana struktury systemowej bazy mysql (w prawdziwym XAMPP można tak uszkodzić serwer – używaj CREATE USER / GRANT)');
  if (d === 'performance_schema') throw err(1044, cx.session.user, cx.session.host, 'performance_schema');
}

function runQuery(ast, cx, opts) {
  cx.session.counters.select++;
  const plan = planQuery(ast, cx, null);
  let rows = plan.run(null, { top: true });
  if (ast.into) {
    if (rows.length > 1) throw err(1172);
    if (rows.length === 0) { warn(1329, 'No data - zero rows fetched, selected, or processed'); return { affectedRows: 0 }; }
    ast.into.forEach((name, i) => cx.session.userVars.set(lc(name), { v: rows[0][i], t: stripType(plan.columns[i].t) }));
    return { affectedRows: 1, message: `Query OK, 1 row affected` };
  }
  const totalRows = rows.length;
  if (opts.maxRows && rows.length > opts.maxRows) rows = rows.slice(0, opts.maxRows);
  const res = { columns: plan.columns, rows, totalRows };
  // źródło (dla edycji w phpMyAdmin): pojedyncza tabela bez złączeń/grupowania
  if (ast.type === 'select' && ast.from && ast.from.length === 1 && ast.from[0].type === 'table' && !ast.groupBy && !ast.distinct && plan.sources && plan.sources.length === 1) {
    const src = plan.sources[0];
    if (src.kind === 'table') res.source = { db: src.db, table: src.tableName };
  }
  return res;
}
const stripType = (t) => { const r = { ...t }; delete r.col; return r; };

function execUse(ast, cx) {
  const s = cx.session;
  const d = cx.server.getDb(ast.db);
  if (!d) throw err(1049, ast.db);
  if (d.name !== 'information_schema' && !s.privs.hasAnyInDb(d.name)) throw err(1044, s.user, s.host, d.name);
  s.currentDb = d.name;
  return { affectedRows: 0, message: 'Database changed' };
}

function execTransaction(ast, cx) {
  const s = cx.session;
  if (ast.op === 'start') { s.commit(); s.beginTx(); return { affectedRows: 0 }; }
  if (ast.op === 'commit') { s.commit(); return { affectedRows: 0 }; }
  if (ast.op === 'rollback') {
    const nonTx = s.rollback();
    if (nonTx) warn(1196, "Some non-transactional changed tables couldn't be rolled back");
    return { affectedRows: 0 };
  }
  throw notSupported('transakcja ' + ast.op);
}

function execSetNames(ast, cx) {
  const s = cx.session;
  let cs = ast.charset === 'default' ? 'utf8mb4' : ast.charset;
  if (cs === 'utf8mb3') cs = 'utf8';
  if (!CHARSET_DEFAULT_COLLATION[cs]) throw err(1115, ast.charset);
  let coll = ast.collation ? normalizeCollation(ast.collation) : CHARSET_DEFAULT_COLLATION[cs];
  if (ast.collation) {
    if (!isKnownCollation(coll)) throw err(1273, ast.collation);
    if (charsetOfCollation(coll) !== cs) throw err(1253, ast.collation, cs);
  }
  s.vars.set('character_set_client', cs);
  s.vars.set('character_set_connection', cs);
  s.vars.set('character_set_results', cs);
  s.vars.set('collation_connection', coll);
  return { affectedRows: 0 };
}

function evalConst(expr, cx) {
  const scope = new Scope({ sources: [], cx, clause: 'field list' });
  const c = compileExpr(expr, scope);
  return { v: c.f({ rows: [], sess: cx.session }), t: c.t };
}

function execSet(ast, cx) {
  const s = cx.session;
  const server = cx.server;
  // najpierw obliczamy wszystkie wartości, potem przypisujemy
  for (const a of ast.assignments) {
    if (a.kind === 'user') {
      if (a.expr.type === 'keyword') throw err(1054, a.expr.value, 'field list');
      const { v, t } = evalConst(a.expr, cx);
      s.userVars.set(lc(a.name), { v, t: stripType(t) });
      continue;
    }
    const name = lc(a.name);
    const d = sysVarDef(name);
    if (!d) throw err(1193, a.name);
    if (d.ro) throw err(1238, name, 'read only');
    if (a.scope === 'global' && d.s === 'session') throw err(1228, name);
    if (a.scope !== 'global' && d.s === 'global') throw err(1229, name);
    if (a.scope === 'global' && !s.privs.hasGlobal('SUPER')) throw err(1227, 'SUPER');
    let value;
    let isKeyword = false;
    if (a.expr.type === 'keyword') {
      const kw = a.expr.value.toUpperCase();
      if (kw === 'DEFAULT') {
        value = a.scope === 'global' ? d.d : server.getGlobalVar(name);
        if (name === 'timestamp') value = null;
        applySysVar(s, server, name, d, value, a.scope);
        continue;
      }
      value = a.expr.value;
      isKeyword = true;
    } else {
      const r = evalConst(a.expr, cx);
      value = r.v;
      if (value instanceof Dec) value = r.t.scale ? Number(value.toString()) : value.toString();
      if (r.t.k === 'dbl' || r.t.k === 'flt') { if (d.k === 'int' || d.k === 'bool') { if (!Number.isInteger(value)) throw err(1232, name); } }
    }
    const coerced = coerceSysVar(name, d, value, { isKeyword: isKeyword && d.k === 'int', getCollationInfo: (c) => isKnownCollation(c) });
    applySysVar(s, server, name, d, coerced, a.scope);
  }
  return { affectedRows: 0 };
}

function applySysVar(s, server, name, d, value, scope) {
  if (scope === 'global') {
    server.globalVars.set(name, value);
    if (name === 'storage_engine') server.globalVars.set('default_storage_engine', value);
    if (name === 'default_storage_engine') server.globalVars.set('storage_engine', value);
    return;
  }
  switch (name) {
    case 'timestamp': s.timestampOverride = value; return;
    case 'last_insert_id': case 'identity': s.lastInsertId = Number(value); return;
    case 'autocommit': {
      const was = s.autocommit;
      s.vars.set('autocommit', value);
      if (!was && value) s.commit();
      return;
    }
    case 'sql_mode': {
      s.vars.set('sql_mode', value);
      const bad = unsupportedModes(value);
      if (bad.length) note(9002, `Symulator: tryb ${bad.join(', ')} nie jest emulowany – zapytania będą działać jak bez niego`);
      return;
    }
    case 'storage_engine': case 'default_storage_engine': s.vars.set('storage_engine', value); s.vars.set('default_storage_engine', value); return;
    case 'character_set_connection': s.vars.set(name, value); s.vars.set('collation_connection', CHARSET_DEFAULT_COLLATION[value] || 'utf8mb4_general_ci'); return;
    case 'collation_connection': s.vars.set(name, value); s.vars.set('character_set_connection', charsetOfCollation(value)); return;
    case 'collation_database': case 'character_set_database': return;
    default: s.vars.set(name, value);
  }
}

// ================================================================ skrypt instalacyjny bazy phpmyadmin (XAMPP)
const PHPMYADMIN_SQL = `
CREATE DATABASE phpmyadmin DEFAULT CHARACTER SET utf8 COLLATE utf8_bin;
USE phpmyadmin;
CREATE TABLE pma__bookmark (id int(10) unsigned NOT NULL AUTO_INCREMENT, dbase varchar(255) NOT NULL DEFAULT '', user varchar(255) NOT NULL DEFAULT '', label varchar(255) CHARACTER SET utf8 COLLATE utf8_general_ci NOT NULL DEFAULT '', query text NOT NULL, PRIMARY KEY (id)) COMMENT='Bookmarks';
CREATE TABLE pma__central_columns (db_name varchar(64) NOT NULL, col_name varchar(64) NOT NULL, col_type varchar(64) NOT NULL, col_length text, col_collation varchar(64) NOT NULL, col_isNull tinyint(1) NOT NULL, col_extra varchar(255) DEFAULT '', col_default text, PRIMARY KEY (db_name,col_name)) COMMENT='Central list of columns';
CREATE TABLE pma__column_info (id int(5) unsigned NOT NULL AUTO_INCREMENT, db_name varchar(64) NOT NULL DEFAULT '', table_name varchar(64) NOT NULL DEFAULT '', column_name varchar(64) NOT NULL DEFAULT '', comment varchar(255) CHARACTER SET utf8 COLLATE utf8_general_ci NOT NULL DEFAULT '', mimetype varchar(255) CHARACTER SET utf8 COLLATE utf8_general_ci NOT NULL DEFAULT '', transformation varchar(255) NOT NULL DEFAULT '', transformation_options varchar(255) NOT NULL DEFAULT '', input_transformation varchar(255) NOT NULL DEFAULT '', input_transformation_options varchar(255) NOT NULL DEFAULT '', PRIMARY KEY (id), UNIQUE KEY db_name (db_name,table_name,column_name)) COMMENT='Column information for phpMyAdmin';
CREATE TABLE pma__designer_settings (username varchar(64) NOT NULL, settings_data text NOT NULL, PRIMARY KEY (username)) COMMENT='Settings related to Designer';
CREATE TABLE pma__export_templates (id int(5) unsigned NOT NULL AUTO_INCREMENT, username varchar(64) NOT NULL, export_type varchar(10) NOT NULL, template_name varchar(64) NOT NULL, template_data text NOT NULL, PRIMARY KEY (id), UNIQUE KEY u_user_type_template (username,export_type,template_name)) COMMENT='Saved export templates';
CREATE TABLE pma__favorite (username varchar(64) NOT NULL, tables text NOT NULL, PRIMARY KEY (username)) COMMENT='Favorite tables';
CREATE TABLE pma__history (id bigint(20) unsigned NOT NULL AUTO_INCREMENT, username varchar(64) NOT NULL DEFAULT '', db varchar(64) NOT NULL DEFAULT '', \`table\` varchar(64) NOT NULL DEFAULT '', timevalue timestamp NOT NULL DEFAULT current_timestamp(), sqlquery text NOT NULL, PRIMARY KEY (id), KEY username (username,db,\`table\`,timevalue)) COMMENT='SQL history for phpMyAdmin';
CREATE TABLE pma__navigationhiding (username varchar(64) NOT NULL, item_name varchar(64) NOT NULL, item_type varchar(64) NOT NULL, db_name varchar(64) NOT NULL, table_name varchar(64) NOT NULL, PRIMARY KEY (username,item_name,item_type,db_name,table_name)) COMMENT='Hidden items of navigation tree';
CREATE TABLE pma__pdf_pages (db_name varchar(64) NOT NULL DEFAULT '', page_nr int(10) unsigned NOT NULL AUTO_INCREMENT, page_descr varchar(50) CHARACTER SET utf8 COLLATE utf8_general_ci NOT NULL DEFAULT '', PRIMARY KEY (page_nr), KEY db_name (db_name)) COMMENT='PDF relation pages for phpMyAdmin';
CREATE TABLE pma__recent (username varchar(64) NOT NULL, tables text NOT NULL, PRIMARY KEY (username)) COMMENT='Recently accessed tables';
CREATE TABLE pma__relation (master_db varchar(64) NOT NULL DEFAULT '', master_table varchar(64) NOT NULL DEFAULT '', master_field varchar(64) NOT NULL DEFAULT '', foreign_db varchar(64) NOT NULL DEFAULT '', foreign_table varchar(64) NOT NULL DEFAULT '', foreign_field varchar(64) NOT NULL DEFAULT '', PRIMARY KEY (master_db,master_table,master_field), KEY foreign_field (foreign_db,foreign_table)) COMMENT='Relation table';
CREATE TABLE pma__savedsearches (id int(5) unsigned NOT NULL AUTO_INCREMENT, username varchar(64) NOT NULL DEFAULT '', db_name varchar(64) NOT NULL DEFAULT '', search_name varchar(64) NOT NULL DEFAULT '', search_data text NOT NULL, PRIMARY KEY (id), UNIQUE KEY u_savedsearches_username_dbname (username,db_name,search_name)) COMMENT='Saved searches';
CREATE TABLE pma__table_coords (db_name varchar(64) NOT NULL DEFAULT '', table_name varchar(64) NOT NULL DEFAULT '', pdf_page_number int(11) NOT NULL DEFAULT 0, x float unsigned NOT NULL DEFAULT 0, y float unsigned NOT NULL DEFAULT 0, PRIMARY KEY (db_name,table_name,pdf_page_number)) COMMENT='Table coordinates for phpMyAdmin PDF output';
CREATE TABLE pma__table_info (db_name varchar(64) NOT NULL DEFAULT '', table_name varchar(64) NOT NULL DEFAULT '', display_field varchar(64) NOT NULL DEFAULT '', PRIMARY KEY (db_name,table_name)) COMMENT='Table information for phpMyAdmin';
CREATE TABLE pma__table_uiprefs (username varchar(64) NOT NULL, db_name varchar(64) NOT NULL, table_name varchar(64) NOT NULL, prefs text NOT NULL, last_update timestamp NOT NULL DEFAULT current_timestamp() ON UPDATE current_timestamp(), PRIMARY KEY (username,db_name,table_name)) COMMENT='Tables'' UI preferences';
CREATE TABLE pma__tracking (db_name varchar(64) NOT NULL, table_name varchar(64) NOT NULL, version int(10) unsigned NOT NULL, date_created datetime NOT NULL, date_updated datetime NOT NULL, schema_snapshot text NOT NULL, schema_sql text DEFAULT NULL, data_sql longtext DEFAULT NULL, tracking set('UPDATE','REPLACE','INSERT','DELETE','TRUNCATE','CREATE DATABASE','ALTER DATABASE','DROP DATABASE','CREATE TABLE','ALTER TABLE','RENAME TABLE','DROP TABLE','CREATE INDEX','DROP INDEX','CREATE VIEW','ALTER VIEW','DROP VIEW') DEFAULT NULL, tracking_active int(1) unsigned NOT NULL DEFAULT 1, PRIMARY KEY (db_name,table_name,version)) COMMENT='Database changes tracking for phpMyAdmin';
CREATE TABLE pma__userconfig (username varchar(64) NOT NULL, timevalue timestamp NOT NULL DEFAULT current_timestamp() ON UPDATE current_timestamp(), config_data text NOT NULL, PRIMARY KEY (username)) COMMENT='User preferences storage for phpMyAdmin';
CREATE TABLE pma__usergroups (usergroup varchar(64) NOT NULL, tab varchar(64) NOT NULL, allowed enum('Y','N') NOT NULL DEFAULT 'N', PRIMARY KEY (usergroup,tab,allowed)) COMMENT='User groups with configured menu items';
CREATE TABLE pma__users (username varchar(64) NOT NULL, usergroup varchar(64) NOT NULL, PRIMARY KEY (username,usergroup)) COMMENT='Users and their assignments to user groups within phpMyAdmin';
USE mysql;
`;

export { XAMPP_SQL_MODE, viewDefinition, viewColumnsInfo, normalizeSqlMode };
