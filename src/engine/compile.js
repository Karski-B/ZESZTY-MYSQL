// Kompilator wyrażeń: AST -> funkcja (env) => wartość, z typem statycznym.
//
// env = { rows: [wiersz źródła 0, wiersz źródła 1, ...], outer: env zapytania zewnętrznego,
//         agg: [wartości agregatów grupy], sel: [wartości listy SELECT], sess }

import { Dec } from './decimal.js';
import { err, notSupported } from './errors.js';
import * as DT from './datetime.js';
import { getCollation, compileLike, normalizeCollation, isKnownCollation, CHARSET_DEFAULT_COLLATION, charsetOfCollation } from './collation.js';
import {
  RT, warn, toStr, toDouble, toInteger, toDecimal, toBool, toDateTimeParts, toTimeParts, makeComparator, cmpMode, pickCollation,
  normInt, toBigInt, I64_MIN, I64_MAX, U64_MAX,
  aggregateType, convertTo, groupKeyFn, formatDouble, isNumK, parseCanonicalDateTime,
} from './types.js';
import { FUNCS, dateAddType, dateAddImpl, mysqlRegex, currentDateTimeStr } from './functions.js';
import { AGG_FUNCS } from './parser.js';

// ---------------------------------------------------------------- zakres nazw (scope)
export class Scope {
  constructor({ sources = [], outer = null, cx, clause = 'field list' } = {}) {
    this.sources = sources;
    this.outer = outer;
    this.cx = cx;
    this.clause = clause;
    this.aggAllowed = false;
    this.inAgg = false;
    this.aggs = [];
    this.selAliases = null; // [{name, lc, idx, hasAgg}]
    this.aliasFirst = false; // ORDER BY: aliasy przed kolumnami
    this.havingMode = false; // HAVING: tylko kolumny z GROUP BY / listy SELECT
    this.groupCols = null; // Set kluczy 'src:ci' kolumn z GROUP BY
    this.selectCols = null; // Set kluczy kolumn wybranych w SELECT
    this.correlated = false;
    this.insertRow = null; // dla wyrażeń w INSERT ... VALUES (odwołania do wstawianych kolumn)
    this.valuesFn = null; // VALUES(col) w ON DUPLICATE KEY UPDATE
  }
}

export function makeSource({ idx, alias, db = null, tableName = null, cols, kind = 'table', table = null }) {
  const src = { idx, alias, aliasLc: alias ? alias.toLowerCase() : null, db, tableName, kind, table, cols: cols.map((c) => ({ ...c, lc: c.name.toLowerCase() })), hidden: new Set() };
  src.colIndex = new Map();
  src.cols.forEach((c, i) => { if (!src.colIndex.has(c.lc)) src.colIndex.set(c.lc, i); });
  return src;
}

const CLAUSE_1052 = { 'field list': 'field list', 'where clause': 'where clause', 'on clause': 'on clause', 'order clause': 'order clause', 'group statement': 'group statement', 'having clause': 'having clause' };

function colDisplayName(n) {
  return (n.db ? n.db + '.' : '') + (n.table ? n.table + '.' : '') + n.name;
}

// wyszukanie kolumny w zakresie (i zakresach zewnętrznych)
export function resolveColumn(scope, n) {
  const lc = n.name.toLowerCase();
  const tlc = n.table ? n.table.toLowerCase() : null;
  const dlc = n.db ? n.db.toLowerCase() : null;
  let depth = 0;
  for (let sc = scope; sc; sc = sc.outer, depth++) {
    const hits = [];
    let tableFound = false;
    for (const src of sc.sources) {
      if (tlc) {
        if (dlc) {
          if (!(src.db === dlc && (src.aliasLc === tlc) && src.tableName && src.tableName.toLowerCase() === tlc)) continue;
        } else if (src.aliasLc !== tlc) continue;
        tableFound = true;
        const ci = src.colIndex.get(lc);
        if (ci !== undefined) hits.push({ src, ci });
      } else {
        const ci = src.colIndex.get(lc);
        if (ci !== undefined && !src.hidden.has(lc)) hits.push({ src, ci });
      }
    }
    if (hits.length > 1) {
      throw err(1052, n.name, CLAUSE_1052[scope.clause] || scope.clause);
    }
    if (hits.length === 1) {
      const { src, ci } = hits[0];
      return { depth, src, ci, col: src.cols[ci], scope: sc };
    }
    void tableFound;
  }
  return null;
}

// ---------------------------------------------------------------- pomocnicze
const INT = { k: 'int' };
const DBL = { k: 'dbl' };
const NULLT = { k: 'null' };
const konst = (v, t) => ({ f: () => v, t, konst: true, value: v });

export function truth(v, t) {
  if (v === null) return null;
  return toBool(v, t ? t.k : (typeof v === 'number' ? 'int' : 'str'));
}
const truthy = (v, t) => truth(v, t) === true;
const b2i = (b) => (b === null ? null : b ? 1 : 0);

function numericKind(t) {
  if (t.hexNum !== undefined) return 'int';
  switch (t.k) {
    case 'int': case 'year': return 'int';
    case 'dec': return 'dec';
    case 'dbl': case 'flt': return 'dbl';
    case 'date': return 'int';
    case 'datetime': case 'time': return t.fsp ? 'dec' : 'int';
    case 'null': return 'null';
    default: return 'dbl';
  }
}
function scaleOf(t) {
  if (t.k === 'dec') return t.scale || 0;
  if ((t.k === 'datetime' || t.k === 'time') && t.fsp) return t.fsp;
  return 0;
}
// konwerter na typ liczbowy
function numConv(t, kind) {
  if (t.hexNum !== undefined) {
    const n = t.hexNum;
    if (kind === 'int') return () => n;
    if (kind === 'dec') return () => Dec.fromInt(n);
    return () => n;
  }
  const k = t.k;
  if (kind === 'int') return (v) => toInteger(v, k);
  if (kind === 'dec') return (v) => toDecimal(v, k);
  return (v) => toDouble(v, k);
}

// klucz porównania (IN, grupowanie wg trybu porównania)
export function cmpKeyFn(mode, t, coll) {
  const k = t.k;
  switch (mode) {
    case 'int': return (v) => (v === null ? null : 'n' + toInteger(v, k));
    case 'dec': return (v) => {
      if (v === null) return null;
      let s = toDecimal(v, k).toString();
      if (s.includes('.')) s = s.replace(/0+$/, '').replace(/\.$/, '');
      if (s === '-0') s = '0';
      return 'n' + s;
    };
    case 'dbl': return (v) => (v === null ? null : 'n' + (toDouble(v, k) + 0));
    case 'str': { const c = getCollation(coll); return (v) => (v === null ? null : 's' + c.key(toStr(v, t))); }
    case 'date': return (v) => (v === null ? null : 'd' + v);
    case 'datetime': return (v) => { if (v === null) return null; const p = toDateTimeParts(v, k); return p ? 'd' + DT.fmtDateTime(p, 6) : null; };
    case 'time': return (v) => { if (v === null) return null; const p = toTimeParts(v, k); return p ? 't' + DT.timeToSeconds(p) : null; };
    default: return (v) => (v === null ? null : String(v));
  }
}

function litType(n, cx) {
  if (n.introducer) {
    const cs = n.introducer.replace(/^_/, '').toLowerCase();
    if (cs === 'binary') return { k: 'str', coll: 'binary', coer: 4 };
    return { k: 'str', coll: CHARSET_DEFAULT_COLLATION[cs] || RT.collationConnection, coer: 4 };
  }
  void cx;
  return { k: 'str', coll: RT.collationConnection, coer: 4 };
}

// ---------------------------------------------------------------- kompilacja
export function compileExpr(n, scope) {
  const c = compileNode(n, scope);
  return c;
}

function compileNode(n, scope) {
  switch (n.type) {
    case 'num': {
      if (n.kind === 'int') {
        const s = String(n.value);
        const big = BigInt(s);
        if (big > 9007199254740991n || big < -9007199254740991n) {
          if (big > 18446744073709551615n || big < -9223372036854775808n) return konst(Dec.parse(s), { k: 'dec', scale: 0 });
          return konst(big, { k: 'int', unsigned: big > 9223372036854775807n });
        }
        return konst(Number(s), { k: 'int' });
      }
      if (n.kind === 'dec') { const d = Dec.parse(n.value); return konst(d, { k: 'dec', scale: d.s }); }
      return konst(parseFloat(n.value), { k: 'dbl', fixed: null });
    }
    case 'str': return konst(n.value, litType(n, scope.cx));
    case 'hex': {
      const h = String(n.value);
      const bytes = [];
      const hh = h.length % 2 ? '0' + h : h;
      for (let i = 0; i < hh.length; i += 2) bytes.push(parseInt(hh.slice(i, i + 2), 16));
      let s;
      try { s = new TextDecoder('utf-8', { fatal: true }).decode(new Uint8Array(bytes)); } catch { s = String.fromCharCode(...bytes); }
      const num = Number(BigInt('0x' + (h || '0')));
      return konst(s, { k: 'str', coll: 'binary', coer: 4, hexNum: num });
    }
    case 'bitlit': {
      const b = String(n.value) || '0';
      const num = Number(BigInt('0b' + b));
      const bytes = [];
      let x = BigInt('0b' + b);
      do { bytes.unshift(Number(x & 255n)); x >>= 8n; } while (x > 0n);
      return konst(String.fromCharCode(...bytes), { k: 'str', coll: 'binary', coer: 4, hexNum: num });
    }
    case 'null': return konst(null, NULLT);
    case 'bool': return konst(n.value ? 1 : 0, INT);
    case 'paren': return compileNode(n.expr, scope);
    case 'typedlit': return compileTypedLit(n);
    case 'var': {
      const sess = scope.cx.session;
      const name = n.name.toLowerCase();
      const cur = sess.userVars.get(name);
      const t = cur ? cur.t : { k: 'str', coll: RT.collationConnection, coer: 2 };
      return { f: () => { const v = sess.userVars.get(name); return v ? convertTo(v.v, v.t, t) : null; }, t };
    }
    case 'sysvar': {
      const r = scope.cx.session.getSysVar(n.name);
      return { f: () => r.value, t: r.t, konst: true };
    }
    case 'assign': {
      const e = compileNode(n.expr, scope);
      const sess = scope.cx.session;
      const name = n.name.toLowerCase();
      return { f: (env) => { const v = e.f(env); sess.userVars.set(name, { v, t: e.t }); return v; }, t: e.t };
    }
    case 'col': return compileCol(n, scope);
    case 'logic': return compileLogic(n, scope);
    case 'not': {
      const e = compileNode(n.expr, scope);
      return { f: (env) => { const b = truth(e.f(env), e.t); return b === null ? null : b ? 0 : 1; }, t: INT, agg: e.agg };
    }
    case 'is': {
      const e = compileNode(n.expr, scope);
      const w = n.what;
      const neg = n.not;
      let fn;
      if (w === 'NULL') fn = (v) => v === null;
      else if (w === 'UNKNOWN') fn = (v) => v === null;
      else if (w === 'TRUE') fn = (v) => truth(v, e.t) === true;
      else fn = (v) => truth(v, e.t) === false;
      return { f: (env) => { const r = fn(e.f(env)); return (neg ? !r : r) ? 1 : 0; }, t: INT, agg: e.agg };
    }
    case 'cmp': return compileCmp(n, scope);
    case 'quantified': return compileQuantified(n, scope);
    case 'in': return compileIn(n, scope);
    case 'between': {
      const e = compileNode(n.expr, scope), lo = compileNode(n.low, scope), hi = compileNode(n.high, scope);
      // wartość badana konwertowana raz na wiersz (wspólny bufor), stałe granice – raz w ogóle
      const eCache = new Map();
      const c1 = makeComparator(e.t, lo.t, pickCollation(e.t, lo.t, hi.t), { aConst: true, aCache: eCache, bConst: lo.konst });
      const c2 = makeComparator(e.t, hi.t, pickCollation(e.t, lo.t, hi.t), { aConst: true, aCache: eCache, bConst: hi.konst });
      const neg = n.not;
      return {
        f: (env) => {
          const v = e.f(env);
          eCache.clear();
          const a = c1(v, lo.f(env));
          const b = c2(v, hi.f(env));
          // v >= lo AND v <= hi (logika trójwartościowa)
          const x = a === null ? null : a >= 0;
          const y = b === null ? null : b <= 0;
          let r;
          if (x === false || y === false) r = false; else if (x === null || y === null) r = null; else r = true;
          if (r === null) return null;
          return (neg ? !r : r) ? 1 : 0;
        },
        t: INT, agg: e.agg || lo.agg || hi.agg,
      };
    }
    case 'like': return compileLikeNode(n, scope);
    case 'regexp': {
      const e = compileNode(n.expr, scope), p = compileNode(n.pattern, scope);
      const coll = pickCollation(e.t, p.t);
      const ci = !/_bin$|^binary$/.test(coll);
      let lastP = null, lastRe = null;
      const neg = n.not;
      return {
        f: (env) => {
          const v = e.f(env); const pv = p.f(env);
          if (v === null || pv === null) return null;
          const ps = toStr(pv, p.t);
          if (ps !== lastP) { lastRe = mysqlRegex(ps, ci); lastP = ps; }
          const r = lastRe.test(toStr(v, e.t));
          return (neg ? !r : r) ? 1 : 0;
        },
        t: INT, agg: e.agg || p.agg,
      };
    }
    case 'arith': return compileArith(n, scope);
    case 'unary': return compileUnary(n, scope);
    case 'uplus': return compileNode(n.expr, scope);
    case 'binary': {
      const e = compileNode(n.expr, scope);
      return { f: (env) => { const v = e.f(env); return v === null ? null : toStr(v, e.t); }, t: { k: 'str', coll: 'binary', coer: 0 }, agg: e.agg };
    }
    case 'collate': {
      const e = compileNode(n.expr, scope);
      const coll = normalizeCollation(n.collation);
      if (!isKnownCollation(coll)) throw err(1273, n.collation);
      if (e.t.k === 'str' && e.t.coll && e.t.coll !== 'binary') {
        const cs = charsetOfCollation(e.t.coll), cs2 = charsetOfCollation(coll);
        if (cs !== cs2 && !(cs === 'utf8mb4' && cs2 === 'utf8mb4')) throw err(1253, coll, cs);
      }
      return { f: (env) => { const v = e.f(env); return v === null ? null : toStr(v, e.t); }, t: { k: 'str', coll, coer: 0 }, agg: e.agg };
    }
    case 'dateadd': {
      const d = compileNode(n.date, scope);
      const iv = compileNode(n.interval.expr, scope);
      const unit = n.interval.unit;
      const t = dateAddType(d.t, unit);
      const fn = dateAddImpl(d.t, unit, n.sub);
      return { f: (env) => fn(d.f(env), iv.f(env), iv.t), t, agg: d.agg || iv.agg };
    }
    case 'interval': throw err(1064, 'INTERVAL', 1);
    case 'case': return compileCase(n, scope);
    case 'cast': return compileCast(n, scope);
    case 'convert_using': {
      const e = compileNode(n.expr, scope);
      const cs = n.charset === 'utf8mb3' ? 'utf8' : n.charset;
      const coll = cs === 'binary' ? 'binary' : CHARSET_DEFAULT_COLLATION[cs] || RT.collationConnection;
      return { f: (env) => { const v = e.f(env); return v === null ? null : toStr(v, e.t); }, t: { k: 'str', coll, coer: 2 }, agg: e.agg };
    }
    case 'subquery': return compileScalarSubquery(n, scope);
    case 'exists': {
      const plan = scope.cx.planSubquery(n.query, scope);
      const cache = makeSubCache(plan);
      return { f: (env) => (cache(env, 1).length > 0 ? 1 : 0), t: INT };
    }
    case 'row': {
      const items = n.items.map((x) => compileNode(x, scope));
      return { f: (env) => items.map((i) => i.f(env)), t: { k: 'row', items: items.map((i) => i.t) }, row: items };
    }
    case 'default': return compileDefault(n, scope);
    case 'func': return compileFunc(n, scope);
    default:
      throw notSupported(`wyrażenie typu ${n.type}`);
  }
}

function compileTypedLit(n) {
  const s = String(n.value);
  if (n.kind === 'DATE') {
    const p = DT.parseDateTimeStr(s);
    if (!p || /\d\s+\d/.test(s.trim()) && p.hasTime) throw err(1525, 'DATE', s);
    return konst(DT.fmtDate(p), { k: 'date' });
  }
  if (n.kind === 'TIME') {
    const p = DT.parseTimeStr(s);
    if (!p) throw err(1525, 'TIME', s);
    const fsp = /\.(\d+)/.exec(s) ? Math.min(6, /\.(\d+)/.exec(s)[1].length) : 0;
    return konst(DT.fmtTime(p, fsp), { k: 'time', fsp });
  }
  const p = DT.parseDateTimeStr(s);
  if (!p) throw err(1525, 'DATETIME', s);
  const fsp = /\.(\d+)\s*$/.exec(s) ? Math.min(6, /\.(\d+)\s*$/.exec(s)[1].length) : 0;
  return konst(DT.fmtDateTime(p, fsp), { k: 'datetime', fsp });
}

function compileCol(n, scope) {
  if (n.isLimitVar) throw err(1327, n.name);
  // ORDER BY / HAVING: najpierw aliasy z listy SELECT
  if (!n.table && scope.selAliases && (scope.aliasFirst || scope.havingMode)) {
    const lc = n.name.toLowerCase();
    const a = scope.selAliases.find((x) => x.lc === lc);
    if (a && (scope.aliasFirst || a.isAlias || a.isColName)) {
      const idx = a.idx;
      n._selIdx = idx;
      return { f: (env) => env.sel[idx], t: a.t, agg: a.hasAgg, selRef: idx };
    }
  }
  if (scope.insertRow && !n.table) {
    const ir = scope.insertRow;
    const ci = ir.colIndex.get(n.name.toLowerCase());
    if (ci !== undefined) return { f: (env) => env.insertVals[ci], t: ir.types[ci] };
    throw err(1054, colDisplayName(n), scope.clause);
  }
  const r = resolveColumn(scope, n);
  if (!r) {
    // GROUP BY: aliasy jako ostatnia możliwość
    if (!n.table && scope.selAliases) {
      const lc = n.name.toLowerCase();
      const a = scope.selAliases.find((x) => x.lc === lc);
      if (a) {
        if (scope.clause === 'group statement' && a.hasAgg) throw err(1056, a.name);
        const idx = a.idx;
        n._selIdx = idx;
        return { f: (env) => env.sel[idx], t: a.t, agg: a.hasAgg, selRef: idx, aliasItem: a };
      }
    }
    throw err(1054, colDisplayName(n), scope.clause);
  }
  n._res = { alias: r.src.alias, name: r.col.name, db: r.src.db, table: r.src.tableName, kind: r.src.kind };
  if (r.src.colPriv) r.src.colPriv(r.col.name);
  if (scope.havingMode && r.depth === 0 && !scope.inAgg) {
    const key = r.src.idx + ':' + r.ci;
    if (!(scope.groupCols && scope.groupCols.has(key)) && !(scope.selectCols && scope.selectCols.has(key))) {
      throw err(1054, colDisplayName(n), 'having clause');
    }
  }
  const si = r.src.idx, ci = r.ci, t = r.col.t;
  if (r.depth > 0) {
    // odwołanie skorelowane – oznacz wszystkie zakresy pośrednie
    let sc = scope;
    for (let d = 0; d < r.depth; d++) { sc.correlated = true; sc = sc.outer; }
    const depth = r.depth;
    return {
      f: (env) => { let e = env; for (let d = 0; d < depth; d++) e = e.outer; const row = e.rows[si]; return row ? row[ci] : null; },
      t, colRef: { src: r.src, ci, depth },
    };
  }
  return { f: (env) => { const row = env.rows[si]; return row ? row[ci] : null; }, t, colRef: { src: r.src, ci, depth: 0 } };
}

function compileLogic(n, scope) {
  const a = compileNode(n.left, scope), b = compileNode(n.right, scope);
  const ta = a.t, tb = b.t;
  const agg = a.agg || b.agg;
  if (n.op === 'AND') {
    return { f: (env) => { const x = truth(a.f(env), ta); if (x === false) return 0; const y = truth(b.f(env), tb); if (y === false) return 0; if (x === null || y === null) return null; return 1; }, t: INT, agg };
  }
  if (n.op === 'OR') {
    return { f: (env) => { const x = truth(a.f(env), ta); if (x === true) return 1; const y = truth(b.f(env), tb); if (y === true) return 1; if (x === null || y === null) return null; return 0; }, t: INT, agg };
  }
  return { f: (env) => { const x = truth(a.f(env), ta); const y = truth(b.f(env), tb); if (x === null || y === null) return null; return x !== y ? 1 : 0; }, t: INT, agg };
}

const CMP_OPS = {
  '=': (r) => r === 0, '<=>': (r) => r === 0, '<>': (r) => r !== 0, '!=': (r) => r !== 0,
  '<': (r) => r < 0, '<=': (r) => r <= 0, '>': (r) => r > 0, '>=': (r) => r >= 0,
};

function rowCompare(op, a, b) {
  const la = a.row || (a.t.k === 'row' ? a.t.items : null);
  const lb = b.row || (b.t.k === 'row' ? b.t.items : null);
  const na = a.t.k === 'row' ? a.t.items.length : 1, nb = b.t.k === 'row' ? b.t.items.length : 1;
  if (na !== nb) throw err(1241, na);
  void la; void lb;
  const cmps = a.t.items.map((ta, i) => makeComparator(ta, b.t.items[i]));
  const test = CMP_OPS[op];
  const nullSafe = op === '<=>';
  return {
    f: (env) => {
      const x = a.f(env), y = b.f(env);
      if (x === null || y === null) return nullSafe ? (x === y ? 1 : 0) : null;
      let sawNull = false;
      for (let i = 0; i < cmps.length; i++) {
        if (x[i] === null || y[i] === null) {
          if (nullSafe) { if (x[i] !== y[i]) return 0; continue; }
          if (op === '=' || op === '<>' || op === '!=') { sawNull = true; continue; }
          return null;
        }
        const r = cmps[i](x[i], y[i]);
        if (r !== 0) {
          if (op === '=') return 0;
          if (op === '<>' || op === '!=') return 1;
          return test(r) ? 1 : 0;
        }
      }
      if (sawNull) return null;
      return test(0) ? 1 : 0;
    },
    t: INT,
  };
}

function compileCmp(n, scope) {
  // porównanie z podzapytaniem zwracającym wiersz
  const a = compileNode(n.left, scope);
  const b = compileNode(n.right, scope);
  if (a.t.k === 'row' || b.t.k === 'row') {
    if (a.t.k !== 'row' || b.t.k !== 'row') throw err(1241, a.t.k === 'row' ? a.t.items.length : 1);
    return rowCompare(n.op, a, b);
  }
  const cmp = makeComparator(a.t, b.t, pickCollation(a.t, b.t), { aConst: a.konst, bConst: b.konst });
  const test = CMP_OPS[n.op];
  const agg = a.agg || b.agg;
  if (n.op === '<=>') {
    return { f: (env) => { const x = a.f(env), y = b.f(env); if (x === null || y === null) return x === null && y === null ? 1 : 0; return cmp(x, y) === 0 ? 1 : 0; }, t: INT, agg };
  }
  return {
    f: (env) => { const r = cmp(a.f(env), b.f(env)); return r === null ? null : test(r) ? 1 : 0; },
    t: INT, agg,
    eq: n.op === '=' ? { a, b } : null,
  };
}

function compileQuantified(n, scope) {
  const a = compileNode(n.left, scope);
  const plan = scope.cx.planSubquery(n.query, scope);
  if (plan.columns.length !== 1) throw err(1241, 1);
  const bt = plan.columns[0].t;
  const cmp = makeComparator(a.t, bt, pickCollation(a.t, bt));
  const test = CMP_OPS[n.op];
  const isAll = n.quant === 'ALL';
  const cache = makeSubCache(plan);
  return {
    f: (env) => {
      const x = a.f(env);
      const rows = cache(env);
      if (isAll) {
        if (!rows.length) return 1;
        if (x === null) return null;
        let sawNull = false;
        for (const r of rows) {
          const c = cmp(x, r[0]);
          if (c === null) { sawNull = true; continue; }
          if (!test(c)) return 0;
        }
        return sawNull ? null : 1;
      }
      if (!rows.length) return 0;
      if (x === null) return null;
      let sawNull = false;
      for (const r of rows) {
        const c = cmp(x, r[0]);
        if (c === null) { sawNull = true; continue; }
        if (test(c)) return 1;
      }
      return sawNull ? null : 0;
    },
    t: INT, agg: a.agg,
  };
}

function compileIn(n, scope) {
  const a = compileNode(n.expr, scope);
  const neg = n.not;
  const fin = (r) => (r === null ? null : (neg ? !r : r) ? 1 : 0);
  if (n.query) {
    const plan = scope.cx.planSubquery(n.query, scope);
    const width = a.t.k === 'row' ? a.t.items.length : 1;
    if (plan.columns.length !== width) throw err(1241, width);
    const cache = makeSubCache(plan);
    if (width === 1) {
      const bt = plan.columns[0].t;
      const mode = cmpMode(a.t, bt);
      const coll = pickCollation(a.t, bt);
      const ka = cmpKeyFn(mode, a.t, coll), kb = cmpKeyFn(mode, bt, coll);
      let setCache = null, setRows = null;
      return {
        f: (env) => {
          const x = a.f(env);
          const rows = cache(env);
          if (!rows.length) return fin(false);
          if (x === null) return null;
          if (setRows !== rows) {
            const s = new Set(); let hasNull = false;
            for (const r of rows) { const k = kb(r[0]); if (k === null) hasNull = true; else s.add(k); }
            setCache = { s, hasNull }; setRows = rows;
          }
          const k = ka(x);
          if (k === null) return null;
          if (setCache.s.has(k)) return fin(true);
          return setCache.hasNull ? null : fin(false);
        },
        t: INT, agg: a.agg,
      };
    }
    const cmps = a.t.items.map((t, i) => makeComparator(t, plan.columns[i].t));
    return {
      f: (env) => {
        const x = a.f(env);
        const rows = cache(env);
        let sawNull = false;
        for (const r of rows) {
          let eq = true, nul = false;
          for (let i = 0; i < width; i++) { const c = cmps[i](x[i], r[i]); if (c === null) nul = true; else if (c !== 0) { eq = false; break; } }
          if (eq && !nul) return fin(true);
          if (eq && nul) sawNull = true;
        }
        return sawNull ? null : fin(false);
      },
      t: INT, agg: a.agg,
    };
  }
  const list = n.list.map((x) => compileNode(x, scope));
  if (a.t.k === 'row') {
    const rowsC = list.map((l) => { if (l.t.k !== 'row' || l.t.items.length !== a.t.items.length) throw err(1241, a.t.items.length); return { l, cmps: a.t.items.map((t, i) => makeComparator(t, l.t.items[i])) }; });
    return {
      f: (env) => {
        const x = a.f(env);
        let sawNull = false;
        for (const { l, cmps } of rowsC) {
          const y = l.f(env);
          let eq = true, nul = false;
          for (let i = 0; i < cmps.length; i++) { const c = cmps[i](x[i], y[i]); if (c === null) nul = true; else if (c !== 0) { eq = false; break; } }
          if (eq && !nul) return fin(true);
          if (eq && nul) sawNull = true;
        }
        return sawNull ? null : fin(false);
      },
      t: INT,
    };
  }
  // tryb porównania: wspólny dla wszystkich elementów
  const allConst = list.every((l) => l.konst);
  const aCache = new Map(); // wartość badana konwertowana raz na wiersz
  const cmps = list.map((l) => makeComparator(a.t, l.t, pickCollation(a.t, l.t), { aConst: true, aCache, bConst: l.konst }));
  if (allConst && list.length > 8) {
    const mode = cmpMode(a.t, aggregateType(list.map((l) => l.t)));
    const coll = pickCollation(a.t, ...list.map((l) => l.t));
    const ka = cmpKeyFn(mode, a.t, coll);
    const s = new Set(); let hasNull = false;
    for (const l of list) { const v = l.f(null); if (v === null) hasNull = true; else s.add(cmpKeyFn(mode, l.t, coll)(v)); }
    return { f: (env) => { const x = a.f(env); if (x === null) return null; if (s.has(ka(x))) return fin(true); return hasNull ? null : fin(false); }, t: INT, agg: a.agg };
  }
  return {
    f: (env) => {
      const x = a.f(env);
      if (x === null) return null;
      aCache.clear();
      let sawNull = false;
      for (let i = 0; i < list.length; i++) {
        const r = cmps[i](x, list[i].f(env));
        if (r === null) sawNull = true;
        else if (r === 0) return fin(true);
      }
      return sawNull ? null : fin(false);
    },
    t: INT, agg: a.agg || list.some((l) => l.agg),
  };
}

function compileLikeNode(n, scope) {
  const e = compileNode(n.expr, scope), p = compileNode(n.pattern, scope);
  const esc = n.escape ? compileNode(n.escape, scope) : null;
  const coll = pickCollation(e.t, p.t);
  const neg = n.not;
  let lastP = null, lastEsc = null, lastFn = null;
  return {
    f: (env) => {
      const v = e.f(env), pv = p.f(env);
      if (v === null || pv === null) return null;
      const ps = toStr(pv, p.t);
      const es = esc ? toStr(esc.f(env), esc.t) : '\\';
      if (ps !== lastP || es !== lastEsc) { lastFn = compileLike(ps, coll, es === '' ? '\\' : es); lastP = ps; lastEsc = es; }
      const r = lastFn(toStr(v, e.t));
      return (neg ? !r : r) ? 1 : 0;
    },
    t: INT, agg: e.agg || p.agg,
  };
}

// ---------------------------------------------------------------- arytmetyka
function arithResultType(op, ta, tb) {
  const ka = numericKind(ta), kb = numericKind(tb);
  if (ka === 'null' || kb === 'null') {
    const other = ka === 'null' ? tb : ta;
    if (ka === 'null' && kb === 'null') return { k: 'dbl', kind: 'dbl', nullOnly: true };
    const ko = numericKind(other);
    if (op === '/') return ko === 'dbl' ? { k: 'dbl', kind: 'dbl' } : { k: 'dec', scale: scaleOf(other) + 4, kind: 'dec' };
    return ko === 'int' ? { k: 'int', kind: 'int' } : ko === 'dec' ? { k: 'dec', scale: scaleOf(other), kind: 'dec' } : { k: 'dbl', kind: 'dbl' };
  }
  // DIV: arytmetyka DECIMAL, gdy któryś argument nie jest liczbą całkowitą (jak Item_func_int_div)
  if (op === 'DIV') return { k: 'int', kind: ka === 'int' && kb === 'int' ? 'int' : 'dec', div: true };
  if (op === '&' || op === '|' || op === '^' || op === '<<' || op === '>>') return { k: 'int', kind: 'int', bit: true, unsigned: true };
  if (ka === 'dbl' || kb === 'dbl') {
    const fa = ta.k === 'int' || ta.k === 'year' ? 0 : ta.fixed ?? (ta.k === 'dec' ? ta.scale : null);
    const fb = tb.k === 'int' || tb.k === 'year' ? 0 : tb.fixed ?? (tb.k === 'dec' ? tb.scale : null);
    let fixed = null;
    if (fa !== null && fb !== null && fa !== undefined && fb !== undefined && (ta.fixed != null || tb.fixed != null)) {
      if (op === '+' || op === '-' || op === '%') fixed = Math.max(fa, fb);
      else if (op === '*') fixed = Math.min(fa + fb, 30);
    }
    return { k: 'dbl', kind: 'dbl', fixed };
  }
  if (op === '/') return { k: 'dec', scale: Math.min(scaleOf(ta) + RT.divPrecisionIncrement, 38), kind: 'dec' };
  if (ka === 'dec' || kb === 'dec') {
    const sa = scaleOf(ta), sb = scaleOf(tb);
    const scale = op === '*' ? Math.min(sa + sb, 38) : Math.max(sa, sb);
    return { k: 'dec', scale, kind: 'dec' };
  }
  return { k: 'int', kind: 'int', unsigned: !!(ta.unsigned || tb.unsigned) };
}

function divZero() {
  if (RT.divZeroIsError) throw err(1365);
  if (RT.divZero !== 'none') warn(1365, 'Division by 0');
  return null;
}

function compileArith(n, scope) {
  const a = compileNode(n.left, scope), b = compileNode(n.right, scope);
  const op = n.op === 'MOD' ? '%' : n.op;
  const rt = arithResultType(op, a.t, b.t);
  const agg = a.agg || b.agg;
  const kind = rt.kind;
  const ca = numConv(a.t, kind), cb = numConv(b.t, kind);
  const t = { k: rt.k, scale: rt.scale, fixed: rt.fixed, unsigned: rt.unsigned };
  let fn;
  if (rt.nullOnly) return { f: () => null, t: { k: 'dbl' }, agg };
  if (rt.bit) {
    const ia = numConv(a.t, 'int'), ib = numConv(b.t, 'int');
    const big = (x) => BigInt.asUintN(64, toBigInt(x));
    const ops = { '&': (x, y) => big(x) & big(y), '|': (x, y) => big(x) | big(y), '^': (x, y) => big(x) ^ big(y), '<<': (x, y) => (y >= 64 ? 0n : BigInt.asUintN(64, big(x) << BigInt(y))), '>>': (x, y) => (y >= 64 ? 0n : big(x) >> BigInt(y)) };
    const o = ops[op];
    return { f: (env) => { const x = a.f(env), y = b.f(env); if (x === null || y === null) return null; return normInt(o(ia(x), ib(y))); }, t: { k: 'int', unsigned: true }, agg };
  }
  if (op === 'DIV') {
    if (kind === 'int') fn = (x, y) => {
      if (y === 0 || y === 0n) return divZero();
      if (typeof x === 'bigint' || typeof y === 'bigint') return normInt(toBigInt(x) / toBigInt(y));
      return Math.trunc(x / y);
    };
    else if (kind === 'dec') fn = (x, y) => (y.isZero() ? divZero() : Number(x.intDiv(y)));
    else fn = (x, y) => (y === 0 ? divZero() : Math.trunc(x / y));
    return { f: (env) => { const x = a.f(env), y = b.f(env); if (x === null || y === null) return null; return fn(ca(x), cb(y)); }, t: INT, agg };
  }
  const isUnsignedSub = op === '-' && kind === 'int' && (a.t.unsigned || b.t.unsigned);
  const isUnsigned = kind === 'int' && (a.t.unsigned || b.t.unsigned);
  if (kind === 'int') {
    switch (op) {
      case '+': fn = (x, y) => x + y; break;
      case '-': fn = (x, y) => x - y; break;
      case '*': fn = (x, y) => x * y; break;
      case '%': fn = (x, y) => (y === 0 ? divZero() : x % y); break;
      default: fn = null;
    }
  } else if (kind === 'dec') {
    switch (op) {
      case '+': fn = (x, y) => x.add(y); break;
      case '-': fn = (x, y) => x.sub(y); break;
      case '*': fn = (x, y) => x.mul(y); break;
      case '/': fn = (x, y) => { if (y.isZero()) return divZero(); return x.div(y, RT.divPrecisionIncrement); }; break;
      case '%': fn = (x, y) => (y.isZero() ? divZero() : x.mod(y)); break;
      default: fn = null;
    }
  } else {
    switch (op) {
      case '+': fn = (x, y) => x + y; break;
      case '-': fn = (x, y) => x - y; break;
      case '*': fn = (x, y) => x * y; break;
      case '/': fn = (x, y) => (y === 0 ? divZero() : x / y); break;
      case '%': fn = (x, y) => (y === 0 ? divZero() : x % y); break;
      default: fn = null;
    }
  }
  if (!fn) throw notSupported(`operator ${op}`);
  const exprText = () => scope.cx.printExpr ? scope.cx.printExpr(n) : '';
  if (kind === 'int') {
    const bigOps = { '+': (x, y) => x + y, '-': (x, y) => x - y, '*': (x, y) => x * y, '%': (x, y) => (y === 0n ? null : x % y) };
    const bop = bigOps[op];
    return {
      f: (env) => {
        const x0 = a.f(env); if (x0 === null) return null;
        const y0 = b.f(env); if (y0 === null) return null;
        const x = ca(x0), y = cb(y0);
        let r;
        if (typeof x === 'bigint' || typeof y === 'bigint') {
          // dokładna arytmetyka 64-bitowa
          if (op === '%' && toBigInt(y) === 0n) return divZero();
          r = bop(toBigInt(x), toBigInt(y));
        } else {
          r = fn(x, y);
          if (r === null) return null;
          if (!Number.isSafeInteger(r) && op !== '%') r = bop(BigInt(x), BigInt(y));
        }
        if (r === null) return null;
        if (isUnsigned && r < 0 && op !== '%') throw err(1690, 'BIGINT UNSIGNED', exprText());
        if (isUnsigned ? r > U64_MAX : (r > I64_MAX || r < I64_MIN)) throw err(1690, isUnsigned ? 'BIGINT UNSIGNED' : 'BIGINT', exprText());
        return normInt(r);
      },
      t, agg,
    };
  }
  if (kind === 'dbl') {
    return {
      f: (env) => {
        const x = a.f(env); if (x === null) return null;
        const y = b.f(env); if (y === null) return null;
        const r = fn(ca(x), cb(y));
        if (r === null) return null;
        if (!Number.isFinite(r)) throw err(1690, 'DOUBLE', exprText());
        return r;
      },
      t, agg,
    };
  }
  return {
    f: (env) => {
      const x = a.f(env); if (x === null) return null;
      const y = b.f(env); if (y === null) return null;
      // bez zaokrąglania wyników pośrednich (np. z dzielenia) – jak w MariaDB, zaokrągla się dopiero wyświetlany wynik
      const r = fn(ca(x), cb(y));
      return r === null ? null : (t.scale !== undefined && r.s < t.scale ? r.rescale(t.scale) : r);
    },
    t, agg,
  };
}

function compileUnary(n, scope) {
  const e = compileNode(n.expr, scope);
  if (n.op === '!') {
    return { f: (env) => { const b = truth(e.f(env), e.t); return b === null ? null : b ? 0 : 1; }, t: INT, agg: e.agg };
  }
  if (n.op === '~') {
    const ci = numConv(e.t, 'int');
    return { f: (env) => { const v = e.f(env); if (v === null) return null; return normInt(BigInt.asUintN(64, ~toBigInt(ci(v)))); }, t: { k: 'int', unsigned: true }, agg: e.agg };
  }
  // minus
  const kind = numericKind(e.t);
  if (kind === 'null') return { f: () => null, t: { k: 'dbl' } };
  if (kind === 'int') {
    const c = numConv(e.t, 'int');
    const txt = () => (scope.cx.printExpr ? scope.cx.printExpr(n) : '');
    return {
      f: (env) => {
        const v = e.f(env); if (v === null) return null;
        const x = c(v);
        if (typeof x === 'bigint') { const r = -x; if (r < I64_MIN || r > I64_MAX) throw err(1690, 'BIGINT', txt()); return normInt(r); }
        return -x + 0;
      },
      t: { k: 'int' }, agg: e.agg,
    };
  }
  if (kind === 'dec') { const c = numConv(e.t, 'dec'); return { f: (env) => { const v = e.f(env); return v === null ? null : c(v).neg(); }, t: { k: 'dec', scale: scaleOf(e.t) }, agg: e.agg }; }
  const c = numConv(e.t, 'dbl');
  return { f: (env) => { const v = e.f(env); return v === null ? null : -c(v); }, t: { k: 'dbl', fixed: e.t.fixed ?? null }, agg: e.agg };
}

function compileCase(n, scope) {
  const whens = n.whens.map((w) => ({ when: compileNode(w.when, scope), then: compileNode(w.then, scope) }));
  const els = n.else ? compileNode(n.else, scope) : null;
  const rt = aggregateType([...whens.map((w) => w.then.t), els ? els.t : NULLT]);
  const agg = whens.some((w) => w.when.agg || w.then.agg) || (els && els.agg);
  if (n.operand) {
    const op = compileNode(n.operand, scope);
    const cmps = whens.map((w) => makeComparator(op.t, w.when.t, pickCollation(op.t, w.when.t)));
    return {
      f: (env) => {
        const v = op.f(env);
        for (let i = 0; i < whens.length; i++) {
          if (cmps[i](v, whens[i].when.f(env)) === 0) return convertTo(whens[i].then.f(env), whens[i].then.t, rt);
        }
        return els ? convertTo(els.f(env), els.t, rt) : null;
      },
      t: rt, agg: agg || op.agg,
    };
  }
  return {
    f: (env) => {
      for (const w of whens) if (truthy(w.when.f(env), w.when.t)) return convertTo(w.then.f(env), w.then.t, rt);
      return els ? convertTo(els.f(env), els.t, rt) : null;
    },
    t: rt, agg,
  };
}

function compileCast(n, scope) {
  const e = compileNode(n.expr, scope);
  const to = n.to;
  const k = e.t.k;
  const agg = e.agg;
  switch (to.base) {
    case 'SIGNED': case 'UNSIGNED': {
      const uns = to.base === 'UNSIGNED';
      return {
        f: (env) => {
          const v = e.f(env);
          if (v === null) return null;
          let r;
          if (k === 'str') r = castStrToInt(toStr(v, e.t));
          else if (k === 'dbl' || k === 'flt') r = Math.round(v);
          else r = toInteger(v, k);
          if (uns && r < 0) r = Number(BigInt.asUintN(64, BigInt(r)));
          return r;
        },
        t: { k: 'int', unsigned: uns }, agg,
      };
    }
    case 'DECIMAL': {
      const prec = to.prec || 10, scale = to.scale || 0;
      if (prec < scale) throw err(1427, n.expr && n.expr.name ? n.expr.name : '');
      return {
        f: (env) => {
          const v = e.f(env); if (v === null) return null;
          const d = k === 'str' ? castStrToDec(toStr(v, e.t)) : toDecimal(v, k);
          let r = d.rescale(scale);
          const max = new Dec(10n ** BigInt(prec) - 1n, scale);
          if (r.abs().cmp(max) > 0) { warn(1264, `Out of range value for column '${n.text || 'cast'}' at row 1`); r = r.sign() < 0 ? max.neg() : max; }
          return r;
        },
        t: { k: 'dec', scale }, agg,
      };
    }
    case 'DOUBLE': case 'FLOAT':
      return { f: (env) => { const v = e.f(env); return v === null ? null : toDouble(v, k); }, t: { k: 'dbl' }, agg };
    case 'CHAR': case 'BINARY': {
      const coll = to.base === 'BINARY' ? 'binary' : to.collation ? normalizeCollation(to.collation) : to.charset ? CHARSET_DEFAULT_COLLATION[to.charset.toLowerCase()] || RT.collationConnection : RT.collationConnection;
      const len = to.len;
      return {
        f: (env) => {
          const v = e.f(env); if (v === null) return null;
          let s = toStr(v, e.t);
          if (len !== undefined && len !== null) { const a = Array.from(s); if (a.length > len) { warn(1292, `Truncated incorrect CHAR(${len}) value: '${s}'`); s = a.slice(0, len).join(''); } }
          return s;
        },
        t: { k: 'str', coll, coer: 2 }, agg,
      };
    }
    case 'DATE':
      return { f: (env) => { const v = e.f(env); if (v === null) return null; const p = toDateTimeParts(v, k); return p ? DT.fmtDate(p) : null; }, t: { k: 'date' }, agg };
    case 'DATETIME': {
      const fsp = to.fsp || 0;
      return { f: (env) => { const v = e.f(env); if (v === null) return null; const p = toDateTimeParts(v, k); return p ? DT.fmtDateTime(p, fsp) : null; }, t: { k: 'datetime', fsp }, agg };
    }
    case 'TIME': {
      const fsp = to.fsp || 0;
      return { f: (env) => { const v = e.f(env); if (v === null) return null; const p = toTimeParts(v, k); return p ? DT.fmtTime(p, fsp) : null; }, t: { k: 'time', fsp }, agg };
    }
    default:
      throw notSupported(`CAST AS ${to.base}`);
  }
}
// reszta po liczbie: same spacje -> Note, inne znaki -> Warning (jak w MariaDB)
function castRestWarn(what, s, rest) {
  if (rest === '') return;
  const msg = `Truncated incorrect ${what} value: '${s}'`;
  if (/^\s*$/.test(rest)) warn(1292, msg, 'Note');
  else warn(1292, msg);
}
function castStrToInt(s) {
  const m = /^\s*([+-]?\d+)/.exec(s);
  if (!m) { warn(1292, `Truncated incorrect INTEGER value: '${s}'`); return 0; }
  castRestWarn('INTEGER', s, s.slice(m[0].length));
  return Number(m[1]);
}
function castStrToDec(s) {
  const m = /^\s*([+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)/.exec(s);
  if (!m) { warn(1292, `Truncated incorrect DECIMAL value: '${s}'`); return Dec.fromInt(0); }
  castRestWarn('DECIMAL', s, s.slice(m[0].length));
  return Dec.parse(m[1]);
}

function compileDefault(n, scope) {
  if (!n.col) {
    if (scope.defaultFor) return scope.defaultFor();
    throw err(1064, 'DEFAULT', 1);
  }
  const r = resolveColumn(scope, n.col);
  if (!r) throw err(1054, colDisplayName(n.col), scope.clause);
  const def = r.col.def;
  if (!def) return konst(null, NULLT);
  const v = scope.cx.columnDefaultValue ? scope.cx.columnDefaultValue(def) : null;
  if (v && v.error) throw v.error;
  return { f: () => (scope.cx.columnDefaultValue(def) || { v: null }).v, t: r.col.t };
}

// ---------------------------------------------------------------- podzapytania
function makeSubCache(plan) {
  if (!plan.correlated) {
    let token = null, rows = null;
    return (env, limit) => {
      const run = RT.runToken;
      if (token !== run || rows === null) { rows = plan.run(env, {}); token = run; }
      return limit ? rows.slice(0, limit) : rows;
    };
  }
  return (env, limit) => plan.run(env, limit ? { limit } : {});
}

function compileScalarSubquery(n, scope) {
  const plan = scope.cx.planSubquery(n.query, scope);
  const cache = makeSubCache(plan);
  if (plan.columns.length !== 1) {
    // podzapytanie wierszowe (do porównań wierszy)
    const items = plan.columns.map((c) => c.t);
    return {
      f: (env) => { const rows = cache(env); if (rows.length > 1) throw err(1242); return rows.length ? rows[0] : items.map(() => null); },
      t: { k: 'row', items },
    };
  }
  const t = { ...plan.columns[0].t, col: undefined };
  return {
    f: (env) => { const rows = cache(env); if (rows.length > 1) throw err(1242); return rows.length ? rows[0][0] : null; },
    t,
  };
}

// ---------------------------------------------------------------- funkcje
function compileFunc(n, scope) {
  const name = n.name;
  if (n.udf) {
    // nazwa funkcji wbudowanej ze spacją przed '(' – szukana jako funkcja składowana
    const db = n.udfDb || scope.cx.session.currentDb;
    if (!db) throw err(1046);
    throw err(1630, `${db}.${n.rawName || name}`);
  }
  if (AGG_FUNCS.has(name)) return compileAggregate(n, scope);
  if (name === 'MOD') {
    if (n.args.length !== 2) throw err(1582, n.rawName || name);
    return compileArith({ type: 'arith', op: '%', left: n.args[0], right: n.args[1] }, scope);
  }
  if (name === 'TRIM') return compileTrim(n, scope);
  if (name === 'VALUES' || name === 'VALUE') {
    if (scope.valuesFn && n.args.length === 1 && n.args[0].type === 'col') return scope.valuesFn(n.args[0]);
    if (n.args.length === 1) { compileNode(n.args[0], scope); return konst(null, NULLT); }
  }
  if (name === 'SOUNDS_LIKE') {
    const a = compileNode(n.args[0], scope), b = compileNode(n.args[1], scope);
    const fs = FUNCS.SOUNDEX;
    const sa = fs.make([a.t]), sb = fs.make([b.t]);
    return { f: (env) => { const x = a.f(env), y = b.f(env); if (x === null || y === null) return null; return sa([x]) === sb([y]) ? 1 : 0; }, t: INT };
  }
  const d = FUNCS[name];
  if (!d) {
    if (n.noParens) throw err(1054, n.rawName || name, scope.clause);
    const db = n.udfDb || scope.cx.session.currentDb;
    if (!db) throw err(1046);
    throw err(1305, 'FUNCTION', `${db}.${n.rawName || name}`);
  }
  const [mn, mx] = d.n;
  if (n.args.length < mn || (mx >= 0 && n.args.length > mx)) throw err(1582, n.rawName || name);
  const cs = n.args.map((a) => compileNode(a, scope));
  const ts = cs.map((c) => c.t);
  const agg = cs.some((c) => c.agg);
  const cx = scope.cx;
  if (d.lazy) {
    const rt = d.ret(ts, n.args, cx, n);
    const h = { truth };
    return { f: d.make(cs, ts, rt, h), t: rt, agg };
  }
  const rt = d.ret(ts, n.args, cx, n);
  const impl = d.make(ts, n.args, cx, name, n);
  const keepNull = d.keepNull;
  const len = cs.length;
  if (len === 0) return { f: (env) => impl([], env), t: rt, agg };
  if (len === 1) {
    const c0 = cs[0].f;
    return { f: keepNull ? (env) => impl([c0(env)], env) : (env) => { const v = c0(env); return v === null ? null : impl([v], env); }, t: rt, agg };
  }
  return {
    f: (env) => {
      const vals = new Array(len);
      for (let i = 0; i < len; i++) {
        const v = cs[i].f(env);
        if (v === null && !keepNull) return null;
        vals[i] = v;
      }
      return impl(vals, env);
    },
    t: rt, agg,
  };
}

function compileTrim(n, scope) {
  const e = compileNode(n.args[0], scope);
  const rem = n.trimRem ? compileNode(n.trimRem, scope) : null;
  const mode = n.trimMode || 'BOTH';
  const t = { k: 'str', coll: pickCollation(e.t), coer: e.t.coer === undefined ? 4 : e.t.coer };
  return {
    f: (env) => {
      const v = e.f(env); if (v === null) return null;
      let s = toStr(v, e.t);
      const r = rem ? rem.f(env) : ' ';
      if (r === null) return null;
      const rs = rem ? toStr(r, rem.t) : ' ';
      if (rs === '') return s;
      if (mode === 'BOTH' || mode === 'LEADING') while (s.startsWith(rs)) s = s.slice(rs.length);
      if (mode === 'BOTH' || mode === 'TRAILING') while (s.length >= rs.length && s.endsWith(rs) && s.length) s = s.slice(0, s.length - rs.length);
      return s;
    },
    t, agg: e.agg,
  };
}

// ---------------------------------------------------------------- agregaty
function compileAggregate(n, scope) {
  if (!scope.aggAllowed || scope.inAgg) throw err(1111);
  const name = n.name;
  const prevIn = scope.inAgg;
  scope.inAgg = true;
  let args;
  try {
    args = n.star ? [] : n.args.map((a) => compileNode(a, scope));
    if (args.some((a) => a.t.k === 'row')) throw err(1241, 1);
  } finally {
    scope.inAgg = prevIn;
  }
  let order = null;
  if (name === 'GROUP_CONCAT' && n.orderBy) {
    scope.inAgg = true;
    try {
      order = n.orderBy.map((o) => {
        // pozycja w ORDER BY GROUP_CONCAT odnosi się do argumentów
        if (o.expr.type === 'num' && o.expr.kind === 'int') {
          const i = Number(o.expr.value) - 1;
          if (i < 0 || i >= args.length) throw err(1054, o.expr.value, 'order clause');
          return { c: args[i], desc: o.desc };
        }
        return { c: compileNode(o.expr, scope), desc: o.desc };
      });
    } finally { scope.inAgg = prevIn; }
  }
  const t0 = args[0] ? args[0].t : null;
  let t;
  switch (name) {
    case 'COUNT': t = INT; break;
    case 'SUM': {
      const k = numericKind(t0);
      t = k === 'int' ? { k: 'dec', scale: 0 } : k === 'dec' ? { k: 'dec', scale: scaleOf(t0) } : { k: 'dbl', fixed: t0.fixed ?? null };
      break;
    }
    case 'AVG': {
      const k = numericKind(t0);
      t = k === 'int' ? { k: 'dec', scale: RT.divPrecisionIncrement } : k === 'dec' ? { k: 'dec', scale: Math.min(scaleOf(t0) + RT.divPrecisionIncrement, 38) } : { k: 'dbl', fixed: t0.fixed != null ? Math.min(t0.fixed + RT.divPrecisionIncrement, 30) : null };
      break;
    }
    case 'MIN': case 'MAX': t = { ...t0, col: undefined, colAgg: t0.col }; if (t.k === 'flt') t.k = 'flt'; break;
    case 'GROUP_CONCAT': t = { k: 'str', coll: pickCollation(...args.map((a) => a.t)), coer: 2 }; break;
    case 'BIT_AND': case 'BIT_OR': case 'BIT_XOR': t = { k: 'int', unsigned: true }; break;
    default: t = DBL; // STD, VARIANCE...
  }
  const desc = { name, args, distinct: !!n.distinct, star: !!n.star, order, separator: n.separator, t };
  const idx = scope.aggs.length;
  scope.aggs.push(desc);
  return { f: (env) => env.agg[idx], t, agg: true, aggIdx: idx };
}

// akumulatory dla agregatów
export function makeAccumulator(desc) {
  const { name, args, distinct, star } = desc;
  const a0 = args[0];
  const distinctKey = distinct ? args.map((a) => groupKeyFn(a.t)) : null;
  const dkey = (vals) => distinctKey.map((k, i) => k(vals[i])).join('\u0001');
  switch (name) {
    case 'COUNT':
      return {
        init: () => ({ n: 0, seen: distinct ? new Set() : null }),
        add: (st, env) => {
          if (star) { st.n++; return; }
          const vals = args.map((a) => a.f(env));
          if (vals.some((v) => v === null)) return;
          if (distinct) { const k = dkey(vals); if (st.seen.has(k)) return; st.seen.add(k); }
          st.n++;
        },
        result: (st) => st.n,
      };
    case 'SUM': case 'AVG': {
      const kind = numericKind(a0.t);
      const isAvg = name === 'AVG';
      const outT = desc.t;
      if (kind === 'int' || kind === 'dec') {
        const cv = numConv(a0.t, 'dec');
        return {
          init: () => ({ s: null, n: 0, seen: distinct ? new Set() : null }),
          add: (st, env) => {
            const v = a0.f(env); if (v === null) return;
            if (distinct) { const k = dkey([v]); if (st.seen.has(k)) return; st.seen.add(k); }
            const d = cv(v);
            st.s = st.s === null ? d : st.s.add(d); st.n++;
          },
          result: (st) => {
            if (st.s === null) return null;
            if (!isAvg) return st.s.rescale(outT.scale);
            return st.s.div(Dec.fromInt(st.n), RT.divPrecisionIncrement); // pełna precyzja wewnętrzna, zaokrąglenie przy wyświetlaniu
          },
        };
      }
      const cv = numConv(a0.t, 'dbl');
      return {
        init: () => ({ s: 0, n: 0, seen: distinct ? new Set() : null }),
        add: (st, env) => {
          const v = a0.f(env); if (v === null) return;
          if (distinct) { const k = dkey([v]); if (st.seen.has(k)) return; st.seen.add(k); }
          st.s += cv(v); st.n++;
        },
        result: (st) => (st.n === 0 ? null : isAvg ? st.s / st.n : st.s),
      };
    }
    case 'MIN': case 'MAX': {
      const cmp = makeComparator(a0.t, a0.t);
      const isMax = name === 'MAX';
      return {
        init: () => ({ v: null }),
        add: (st, env) => {
          const v = a0.f(env); if (v === null) return;
          if (st.v === null) { st.v = v; return; }
          const r = cmp(v, st.v);
          if ((isMax && r > 0) || (!isMax && r < 0)) st.v = v;
        },
        result: (st) => st.v,
      };
    }
    case 'GROUP_CONCAT': {
      const sep = desc.separator === undefined ? ',' : desc.separator;
      const order = desc.order;
      const cmps = order ? order.map((o) => makeComparator(o.c.t, o.c.t)) : null;
      return {
        init: () => ({ items: [], seen: distinct ? new Set() : null }),
        add: (st, env) => {
          const vals = args.map((a) => a.f(env));
          if (vals.some((v) => v === null)) return;
          if (distinct) { const k = dkey(vals); if (st.seen.has(k)) return; st.seen.add(k); }
          const s = vals.map((v, i) => toStr(v, args[i].t)).join('');
          st.items.push({ s, keys: order ? order.map((o) => o.c.f(env)) : null });
        },
        result: (st) => {
          if (!st.items.length) return null;
          let items = st.items;
          if (order) {
            items = items.slice().sort((x, y) => {
              for (let i = 0; i < order.length; i++) {
                const xv = x.keys[i], yv = y.keys[i];
                let r;
                if (xv === null || yv === null) r = xv === yv ? 0 : xv === null ? -1 : 1;
                else r = cmps[i](xv, yv);
                if (r) return order[i].desc ? -r : r;
              }
              return 0;
            });
          }
          let out = items.map((i) => i.s).join(sep);
          const max = RT.groupConcatMaxLen || 1048576;
          if (out.length > max) { out = out.slice(0, max); warn(1260, `Row 1 was cut by GROUP_CONCAT()`); }
          return out;
        },
      };
    }
    case 'BIT_AND': case 'BIT_OR': case 'BIT_XOR': {
      const cv = numConv(a0.t, 'int');
      const init = name === 'BIT_AND' ? (1n << 64n) - 1n : 0n;
      return {
        init: () => ({ v: init }),
        add: (st, env) => {
          const v = a0.f(env); if (v === null) return;
          const b = BigInt.asUintN(64, BigInt(Math.trunc(cv(v))));
          if (name === 'BIT_AND') st.v &= b; else if (name === 'BIT_OR') st.v |= b; else st.v ^= b;
        },
        result: (st) => Number(st.v),
      };
    }
    default: {
      // STD, STDDEV, STDDEV_POP, STDDEV_SAMP, VARIANCE, VAR_POP, VAR_SAMP
      const cv = numConv(a0.t, 'dbl');
      const samp = name === 'STDDEV_SAMP' || name === 'VAR_SAMP';
      const sq = name.startsWith('STD');
      return {
        init: () => ({ xs: [], seen: distinct ? new Set() : null }),
        add: (st, env) => { const v = a0.f(env); if (v === null) return; st.xs.push(cv(v)); },
        result: (st) => {
          const n = st.xs.length;
          if (!n || (samp && n < 2)) return null;
          const mean = st.xs.reduce((s, x) => s + x, 0) / n;
          const v = st.xs.reduce((s, x) => s + (x - mean) ** 2, 0) / (samp ? n - 1 : n);
          return sq ? Math.sqrt(v) : v;
        },
      };
    }
  }
}

export { konst, INT as INT_T, NULLT, numericKind, colDisplayName, formatDouble, isNumK, parseCanonicalDateTime, currentDateTimeStr };
