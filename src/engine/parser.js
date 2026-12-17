// Parser SQL (dialekt MySQL/MariaDB 10.4) – rekurencyjny zstępujący, tworzy AST.
import { tokenize, syntaxError } from './lexer.js';
import { notSupported } from './errors.js';

export const RESERVED = new Set(`ACCESSIBLE ADD ALL ALTER ANALYZE AND AS ASC ASENSITIVE BEFORE BETWEEN BIGINT BINARY BLOB BOTH BY
CALL CASCADE CASE CHANGE CHAR CHARACTER CHECK COLLATE COLUMN CONDITION CONSTRAINT CONTINUE CONVERT CREATE CROSS CURRENT_DATE
CURRENT_ROLE CURRENT_TIME CURRENT_TIMESTAMP CURRENT_USER CURSOR DATABASE DATABASES DAY_HOUR DAY_MICROSECOND DAY_MINUTE DAY_SECOND
DEC DECIMAL DECLARE DEFAULT DELAYED DELETE DELETE_DOMAIN_ID DESC DESCRIBE DETERMINISTIC DISTINCT DISTINCTROW DIV DO_DOMAIN_IDS
DOUBLE DROP DUAL EACH ELSE ELSEIF ENCLOSED ESCAPED EXCEPT EXISTS EXIT EXPLAIN FALSE FETCH FLOAT FLOAT4 FLOAT8 FOR FORCE FOREIGN
FROM FULLTEXT GENERAL GRANT GROUP HAVING HIGH_PRIORITY HOUR_MICROSECOND HOUR_MINUTE HOUR_SECOND IF IGNORE IGNORE_DOMAIN_IDS
IGNORE_SERVER_IDS IN INDEX INFILE INNER INOUT INSENSITIVE INSERT INT INT1 INT2 INT3 INT4 INT8 INTEGER INTERSECT INTERVAL INTO IS
ITERATE JOIN KEY KEYS KILL LEADING LEAVE LEFT LIKE LIMIT LINEAR LINES LOAD LOCALTIME LOCALTIMESTAMP LOCK LONG LONGBLOB LONGTEXT
LOOP LOW_PRIORITY MASTER_HEARTBEAT_PERIOD MASTER_SSL_VERIFY_SERVER_CERT MATCH MAXVALUE MEDIUMBLOB MEDIUMINT MEDIUMTEXT MIDDLEINT
MINUTE_MICROSECOND MINUTE_SECOND MOD MODIFIES NATURAL NOT NO_WRITE_TO_BINLOG NULL NUMERIC ON OPTIMIZE OPTION OPTIONALLY OR ORDER
OUT OUTER OUTFILE OVER PAGE_CHECKSUM PARSE_VCOL_EXPR PARTITION POSITION PRECISION PRIMARY PROCEDURE PURGE RANGE READ READS
READ_WRITE REAL RECURSIVE REF_SYSTEM_ID REFERENCES REGEXP RELEASE RENAME REPEAT REPLACE REQUIRE RESIGNAL RESTRICT RETURN RETURNING
REVOKE RIGHT RLIKE ROWS SCHEMA SCHEMAS SECOND_MICROSECOND SELECT SENSITIVE SEPARATOR SET SHOW SIGNAL SLOW SMALLINT SPATIAL
SPECIFIC SQL SQLEXCEPTION SQLSTATE SQLWARNING SQL_BIG_RESULT SQL_CALC_FOUND_ROWS SQL_SMALL_RESULT SSL STARTING STATS_AUTO_RECALC
STATS_PERSISTENT STATS_SAMPLE_PAGES STRAIGHT_JOIN TABLE TERMINATED THEN TINYBLOB TINYINT TINYTEXT TO TRAILING TRIGGER TRUE UNDO
UNION UNIQUE UNLOCK UNSIGNED UPDATE USAGE USE USING UTC_DATE UTC_TIME UTC_TIMESTAMP VALUES VARBINARY VARCHAR VARCHARACTER VARYING
WHEN WHERE WHILE WINDOW WITH WRITE XOR YEAR_MONTH ZEROFILL`.split(/\s+/));

// Funkcje, po których nazwie nie może być spacji przed nawiasem (IGNORE_SPACE)
export const IGNORE_SPACE_FUNCS = new Set(['ADDDATE', 'BIT_AND', 'BIT_OR', 'BIT_XOR', 'CAST', 'COUNT', 'CURDATE', 'CURTIME',
  'DATE_ADD', 'DATE_SUB', 'EXTRACT', 'GROUP_CONCAT', 'MAX', 'MID', 'MIN', 'NOW', 'POSITION', 'SESSION_USER', 'STD', 'STDDEV',
  'STDDEV_POP', 'STDDEV_SAMP', 'SUBDATE', 'SUBSTR', 'SUBSTRING', 'SUM', 'SYSDATE', 'SYSTEM_USER', 'TRIM', 'VARIANCE', 'VAR_POP',
  'VAR_SAMP']);

// słowa zastrzeżone, które mogą być nazwami funkcji
const RESERVED_FUNCS = new Set(['IF', 'INSERT', 'REPLACE', 'LEFT', 'RIGHT', 'MOD', 'CHAR', 'DATABASE', 'SCHEMA', 'VALUES', 'DEFAULT',
  'REPEAT', 'CONVERT', 'POSITION', 'CURRENT_USER', 'CURRENT_DATE', 'CURRENT_TIME', 'CURRENT_TIMESTAMP', 'LOCALTIME',
  'LOCALTIMESTAMP', 'UTC_DATE', 'UTC_TIME', 'UTC_TIMESTAMP', 'INTERVAL', 'CHARACTER', 'MATCH', 'CURRENT_ROLE']);

export const AGG_FUNCS = new Set(['COUNT', 'SUM', 'AVG', 'MIN', 'MAX', 'GROUP_CONCAT', 'STD', 'STDDEV', 'STDDEV_POP',
  'STDDEV_SAMP', 'VARIANCE', 'VAR_POP', 'VAR_SAMP', 'BIT_AND', 'BIT_OR', 'BIT_XOR']);

export const INTERVAL_UNITS = new Set(['MICROSECOND', 'SECOND', 'MINUTE', 'HOUR', 'DAY', 'WEEK', 'MONTH', 'QUARTER', 'YEAR',
  'SECOND_MICROSECOND', 'MINUTE_MICROSECOND', 'MINUTE_SECOND', 'HOUR_MICROSECOND', 'HOUR_SECOND', 'HOUR_MINUTE',
  'DAY_MICROSECOND', 'DAY_SECOND', 'DAY_MINUTE', 'DAY_HOUR', 'YEAR_MONTH']);

const CMP_OPS = new Set(['=', '<=>', '<>', '!=', '<', '<=', '>', '>=']);

export const PRIVILEGES = ['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'CREATE', 'DROP', 'RELOAD', 'SHUTDOWN', 'PROCESS', 'FILE',
  'GRANT OPTION', 'REFERENCES', 'INDEX', 'ALTER', 'SHOW DATABASES', 'SUPER', 'CREATE TEMPORARY TABLES', 'LOCK TABLES', 'EXECUTE',
  'REPLICATION SLAVE', 'REPLICATION CLIENT', 'CREATE VIEW', 'SHOW VIEW', 'CREATE ROUTINE', 'ALTER ROUTINE', 'CREATE USER', 'EVENT',
  'TRIGGER', 'CREATE TABLESPACE', 'DELETE HISTORY'];

export function parseStatement(src) {
  const p = new Parser(src);
  return p.parseTop();
}

export function parseExpression(src) {
  const p = new Parser(src);
  const e = p.expr();
  if (p.peek().t !== 'eof') p.fail();
  return e;
}

export class Parser {
  constructor(src) {
    this.src = src;
    this.toks = tokenize(src);
    this.i = 0;
  }

  // ---------------------------------------------------------------- pomocnicze
  peek(o = 0) { return this.toks[Math.min(this.i + o, this.toks.length - 1)]; }
  next() { const t = this.toks[this.i]; if (this.i < this.toks.length - 1) this.i++; return t; }
  fail(tok = this.peek()) { throw syntaxError(this.src, tok); }
  isKw(tok, ...w) { return tok.t === 'id' && w.includes(tok.u); }
  atKw(...w) { return this.isKw(this.peek(), ...w); }
  acceptKw(...w) { if (this.atKw(...w)) { return this.next(); } return null; }
  expectKw(...w) { const t = this.acceptKw(...w); if (!t) this.fail(); return t; }
  atOp(op) { const t = this.peek(); return t.t === 'op' && t.v === op; }
  acceptOp(op) { if (this.atOp(op)) return this.next(); return null; }
  expectOp(op) { const t = this.acceptOp(op); if (!t) this.fail(); return t; }
  // sekwencja słów kluczowych
  atSeq(...w) { for (let k = 0; k < w.length; k++) if (!this.isKw(this.peek(k), w[k])) return false; return true; }
  acceptSeq(...w) { if (this.atSeq(...w)) { for (let k = 0; k < w.length; k++) this.next(); return true; } return false; }
  lastEnd() { return this.toks[Math.max(0, this.i - 1)].end; }
  text(a, b) { return this.src.slice(a, b); }

  isIdentTok(t) { return t.t === 'qid' || (t.t === 'id' && !RESERVED.has(t.u)); }
  ident() {
    const t = this.peek();
    if (t.t === 'qid') { this.next(); return t.v; }
    if (t.t === 'id' && !RESERVED.has(t.u)) { this.next(); return t.v; }
    this.fail();
  }
  // identyfikator po kropce – może być słowem zastrzeżonym
  identAfterDot() {
    const t = this.peek();
    if (t.t === 'qid' || t.t === 'id') { this.next(); return t.v; }
    this.fail();
  }
  identOrString() {
    const t = this.peek();
    if (t.t === 'str') { this.next(); return t.v; }
    return this.ident();
  }
  stringLit() {
    const t = this.peek();
    if (t.t !== 'str') this.fail();
    this.next();
    return t.v;
  }
  numberLit() {
    const t = this.peek();
    if (t.t !== 'num') this.fail();
    this.next();
    return t.v;
  }
  intLit() {
    const t = this.peek();
    if (t.t !== 'num' || t.kind !== 'int') this.fail();
    this.next();
    return parseInt(t.v, 10);
  }
  tableName() {
    const first = this.ident();
    if (this.atOp('.')) {
      this.next();
      const second = this.identAfterDot();
      return { db: first, name: second };
    }
    return { db: null, name: first };
  }

  // ---------------------------------------------------------------- top-level
  parseTop() {
    if (this.peek().t === 'eof') return { type: 'empty' };
    const st = this.statement();
    if (this.peek().t !== 'eof') this.fail();
    st.text = this.src;
    return st;
  }

  statement() {
    const t = this.peek();
    if (t.t === 'op' && t.v === '(') {
      if (this.isSelectAhead(0)) return this.selectStatement();
      this.fail();
    }
    if (t.t !== 'id') this.fail();
    switch (t.u) {
      case 'SELECT': return this.selectStatement();
      case 'WITH': return this.withStatement();
      case 'VALUES': return this.selectStatement();
      case 'INSERT': case 'REPLACE': return this.insertStatement();
      case 'UPDATE': return this.updateStatement();
      case 'DELETE': return this.deleteStatement();
      case 'TRUNCATE': this.next(); this.acceptKw('TABLE'); return { type: 'truncate', table: this.tableName() };
      case 'CREATE': return this.createStatement();
      case 'DROP': return this.dropStatement();
      case 'ALTER': return this.alterStatement();
      case 'RENAME': return this.renameStatement();
      case 'USE': this.next(); return { type: 'use', db: this.ident() };
      case 'SHOW': return this.showStatement();
      case 'DESCRIBE': case 'DESC': case 'EXPLAIN': return this.describeStatement();
      case 'SET': return this.setStatement();
      case 'START': this.next(); this.expectKw('TRANSACTION'); this.skipTxOptions(); return { type: 'transaction', op: 'start' };
      case 'BEGIN': this.next(); this.acceptKw('WORK'); return { type: 'transaction', op: 'start' };
      case 'COMMIT': this.next(); this.acceptKw('WORK'); this.skipChain(); return { type: 'transaction', op: 'commit' };
      case 'ROLLBACK': {
        this.next(); this.acceptKw('WORK');
        if (this.acceptKw('TO')) { this.acceptKw('SAVEPOINT'); this.ident(); return { type: 'noop', info: 'savepoint' }; }
        this.skipChain();
        return { type: 'transaction', op: 'rollback' };
      }
      case 'SAVEPOINT': this.next(); this.ident(); return { type: 'noop' };
      case 'RELEASE': this.next(); this.expectKw('SAVEPOINT'); this.ident(); return { type: 'noop' };
      case 'LOCK': {
        this.next(); this.expectKw('TABLES', 'TABLE');
        do { this.tableName(); if (this.acceptKw('AS')) this.ident(); else if (this.isIdentTok(this.peek()) && !this.atKw('READ', 'WRITE', 'LOW_PRIORITY')) this.ident(); this.acceptKw('LOCAL'); if (!this.acceptKw('READ', 'WRITE')) { this.acceptKw('LOW_PRIORITY'); this.expectKw('WRITE'); } } while (this.acceptOp(','));
        return { type: 'noop', info: 'lock' };
      }
      case 'UNLOCK': this.next(); this.expectKw('TABLES', 'TABLE'); return { type: 'noop', info: 'unlock' };
      case 'GRANT': return this.grantStatement();
      case 'REVOKE': return this.revokeStatement();
      case 'FLUSH': { this.next(); while (this.peek().t !== 'eof') this.next(); return { type: 'noop', info: 'flush' }; }
      case 'ANALYZE': case 'OPTIMIZE': case 'CHECK': case 'REPAIR': case 'CHECKSUM': {
        const op = this.next().u;
        this.acceptKw('NO_WRITE_TO_BINLOG', 'LOCAL');
        this.expectKw('TABLE', 'TABLES');
        const tables = [this.tableName()];
        while (this.acceptOp(',')) tables.push(this.tableName());
        while (this.peek().t !== 'eof') this.next();
        return { type: 'table_maint', op: op.toLowerCase(), tables };
      }
      case 'DO': { this.next(); const exprs = [this.expr()]; while (this.acceptOp(',')) exprs.push(this.expr()); return { type: 'do', exprs }; }
      case 'HELP': { this.next(); return { type: 'help', topic: this.peek().t === 'str' ? this.next().v : '' }; }
      case 'CALL': throw notSupported('CALL (procedury składowane)');
      case 'KILL': this.next(); while (this.peek().t !== 'eof') this.next(); return { type: 'noop', info: 'kill' };
      case 'XA': case 'HANDLER': case 'LOAD': case 'PREPARE': case 'EXECUTE': case 'DEALLOCATE': case 'INSTALL': case 'UNINSTALL':
      case 'BINLOG': case 'CACHE': case 'PURGE': case 'RESET': case 'CHANGE': case 'SIGNAL': case 'RESIGNAL': case 'GET':
        throw notSupported(`polecenie ${t.u}`);
      default: this.fail();
    }
  }

  skipTxOptions() {
    while (this.atKw('WITH', 'READ')) {
      if (this.acceptKw('WITH')) { this.expectKw('CONSISTENT'); this.expectKw('SNAPSHOT'); }
      else { this.next(); this.expectKw('ONLY', 'WRITE'); }
      this.acceptOp(',');
    }
  }
  skipChain() {
    if (this.acceptKw('AND')) { this.acceptKw('NO'); this.expectKw('CHAIN'); }
    if (this.atKw('NO') || this.atKw('RELEASE')) { this.acceptKw('NO'); this.expectKw('RELEASE'); }
  }

  isSelectAhead(o) {
    let k = o;
    while (this.peek(k).t === 'op' && this.peek(k).v === '(') k++;
    return this.isKw(this.peek(k), 'SELECT', 'WITH', 'VALUES') && k > o;
  }

  // ---------------------------------------------------------------- SELECT
  withStatement() {
    const start = this.peek().pos;
    this.expectKw('WITH');
    const recursive = !!this.acceptKw('RECURSIVE');
    const ctes = [];
    do {
      const name = this.ident();
      let columns = null;
      if (this.acceptOp('(')) { columns = [this.ident()]; while (this.acceptOp(',')) columns.push(this.ident()); this.expectOp(')'); }
      this.expectKw('AS');
      this.expectOp('(');
      const q = this.queryExpression();
      this.expectOp(')');
      ctes.push({ name, columns, query: q });
    } while (this.acceptOp(','));
    if (recursive) throw notSupported('WITH RECURSIVE');
    const body = this.atKw('INSERT', 'REPLACE', 'UPDATE', 'DELETE') ? this.statement() : this.queryExpression();
    body.with = ctes;
    body.start = start;
    return body;
  }

  selectStatement() {
    return this.queryExpression();
  }

  // query_expression: query_term (UNION [ALL|DISTINCT] query_term)* [ORDER BY] [LIMIT]
  queryExpression() {
    const start = this.peek().pos;
    const first = this.queryTerm();
    if (!this.atKw('UNION', 'EXCEPT', 'INTERSECT')) {
      return first;
    }
    const selects = [first];
    const ops = [];
    while (this.atKw('UNION', 'EXCEPT', 'INTERSECT')) {
      const op = this.next().u;
      if (op !== 'UNION') throw notSupported(op);
      let all = false;
      if (this.acceptKw('ALL')) all = true; else this.acceptKw('DISTINCT');
      ops.push(all ? 'ALL' : 'DISTINCT');
      const term = this.queryTerm(true);
      selects.push(term);
    }
    const u = { type: 'union', selects, ops, start };
    // ORDER BY / LIMIT ostatniego nienawiasowanego SELECT-a dotyczą całej unii
    const last = selects[selects.length - 1];
    if (!last.parens && (last.orderBy || last.limit)) {
      u.orderBy = last.orderBy; u.limit = last.limit;
      last.orderBy = null; last.limit = null;
    }
    if (this.atKw('ORDER')) u.orderBy = this.orderByClause();
    if (this.atKw('LIMIT')) u.limit = this.limitClause();
    u.end = this.lastEnd();
    return u;
  }

  queryTerm() {
    if (this.atOp('(')) {
      const lp = this.next();
      const q = this.queryExpression();
      this.expectOp(')');
      q.parens = true;
      // (SELECT ...) ORDER BY ... LIMIT ...
      if (this.atKw('ORDER') && !q.orderBy) q.orderBy = this.orderByClause();
      if (this.atKw('LIMIT') && !q.limit) q.limit = this.limitClause();
      void lp;
      return q;
    }
    if (this.atKw('VALUES')) return this.valuesQuery();
    return this.simpleSelect();
  }

  valuesQuery() {
    const start = this.next().pos; // VALUES
    const rows = [];
    do {
      this.acceptKw('ROW');
      this.expectOp('(');
      const r = [this.expr()];
      while (this.acceptOp(',')) r.push(this.expr());
      this.expectOp(')');
      rows.push(r);
    } while (this.acceptOp(','));
    return { type: 'values', rows, start, end: this.lastEnd() };
  }

  simpleSelect() {
    const start = this.peek().pos;
    this.expectKw('SELECT');
    const sel = { type: 'select', distinct: false, items: [], from: null, where: null, groupBy: null, rollup: false, having: null, orderBy: null, limit: null, start };
    // modyfikatory
    for (;;) {
      if (this.acceptKw('ALL')) continue;
      if (this.acceptKw('DISTINCT', 'DISTINCTROW')) { sel.distinct = true; continue; }
      if (this.acceptKw('HIGH_PRIORITY', 'STRAIGHT_JOIN', 'SQL_SMALL_RESULT', 'SQL_BIG_RESULT', 'SQL_BUFFER_RESULT', 'SQL_CACHE', 'SQL_NO_CACHE')) continue;
      if (this.acceptKw('SQL_CALC_FOUND_ROWS')) { sel.calcFoundRows = true; continue; }
      break;
    }
    sel.items.push(this.selectItem());
    while (this.acceptOp(',')) sel.items.push(this.selectItem());
    if (this.atKw('INTO')) this.intoClause(sel);
    if (this.acceptKw('FROM')) {
      if (this.atKw('DUAL')) { this.next(); sel.from = null; sel.dual = true; }
      else sel.from = this.tableReferences();
    }
    if (this.acceptKw('WHERE')) sel.where = this.expr();
    if (this.atSeq('GROUP', 'BY')) {
      this.next(); this.next();
      sel.groupBy = [];
      do {
        const e = this.expr();
        let desc = false;
        if (this.acceptKw('ASC')) desc = false; else if (this.acceptKw('DESC')) desc = true;
        sel.groupBy.push({ expr: e, desc });
      } while (this.acceptOp(','));
      if (this.atSeq('WITH', 'ROLLUP')) { this.next(); this.next(); sel.rollup = true; }
    }
    if (this.acceptKw('HAVING')) sel.having = this.expr();
    if (this.atKw('WINDOW')) throw notSupported('WINDOW');
    if (this.atKw('ORDER')) sel.orderBy = this.orderByClause();
    if (this.atKw('LIMIT')) sel.limit = this.limitClause();
    if (this.atKw('INTO')) this.intoClause(sel);
    if (this.atKw('PROCEDURE')) throw notSupported('SELECT ... PROCEDURE');
    if (this.atSeq('FOR', 'UPDATE')) { this.next(); this.next(); }
    else if (this.atSeq('LOCK', 'IN', 'SHARE', 'MODE')) { for (let k = 0; k < 4; k++) this.next(); }
    sel.end = this.lastEnd();
    return sel;
  }

  intoClause(sel) {
    this.expectKw('INTO');
    if (this.atKw('OUTFILE', 'DUMPFILE')) throw notSupported('SELECT ... INTO OUTFILE');
    const vars = [];
    do {
      const t = this.peek();
      if (t.t !== 'var') this.fail();
      this.next();
      vars.push(t.v);
    } while (this.acceptOp(','));
    sel.into = vars;
  }

  selectItem() {
    const t = this.peek();
    const start = t.pos;
    if (t.t === 'op' && t.v === '*') {
      this.next();
      return { star: true, table: null, db: null, start, end: t.end };
    }
    // tbl.* lub db.tbl.*
    if (this.isIdentTok(t) && this.isOpTok(this.peek(1), '.')) {
      if (this.isOpTok(this.peek(2), '*')) {
        const table = this.ident(); this.next(); this.next();
        return { star: true, table, db: null, start, end: this.lastEnd() };
      }
      if ((this.peek(2).t === 'id' || this.peek(2).t === 'qid') && this.isOpTok(this.peek(3), '.') && this.isOpTok(this.peek(4), '*')) {
        const db = this.ident(); this.next(); const table = this.identAfterDot(); this.next(); this.next();
        return { star: true, table, db, start, end: this.lastEnd() };
      }
    }
    const e = this.expr();
    const end = this.lastEnd();
    let alias = null;
    if (this.acceptKw('AS')) alias = this.identOrString();
    else {
      const a = this.peek();
      if (a.t === 'str' || a.t === 'qid' || (a.t === 'id' && !RESERVED.has(a.u))) { this.next(); alias = a.v; }
    }
    return { expr: e, alias, start, end, text: this.text(start, end) };
  }

  isOpTok(t, v) { return t.t === 'op' && t.v === v; }

  orderByClause() {
    this.expectKw('ORDER'); this.expectKw('BY');
    const list = [];
    do {
      const e = this.expr();
      let desc = false;
      if (this.acceptKw('ASC')) desc = false; else if (this.acceptKw('DESC')) desc = true;
      list.push({ expr: e, desc });
    } while (this.acceptOp(','));
    return list;
  }

  limitClause() {
    this.expectKw('LIMIT');
    const a = this.limitValue();
    if (this.acceptOp(',')) {
      const b = this.limitValue();
      return { offset: a, count: b };
    }
    if (this.acceptKw('OFFSET')) {
      const b = this.limitValue();
      return { offset: b, count: a };
    }
    if (this.atKw('ROWS')) { this.next(); this.expectKw('EXAMINED'); this.limitValue(); }
    return { offset: null, count: a };
  }
  limitValue() {
    const t = this.peek();
    if (t.t === 'num' && t.kind === 'int') { this.next(); return { type: 'num', value: t.v, kind: 'int' }; }
    // MariaDB 10.4: zmienne użytkownika w LIMIT są błędem składni
    if (this.isIdentTok(t)) { this.next(); return { type: 'col', name: t.v, isLimitVar: true }; }
    this.fail();
  }

  // ---------------------------------------------------------------- FROM
  tableReferences() {
    const list = [this.tableReference()];
    while (this.acceptOp(',')) list.push(this.tableReference());
    return list;
  }

  tableReference() {
    let left = this.tableFactor();
    for (;;) {
      const t = this.peek();
      if (this.isKw(t, 'JOIN', 'INNER', 'CROSS', 'STRAIGHT_JOIN')) {
        let kind = 'inner';
        if (this.acceptKw('INNER')) { this.expectKw('JOIN'); }
        else if (this.acceptKw('CROSS')) { this.expectKw('JOIN'); kind = 'cross'; }
        else this.next();
        const right = this.tableFactor();
        const j = { type: 'join', kind, left, right, on: null, using: null };
        if (this.acceptKw('ON')) j.on = this.expr();
        else if (this.atKw('USING')) j.using = this.usingList();
        left = j;
        continue;
      }
      if (this.isKw(t, 'LEFT', 'RIGHT')) {
        const kind = this.next().u.toLowerCase();
        this.acceptKw('OUTER');
        this.expectKw('JOIN');
        const right = this.tableReferenceForOuter();
        const j = { type: 'join', kind, left, right, on: null, using: null };
        if (this.acceptKw('ON')) j.on = this.expr();
        else if (this.atKw('USING')) j.using = this.usingList();
        else this.fail();
        left = j;
        continue;
      }
      if (this.isKw(t, 'NATURAL')) {
        this.next();
        let kind = 'inner';
        if (this.acceptKw('LEFT')) { kind = 'left'; this.acceptKw('OUTER'); }
        else if (this.acceptKw('RIGHT')) { kind = 'right'; this.acceptKw('OUTER'); }
        else this.acceptKw('INNER');
        this.expectKw('JOIN');
        const right = this.tableFactor();
        left = { type: 'join', kind, left, right, natural: true, on: null, using: null };
        continue;
      }
      break;
    }
    return left;
  }

  // prawa strona LEFT/RIGHT JOIN może zawierać kolejne złączenia z ON
  tableReferenceForOuter() {
    let right = this.tableFactor();
    while (this.atKw('JOIN', 'INNER', 'CROSS', 'LEFT', 'RIGHT') && this.joinFollowsWithOn()) {
      const t = this.peek();
      let kind = 'inner';
      if (this.isKw(t, 'LEFT', 'RIGHT')) { kind = this.next().u.toLowerCase(); this.acceptKw('OUTER'); this.expectKw('JOIN'); }
      else if (this.acceptKw('INNER')) this.expectKw('JOIN');
      else if (this.acceptKw('CROSS')) { this.expectKw('JOIN'); kind = 'cross'; }
      else this.next();
      const r2 = this.tableFactor();
      const j = { type: 'join', kind, left: right, right: r2, on: null, using: null };
      if (this.acceptKw('ON')) j.on = this.expr();
      else if (this.atKw('USING')) j.using = this.usingList();
      right = j;
    }
    return right;
  }
  // czy po bieżącym JOIN ... jest jeszcze ON przed ON zewnętrznego złączenia (heurystyka zgodna z gramatyką MySQL)
  joinFollowsWithOn() {
    // MySQL wiąże ON do najbliższego JOIN; jeśli kolejne JOIN nie ma własnego ON, to ON należy do zewnętrznego.
    // Liczymy JOIN-y i ON-y do końca wyrażenia FROM na tym samym poziomie nawiasów.
    let depth = 0, joins = 0, ons = 0;
    for (let k = 0; ; k++) {
      const t = this.peek(k);
      if (t.t === 'eof') break;
      if (t.t === 'op' && t.v === '(') depth++;
      else if (t.t === 'op' && t.v === ')') { if (depth === 0) break; depth--; }
      else if (depth === 0) {
        if (this.isKw(t, 'JOIN')) joins++;
        else if (this.isKw(t, 'ON', 'USING')) ons++;
        else if (this.isKw(t, 'WHERE', 'GROUP', 'ORDER', 'HAVING', 'LIMIT', 'UNION', 'SET', 'FOR', 'LOCK', 'INTO', 'WINDOW')) break;
        else if (t.t === 'op' && (t.v === ',' || t.v === ';')) break;
      }
    }
    // potrzebujemy ON dla zewnętrznego JOIN + ON dla tego JOIN
    return ons >= joins + 1;
  }

  usingList() {
    this.expectKw('USING');
    this.expectOp('(');
    const cols = [this.ident()];
    while (this.acceptOp(',')) cols.push(this.ident());
    this.expectOp(')');
    return cols;
  }

  tableFactor() {
    const t = this.peek();
    if (t.t === 'op' && t.v === '(') {
      if (this.isSelectAhead(0)) {
        this.next();
        const q = this.queryExpression();
        this.expectOp(')');
        this.acceptKw('AS');
        if (!this.isIdentTok(this.peek())) {
          // MariaDB: tabela pochodna musi mieć alias – błąd składni
          this.fail();
        }
        const alias = this.ident();
        let colNames = null;
        if (this.atOp('(') ) { this.next(); colNames = [this.ident()]; while (this.acceptOp(',')) colNames.push(this.ident()); this.expectOp(')'); }
        return { type: 'derived', query: q, alias, colNames };
      }
      this.next();
      const inner = this.tableReferences();
      this.expectOp(')');
      if (inner.length === 1) return inner[0];
      // (a, b) – iloczyn kartezjański
      let j = inner[0];
      for (let k = 1; k < inner.length; k++) j = { type: 'join', kind: 'cross', left: j, right: inner[k], on: null, using: null };
      return j;
    }
    if (t.t === 'op' && t.v === '{') {
      this.next(); this.expectKw('OJ');
      const r = this.tableReference();
      this.expectOp('}');
      return r;
    }
    const pos = t.pos;
    const tn = this.tableName();
    const node = { type: 'table', db: tn.db, name: tn.name, alias: null, pos };
    if (this.atKw('PARTITION')) throw notSupported('PARTITION');
    if (this.acceptKw('AS')) node.alias = this.ident();
    else if (this.isIdentTok(this.peek()) && !this.atKw('USE', 'IGNORE', 'FORCE')) node.alias = this.ident();
    // index hints
    while (this.atKw('USE', 'IGNORE', 'FORCE') && this.isKw(this.peek(1), 'INDEX', 'KEY')) {
      this.next(); this.next();
      if (this.acceptKw('FOR')) { if (this.acceptKw('JOIN')) { /* */ } else if (this.acceptKw('ORDER', 'GROUP')) this.expectKw('BY'); else this.fail(); }
      this.expectOp('(');
      if (!this.atOp(')')) { this.identOrPrimary(); while (this.acceptOp(',')) this.identOrPrimary(); }
      this.expectOp(')');
    }
    return node;
  }
  identOrPrimary() { if (this.acceptKw('PRIMARY')) return 'PRIMARY'; return this.ident(); }

  // ---------------------------------------------------------------- wyrażenia
  expr() {
    const t = this.peek();
    if (t.t === 'var' && this.isOpTok(this.peek(1), ':=')) {
      this.next(); this.next();
      const v = this.expr();
      return { type: 'assign', name: t.v, expr: v, start: t.pos, end: this.lastEnd() };
    }
    return this.orExpr();
  }

  wrap(node, start) { node.start = start; node.end = this.lastEnd(); return node; }

  orExpr() {
    const start = this.peek().pos;
    let left = this.xorExpr();
    while (this.atKw('OR') || this.atOp('||')) {
      this.next();
      const right = this.xorExpr();
      left = this.wrap({ type: 'logic', op: 'OR', left, right }, start);
    }
    return left;
  }
  xorExpr() {
    const start = this.peek().pos;
    let left = this.andExpr();
    while (this.atKw('XOR')) {
      this.next();
      const right = this.andExpr();
      left = this.wrap({ type: 'logic', op: 'XOR', left, right }, start);
    }
    return left;
  }
  andExpr() {
    const start = this.peek().pos;
    let left = this.notExpr();
    while (this.atKw('AND') || this.atOp('&&')) {
      this.next();
      const right = this.notExpr();
      left = this.wrap({ type: 'logic', op: 'AND', left, right }, start);
    }
    return left;
  }
  notExpr() {
    const start = this.peek().pos;
    if (this.atKw('NOT')) {
      this.next();
      const e = this.notExpr();
      return this.wrap({ type: 'not', expr: e }, start);
    }
    return this.boolPrimary();
  }
  boolPrimary() {
    const start = this.peek().pos;
    let left = this.predicate();
    for (;;) {
      const t = this.peek();
      if (this.isKw(t, 'IS')) {
        this.next();
        const not = !!this.acceptKw('NOT');
        const w = this.expectKw('NULL', 'TRUE', 'FALSE', 'UNKNOWN').u;
        left = this.wrap({ type: 'is', not, what: w, expr: left }, start);
        continue;
      }
      if (t.t === 'op' && CMP_OPS.has(t.v)) {
        this.next();
        const op = t.v === '!=' ? '<>' : t.v;
        if (this.atKw('ANY', 'SOME', 'ALL') && this.isOpTok(this.peek(1), '(') && this.isSelectAhead(1)) {
          const quant = this.next().u === 'ALL' ? 'ALL' : 'ANY';
          this.expectOp('(');
          const q = this.queryExpression();
          this.expectOp(')');
          left = this.wrap({ type: 'quantified', op, quant, left, query: q }, start);
          continue;
        }
        const right = this.predicate();
        left = this.wrap({ type: 'cmp', op, left, right }, start);
        continue;
      }
      break;
    }
    return left;
  }
  predicate() {
    const start = this.peek().pos;
    const left = this.bitExpr();
    let not = false;
    const save = this.i;
    if (this.atKw('NOT') && this.isKw(this.peek(1), 'IN', 'BETWEEN', 'LIKE', 'REGEXP', 'RLIKE')) { this.next(); not = true; }
    if (this.acceptKw('IN')) {
      this.expectOp('(');
      if (this.isKw(this.peek(), 'SELECT', 'WITH') || this.isSelectAhead(0)) {
        const q = this.queryExpression();
        this.expectOp(')');
        return this.wrap({ type: 'in', not, expr: left, query: q }, start);
      }
      const list = [this.expr()];
      while (this.acceptOp(',')) list.push(this.expr());
      this.expectOp(')');
      return this.wrap({ type: 'in', not, expr: left, list }, start);
    }
    if (this.acceptKw('BETWEEN')) {
      const low = this.bitExpr();
      this.expectKw('AND');
      const high = this.predicate();
      return this.wrap({ type: 'between', not, expr: left, low, high }, start);
    }
    if (this.acceptKw('LIKE')) {
      const pattern = this.bitExpr();
      let escape = null;
      if (this.acceptKw('ESCAPE')) escape = this.bitExpr();
      return this.wrap({ type: 'like', not, expr: left, pattern, escape }, start);
    }
    if (this.acceptKw('REGEXP', 'RLIKE')) {
      const pattern = this.bitExpr();
      return this.wrap({ type: 'regexp', not, expr: left, pattern }, start);
    }
    if (!not && this.atSeq('SOUNDS', 'LIKE')) {
      this.next(); this.next();
      const right = this.bitExpr();
      return this.wrap({ type: 'func', name: 'SOUNDS_LIKE', args: [left, right] }, start);
    }
    this.i = save;
    return left;
  }

  bitExpr() { return this.bitOr(); }
  bitOr() {
    const start = this.peek().pos;
    let left = this.bitAnd();
    while (this.atOp('|')) { this.next(); const r = this.bitAnd(); left = this.wrap({ type: 'arith', op: '|', left, right: r }, start); }
    return left;
  }
  bitAnd() {
    const start = this.peek().pos;
    let left = this.shift();
    while (this.atOp('&')) { this.next(); const r = this.shift(); left = this.wrap({ type: 'arith', op: '&', left, right: r }, start); }
    return left;
  }
  shift() {
    const start = this.peek().pos;
    let left = this.additive();
    while (this.atOp('<<') || this.atOp('>>')) { const op = this.next().v; const r = this.additive(); left = this.wrap({ type: 'arith', op, left, right: r }, start); }
    return left;
  }
  additive() {
    const start = this.peek().pos;
    let left = this.multiplicative();
    while (this.atOp('+') || this.atOp('-')) {
      const op = this.next().v;
      if (this.atKw('INTERVAL')) {
        const iv = this.intervalExpr();
        left = this.wrap({ type: 'dateadd', date: left, interval: iv, sub: op === '-' }, start);
        continue;
      }
      const r = this.multiplicative();
      left = this.wrap({ type: 'arith', op, left, right: r }, start);
    }
    return left;
  }
  multiplicative() {
    const start = this.peek().pos;
    let left = this.bitXor();
    for (;;) {
      const t = this.peek();
      let op = null;
      if (t.t === 'op' && (t.v === '*' || t.v === '/' || t.v === '%')) op = t.v;
      else if (this.isKw(t, 'DIV')) op = 'DIV';
      else if (this.isKw(t, 'MOD') && !this.isOpTok(this.peek(1), '(')) op = '%';
      if (!op) break;
      this.next();
      const r = this.bitXor();
      left = this.wrap({ type: 'arith', op, left, right: r }, start);
    }
    return left;
  }
  bitXor() {
    const start = this.peek().pos;
    let left = this.unary();
    while (this.atOp('^')) { this.next(); const r = this.unary(); left = this.wrap({ type: 'arith', op: '^', left, right: r }, start); }
    return left;
  }
  unary() {
    const t = this.peek();
    const start = t.pos;
    if (t.t === 'op' && (t.v === '-' || t.v === '+' || t.v === '~' || t.v === '!')) {
      this.next();
      const e = this.unary();
      if (t.v === '-' && e.type === 'num' && !e.neg) {
        // literał ujemny
        return this.wrap({ type: 'num', value: '-' + e.value, kind: e.kind, neg: true }, start);
      }
      if (t.v === '+') return this.wrap({ type: 'uplus', expr: e }, start);
      return this.wrap({ type: 'unary', op: t.v, expr: e }, start);
    }
    if (this.isKw(t, 'BINARY') && !this.isOpTok(this.peek(1), '(')) {
      this.next();
      const e = this.unary();
      return this.wrap({ type: 'binary', expr: e }, start);
    }
    return this.collateExpr();
  }
  collateExpr() {
    const start = this.peek().pos;
    let e = this.primary();
    while (this.atKw('COLLATE')) {
      this.next();
      const c = this.identOrString();
      e = this.wrap({ type: 'collate', expr: e, collation: c.toLowerCase() }, start);
    }
    return e;
  }

  intervalExpr() {
    const start = this.peek().pos;
    this.expectKw('INTERVAL');
    const e = this.expr();
    const u = this.peek();
    if (u.t !== 'id' || !INTERVAL_UNITS.has(u.u)) this.fail();
    this.next();
    return this.wrap({ type: 'interval', expr: e, unit: u.u }, start);
  }

  primary() {
    const t = this.peek();
    const start = t.pos;
    switch (t.t) {
      case 'num': this.next(); return this.wrap({ type: 'num', value: t.v, kind: t.kind }, start);
      case 'str': this.next(); return this.wrap({ type: 'str', value: t.v, introducer: t.introducer || null, dq: t.q === '"' }, start);
      case 'hex': this.next(); return this.wrap({ type: 'hex', value: t.v, quoted: !!t.quotedForm }, start);
      case 'bin': this.next(); return this.wrap({ type: 'bitlit', value: t.v }, start);
      case 'var': this.next(); return this.wrap({ type: 'var', name: t.v }, start);
      case 'sysvar': this.next(); return this.wrap({ type: 'sysvar', name: t.v }, start);
      case 'bad': this.fail();
      case 'op':
        if (t.v === '(') {
          if (this.isSelectAhead(0)) {
            this.next();
            const q = this.queryExpression();
            this.expectOp(')');
            return this.wrap({ type: 'subquery', query: q }, start);
          }
          this.next();
          const e = this.expr();
          if (this.acceptOp(',')) {
            const items = [e, this.expr()];
            while (this.acceptOp(',')) items.push(this.expr());
            this.expectOp(')');
            return this.wrap({ type: 'row', items }, start);
          }
          this.expectOp(')');
          return this.wrap({ type: 'paren', expr: e }, start);
        }
        if (t.v === '{') {
          // {d '2020-01-01'} itp.
          this.next();
          const k = this.ident().toLowerCase();
          const s = this.stringLit();
          this.expectOp('}');
          const kind = k === 'd' ? 'DATE' : k === 't' ? 'TIME' : 'TIMESTAMP';
          return this.wrap({ type: 'typedlit', kind, value: s }, start);
        }
        if (t.v === '?') this.fail();
        this.fail();
        break;
      case 'qid':
        return this.columnOrFunc();
      case 'id':
        break;
      default:
        this.fail();
    }
    // słowa kluczowe / identyfikatory
    const u = t.u;
    const nextT = this.peek(1);
    const followedByParen = nextT.t === 'op' && nextT.v === '(';
    switch (u) {
      case 'NULL': this.next(); return this.wrap({ type: 'null' }, start);
      case 'TRUE': this.next(); return this.wrap({ type: 'bool', value: true }, start);
      case 'FALSE': this.next(); return this.wrap({ type: 'bool', value: false }, start);
      case 'DEFAULT':
        if (followedByParen) {
          this.next(); this.next();
          const c = this.columnRef();
          this.expectOp(')');
          return this.wrap({ type: 'default', col: c }, start);
        }
        this.next();
        return this.wrap({ type: 'default', col: null }, start);
      case 'CASE': return this.caseExpr();
      case 'EXISTS': {
        this.next();
        this.expectOp('(');
        const q = this.queryExpression();
        this.expectOp(')');
        return this.wrap({ type: 'exists', query: q }, start);
      }
      case 'INTERVAL':
        if (!followedByParen || !this.intervalFunctionAhead()) {
          const iv = this.intervalExpr();
          if (this.atOp('+')) {
            this.next();
            const d = this.multiplicative();
            return this.wrap({ type: 'dateadd', date: d, interval: iv, sub: false }, start);
          }
          return iv;
        }
        break;
      case 'DATE': case 'TIME': case 'TIMESTAMP':
        if (nextT.t === 'str') {
          this.next(); this.next();
          return this.wrap({ type: 'typedlit', kind: u, value: nextT.v }, start);
        }
        break;
      case 'CURRENT_DATE': case 'CURRENT_TIME': case 'CURRENT_TIMESTAMP': case 'LOCALTIME': case 'LOCALTIMESTAMP':
      case 'UTC_DATE': case 'UTC_TIME': case 'UTC_TIMESTAMP': case 'CURRENT_USER': case 'CURRENT_ROLE':
        if (!followedByParen) {
          this.next();
          return this.wrap({ type: 'func', name: u, args: [], noParens: true }, start);
        }
        break;
      case 'MATCH':
        if (followedByParen) throw notSupported('MATCH ... AGAINST');
        break;
      case 'ROW':
        if (followedByParen) {
          this.next(); this.next();
          const items = [this.expr()];
          while (this.acceptOp(',')) items.push(this.expr());
          this.expectOp(')');
          return this.wrap({ type: 'row', items }, start);
        }
        break;
    }
    if (RESERVED.has(u) && !(followedByParen && RESERVED_FUNCS.has(u))) this.fail();
    return this.columnOrFunc();
  }

  intervalFunctionAhead() {
    // INTERVAL(N, N1, ...) – funkcja; INTERVAL (1+1) DAY – wyrażenie
    let depth = 0;
    for (let k = 1; ; k++) {
      const t = this.peek(k);
      if (t.t === 'eof') return false;
      if (t.t === 'op' && t.v === '(') depth++;
      else if (t.t === 'op' && t.v === ')') { depth--; if (depth === 0) { const nx = this.peek(k + 1); return !(nx.t === 'id' && INTERVAL_UNITS.has(nx.u)); } }
    }
  }

  caseExpr() {
    const start = this.peek().pos;
    this.expectKw('CASE');
    let operand = null;
    if (!this.atKw('WHEN')) operand = this.expr();
    const whens = [];
    while (this.acceptKw('WHEN')) {
      const w = this.expr();
      this.expectKw('THEN');
      const th = this.expr();
      whens.push({ when: w, then: th });
    }
    if (whens.length === 0) this.fail();
    let els = null;
    if (this.acceptKw('ELSE')) els = this.expr();
    this.expectKw('END');
    return this.wrap({ type: 'case', operand, whens, else: els }, start);
  }

  columnRef() {
    const start = this.peek().pos;
    const a = this.ident();
    if (this.atOp('.')) {
      this.next();
      const b = this.identAfterDot();
      if (this.atOp('.')) {
        this.next();
        const c = this.identAfterDot();
        return this.wrap({ type: 'col', db: a, table: b, name: c }, start);
      }
      return this.wrap({ type: 'col', db: null, table: a, name: b }, start);
    }
    return this.wrap({ type: 'col', db: null, table: null, name: a }, start);
  }

  columnOrFunc() {
    const t = this.peek();
    const start = t.pos;
    const nextT = this.peek(1);
    if (t.t === 'id' && nextT.t === 'op' && nextT.v === '(') {
      return this.functionCall();
    }
    // kolumna: a, a.b, a.b.c
    this.next();
    const a = t.v;
    if (this.atOp('.') ) {
      this.next();
      const b = this.identAfterDot();
      if (this.atOp('.')) {
        this.next();
        const c = this.identAfterDot();
        return this.wrap({ type: 'col', db: a, table: b, name: c }, start);
      }
      // db.func(...) – funkcja składowana
      if (this.atOp('(')) {
        this.next();
        const args = [];
        if (!this.atOp(')')) { args.push(this.expr()); while (this.acceptOp(',')) args.push(this.expr()); }
        this.expectOp(')');
        return this.wrap({ type: 'func', name: b.toUpperCase(), rawName: b, args, udf: true, udfDb: a }, start);
      }
      return this.wrap({ type: 'col', db: null, table: a, name: b }, start);
    }
    return this.wrap({ type: 'col', db: null, table: null, name: a, quoted: t.t === 'qid' }, start);
  }

  functionCall() {
    const nameTok = this.next();
    const start = nameTok.pos;
    const name = nameTok.u;
    const lp = this.next(); // (
    const spaced = lp.sp;
    const node = { type: 'func', name, rawName: nameTok.v, args: [] };
    if (spaced && IGNORE_SPACE_FUNCS.has(name)) {
      // traktowane jako wywołanie funkcji składowanej
      node.udf = true;
      if (!this.atOp(')')) { node.args.push(this.expr()); while (this.acceptOp(',')) node.args.push(this.expr()); }
      this.expectOp(')');
      return this.wrap(node, start);
    }
    switch (name) {
      case 'COUNT':
        if (this.atOp('*')) { this.next(); node.star = true; this.expectOp(')'); return this.afterFunc(node, start); }
        if (this.acceptKw('DISTINCT')) {
          node.distinct = true;
          node.args.push(this.expr());
          while (this.acceptOp(',')) node.args.push(this.expr());
          this.expectOp(')');
          return this.afterFunc(node, start);
        }
        this.acceptKw('ALL');
        node.args.push(this.expr());
        this.expectOp(')');
        return this.afterFunc(node, start);
      case 'SUM': case 'AVG': case 'MIN': case 'MAX': case 'STD': case 'STDDEV': case 'STDDEV_POP': case 'STDDEV_SAMP':
      case 'VARIANCE': case 'VAR_POP': case 'VAR_SAMP': case 'BIT_AND': case 'BIT_OR': case 'BIT_XOR':
        if (this.acceptKw('DISTINCT')) node.distinct = true; else this.acceptKw('ALL');
        node.args.push(this.expr());
        this.expectOp(')');
        return this.afterFunc(node, start);
      case 'GROUP_CONCAT': {
        if (this.acceptKw('DISTINCT')) node.distinct = true;
        node.args.push(this.expr());
        while (this.acceptOp(',')) node.args.push(this.expr());
        if (this.atKw('ORDER')) node.orderBy = this.orderByClause();
        node.separator = ',';
        if (this.acceptKw('SEPARATOR')) node.separator = this.stringLit();
        if (this.atKw('LIMIT')) node.gcLimit = this.limitClause();
        this.expectOp(')');
        return this.afterFunc(node, start);
      }
      case 'CAST': {
        node.args.push(this.expr());
        this.expectKw('AS');
        node.castType = this.castType();
        this.expectOp(')');
        return this.wrap({ type: 'cast', expr: node.args[0], to: node.castType }, start);
      }
      case 'CONVERT': {
        const e = this.expr();
        if (this.acceptKw('USING')) {
          const cs = this.identOrString();
          this.expectOp(')');
          return this.wrap({ type: 'convert_using', expr: e, charset: cs.toLowerCase() }, start);
        }
        this.expectOp(',');
        const ct = this.castType();
        this.expectOp(')');
        return this.wrap({ type: 'cast', expr: e, to: ct }, start);
      }
      case 'EXTRACT': {
        const u = this.peek();
        if (u.t !== 'id' || !INTERVAL_UNITS.has(u.u)) this.fail();
        this.next();
        this.expectKw('FROM');
        const e = this.expr();
        this.expectOp(')');
        return this.wrap({ type: 'func', name: 'EXTRACT', unit: u.u, args: [e] }, start);
      }
      case 'POSITION': {
        const a = this.bitExpr();
        this.expectKw('IN');
        const b = this.expr();
        this.expectOp(')');
        return this.wrap({ type: 'func', name: 'LOCATE', args: [a, b], rawName: 'POSITION' }, start);
      }
      case 'SUBSTRING': case 'SUBSTR': case 'MID': {
        const s = this.expr();
        if (this.acceptKw('FROM')) {
          const p = this.expr();
          node.args = [s, p];
          if (this.acceptKw('FOR')) node.args.push(this.expr());
        } else {
          this.expectOp(',');
          node.args = [s, this.expr()];
          if (this.acceptOp(',')) node.args.push(this.expr());
        }
        this.expectOp(')');
        node.name = 'SUBSTRING';
        return this.wrap(node, start);
      }
      case 'TRIM': {
        let mode = 'BOTH';
        let rem = null;
        if (this.atKw('BOTH', 'LEADING', 'TRAILING')) {
          mode = this.next().u;
          if (!this.atKw('FROM')) rem = this.expr();
          this.expectKw('FROM');
          node.args = [this.expr()];
        } else {
          const a = this.expr();
          if (this.acceptKw('FROM')) { rem = a; node.args = [this.expr()]; }
          else node.args = [a];
        }
        this.expectOp(')');
        node.trimMode = mode;
        node.trimRem = rem;
        return this.wrap(node, start);
      }
      case 'DATE_ADD': case 'DATE_SUB': case 'ADDDATE': case 'SUBDATE': {
        const d = this.expr();
        this.expectOp(',');
        let iv;
        if (this.atKw('INTERVAL')) iv = this.intervalExpr();
        else if (name === 'ADDDATE' || name === 'SUBDATE') iv = { type: 'interval', expr: this.expr(), unit: 'DAY' };
        else this.fail();
        this.expectOp(')');
        return this.wrap({ type: 'dateadd', date: d, interval: iv, sub: name === 'DATE_SUB' || name === 'SUBDATE', fname: name }, start);
      }
      case 'TIMESTAMPDIFF': case 'TIMESTAMPADD': {
        const u = this.peek();
        const U = u.t === 'id' ? u.u.replace(/^SQL_TSI_/, '') : '';
        if (!INTERVAL_UNITS.has(U)) this.fail();
        this.next();
        this.expectOp(',');
        const a = this.expr();
        this.expectOp(',');
        const b = this.expr();
        this.expectOp(')');
        return this.wrap({ type: 'func', name, unit: U, args: [a, b] }, start);
      }
      case 'CHAR': {
        node.args.push(this.expr());
        while (this.acceptOp(',')) node.args.push(this.expr());
        if (this.acceptKw('USING')) node.charset = this.identOrString();
        this.expectOp(')');
        return this.wrap(node, start);
      }
      case 'WEIGHT_STRING': throw notSupported('WEIGHT_STRING');
      default: break;
    }
    if (!this.atOp(')')) {
      node.args.push(this.expr());
      while (this.acceptOp(',')) node.args.push(this.expr());
    }
    this.expectOp(')');
    return this.afterFunc(node, start);
  }

  afterFunc(node, start) {
    if (this.atKw('OVER')) throw notSupported('funkcje okna (OVER)');
    return this.wrap(node, start);
  }

  castType() {
    const t = this.peek();
    if (t.t !== 'id') this.fail();
    const u = t.u;
    this.next();
    const ct = { base: u };
    switch (u) {
      case 'SIGNED': case 'UNSIGNED':
        this.acceptKw('INTEGER', 'INT');
        ct.base = u;
        break;
      case 'INT': case 'INTEGER':
        ct.base = 'SIGNED';
        break;
      case 'CHAR': case 'NCHAR': case 'BINARY': case 'VARCHAR':
        if (this.acceptOp('(')) { ct.len = this.intLit(); this.expectOp(')'); }
        if (this.acceptKw('CHARACTER')) { this.expectKw('SET'); ct.charset = this.identOrString(); }
        else if (this.acceptKw('CHARSET')) ct.charset = this.identOrString();
        if (this.acceptKw('COLLATE')) ct.collation = this.identOrString();
        ct.base = u === 'BINARY' ? 'BINARY' : 'CHAR';
        break;
      case 'DECIMAL': case 'DEC': case 'NUMERIC': case 'FIXED':
        ct.base = 'DECIMAL';
        ct.prec = 10; ct.scale = 0;
        if (this.acceptOp('(')) {
          ct.prec = this.intLit();
          if (this.acceptOp(',')) ct.scale = this.intLit();
          this.expectOp(')');
        }
        break;
      case 'DOUBLE': case 'REAL': this.acceptKw('PRECISION'); ct.base = 'DOUBLE'; break;
      case 'FLOAT': ct.base = 'FLOAT'; if (this.acceptOp('(')) { this.intLit(); this.expectOp(')'); } break;
      case 'DATE': break;
      case 'DATETIME': case 'TIME': case 'TIMESTAMP':
        if (this.acceptOp('(')) { ct.fsp = this.intLit(); this.expectOp(')'); }
        if (u === 'TIMESTAMP') ct.base = 'DATETIME';
        break;
      case 'JSON': ct.base = 'CHAR'; break;
      default: this.fail(t);
    }
    return ct;
  }

  // ---------------------------------------------------------------- INSERT
  insertStatement() {
    const start = this.peek().pos;
    const verb = this.next().u;
    const st = { type: 'insert', replace: verb === 'REPLACE', ignore: false, table: null, columns: null, values: null, set: null, query: null, onDup: null, start };
    while (this.atKw('LOW_PRIORITY', 'DELAYED', 'HIGH_PRIORITY', 'IGNORE')) { if (this.next().u === 'IGNORE') st.ignore = true; }
    this.acceptKw('INTO');
    st.table = this.tableName();
    if (this.atKw('PARTITION')) throw notSupported('PARTITION');
    if (this.atOp('(') && !this.isSelectAhead(0)) {
      this.next();
      st.columns = [];
      if (!this.atOp(')')) {
        st.columns.push(this.insertColumnName());
        while (this.acceptOp(',')) st.columns.push(this.insertColumnName());
      }
      this.expectOp(')');
    }
    if (this.acceptKw('VALUES', 'VALUE')) {
      st.values = [];
      do {
        this.expectOp('(');
        const row = [];
        if (!this.atOp(')')) {
          row.push(this.expr());
          while (this.acceptOp(',')) row.push(this.expr());
        }
        this.expectOp(')');
        st.values.push(row);
      } while (this.acceptOp(','));
    } else if (this.acceptKw('SET')) {
      if (st.columns) this.fail(this.toks[this.i - 1]);
      st.set = this.assignmentList();
    } else if (this.atKw('SELECT', 'WITH') || this.isSelectAhead(0)) {
      st.query = this.atKw('WITH') ? this.withStatement() : this.queryExpression();
    } else {
      this.fail();
    }
    if (this.atSeq('ON', 'DUPLICATE', 'KEY', 'UPDATE')) {
      for (let k = 0; k < 4; k++) this.next();
      st.onDup = this.assignmentList();
    }
    if (this.atKw('RETURNING')) throw notSupported('RETURNING');
    return st;
  }
  insertColumnName() {
    // kolumna może być kwalifikowana: tabela.kolumna
    const a = this.ident();
    if (this.acceptOp('.')) {
      const b = this.identAfterDot();
      if (this.acceptOp('.')) return this.identAfterDot();
      return b;
    }
    return a;
  }
  assignmentList() {
    const list = [];
    do {
      const col = this.columnRef();
      if (!this.acceptOp('=')) this.expectOp(':=');
      const e = this.expr();
      list.push({ col, expr: e });
    } while (this.acceptOp(','));
    return list;
  }

  // ---------------------------------------------------------------- UPDATE / DELETE
  updateStatement() {
    const start = this.peek().pos;
    this.expectKw('UPDATE');
    const st = { type: 'update', ignore: false, tables: null, set: null, where: null, orderBy: null, limit: null, start };
    while (this.atKw('LOW_PRIORITY', 'IGNORE')) { if (this.next().u === 'IGNORE') st.ignore = true; }
    st.tables = this.tableReferences();
    this.expectKw('SET');
    st.set = this.assignmentList();
    if (this.acceptKw('WHERE')) st.where = this.expr();
    if (this.atKw('ORDER')) st.orderBy = this.orderByClause();
    if (this.atKw('LIMIT')) st.limit = this.limitClause();
    return st;
  }

  deleteStatement() {
    const start = this.peek().pos;
    this.expectKw('DELETE');
    const st = { type: 'delete', ignore: false, start };
    while (this.atKw('LOW_PRIORITY', 'QUICK', 'IGNORE')) { if (this.next().u === 'IGNORE') st.ignore = true; }
    if (this.acceptKw('FROM')) {
      const t1 = this.tableName();
      if (this.atOp('.') && this.isOpTok(this.peek(1), '*')) { this.next(); this.next(); }
      if (this.atOp(',') || this.atKw('USING')) {
        // DELETE FROM t1, t2 USING ...
        const targets = [t1];
        while (this.acceptOp(',')) { targets.push(this.tableName()); if (this.atOp('.')) { this.next(); this.expectOp('*'); } }
        this.expectKw('USING');
        st.multi = true;
        st.targets = targets;
        st.tables = this.tableReferences();
        if (this.acceptKw('WHERE')) st.where = this.expr();
        return st;
      }
      // alias (MariaDB 10.4 nie pozwala na alias w jednotabelowym DELETE – błąd składni przy AS)
      st.table = t1;
      if (this.atKw('PARTITION')) throw notSupported('PARTITION');
      if (this.acceptKw('WHERE')) st.where = this.expr();
      if (this.atKw('ORDER')) st.orderBy = this.orderByClause();
      if (this.atKw('LIMIT')) st.limit = this.limitClause();
      if (this.atKw('RETURNING')) throw notSupported('RETURNING');
      return st;
    }
    // DELETE t1, t2 FROM ...
    if (this.atOp('*')) this.fail();
    const targets = [this.tableName()];
    if (this.atOp('.')) { this.next(); this.expectOp('*'); }
    while (this.acceptOp(',')) { targets.push(this.tableName()); if (this.atOp('.')) { this.next(); this.expectOp('*'); } }
    this.expectKw('FROM');
    st.multi = true;
    st.targets = targets;
    st.tables = this.tableReferences();
    if (this.acceptKw('WHERE')) st.where = this.expr();
    return st;
  }

  // ---------------------------------------------------------------- CREATE
  createStatement() {
    const start = this.peek().pos;
    this.expectKw('CREATE');
    let orReplace = false;
    if (this.acceptKw('OR')) { this.expectKw('REPLACE'); orReplace = true; }
    // ALGORITHM/DEFINER/SQL SECURITY dla widoków
    let viewOpts = false;
    while (this.atKw('ALGORITHM', 'DEFINER', 'SQL')) {
      viewOpts = true;
      if (this.acceptKw('ALGORITHM')) { this.expectOp('='); this.next(); }
      else if (this.acceptKw('DEFINER')) { this.expectOp('='); this.userName(); }
      else { this.next(); this.expectKw('SECURITY'); this.expectKw('DEFINER', 'INVOKER'); }
    }
    const temporary = !!this.acceptKw('TEMPORARY');
    const t = this.peek();
    if (this.isKw(t, 'DATABASE', 'SCHEMA')) {
      this.next();
      const ifNotExists = this.acceptIfNotExists();
      const name = this.ident();
      const opts = this.dbOptions();
      return { type: 'create_db', name, ifNotExists, orReplace, ...opts };
    }
    if (this.isKw(t, 'TABLE')) {
      this.next();
      return this.createTable(start, orReplace, temporary);
    }
    if (this.isKw(t, 'VIEW') || viewOpts) {
      this.expectKw('VIEW');
      const ifNotExists = this.acceptIfNotExists();
      const name = this.tableName();
      let columns = null;
      if (this.acceptOp('(')) { columns = [this.ident()]; while (this.acceptOp(',')) columns.push(this.ident()); this.expectOp(')'); }
      this.expectKw('AS');
      const qStart = this.peek().pos;
      const query = this.atKw('WITH') ? this.withStatement() : this.queryExpression();
      const qEnd = this.lastEnd();
      if (this.acceptKw('WITH')) { this.acceptKw('CASCADED', 'LOCAL'); this.expectKw('CHECK'); this.expectKw('OPTION'); }
      return { type: 'create_view', name, columns, query, queryText: this.text(qStart, qEnd), orReplace, ifNotExists };
    }
    if (this.isKw(t, 'UNIQUE', 'FULLTEXT', 'SPATIAL', 'INDEX')) {
      let kind = 'INDEX';
      if (!this.atKw('INDEX')) kind = this.next().u;
      this.expectKw('INDEX');
      const ifNotExists = this.acceptIfNotExists();
      const name = this.ident();
      if (this.acceptKw('USING')) this.next();
      this.expectKw('ON');
      const table = this.tableName();
      const columns = this.indexColumns();
      this.indexOptions();
      return { type: 'create_index', name, table, kind, columns, ifNotExists };
    }
    if (this.isKw(t, 'USER')) {
      this.next();
      const ifNotExists = this.acceptIfNotExists();
      const users = [this.userSpec(true)];
      while (this.acceptOp(',')) users.push(this.userSpec(true));
      this.skipUserOptions();
      return { type: 'create_user', users, ifNotExists, orReplace };
    }
    if (this.isKw(t, 'ROLE')) throw notSupported('role (CREATE ROLE)');
    if (this.isKw(t, 'TRIGGER', 'PROCEDURE', 'FUNCTION', 'EVENT', 'AGGREGATE', 'SEQUENCE', 'SERVER', 'TABLESPACE', 'LOGFILE', 'PACKAGE')) {
      throw notSupported(`CREATE ${t.u}`);
    }
    if (this.isKw(t, 'DEFINER')) throw notSupported('CREATE DEFINER=... (wyzwalacze/procedury)');
    this.fail();
  }

  acceptIfNotExists() {
    if (this.atKw('IF')) { this.next(); this.expectKw('NOT'); this.expectKw('EXISTS'); return true; }
    return false;
  }
  acceptIfExists() {
    if (this.atKw('IF')) { this.next(); this.expectKw('EXISTS'); return true; }
    return false;
  }

  dbOptions() {
    const o = { charset: null, collation: null, comment: null };
    for (;;) {
      this.acceptKw('DEFAULT');
      if (this.acceptKw('CHARACTER')) { this.expectKw('SET'); this.acceptOp('='); o.charset = this.charsetName(); continue; }
      if (this.acceptKw('CHARSET')) { this.acceptOp('='); o.charset = this.charsetName(); continue; }
      if (this.acceptKw('COLLATE')) { this.acceptOp('='); o.collation = this.identOrString().toLowerCase(); continue; }
      if (this.acceptKw('COMMENT')) { this.acceptOp('='); o.comment = this.stringLit(); continue; }
      break;
    }
    return o;
  }
  charsetName() {
    if (this.acceptKw('BINARY')) return 'binary';
    if (this.acceptKw('DEFAULT')) return 'default';
    return this.identOrString().toLowerCase();
  }

  createTable(start, orReplace, temporary) {
    const ifNotExists = this.acceptIfNotExists();
    const table = this.tableName();
    const st = { type: 'create_table', table, ifNotExists, orReplace, temporary, columns: [], keys: [], fks: [], checks: [], options: {}, like: null, query: null, start };
    if (this.acceptKw('LIKE')) { st.like = this.tableName(); return st; }
    if (this.atOp('(') && this.isKw(this.peek(1), 'LIKE')) {
      this.next(); this.next(); st.like = this.tableName(); this.expectOp(')'); return st;
    }
    if (this.atOp('(') && !this.isSelectAhead(0)) {
      this.next();
      do {
        this.createDefinition(st);
      } while (this.acceptOp(','));
      this.expectOp(')');
    }
    st.options = this.tableOptions();
    if (this.atKw('PARTITION')) throw notSupported('PARTITION BY');
    this.acceptKw('IGNORE', 'REPLACE');
    this.acceptKw('AS');
    if (this.atKw('SELECT', 'WITH') || this.isSelectAhead(0)) {
      st.query = this.atKw('WITH') ? this.withStatement() : this.queryExpression();
    }
    if (!st.columns.length && !st.query) {
      this.fail();
    }
    return st;
  }

  createDefinition(st) {
    const t = this.peek();
    let constraintName = null;
    if (this.isKw(t, 'CONSTRAINT')) {
      this.next();
      if (!this.atKw('PRIMARY', 'UNIQUE', 'FOREIGN', 'CHECK')) constraintName = this.ident();
    }
    if (this.atKw('PRIMARY')) {
      this.next(); this.expectKw('KEY');
      if (this.acceptKw('USING')) this.next();
      const columns = this.indexColumns();
      this.indexOptions();
      st.keys.push({ kind: 'PRIMARY', name: 'PRIMARY', columns });
      return;
    }
    if (this.atKw('UNIQUE')) {
      this.next(); this.acceptKw('INDEX', 'KEY');
      let name = null;
      if (this.isIdentTok(this.peek()) && !this.atKw('USING')) name = this.ident();
      if (this.acceptKw('USING')) this.next();
      const columns = this.indexColumns();
      this.indexOptions();
      st.keys.push({ kind: 'UNIQUE', name: name || constraintName, columns });
      return;
    }
    if (this.atKw('FOREIGN')) {
      this.next(); this.expectKw('KEY');
      let idxName = null;
      if (this.isIdentTok(this.peek())) idxName = this.ident();
      const columns = this.indexColumns().map((c) => c.name);
      const ref = this.referenceDefinition();
      st.fks.push({ name: constraintName, indexName: idxName, columns, ...ref });
      return;
    }
    if (this.atKw('CHECK')) {
      this.next();
      this.expectOp('(');
      const s = this.peek().pos;
      const e = this.expr();
      const txt = this.text(s, this.lastEnd());
      this.expectOp(')');
      st.checks.push({ name: constraintName, expr: e, text: txt });
      return;
    }
    if (constraintName !== null) this.fail();
    if (this.atKw('INDEX', 'KEY')) {
      this.next();
      let name = null;
      if (this.isIdentTok(this.peek()) && !this.atKw('USING')) name = this.ident();
      if (this.acceptKw('USING')) this.next();
      const columns = this.indexColumns();
      this.indexOptions();
      st.keys.push({ kind: 'INDEX', name, columns });
      return;
    }
    if (this.atKw('FULLTEXT', 'SPATIAL')) {
      const kind = this.next().u;
      this.acceptKw('INDEX', 'KEY');
      let name = null;
      if (this.isIdentTok(this.peek())) name = this.ident();
      const columns = this.indexColumns();
      this.indexOptions();
      st.keys.push({ kind, name, columns });
      return;
    }
    if (this.atKw('PERIOD')) throw notSupported('PERIOD FOR');
    // definicja kolumny
    const colStart = this.peek().pos;
    const name = this.ident();
    const col = this.columnDefinition(name);
    col.start = colStart;
    st.columns.push(col);
    if (col.inlinePrimary) st.keys.push({ kind: 'PRIMARY', name: 'PRIMARY', columns: [{ name }], inline: true });
    if (col.inlineUnique) st.keys.push({ kind: 'UNIQUE', name: null, columns: [{ name }], inline: true });
    if (col.check) st.checks.push({ name: null, expr: col.check.expr, text: col.check.text, column: name });
  }

  indexColumns() {
    this.expectOp('(');
    const cols = [];
    do {
      const name = this.ident();
      let len = null;
      if (this.acceptOp('(')) { len = this.intLit(); this.expectOp(')'); }
      let desc = false;
      if (this.acceptKw('ASC')) desc = false; else if (this.acceptKw('DESC')) desc = true;
      cols.push({ name, len, desc });
    } while (this.acceptOp(','));
    this.expectOp(')');
    return cols;
  }
  indexOptions() {
    const o = {};
    for (;;) {
      if (this.acceptKw('USING')) { this.expectKw('BTREE', 'HASH', 'RTREE'); continue; }
      if (this.acceptKw('KEY_BLOCK_SIZE')) { this.acceptOp('='); this.numberLit(); continue; }
      if (this.acceptKw('COMMENT')) { o.comment = this.stringLit(); continue; }
      if (this.atSeq('WITH', 'PARSER')) { this.next(); this.next(); this.ident(); continue; }
      if (this.acceptKw('CLUSTERING')) { this.acceptOp('='); this.expectKw('YES', 'NO'); continue; }
      if (this.acceptKw('IGNORED', 'NOT')) { this.acceptKw('IGNORED'); continue; }
      break;
    }
    return o;
  }
  referenceDefinition() {
    this.expectKw('REFERENCES');
    const refTable = this.tableName();
    let refColumns = [];
    if (this.atOp('(')) refColumns = this.indexColumns().map((c) => c.name);
    const r = { refDb: refTable.db, refTable: refTable.name, refColumns, onDelete: null, onUpdate: null };
    if (this.acceptKw('MATCH')) this.expectKw('FULL', 'PARTIAL', 'SIMPLE');
    for (;;) {
      if (this.atSeq('ON', 'DELETE')) { this.next(); this.next(); r.onDelete = this.refOption(); continue; }
      if (this.atSeq('ON', 'UPDATE')) { this.next(); this.next(); r.onUpdate = this.refOption(); continue; }
      break;
    }
    return r;
  }
  refOption() {
    if (this.acceptKw('RESTRICT')) return 'RESTRICT';
    if (this.acceptKw('CASCADE')) return 'CASCADE';
    if (this.acceptKw('SET')) { if (this.acceptKw('NULL')) return 'SET NULL'; this.expectKw('DEFAULT'); return 'SET DEFAULT'; }
    if (this.acceptKw('NO')) { this.expectKw('ACTION'); return 'NO ACTION'; }
    this.fail();
  }

  dataType() {
    const t = this.peek();
    if (t.t !== 'id') this.fail();
    this.next();
    let u = t.u;
    const dt = { base: null, len: null, prec: null, scale: null, unsigned: false, zerofill: false, values: null, charset: null, collation: null, fsp: null };
    const optLen = () => { if (this.acceptOp('(')) { dt.len = this.intLit(); this.expectOp(')'); } };
    const optPrecScale = () => {
      if (this.acceptOp('(')) {
        dt.prec = this.intLit();
        if (this.acceptOp(',')) dt.scale = this.intLit();
        this.expectOp(')');
      }
    };
    switch (u) {
      case 'NATIONAL': {
        const n = this.expectKw('CHAR', 'CHARACTER', 'VARCHAR');
        u = n.u === 'VARCHAR' ? 'VARCHAR' : (this.acceptKw('VARYING') ? 'VARCHAR' : 'CHAR');
        dt.base = u.toLowerCase();
        optLen();
        break;
      }
      case 'NCHAR': u = this.acceptKw('VARCHAR', 'VARYING') ? 'VARCHAR' : 'CHAR'; dt.base = u.toLowerCase(); optLen(); break;
      case 'NVARCHAR': dt.base = 'varchar'; optLen(); break;
      case 'TINYINT': case 'SMALLINT': case 'MEDIUMINT': case 'INT': case 'INTEGER': case 'BIGINT': case 'MIDDLEINT':
      case 'INT1': case 'INT2': case 'INT3': case 'INT4': case 'INT8': {
        const map = { INTEGER: 'int', MIDDLEINT: 'mediumint', INT1: 'tinyint', INT2: 'smallint', INT3: 'mediumint', INT4: 'int', INT8: 'bigint' };
        dt.base = map[u] || u.toLowerCase();
        optLen();
        break;
      }
      case 'BOOL': case 'BOOLEAN': dt.base = 'tinyint'; dt.len = 1; break;
      case 'BIT': dt.base = 'bit'; optLen(); if (dt.len === null) dt.len = 1; break;
      case 'SERIAL': dt.base = 'bigint'; dt.unsigned = true; dt.serial = true; break;
      case 'DECIMAL': case 'DEC': case 'NUMERIC': case 'FIXED':
        dt.base = 'decimal'; optPrecScale();
        if (dt.prec === null) { dt.prec = 10; dt.scale = 0; } else if (dt.scale === null) dt.scale = 0;
        break;
      case 'FLOAT': case 'FLOAT4':
        dt.base = 'float';
        if (this.acceptOp('(')) {
          const a = this.intLit();
          if (this.acceptOp(',')) { dt.prec = a; dt.scale = this.intLit(); }
          else if (a > 24) dt.base = 'double';
          this.expectOp(')');
        }
        break;
      case 'DOUBLE': case 'REAL': case 'FLOAT8':
        this.acceptKw('PRECISION');
        dt.base = 'double'; optPrecScale();
        break;
      case 'CHAR': case 'CHARACTER':
        if (this.acceptKw('VARYING')) { dt.base = 'varchar'; optLen(); if (dt.len === null) this.fail(); break; }
        dt.base = 'char'; optLen(); if (dt.len === null) dt.len = 1;
        break;
      case 'VARCHAR': case 'VARCHARACTER': dt.base = 'varchar'; if (!this.atOp('(')) this.fail(); optLen(); break;
      case 'BINARY': dt.base = 'binary'; optLen(); if (dt.len === null) dt.len = 1; break;
      case 'VARBINARY': dt.base = 'varbinary'; if (!this.atOp('(')) this.fail(); optLen(); break;
      case 'TINYTEXT': case 'TEXT': case 'MEDIUMTEXT': case 'LONGTEXT':
      case 'TINYBLOB': case 'BLOB': case 'MEDIUMBLOB': case 'LONGBLOB':
        dt.base = u.toLowerCase(); optLen();
        if ((u === 'TEXT' || u === 'BLOB') && dt.len !== null) {
          // TEXT(M) -> najmniejszy typ mieszczący M
          const m = dt.len;
          const pre = u === 'TEXT' ? 'text' : 'blob';
          dt.base = m <= 255 ? 'tiny' + pre : m <= 65535 ? pre : m <= 16777215 ? 'medium' + pre : 'long' + pre;
          dt.len = null;
        }
        break;
      case 'LONG':
        if (this.acceptKw('VARBINARY')) dt.base = 'mediumblob';
        else { this.acceptKw('VARCHAR'); dt.base = 'mediumtext'; }
        break;
      case 'JSON': dt.base = 'longtext'; dt.json = true; break;
      case 'ENUM': case 'SET': {
        dt.base = u.toLowerCase();
        this.expectOp('(');
        dt.values = [this.stringLit()];
        while (this.acceptOp(',')) dt.values.push(this.stringLit());
        this.expectOp(')');
        break;
      }
      case 'DATE': dt.base = 'date'; break;
      case 'TIME': case 'DATETIME': case 'TIMESTAMP':
        dt.base = u.toLowerCase();
        if (this.acceptOp('(')) { dt.fsp = this.intLit(); this.expectOp(')'); }
        break;
      case 'YEAR': dt.base = 'year'; if (this.acceptOp('(')) { dt.len = this.intLit(); this.expectOp(')'); } break;
      case 'GEOMETRY': case 'POINT': case 'LINESTRING': case 'POLYGON': case 'MULTIPOINT': case 'MULTILINESTRING': case 'MULTIPOLYGON': case 'GEOMETRYCOLLECTION':
        throw notSupported('typy przestrzenne (GEOMETRY)');
      case 'INET6': case 'UUID': case 'INET4':
        this.fail(t);
        break;
      default:
        this.fail(t);
    }
    // atrybuty liczbowe
    for (;;) {
      if (this.acceptKw('UNSIGNED')) { dt.unsigned = true; continue; }
      if (this.acceptKw('SIGNED')) { continue; }
      if (this.acceptKw('ZEROFILL')) { dt.zerofill = true; dt.unsigned = true; continue; }
      break;
    }
    // zestaw znaków / porównywanie
    for (;;) {
      if (this.atKw('CHARACTER') && this.isKw(this.peek(1), 'SET')) { this.next(); this.next(); dt.charset = this.charsetName(); continue; }
      if (this.acceptKw('CHARSET')) { dt.charset = this.charsetName(); continue; }
      if (this.atKw('COLLATE')) { this.next(); dt.collation = this.identOrString().toLowerCase(); continue; }
      if (this.acceptKw('BINARY')) { dt.binaryCollation = true; continue; }
      if (this.acceptKw('ASCII')) { dt.charset = 'latin1'; continue; }
      if (this.acceptKw('UNICODE')) { dt.charset = 'ucs2'; continue; }
      break;
    }
    return dt;
  }

  columnDefinition(name) {
    const col = { name, type: this.dataType(), nullable: true, explicitNull: null, default: null, autoIncrement: false, onUpdate: false, comment: '', inlinePrimary: false, inlineUnique: false, check: null, invisible: false };
    if (col.type.serial) { col.nullable = false; col.autoIncrement = true; col.inlineUnique = true; }
    for (;;) {
      const t = this.peek();
      if (this.isKw(t, 'NOT') && this.isKw(this.peek(1), 'NULL')) { this.next(); this.next(); col.nullable = false; col.explicitNull = false; continue; }
      if (this.isKw(t, 'NULL')) { this.next(); col.nullable = true; col.explicitNull = true; continue; }
      if (this.isKw(t, 'DEFAULT')) { this.next(); col.default = this.defaultValue(); continue; }
      if (this.isKw(t, 'AUTO_INCREMENT')) { this.next(); col.autoIncrement = true; continue; }
      if (this.isKw(t, 'ON') && this.isKw(this.peek(1), 'UPDATE')) {
        this.next(); this.next();
        const f = this.expectKw('CURRENT_TIMESTAMP', 'NOW', 'LOCALTIME', 'LOCALTIMESTAMP');
        if (this.acceptOp('(')) { if (this.peek().t === 'num') this.next(); this.expectOp(')'); }
        void f;
        col.onUpdate = true;
        continue;
      }
      if (this.isKw(t, 'PRIMARY')) { this.next(); this.expectKw('KEY'); col.inlinePrimary = true; continue; }
      if (this.isKw(t, 'KEY')) { this.next(); col.inlinePrimary = true; continue; }
      if (this.isKw(t, 'UNIQUE')) { this.next(); this.acceptKw('KEY'); col.inlineUnique = true; continue; }
      if (this.isKw(t, 'COMMENT')) { this.next(); col.comment = this.stringLit(); continue; }
      if (this.isKw(t, 'COLLATE')) { this.next(); col.type.collation = this.identOrString().toLowerCase(); continue; }
      if (this.isKw(t, 'CHARACTER') && this.isKw(this.peek(1), 'SET')) { this.next(); this.next(); col.type.charset = this.charsetName(); continue; }
      if (this.isKw(t, 'CHARSET')) { this.next(); col.type.charset = this.charsetName(); continue; }
      if (this.isKw(t, 'COLUMN_FORMAT')) { this.next(); this.expectKw('FIXED', 'DYNAMIC', 'DEFAULT', 'COMPRESSED'); continue; }
      if (this.isKw(t, 'STORAGE')) { this.next(); this.expectKw('DISK', 'MEMORY', 'DEFAULT'); continue; }
      if (this.isKw(t, 'INVISIBLE')) { this.next(); col.invisible = true; continue; }
      if (this.isKw(t, 'CHECK')) {
        this.next(); this.expectOp('(');
        const s = this.peek().pos;
        const e = this.expr();
        const txt = this.text(s, this.lastEnd());
        this.expectOp(')');
        col.check = { expr: e, text: txt };
        continue;
      }
      if (this.isKw(t, 'REFERENCES')) {
        // MariaDB 10.4 parsuje, ale ignoruje REFERENCES w definicji kolumny
        this.referenceDefinition();
        col.ignoredReference = true;
        continue;
      }
      if (this.isKw(t, 'GENERATED') || this.isKw(t, 'AS')) {
        throw notSupported('kolumny generowane (GENERATED / AS)');
      }
      if (this.isKw(t, 'SERIAL') && this.isKw(this.peek(1), 'DEFAULT')) {
        this.next(); this.next(); this.expectKw('VALUE');
        col.nullable = false; col.autoIncrement = true; col.inlineUnique = true;
        continue;
      }
      if (this.isKw(t, 'COMPRESSED') || this.isKw(t, 'WITHOUT') || this.isKw(t, 'WITH')) {
        if (this.acceptKw('COMPRESSED')) { if (this.acceptOp('=')) this.ident(); continue; }
        this.next(); this.expectKw('SYSTEM'); this.expectKw('VERSIONING'); continue;
      }
      break;
    }
    return col;
  }

  defaultValue() {
    const t = this.peek();
    const start = t.pos;
    if (t.t === 'op' && t.v === '(') {
      this.next();
      const e = this.expr();
      this.expectOp(')');
      return { kind: 'expr', expr: e, text: this.text(start + 1, this.lastEnd() - 1) };
    }
    if (t.t === 'op' && (t.v === '-' || t.v === '+')) {
      this.next();
      const n = this.peek();
      if (n.t !== 'num') this.fail();
      this.next();
      return { kind: 'literal', expr: { type: 'num', value: (t.v === '-' ? '-' : '') + n.v, kind: n.kind } };
    }
    if (t.t === 'num') { this.next(); return { kind: 'literal', expr: { type: 'num', value: t.v, kind: t.kind } }; }
    if (t.t === 'str') { this.next(); return { kind: 'literal', expr: { type: 'str', value: t.v } }; }
    if (t.t === 'hex') { this.next(); return { kind: 'literal', expr: { type: 'hex', value: t.v } }; }
    if (t.t === 'bin') { this.next(); return { kind: 'literal', expr: { type: 'bitlit', value: t.v } }; }
    if (this.isKw(t, 'NULL')) { this.next(); return { kind: 'null' }; }
    if (this.isKw(t, 'TRUE', 'FALSE')) { this.next(); return { kind: 'literal', expr: { type: 'bool', value: t.u === 'TRUE' } }; }
    if (this.isKw(t, 'CURRENT_TIMESTAMP', 'NOW', 'LOCALTIME', 'LOCALTIMESTAMP')) {
      this.next();
      if (this.acceptOp('(')) { if (this.peek().t === 'num') this.next(); this.expectOp(')'); }
      return { kind: 'now' };
    }
    if (t.t === 'id' && this.isOpTok(this.peek(1), '(')) {
      const e = this.functionCall();
      return { kind: 'expr', expr: e, text: this.text(start, this.lastEnd()) };
    }
    if (this.isKw(t, 'CURRENT_DATE', 'CURRENT_TIME', 'CURRENT_USER', 'UTC_TIMESTAMP', 'UTC_DATE')) {
      this.next();
      if (this.acceptOp('(')) this.expectOp(')');
      return { kind: 'expr', expr: { type: 'func', name: t.u, args: [] }, text: t.u.toLowerCase() + '()' };
    }
    this.fail();
  }

  tableOptions(allowComma = true) {
    const o = {};
    for (;;) {
      const t = this.peek();
      if (allowComma && t.t === 'op' && t.v === ',' && Object.keys(o).length) { this.next(); continue; }
      if (this.isKw(t, 'ENGINE', 'TYPE')) { this.next(); this.acceptOp('='); o.engine = this.identOrString(); continue; }
      if (this.isKw(t, 'AUTO_INCREMENT')) { this.next(); this.acceptOp('='); o.autoIncrement = parseInt(this.numberLit(), 10); continue; }
      if (this.isKw(t, 'DEFAULT')) { this.next(); continue; }
      if (this.isKw(t, 'CHARACTER') && this.isKw(this.peek(1), 'SET')) { this.next(); this.next(); this.acceptOp('='); o.charset = this.charsetName(); continue; }
      if (this.isKw(t, 'CHARSET')) { this.next(); this.acceptOp('='); o.charset = this.charsetName(); continue; }
      if (this.isKw(t, 'COLLATE')) { this.next(); this.acceptOp('='); o.collation = this.identOrString().toLowerCase(); continue; }
      if (this.isKw(t, 'COMMENT')) { this.next(); this.acceptOp('='); o.comment = this.stringLit(); continue; }
      if (this.isKw(t, 'ROW_FORMAT')) { this.next(); this.acceptOp('='); o.rowFormat = this.next().v; continue; }
      if (this.isKw(t, 'KEY_BLOCK_SIZE', 'AVG_ROW_LENGTH', 'MAX_ROWS', 'MIN_ROWS', 'CHECKSUM', 'DELAY_KEY_WRITE', 'PACK_KEYS', 'STATS_AUTO_RECALC', 'STATS_PERSISTENT', 'STATS_SAMPLE_PAGES', 'PAGE_CHECKSUM', 'TRANSACTIONAL', 'INSERT_METHOD', 'ENCRYPTED', 'ENCRYPTION_KEY_ID', 'PAGE_COMPRESSED', 'PAGE_COMPRESSION_LEVEL', 'IETF_QUOTES', 'SEQUENCE')) {
        this.next(); this.acceptOp('='); this.next(); continue;
      }
      if (this.isKw(t, 'DATA', 'INDEX') && this.isKw(this.peek(1), 'DIRECTORY')) { this.next(); this.next(); this.acceptOp('='); this.stringLit(); continue; }
      if (this.isKw(t, 'TABLESPACE')) { this.next(); this.ident(); continue; }
      if (this.isKw(t, 'UNION')) { this.next(); this.acceptOp('='); this.expectOp('('); this.tableName(); while (this.acceptOp(',')) this.tableName(); this.expectOp(')'); continue; }
      if (this.isKw(t, 'WITH') && this.isKw(this.peek(1), 'SYSTEM')) { this.next(); this.next(); this.expectKw('VERSIONING'); continue; }
      break;
    }
    return o;
  }

  // ---------------------------------------------------------------- DROP
  dropStatement() {
    this.expectKw('DROP');
    const t = this.peek();
    if (this.isKw(t, 'DATABASE', 'SCHEMA')) {
      this.next();
      const ifExists = this.acceptIfExists();
      return { type: 'drop_db', name: this.ident(), ifExists };
    }
    if (this.isKw(t, 'TEMPORARY')) this.next();
    if (this.atKw('TABLE', 'TABLES')) {
      this.next();
      const ifExists = this.acceptIfExists();
      const tables = [this.tableName()];
      while (this.acceptOp(',')) tables.push(this.tableName());
      this.acceptKw('RESTRICT', 'CASCADE');
      return { type: 'drop_table', tables, ifExists };
    }
    if (this.atKw('VIEW')) {
      this.next();
      const ifExists = this.acceptIfExists();
      const tables = [this.tableName()];
      while (this.acceptOp(',')) tables.push(this.tableName());
      this.acceptKw('RESTRICT', 'CASCADE');
      return { type: 'drop_view', tables, ifExists };
    }
    if (this.atKw('INDEX')) {
      this.next();
      const ifExists = this.acceptIfExists();
      const name = this.atKw('PRIMARY') ? this.next().v : this.ident();
      this.expectKw('ON');
      const table = this.tableName();
      return { type: 'drop_index', name, table, ifExists };
    }
    if (this.atKw('USER')) {
      this.next();
      const ifExists = this.acceptIfExists();
      const users = [this.userName()];
      while (this.acceptOp(',')) users.push(this.userName());
      return { type: 'drop_user', users, ifExists };
    }
    if (this.atKw('TRIGGER', 'PROCEDURE', 'FUNCTION', 'EVENT', 'ROLE', 'SEQUENCE', 'SERVER')) throw notSupported(`DROP ${this.peek().u}`);
    this.fail();
  }

  // ---------------------------------------------------------------- ALTER
  alterStatement() {
    this.expectKw('ALTER');
    this.acceptKw('ONLINE');
    const ignore = !!this.acceptKw('IGNORE');
    if (this.atKw('DATABASE', 'SCHEMA')) {
      this.next();
      let name = null;
      if (this.isIdentTok(this.peek()) && !this.atKw('DEFAULT', 'CHARACTER', 'CHARSET', 'COLLATE')) name = this.ident();
      if (this.atKw('UPGRADE')) throw notSupported('ALTER DATABASE UPGRADE');
      const opts = this.dbOptions();
      return { type: 'alter_db', name, ...opts };
    }
    if (this.atKw('USER')) {
      this.next();
      const ifExists = this.acceptIfExists();
      const users = [this.userSpec(true)];
      while (this.acceptOp(',')) users.push(this.userSpec(true));
      this.skipUserOptions();
      return { type: 'alter_user', users, ifExists };
    }
    if (this.atKw('VIEW')) {
      this.next();
      const name = this.tableName();
      let columns = null;
      if (this.acceptOp('(')) { columns = [this.ident()]; while (this.acceptOp(',')) columns.push(this.ident()); this.expectOp(')'); }
      this.expectKw('AS');
      const qStart = this.peek().pos;
      const query = this.queryExpression();
      return { type: 'create_view', name, columns, query, queryText: this.text(qStart, this.lastEnd()), orReplace: true, alter: true };
    }
    this.expectKw('TABLE');
    this.acceptIfExists();
    const table = this.tableName();
    const specs = [];
    if (this.peek().t === 'eof') return { type: 'alter_table', table, specs, ignore };
    do {
      specs.push(this.alterSpec());
    } while (this.acceptOp(','));
    return { type: 'alter_table', table, specs, ignore };
  }

  colPosition() {
    if (this.acceptKw('FIRST')) return { first: true };
    if (this.acceptKw('AFTER')) return { after: this.ident() };
    return null;
  }

  alterSpec() {
    const t = this.peek();
    if (this.isKw(t, 'ADD')) {
      this.next();
      let constraintName = null;
      if (this.atKw('CONSTRAINT')) {
        this.next();
        if (this.atKw('IF')) { this.acceptIfNotExists(); }
        if (!this.atKw('PRIMARY', 'UNIQUE', 'FOREIGN', 'CHECK')) constraintName = this.ident();
      }
      if (this.atKw('PRIMARY')) {
        this.next(); this.expectKw('KEY');
        if (this.acceptKw('USING')) this.next();
        const columns = this.indexColumns(); this.indexOptions();
        return { op: 'add_key', key: { kind: 'PRIMARY', name: 'PRIMARY', columns } };
      }
      if (this.atKw('UNIQUE')) {
        this.next(); this.acceptKw('INDEX', 'KEY');
        const ifNotExists = this.acceptIfNotExists();
        let name = null;
        if (this.isIdentTok(this.peek()) && !this.atKw('USING')) name = this.ident();
        if (this.acceptKw('USING')) this.next();
        const columns = this.indexColumns(); this.indexOptions();
        return { op: 'add_key', key: { kind: 'UNIQUE', name: name || constraintName, columns }, ifNotExists };
      }
      if (this.atKw('FOREIGN')) {
        this.next(); this.expectKw('KEY');
        const ifNotExists = this.acceptIfNotExists();
        let idxName = null;
        if (this.isIdentTok(this.peek())) idxName = this.ident();
        const columns = this.indexColumns().map((c) => c.name);
        const ref = this.referenceDefinition();
        return { op: 'add_fk', fk: { name: constraintName, indexName: idxName, columns, ...ref }, ifNotExists };
      }
      if (this.atKw('CHECK')) {
        this.next(); this.expectOp('(');
        const s = this.peek().pos;
        const e = this.expr();
        const txt = this.text(s, this.lastEnd());
        this.expectOp(')');
        return { op: 'add_check', check: { name: constraintName, expr: e, text: txt } };
      }
      if (constraintName !== null) this.fail();
      if (this.atKw('INDEX', 'KEY')) {
        this.next();
        const ifNotExists = this.acceptIfNotExists();
        let name = null;
        if (this.isIdentTok(this.peek()) && !this.atKw('USING')) name = this.ident();
        if (this.acceptKw('USING')) this.next();
        const columns = this.indexColumns(); this.indexOptions();
        return { op: 'add_key', key: { kind: 'INDEX', name, columns }, ifNotExists };
      }
      if (this.atKw('FULLTEXT', 'SPATIAL')) {
        const kind = this.next().u;
        this.acceptKw('INDEX', 'KEY');
        let name = null;
        if (this.isIdentTok(this.peek())) name = this.ident();
        const columns = this.indexColumns(); this.indexOptions();
        return { op: 'add_key', key: { kind, name, columns } };
      }
      if (this.atKw('PARTITION')) throw notSupported('PARTITION');
      this.acceptKw('COLUMN');
      const ifNotExists = this.acceptIfNotExists();
      if (this.atOp('(')) {
        this.next();
        const cols = [];
        do { const n = this.ident(); cols.push(this.columnDefinition(n)); } while (this.acceptOp(','));
        this.expectOp(')');
        return { op: 'add_columns', columns: cols, ifNotExists };
      }
      const name = this.ident();
      const col = this.columnDefinition(name);
      const pos = this.colPosition();
      return { op: 'add_column', column: col, position: pos, ifNotExists };
    }
    if (this.isKw(t, 'DROP')) {
      this.next();
      if (this.atKw('PRIMARY')) { this.next(); this.expectKw('KEY'); return { op: 'drop_pk' }; }
      if (this.atKw('INDEX', 'KEY')) { this.next(); const ifExists = this.acceptIfExists(); return { op: 'drop_index', name: this.ident(), ifExists }; }
      if (this.atKw('FOREIGN')) { this.next(); this.expectKw('KEY'); const ifExists = this.acceptIfExists(); return { op: 'drop_fk', name: this.ident(), ifExists }; }
      if (this.atKw('CONSTRAINT')) { this.next(); const ifExists = this.acceptIfExists(); return { op: 'drop_constraint', name: this.ident(), ifExists }; }
      if (this.atKw('CHECK')) { this.next(); return { op: 'drop_constraint', name: this.ident() }; }
      if (this.atKw('PARTITION')) throw notSupported('PARTITION');
      this.acceptKw('COLUMN');
      const ifExists = this.acceptIfExists();
      const name = this.ident();
      this.acceptKw('RESTRICT', 'CASCADE');
      return { op: 'drop_column', name, ifExists };
    }
    if (this.isKw(t, 'MODIFY')) {
      this.next(); this.acceptKw('COLUMN');
      const ifExists = this.acceptIfExists();
      const name = this.ident();
      const col = this.columnDefinition(name);
      const pos = this.colPosition();
      return { op: 'modify', name, column: col, position: pos, ifExists };
    }
    if (this.isKw(t, 'CHANGE')) {
      this.next(); this.acceptKw('COLUMN');
      const ifExists = this.acceptIfExists();
      const oldName = this.ident();
      const name = this.ident();
      const col = this.columnDefinition(name);
      const pos = this.colPosition();
      return { op: 'change', oldName, name, column: col, position: pos, ifExists };
    }
    if (this.isKw(t, 'ALTER')) {
      this.next(); this.acceptKw('COLUMN');
      const name = this.ident();
      if (this.acceptKw('SET')) {
        this.expectKw('DEFAULT');
        return { op: 'set_default', name, default: this.defaultValue() };
      }
      if (this.acceptKw('DROP')) { this.expectKw('DEFAULT'); return { op: 'drop_default', name }; }
      this.fail();
    }
    if (this.isKw(t, 'RENAME')) {
      this.next();
      if (this.atKw('COLUMN', 'INDEX', 'KEY')) {
        // MariaDB 10.5+ – w 10.4 (XAMPP) to błąd składni
        this.fail();
      }
      this.acceptKw('TO', 'AS');
      return { op: 'rename', to: this.tableName() };
    }
    if (this.isKw(t, 'ORDER')) {
      this.next(); this.expectKw('BY');
      const cols = [this.ident()];
      this.acceptKw('ASC', 'DESC');
      while (this.acceptOp(',')) { cols.push(this.ident()); this.acceptKw('ASC', 'DESC'); }
      return { op: 'order_by', columns: cols };
    }
    if (this.isKw(t, 'CONVERT')) {
      this.next(); this.expectKw('TO');
      if (this.acceptKw('CHARACTER')) this.expectKw('SET'); else this.expectKw('CHARSET');
      const cs = this.charsetName();
      let coll = null;
      if (this.acceptKw('COLLATE')) coll = this.identOrString().toLowerCase();
      return { op: 'convert', charset: cs, collation: coll };
    }
    if (this.isKw(t, 'DISABLE', 'ENABLE')) { this.next(); this.expectKw('KEYS'); return { op: 'noop' }; }
    if (this.isKw(t, 'FORCE')) { this.next(); return { op: 'noop' }; }
    if (this.isKw(t, 'ALGORITHM', 'LOCK')) { this.next(); this.acceptOp('='); this.next(); return { op: 'noop' }; }
    if (this.isKw(t, 'DISCARD', 'IMPORT')) throw notSupported('TABLESPACE');
    // opcje tabeli
    const save = this.i;
    const opts = this.tableOptions(false);
    if (this.i === save) this.fail();
    return { op: 'options', options: opts };
  }

  renameStatement() {
    this.expectKw('RENAME');
    if (this.acceptKw('USER')) {
      const pairs = [];
      do { const from = this.userName(); this.expectKw('TO'); const to = this.userName(); pairs.push({ from, to }); } while (this.acceptOp(','));
      return { type: 'rename_user', pairs };
    }
    this.expectKw('TABLE', 'TABLES');
    const pairs = [];
    do { const from = this.tableName(); this.expectKw('TO'); const to = this.tableName(); pairs.push({ from, to }); } while (this.acceptOp(','));
    return { type: 'rename_table', pairs };
  }

  // ---------------------------------------------------------------- użytkownicy
  userName() {
    const t = this.peek();
    if (this.isKw(t, 'CURRENT_USER')) {
      this.next();
      if (this.acceptOp('(')) this.expectOp(')');
      return { current: true };
    }
    let user;
    if (t.t === 'str' || t.t === 'qid') { this.next(); user = t.v; }
    else if (t.t === 'id') { this.next(); user = t.v; }
    else this.fail();
    let host = '%';
    const n = this.peek();
    if (n.t === 'var' && !n.sp) { this.next(); host = n.v; }
    else if (n.t === 'op' && n.v === '@') {
      this.next();
      const h = this.peek();
      if (h.t === 'str' || h.t === 'qid' || h.t === 'id') { this.next(); host = h.v; }
      else this.fail();
    }
    return { user, host };
  }
  userSpec(allowAuth) {
    const u = this.userName();
    if (allowAuth && this.atKw('IDENTIFIED')) {
      this.next();
      if (this.acceptKw('BY')) {
        if (this.acceptKw('PASSWORD')) u.passwordHash = this.stringLit();
        else u.password = this.stringLit();
      } else if (this.acceptKw('VIA', 'WITH')) {
        u.plugin = this.identOrString();
        if (this.acceptKw('USING', 'AS', 'BY')) {
          if (this.atKw('PASSWORD') && this.isOpTok(this.peek(1), '(')) { this.next(); this.next(); u.password = this.stringLit(); this.expectOp(')'); }
          else u.authString = this.stringLit();
        }
        while (this.acceptKw('OR')) { this.identOrString(); if (this.acceptKw('USING', 'AS')) this.stringLit(); }
      } else this.fail();
    }
    return u;
  }
  skipUserOptions() {
    if (this.acceptKw('REQUIRE')) {
      if (!this.acceptKw('NONE')) {
        do { this.next(); if (this.peek().t === 'str') this.next(); } while (this.acceptKw('AND') || this.atKw('SSL', 'X509', 'CIPHER', 'ISSUER', 'SUBJECT'));
      }
    }
    if (this.acceptKw('WITH')) {
      while (this.atKw('MAX_QUERIES_PER_HOUR', 'MAX_UPDATES_PER_HOUR', 'MAX_CONNECTIONS_PER_HOUR', 'MAX_USER_CONNECTIONS', 'MAX_STATEMENT_TIME')) { this.next(); this.numberLit(); }
    }
    while (this.atKw('PASSWORD', 'ACCOUNT')) {
      this.next();
      if (this.acceptKw('EXPIRE')) { if (this.acceptKw('INTERVAL')) { this.numberLit(); this.expectKw('DAY'); } else this.acceptKw('NEVER', 'DEFAULT'); }
      else this.expectKw('LOCK', 'UNLOCK');
    }
  }

  privilegeList() {
    const privs = [];
    do {
      const start = this.peek();
      let name;
      const a = this.next();
      if (a.t !== 'id') this.fail(a);
      const U = a.u;
      if (U === 'ALL') { this.acceptKw('PRIVILEGES'); name = 'ALL'; }
      else if (U === 'GRANT') { this.expectKw('OPTION'); name = 'GRANT OPTION'; }
      else if (U === 'CREATE') {
        if (this.acceptKw('TEMPORARY')) { this.expectKw('TABLES'); name = 'CREATE TEMPORARY TABLES'; }
        else if (this.acceptKw('VIEW')) name = 'CREATE VIEW';
        else if (this.acceptKw('ROUTINE')) name = 'CREATE ROUTINE';
        else if (this.acceptKw('USER')) name = 'CREATE USER';
        else if (this.acceptKw('TABLESPACE')) name = 'CREATE TABLESPACE';
        else name = 'CREATE';
      } else if (U === 'SHOW') {
        if (this.acceptKw('DATABASES')) name = 'SHOW DATABASES';
        else { this.expectKw('VIEW'); name = 'SHOW VIEW'; }
      } else if (U === 'ALTER') { name = this.acceptKw('ROUTINE') ? 'ALTER ROUTINE' : 'ALTER'; }
      else if (U === 'LOCK') { this.expectKw('TABLES'); name = 'LOCK TABLES'; }
      else if (U === 'REPLICATION') { const w = this.expectKw('SLAVE', 'CLIENT', 'MASTER', 'REPLICA'); if (w.u === 'MASTER') this.expectKw('ADMIN'); name = 'REPLICATION ' + (w.u === 'REPLICA' ? 'SLAVE' : w.u); }
      else if (U === 'DELETE') { name = this.acceptKw('HISTORY') ? 'DELETE HISTORY' : 'DELETE'; }
      else if (['SELECT', 'INSERT', 'UPDATE', 'DROP', 'RELOAD', 'SHUTDOWN', 'PROCESS', 'FILE', 'REFERENCES', 'INDEX', 'SUPER', 'EXECUTE', 'EVENT', 'TRIGGER', 'USAGE', 'PROXY'].includes(U)) name = U;
      else if (['BINLOG', 'CONNECTION', 'FEDERATED', 'READ_ONLY', 'SET', 'SLAVE'].includes(U)) { while (this.peek().t === 'id' && !this.atKw('ON', 'TO', 'FROM') && !this.atOp(',')) this.next(); name = 'USAGE'; }
      else this.fail(start);
      let columns = null;
      if (this.atOp('(')) {
        this.next();
        columns = [this.ident()];
        while (this.acceptOp(',')) columns.push(this.ident());
        this.expectOp(')');
      }
      privs.push({ name, columns });
    } while (this.acceptOp(','));
    return privs;
  }

  privLevel() {
    this.acceptKw('TABLE');
    if (this.atKw('FUNCTION', 'PROCEDURE', 'PACKAGE')) throw notSupported('uprawnienia do procedur/funkcji');
    if (this.acceptOp('*')) {
      if (this.acceptOp('.')) { this.expectOp('*'); return { kind: 'global' }; }
      return { kind: 'current_db' };
    }
    const a = this.ident();
    if (this.acceptOp('.')) {
      if (this.acceptOp('*')) return { kind: 'db', db: a };
      const b = this.identAfterDot();
      return { kind: 'table', db: a, table: b };
    }
    return { kind: 'table', db: null, table: a };
  }

  grantStatement() {
    this.expectKw('GRANT');
    if (this.atKw('PROXY')) {
      this.next(); this.expectKw('ON'); this.userName(); this.expectKw('TO'); this.userName(); while (this.acceptOp(',')) this.userName();
      if (this.acceptKw('WITH')) { this.expectKw('GRANT'); this.expectKw('OPTION'); }
      return { type: 'noop', info: 'proxy' };
    }
    const privs = this.privilegeList();
    if (!this.atKw('ON')) {
      // GRANT rola TO user
      throw notSupported('role (GRANT rola TO użytkownik)');
    }
    this.expectKw('ON');
    const level = this.privLevel();
    this.expectKw('TO');
    const users = [this.userSpec(true)];
    while (this.acceptOp(',')) users.push(this.userSpec(true));
    let withGrant = false;
    if (this.acceptKw('REQUIRE')) { if (!this.acceptKw('NONE')) { while (this.peek().t !== 'eof' && !this.atKw('WITH')) this.next(); } }
    if (this.acceptKw('WITH')) {
      for (;;) {
        if (this.atKw('GRANT')) { this.next(); this.expectKw('OPTION'); withGrant = true; continue; }
        if (this.atKw('MAX_QUERIES_PER_HOUR', 'MAX_UPDATES_PER_HOUR', 'MAX_CONNECTIONS_PER_HOUR', 'MAX_USER_CONNECTIONS', 'MAX_STATEMENT_TIME')) { this.next(); this.numberLit(); continue; }
        break;
      }
    }
    return { type: 'grant', privs, level, users, withGrant };
  }

  revokeStatement() {
    this.expectKw('REVOKE');
    if (this.atKw('PROXY')) { this.next(); this.expectKw('ON'); this.userName(); this.expectKw('FROM'); this.userName(); return { type: 'noop' }; }
    if (this.atKw('ALL')) {
      // REVOKE ALL PRIVILEGES, GRANT OPTION FROM user
      const save = this.i;
      this.next(); this.acceptKw('PRIVILEGES');
      if (this.acceptOp(',')) {
        if (this.acceptKw('GRANT')) {
          this.expectKw('OPTION');
          this.expectKw('FROM');
          const users = [this.userName()];
          while (this.acceptOp(',')) users.push(this.userName());
          return { type: 'revoke', all: true, users };
        }
      }
      this.i = save;
    }
    const privs = this.privilegeList();
    if (!this.atKw('ON')) throw notSupported('role (REVOKE rola FROM użytkownik)');
    this.expectKw('ON');
    const level = this.privLevel();
    this.expectKw('FROM');
    const users = [this.userName()];
    while (this.acceptOp(',')) users.push(this.userName());
    return { type: 'revoke', privs, level, users };
  }

  // ---------------------------------------------------------------- SHOW / DESCRIBE
  likeOrWhere(st) {
    if (this.acceptKw('LIKE')) st.like = this.stringLit();
    else if (this.acceptKw('WHERE')) st.where = this.expr();
  }

  showStatement() {
    this.expectKw('SHOW');
    const st = { type: 'show', what: null };
    let full = false;
    if (this.acceptKw('FULL')) full = true;
    st.full = full;
    const scope = this.acceptKw('GLOBAL', 'SESSION', 'LOCAL');
    st.global = !!(scope && scope.u === 'GLOBAL');
    const t = this.peek();
    if (t.t !== 'id') this.fail();
    switch (t.u) {
      case 'DATABASES': case 'SCHEMAS': this.next(); st.what = 'databases'; this.likeOrWhere(st); return st;
      case 'TABLES': {
        this.next(); st.what = 'tables';
        if (this.acceptKw('FROM', 'IN')) st.db = this.ident();
        this.likeOrWhere(st); return st;
      }
      case 'COLUMNS': case 'FIELDS': {
        this.next(); st.what = 'columns';
        this.expectKw('FROM', 'IN');
        st.table = this.tableName();
        if (this.acceptKw('FROM', 'IN')) st.table.db = this.ident();
        this.likeOrWhere(st); return st;
      }
      case 'INDEX': case 'INDEXES': case 'KEYS': {
        this.next(); st.what = 'index';
        this.expectKw('FROM', 'IN');
        st.table = this.tableName();
        if (this.acceptKw('FROM', 'IN')) st.table.db = this.ident();
        if (this.acceptKw('WHERE')) st.where = this.expr();
        return st;
      }
      case 'CREATE': {
        this.next();
        const k = this.expectKw('TABLE', 'DATABASE', 'SCHEMA', 'VIEW', 'USER', 'TRIGGER', 'PROCEDURE', 'FUNCTION', 'EVENT').u;
        if (k === 'TABLE' || k === 'VIEW') { st.what = k === 'TABLE' ? 'create_table' : 'create_view'; st.table = this.tableName(); return st; }
        if (k === 'DATABASE' || k === 'SCHEMA') { st.what = 'create_db'; this.acceptIfNotExists(); st.db = this.ident(); return st; }
        if (k === 'USER') { st.what = 'create_user'; st.user = this.userName(); return st; }
        throw notSupported(`SHOW CREATE ${k}`);
      }
      case 'GRANTS': {
        this.next(); st.what = 'grants';
        if (this.acceptKw('FOR')) st.user = this.userName();
        return st;
      }
      case 'VARIABLES': this.next(); st.what = 'variables'; this.likeOrWhere(st); return st;
      case 'STATUS': this.next(); st.what = 'status'; this.likeOrWhere(st); return st;
      case 'WARNINGS': case 'ERRORS': {
        st.what = this.next().u.toLowerCase();
        if (this.atKw('LIMIT')) st.limit = this.limitClause();
        return st;
      }
      case 'COUNT': {
        this.next(); this.expectOp('('); this.expectOp('*'); this.expectOp(')');
        st.what = 'count_' + this.expectKw('WARNINGS', 'ERRORS').u.toLowerCase();
        return st;
      }
      case 'TABLE': {
        this.next(); this.expectKw('STATUS'); st.what = 'table_status';
        if (this.acceptKw('FROM', 'IN')) st.db = this.ident();
        this.likeOrWhere(st); return st;
      }
      case 'ENGINES': case 'STORAGE': this.next(); if (t.u === 'STORAGE') this.expectKw('ENGINES'); st.what = 'engines'; return st;
      case 'ENGINE': this.next(); this.ident(); this.expectKw('STATUS', 'MUTEX'); st.what = 'empty'; return st;
      case 'CHARACTER': this.next(); this.expectKw('SET'); st.what = 'charset'; this.likeOrWhere(st); return st;
      case 'CHARSET': this.next(); st.what = 'charset'; this.likeOrWhere(st); return st;
      case 'COLLATION': this.next(); st.what = 'collation'; this.likeOrWhere(st); return st;
      case 'PROCESSLIST': this.next(); st.what = 'processlist'; return st;
      case 'PRIVILEGES': this.next(); st.what = 'privileges'; return st;
      case 'PLUGINS': this.next(); st.what = 'plugins'; return st;
      case 'TRIGGERS': case 'EVENTS': { this.next(); st.what = 'empty_' + t.u.toLowerCase(); if (this.acceptKw('FROM', 'IN')) this.ident(); this.likeOrWhere(st); return st; }
      case 'PROCEDURE': case 'FUNCTION': { this.next(); if (this.acceptKw('STATUS')) { st.what = 'empty_routines'; this.likeOrWhere(st); return st; } this.expectKw('CODE'); this.tableName(); st.what = 'empty'; return st; }
      case 'OPEN': { this.next(); this.expectKw('TABLES'); if (this.acceptKw('FROM', 'IN')) this.ident(); this.likeOrWhere(st); st.what = 'open_tables'; return st; }
      case 'MASTER': case 'SLAVE': case 'BINARY': case 'BINLOG': case 'RELAYLOG': { while (this.peek().t !== 'eof') this.next(); st.what = 'empty'; return st; }
      case 'PROFILES': case 'PROFILE': { while (this.peek().t !== 'eof') this.next(); st.what = 'empty'; return st; }
      default: this.fail();
    }
  }

  describeStatement() {
    const kw = this.next();
    // EXPLAIN SELECT ...
    if (this.atKw('SELECT', 'INSERT', 'UPDATE', 'DELETE', 'REPLACE', 'EXTENDED', 'PARTITIONS', 'FORMAT', 'ANALYZE') || this.isSelectAhead(0)) {
      this.acceptKw('EXTENDED', 'PARTITIONS');
      if (this.acceptKw('FORMAT')) { this.expectOp('='); this.ident(); }
      const stmt = this.statement();
      return { type: 'explain', stmt };
    }
    void kw;
    const table = this.tableName();
    let column = null;
    if (this.peek().t === 'str') column = this.next().v;
    else if (this.isIdentTok(this.peek())) column = this.ident();
    return { type: 'describe', table, column };
  }

  // ---------------------------------------------------------------- SET
  setStatement() {
    this.expectKw('SET');
    const t = this.peek();
    if (this.isKw(t, 'NAMES')) {
      this.next();
      let cs = 'utf8mb4';
      if (this.acceptKw('DEFAULT')) cs = 'default'; else cs = this.identOrString().toLowerCase();
      let coll = null;
      if (this.acceptKw('COLLATE')) coll = this.identOrString().toLowerCase();
      return { type: 'set_names', charset: cs, collation: coll };
    }
    if ((this.isKw(t, 'CHARACTER') && this.isKw(this.peek(1), 'SET')) || this.isKw(t, 'CHARSET')) {
      this.next(); if (t.u === 'CHARACTER') this.next();
      const cs = this.acceptKw('DEFAULT') ? 'default' : this.identOrString().toLowerCase();
      return { type: 'set_names', charset: cs, collation: null };
    }
    if (this.isKw(t, 'PASSWORD')) {
      this.next();
      let user = null;
      if (this.acceptKw('FOR')) user = this.userName();
      this.expectOp('=');
      let password = null;
      let hash = null;
      if (this.atKw('PASSWORD') && this.isOpTok(this.peek(1), '(')) { this.next(); this.next(); password = this.stringLit(); this.expectOp(')'); }
      else if (this.atKw('OLD_PASSWORD')) throw notSupported('OLD_PASSWORD');
      else hash = this.stringLit();
      return { type: 'set_password', user, password, hash };
    }
    if (this.isKw(t, 'TRANSACTION') || ((this.isKw(t, 'GLOBAL', 'SESSION', 'LOCAL')) && this.isKw(this.peek(1), 'TRANSACTION'))) {
      while (this.peek().t !== 'eof') this.next();
      return { type: 'noop', info: 'set transaction' };
    }
    if (this.isKw(t, 'ROLE') || this.isKw(t, 'DEFAULT') && this.isKw(this.peek(1), 'ROLE')) {
      while (this.peek().t !== 'eof') this.next();
      return { type: 'noop', info: 'set role' };
    }
    if (this.isKw(t, 'STATEMENT')) throw notSupported('SET STATEMENT ... FOR');
    const assignments = [];
    do {
      assignments.push(this.setAssignment());
    } while (this.acceptOp(','));
    return { type: 'set', assignments };
  }

  setAssignment() {
    const t = this.peek();
    let kind = 'sys';
    let scope = 'session';
    let name;
    if (t.t === 'var') { this.next(); kind = 'user'; name = t.v; }
    else if (t.t === 'sysvar') {
      this.next();
      let nm = t.v;
      const m = /^(global|session|local)\.(.*)$/i.exec(nm);
      if (m) { scope = m[1].toLowerCase() === 'global' ? 'global' : 'session'; nm = m[2]; }
      name = nm;
    } else {
      const sc = this.acceptKw('GLOBAL', 'SESSION', 'LOCAL');
      if (sc) scope = sc.u === 'GLOBAL' ? 'global' : 'session';
      const n = this.peek();
      if (n.t === 'sysvar') { this.next(); name = n.v.replace(/^(global|session|local)\./i, ''); }
      else if (n.t === 'id' || n.t === 'qid') { this.next(); name = n.v; }
      else this.fail();
      // nazwa.zmienna (np. default.key_buffer_size)
      if (this.atOp('.')) { this.next(); name = this.identAfterDot(); }
    }
    if (!this.acceptOp('=')) this.expectOp(':=');
    // wartości typu ON/OFF/DEFAULT lub wyrażenie
    let expr;
    const v = this.peek();
    if (v.t === 'id' && ['ON', 'OFF', 'DEFAULT', 'SYSTEM'].includes(v.u) && (this.peek(1).t === 'eof' || this.isOpTok(this.peek(1), ','))) {
      this.next();
      expr = { type: 'keyword', value: v.u };
    } else if (v.t === 'id' && (this.peek(1).t === 'eof' || this.isOpTok(this.peek(1), ',')) && !RESERVED.has(v.u) && kind === 'sys') {
      this.next();
      expr = { type: 'keyword', value: v.v };
    } else {
      expr = this.expr();
    }
    return { kind, scope, name, expr };
  }
}
