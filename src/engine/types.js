// Typy danych MySQL/MariaDB: statyczne typy wyrażeń, konwersje, zapis do kolumn (tryb STRICT) i formatowanie wyników.
//
// Reprezentacja wartości w silniku:
//   int      -> number (całkowita)          dec  -> Dec (decimal.js)
//   dbl/flt  -> number                      str  -> string (także ENUM/SET/TEXT/BLOB)
//   date     -> 'YYYY-MM-DD'                datetime -> 'YYYY-MM-DD HH:MM:SS[.ffffff]'
//   time     -> '[-]HH:MM:SS[.ffffff]'      year -> number (0 albo 1901..2155)
//   NULL     -> null

import { Dec } from './decimal.js';
import { err, SqlError } from './errors.js';
import * as DT from './datetime.js';
import { getCollation, charsetOfCollation, CHARSET_DEFAULT_COLLATION, normalizeCollation, normalizeCharset } from './collation.js';

// ------------------------------------------------------------------ kontekst wykonania (ostrzeżenia, czas)
export const RT = {
  warnings: [],
  maxWarnings: 64,
  now: null, // Date ustalona na początku instrukcji
  collationConnection: 'utf8mb4_general_ci',
  divZero: 'none', // 'none' | 'warn' | 'error' (zależnie od sql_mode)
  divZeroIsError: false,
  divPrecisionIncrement: 4,
  groupConcatMaxLen: 1048576,
  runToken: 0,
  timeZoneOffsetMin: 0,
  noZeroDate: false,
  noZeroInDate: false,
  strict: false,
};
// ------------------------------------------------------------------ liczby całkowite 64-bitowe
// Wartości całkowite są zwykłymi liczbami JS, a poza zakresem 2^53 – BigInt (dokładnie jak BIGINT w MariaDB).
export const I64_MIN = -(2n ** 63n), I64_MAX = 2n ** 63n - 1n, U64_MAX = 2n ** 64n - 1n;
const SAFE_BIG = BigInt(Number.MAX_SAFE_INTEGER);
export function normInt(b) {
  if (typeof b !== 'bigint') return b;
  return b <= SAFE_BIG && b >= -SAFE_BIG ? Number(b) : b;
}
export function toBigInt(v) { return typeof v === 'bigint' ? v : BigInt(Math.trunc(v)); }

export function warn(code, msg, level = 'Warning') {
  if (RT.warnings.length < RT.maxWarnings) RT.warnings.push({ level, code, message: msg });
}
export function note(code, msg) { warn(code, msg, 'Note'); }

// ------------------------------------------------------------------ typy statyczne
export const T = {
  int: (extra) => ({ k: 'int', ...extra }),
  dec: (scale = 0, extra) => ({ k: 'dec', scale, ...extra }),
  dbl: (extra) => ({ k: 'dbl', ...extra }),
  str: (extra) => ({ k: 'str', ...extra }),
  date: (extra) => ({ k: 'date', ...extra }),
  datetime: (fsp = 0, extra) => ({ k: 'datetime', fsp, ...extra }),
  time: (fsp = 0, extra) => ({ k: 'time', fsp, ...extra }),
  year: (extra) => ({ k: 'year', ...extra }),
  null: () => ({ k: 'null' }),
};
export const isNumK = (k) => k === 'int' || k === 'dec' || k === 'dbl' || k === 'flt' || k === 'year';
export const isTemporalK = (k) => k === 'date' || k === 'datetime' || k === 'time';

export const INT_INFO = {
  tinyint: { min: -128, max: 127, umax: 255, w: 4, uw: 3 },
  smallint: { min: -32768, max: 32767, umax: 65535, w: 6, uw: 5 },
  mediumint: { min: -8388608, max: 8388607, umax: 16777215, w: 9, uw: 8 },
  int: { min: -2147483648, max: 2147483647, umax: 4294967295, w: 11, uw: 10 },
  bigint: { min: -9223372036854775808, max: 9223372036854775807, umax: 18446744073709551615, w: 20, uw: 20 },
};
export const TEXT_MAX_BYTES = { tinytext: 255, text: 65535, mediumtext: 16777215, longtext: 4294967295, tinyblob: 255, blob: 65535, mediumblob: 16777215, longblob: 4294967295 };
export const STRING_BASES = new Set(['char', 'varchar', 'binary', 'varbinary', 'tinytext', 'text', 'mediumtext', 'longtext', 'tinyblob', 'blob', 'mediumblob', 'longblob', 'enum', 'set']);
export const BINARY_BASES = new Set(['binary', 'varbinary', 'tinyblob', 'blob', 'mediumblob', 'longblob']);

// typ statyczny kolumny na podstawie definicji (type z parsera + collation)
export function columnStaticType(col) {
  const t = col.type;
  const b = t.base;
  if (INT_INFO[b] || b === 'bit') return { k: 'int', unsigned: !!t.unsigned, base: b, col };
  if (b === 'decimal') return { k: 'dec', scale: t.scale || 0, prec: t.prec || 10, unsigned: !!t.unsigned, base: b, col };
  if (b === 'float') return { k: 'flt', fixed: t.scale !== null && t.scale !== undefined ? t.scale : null, unsigned: !!t.unsigned, base: b, col };
  if (b === 'double') return { k: 'dbl', fixed: t.scale !== null && t.scale !== undefined ? t.scale : null, unsigned: !!t.unsigned, base: b, col };
  if (b === 'date') return { k: 'date', base: b, col };
  if (b === 'datetime' || b === 'timestamp') return { k: 'datetime', fsp: t.fsp || 0, base: b, col };
  if (b === 'time') return { k: 'time', fsp: t.fsp || 0, base: b, col };
  if (b === 'year') return { k: 'year', base: b, col };
  const st = { k: 'str', base: b, coll: col.collation || 'utf8mb4_general_ci', coer: 2, col };
  if (b === 'enum') st.enumValues = t.values;
  if (b === 'set') st.setValues = t.values;
  if (BINARY_BASES.has(b)) st.coll = 'binary';
  return st;
}

// ------------------------------------------------------------------ formatowanie liczb
export function formatDouble(x) {
  if (x === null || x === undefined) return null;
  if (!Number.isFinite(x)) return null;
  if (x === 0) return '0';
  const e = x.toExponential();
  const ei = e.indexOf('e');
  const mant = e.slice(0, ei);
  const exp = parseInt(e.slice(ei + 1), 10);
  const neg = mant[0] === '-';
  const digits = mant.replace('-', '').replace('.', '');
  const decpt = exp + 1;
  const len = digits.length;
  if (decpt < -14 || (decpt > 15 && decpt >= len)) {
    return (neg ? '-' : '') + digits[0] + (len > 1 ? '.' + digits.slice(1) : '') + 'e' + exp;
  }
  let s;
  if (decpt <= 0) s = '0.' + '0'.repeat(-decpt) + digits;
  else if (decpt >= len) s = digits + '0'.repeat(decpt - len);
  else s = digits.slice(0, decpt) + '.' + digits.slice(decpt);
  return (neg ? '-' : '') + s;
}
export function formatFloat(x) {
  if (x === null || !Number.isFinite(x)) return null;
  return formatDouble(Number(x.toPrecision(6)));
}
export function toFixedExact(x, d) {
  // jak my_fcvt: dokładna reprezentacja dziesiętna wartości double, zaokrąglona do d cyfr
  if (!Number.isFinite(x)) return null;
  const s = Dec.fromNumber(x);
  return s.rescale(d).toString();
}

// rint – zaokrąglenie do najbliższej parzystej (jak w C)
export function rint(x) {
  const r = Math.round(x);
  if (Math.abs(x % 1) === 0.5) return 2 * Math.round(x / 2);
  return r;
}

// ------------------------------------------------------------------ parsowanie liczb z napisów (jak my_strtod)
const NUM_PREFIX = /^[ \t\n\r\f\v]*([+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)/;
// complete: cały napis to liczba; trailingSpaces: po liczbie są tylko spacje (MariaDB zgłasza wtedy Note zamiast Warning)
export function parseNumPrefix(s) {
  const m = NUM_PREFIX.exec(s);
  if (!m) return { text: null, empty: true, complete: false, trailingSpaces: false };
  const rest = s.slice(m[0].length);
  const onlySpaces = /^[ \t\n\r\f\v]*$/.test(rest);
  return { text: m[1], empty: false, complete: onlySpaces && rest.length === 0, trailingSpaces: onlySpaces && rest.length > 0 };
}

// ------------------------------------------------------------------ konwersje
function shortQuote(s) { return String(s); }
function truncWarn(what, s, p) {
  if (p.complete) return;
  const msg = `Truncated incorrect ${what} value: '${shortQuote(s)}'`;
  if (p.trailingSpaces) note(1292, msg); else warn(1292, msg);
}

export function strToDouble(s, what = 'DOUBLE') {
  const p = parseNumPrefix(s);
  truncWarn(what, s, p);
  if (p.empty) return 0;
  return parseFloat(p.text);
}
export function strToDec(s) {
  const p = parseNumPrefix(s);
  truncWarn('DECIMAL', s, p);
  if (p.empty) return Dec.fromInt(0);
  return Dec.parse(p.text) || Dec.fromInt(0);
}
export function strToInt(s) {
  const p = parseNumPrefix(s);
  truncWarn('INTEGER', s, p);
  if (p.empty) return 0;
  const d = Dec.parse(p.text);
  if (!d) return 0;
  return Number(d.round(0).toBigIntTrunc());
}

// wartość czasowa jako liczba (DATE -> YYYYMMDD, DATETIME -> YYYYMMDDHHMMSS[.ffffff], TIME -> HHMMSS)
function temporalDigits(v, k) {
  if (k === 'date') return v.replace(/-/g, '');
  if (k === 'datetime') return v.replace(/[-: ]/g, '');
  if (k === 'time') { const neg = v[0] === '-'; const s = v.replace('-', '').replace(/:/g, ''); return (neg ? '-' : '') + s; }
  return String(v);
}

export function toDouble(v, k) {
  if (v === null) return null;
  switch (k) {
    case 'int': case 'dbl': case 'flt': case 'year': return typeof v === 'number' ? v : Number(v);
    case 'dec': return v instanceof Dec ? v.toNumber() : Number(v);
    case 'date': case 'datetime': case 'time': return parseFloat(temporalDigits(v, k));
    case 'null': return null;
    default:
      if (typeof v === 'number') return v;
      if (v instanceof Dec) return v.toNumber();
      return strToDouble(String(v));
  }
}
export function toDecimal(v, k) {
  if (v === null) return null;
  switch (k) {
    case 'int': case 'year': return Dec.fromInt(v);
    case 'dec': return v instanceof Dec ? v : Dec.fromNumber(Number(v));
    case 'dbl': case 'flt': return Dec.fromNumber(v);
    case 'date': case 'datetime': case 'time': return Dec.parse(temporalDigits(v, k));
    case 'null': return null;
    default:
      if (typeof v === 'number') return Dec.fromNumber(v);
      if (v instanceof Dec) return v;
      return strToDec(String(v));
  }
}
// liczba całkowita (zaokrąglenie jak val_int w MySQL)
export function toInteger(v, k) {
  if (v === null) return null;
  switch (k) {
    case 'int': case 'year': return v;
    case 'dec': return Number((v instanceof Dec ? v : Dec.fromNumber(Number(v))).round(0).toBigIntTrunc());
    case 'dbl': case 'flt': return rint(v);
    case 'date': case 'datetime': case 'time': return Math.trunc(parseFloat(temporalDigits(v, k)));
    case 'null': return null;
    default:
      if (typeof v === 'number') return Number.isInteger(v) ? v : rint(v);
      if (v instanceof Dec) return Number(v.round(0).toBigIntTrunc());
      return strToInt(String(v));
  }
}
export function toStr(v, t) {
  if (v === null || v === undefined) return null;
  const k = t ? t.k : typeof v === 'string' ? 'str' : 'dbl';
  switch (k) {
    case 'int': return String(v);
    case 'dec': return v instanceof Dec ? (t && t.scale !== undefined && t.scale !== null && v.s !== t.scale ? v.rescale(t.scale).toString() : v.toString()) : String(v);
    case 'dbl': return t && t.fixed !== null && t.fixed !== undefined ? toFixedExact(v, t.fixed) : formatDouble(v);
    case 'flt': return t && t.fixed !== null && t.fixed !== undefined ? toFixedExact(v, t.fixed) : formatFloat(v);
    case 'year': return v === 0 ? '0000' : String(v);
    default:
      if (typeof v === 'number') return Number.isInteger(v) ? String(v) : formatDouble(v);
      if (v instanceof Dec) return v.toString();
      return String(v);
  }
}
// formatowanie wartości do wyniku (protokół tekstowy)
export function formatOut(v, t) { return toStr(v, t); }

export function toBool(v, k) {
  if (v === null) return null;
  switch (k) {
    case 'int': case 'dbl': case 'flt': case 'year': return v !== 0;
    case 'dec': return !(v instanceof Dec ? v.isZero() : Number(v) === 0);
    case 'date': case 'datetime': case 'time': return toDouble(v, k) !== 0;
    default:
      if (typeof v === 'number') return v !== 0;
      if (typeof v === 'boolean') return v;
      if (v instanceof Dec) return !v.isZero();
      return strToDouble(String(v)) !== 0;
  }
}

// --- daty
export function parseCanonicalDateTime(v) {
  // 'YYYY-MM-DD' lub 'YYYY-MM-DD HH:MM:SS[.f]'
  const y = +v.slice(0, 4), m = +v.slice(5, 7), d = +v.slice(8, 10);
  let h = 0, mi = 0, s = 0, us = 0;
  if (v.length > 10) { h = +v.slice(11, 13); mi = +v.slice(14, 16); s = +v.slice(17, 19); if (v.length > 20) us = parseInt(v.slice(20).padEnd(6, '0'), 10); }
  return { y, m, d, h, mi, s, us };
}
// konwersja dowolnej wartości na części daty/czasu; null gdy niepoprawna (z ostrzeżeniem)
export function toDateTimeParts(v, k, { warnName = 'datetime', silent = false } = {}) {
  if (v === null) return null;
  if (k === 'date' || k === 'datetime') return parseCanonicalDateTime(v);
  if (k === 'time') {
    const t = DT.parseTimeStr(v);
    const n = RT.now || new Date();
    const base = { y: n.getFullYear(), m: n.getMonth() + 1, d: n.getDate() };
    const sec = DT.timeToSeconds(t);
    const days = DT.toDays(base.y, base.m, base.d) + Math.floor(sec / 86400);
    const rem = sec - Math.floor(sec / 86400) * 86400;
    const dd = DT.fromDays(days);
    return { ...dd, h: Math.floor(rem / 3600), mi: Math.floor((rem % 3600) / 60), s: Math.floor(rem % 60), us: 0 };
  }
  let r;
  if (k === 'int' || k === 'dec' || k === 'dbl' || k === 'flt' || k === 'year' || typeof v === 'number' || v instanceof Dec) {
    const s = v instanceof Dec ? v.toString() : typeof v === 'number' ? (Number.isInteger(v) ? String(v) : String(v)) : String(v);
    r = /^\d+(\.\d+)?$/.test(s) ? DT.parseDateTimeNumber(s) : null;
    if (!r && !silent) warn(1292, `Incorrect ${warnName} value: '${s}'`);
    return r;
  }
  r = DT.parseDateTimeStr(String(v));
  if (!r && !silent) warn(1292, `Incorrect ${warnName} value: '${String(v)}'`);
  return r;
}
export function toDateStr(v, k, opts) {
  const p = toDateTimeParts(v, k, opts);
  return p ? DT.fmtDate(p) : null;
}
export function toDateTimeStr(v, k, fsp = 0, opts) {
  const p = toDateTimeParts(v, k, opts);
  return p ? DT.fmtDateTime(p, fsp) : null;
}
export function toTimeParts(v, k, { silent = false } = {}) {
  if (v === null) return null;
  if (k === 'time') return DT.parseTimeStr(v);
  if (k === 'datetime') { const p = parseCanonicalDateTime(v); return { neg: false, h: p.h, mi: p.mi, s: p.s, us: p.us }; }
  if (k === 'date') return { neg: false, h: 0, mi: 0, s: 0, us: 0 };
  const s = v instanceof Dec ? v.toString() : String(v);
  const r = DT.parseTimeStr(s);
  if (!r && !silent) warn(1292, `Truncated incorrect time value: '${s}'`);
  return r;
}

// ------------------------------------------------------------------ porównywanie
// tryb porównania dla typów statycznych a i b
export function cmpMode(a, b) {
  let ka = a.k, kb = b.k;
  if (ka === 'null' && kb === 'null') return 'int';
  if (ka === 'null') ka = kb;
  if (kb === 'null') kb = ka;
  const ta = ka === 'date' || ka === 'datetime', tb = kb === 'date' || kb === 'datetime';
  if (ta || tb) {
    if (ka === 'date' && kb === 'date') return 'date';
    if ((ta || ka === 'time') && (tb || kb === 'time')) return ka === 'time' && kb === 'time' ? 'time' : 'datetime';
    return 'datetime';
  }
  if (ka === 'time' || kb === 'time') return 'time';
  const sa = ka === 'str', sb = kb === 'str';
  if (sa && sb) return 'str';
  // napis z liczbą całkowitą: MariaDB porównuje jako DECIMAL (bez utraty precyzji), z pozostałymi jako DOUBLE
  if (sa || sb) { const o = sa ? kb : ka; return o === 'int' || o === 'year' ? 'dec' : 'dbl'; }
  const na = ka === 'year' ? 'int' : ka, nb = kb === 'year' ? 'int' : kb;
  if (na === 'dbl' || nb === 'dbl' || na === 'flt' || nb === 'flt') return 'dbl';
  if (na === 'dec' || nb === 'dec') return 'dec';
  return 'int';
}

// wybór collation dla operacji na dwóch napisach
export function pickCollation(...types) {
  let best = null;
  for (const t of types) {
    if (!t || t.k !== 'str') continue;
    const coer = t.coer === undefined ? 4 : t.coer;
    if (!best || coer < best.coer) best = { coll: t.coll || RT.collationConnection, coer };
  }
  return best ? best.coll : RT.collationConnection;
}

function canonDT(v, k) {
  // do porównań: 'YYYY-MM-DD HH:MM:SS.ffffff'
  const p = toDateTimeParts(v, k);
  if (!p) return null;
  return DT.fmtDateTime(p, 6);
}
function timeSec(v, k) {
  const t = toTimeParts(v, k);
  return t ? DT.timeToSeconds(t) : null;
}

// zwraca funkcję (va, vb) => -1/0/1/null
// hints: { aConst, bConst, aCache, bCache } – stała strona jest konwertowana raz (jak w MariaDB: jedno ostrzeżenie zamiast jednego na wiersz);
// wspólny aCache pozwala kilku porównaniom (IN, BETWEEN) dzielić jedną konwersję
function sideConv(conv, isConst, cache, key) {
  if (!isConst) return conv;
  const c = cache || new Map();
  return (x) => {
    if (c.has(key)) return c.get(key);
    const v = conv(x);
    c.set(key, v);
    return v;
  };
}
export function makeComparator(ta, tb, collName, hints = null) {
  const mode = cmpMode(ta, tb);
  const ka = ta.k, kb = tb.k;
  const h = hints || {};
  switch (mode) {
    case 'int':
      return (a, b) => (a === null || b === null ? null : a < b ? -1 : a > b ? 1 : 0);
    case 'dec': {
      // jak Arg_comparator::compare_decimal: obie strony zaokrąglane do skali swojego typu (np. 10/3 = 3.3333 jest prawdą)
      const ra = ka === 'dec' && ta.scale != null ? (d) => (d.s > ta.scale ? d.rescale(ta.scale) : d) : (d) => d;
      const rb = kb === 'dec' && tb.scale != null ? (d) => (d.s > tb.scale ? d.rescale(tb.scale) : d) : (d) => d;
      const ca = sideConv((a) => ra(toDecimal(a, ka)), h.aConst, h.aCache, 'dec');
      const cb = sideConv((b) => rb(toDecimal(b, kb)), h.bConst, h.bCache, 'dec');
      return (a, b) => {
        if (a === null || b === null) return null;
        return ca(a).cmp(cb(b));
      };
    }
    case 'dbl': {
      const ca = sideConv((a) => toDouble(a, ka), h.aConst, h.aCache, 'dbl');
      const cb = sideConv((b) => toDouble(b, kb), h.bConst, h.bCache, 'dbl');
      return (a, b) => {
        if (a === null || b === null) return null;
        const x = ca(a), y = cb(b);
        return x < y ? -1 : x > y ? 1 : 0;
      };
    }
    case 'str': {
      const coll = getCollation(collName || pickCollation(ta, tb));
      return (a, b) => {
        if (a === null || b === null) return null;
        return coll.compare(toStr(a, ta), toStr(b, tb));
      };
    }
    case 'date':
      return (a, b) => (a === null || b === null ? null : a < b ? -1 : a > b ? 1 : 0);
    case 'datetime':
      return (a, b) => {
        if (a === null || b === null) return null;
        const x = canonDT(a, ka), y = canonDT(b, kb);
        if (x === null || y === null) return null;
        return x < y ? -1 : x > y ? 1 : 0;
      };
    case 'time':
      return (a, b) => {
        if (a === null || b === null) return null;
        const x = timeSec(a, ka), y = timeSec(b, kb);
        if (x === null || y === null) return null;
        return x < y ? -1 : x > y ? 1 : 0;
      };
    default:
      throw new Error('cmp mode ' + mode);
  }
}

// klucz do grupowania/DISTINCT/indeksów unikalnych (równość wg typu i collation)
export function groupKeyFn(t) {
  switch (t.k) {
    case 'int': case 'year': return (v) => (v === null ? '\u0000N' : 'n' + v);
    case 'dec': return (v) => (v === null ? '\u0000N' : 'n' + normDecKey(v));
    case 'dbl': case 'flt': return (v) => (v === null ? '\u0000N' : 'n' + (v === 0 ? 0 : v));
    case 'date': case 'datetime': case 'time': return (v) => (v === null ? '\u0000N' : 't' + v);
    case 'null': return () => '\u0000N';
    default: {
      const coll = getCollation(t.coll || RT.collationConnection);
      return (v) => (v === null ? '\u0000N' : 's' + coll.key(toStr(v, t)));
    }
  }
}
function normDecKey(d) {
  if (!(d instanceof Dec)) return String(d);
  // usuń końcowe zera, by 1.50 == 1.5
  let s = d.toString();
  if (s.includes('.')) s = s.replace(/0+$/, '').replace(/\.$/, '');
  if (s === '-0') s = '0';
  return s;
}

// ------------------------------------------------------------------ typ wyniku dla CASE/IF/COALESCE/UNION
export function aggregateType(types) {
  const ts = types.filter((t) => t && t.k !== 'null');
  if (!ts.length) return { k: 'null' };
  const ks = new Set(ts.map((t) => (t.k === 'flt' ? 'dbl' : t.k === 'year' ? 'int' : t.k)));
  if (ks.size === 1) {
    const k = [...ks][0];
    if (k === 'dec') return { k: 'dec', scale: Math.max(...ts.map((t) => t.scale || 0)) };
    if (k === 'str') {
      const r = { k: 'str', coll: pickCollation(...ts), coer: Math.min(...ts.map((t) => (t.coer === undefined ? 4 : t.coer))) };
      return r;
    }
    if (k === 'datetime' || k === 'time') return { k, fsp: Math.max(...ts.map((t) => t.fsp || 0)) };
    if (k === 'dbl') return { k: 'dbl' };
    return { k };
  }
  const allNum = [...ks].every((k) => k === 'int' || k === 'dec' || k === 'dbl');
  if (allNum) {
    if (ks.has('dbl')) return { k: 'dbl' };
    return { k: 'dec', scale: Math.max(...ts.map((t) => (t.k === 'dec' ? t.scale || 0 : 0))) };
  }
  const allTemporal = [...ks].every((k) => k === 'date' || k === 'datetime');
  if (allTemporal) return { k: 'datetime', fsp: Math.max(...ts.map((t) => t.fsp || 0)) };
  return { k: 'str', coll: pickCollation(...ts), coer: 4 };
}

// konwersja wartości do typu wynikowego (np. gałęzie CASE)
export function convertTo(v, from, to) {
  if (v === null) return null;
  if (from.k === to.k && to.k !== 'dec') return v;
  switch (to.k) {
    case 'int': return toInteger(v, from.k);
    case 'dec': { const d = toDecimal(v, from.k); return to.scale !== undefined && d ? d.rescale(Math.max(d.s, 0)) : d; }
    case 'dbl': case 'flt': return toDouble(v, from.k);
    case 'str': return toStr(v, from);
    case 'date': return toDateStr(v, from.k);
    case 'datetime': return toDateTimeStr(v, from.k, to.fsp || 0);
    case 'time': { const t = toTimeParts(v, from.k); return t ? DT.fmtTime(t, to.fsp || 0) : null; }
    case 'year': return toInteger(v, from.k);
    default: return v;
  }
}

// ------------------------------------------------------------------ nazwy typów (DESCRIBE, SHOW CREATE TABLE)
function quoteEnumValue(v) { return "'" + String(v).replace(/\\/g, '\\\\').replace(/'/g, "''") + "'"; }
export function typeToString(t) {
  const b = t.base;
  let s;
  if (INT_INFO[b]) {
    const w = t.len !== null && t.len !== undefined ? t.len : t.unsigned ? INT_INFO[b].uw : INT_INFO[b].w;
    s = `${b}(${w})`;
  } else if (b === 'bit') s = `bit(${t.len || 1})`;
  else if (b === 'decimal') s = `decimal(${t.prec},${t.scale})`;
  else if (b === 'float' || b === 'double') s = t.prec !== null && t.prec !== undefined && t.scale !== null && t.scale !== undefined ? `${b}(${t.prec},${t.scale})` : b;
  else if (b === 'char' || b === 'varchar' || b === 'binary' || b === 'varbinary') s = `${b}(${t.len})`;
  else if (b === 'enum' || b === 'set') s = `${b}(${t.values.map(quoteEnumValue).join(',')})`;
  else if (b === 'datetime' || b === 'timestamp' || b === 'time') s = t.fsp ? `${b}(${t.fsp})` : b;
  else if (b === 'year') s = 'year(4)';
  else s = b;
  if (t.unsigned && (INT_INFO[b] || b === 'decimal' || b === 'float' || b === 'double')) s += ' unsigned';
  if (t.zerofill) s += ' zerofill';
  return s;
}

// ------------------------------------------------------------------ zapis wartości do kolumny
// ctx: { strict, row, db, table, isInsert }
// Zwraca wartość do zapisania. W trybie STRICT zgłasza błąd, w przeciwnym razie ostrzeżenie i wartość przycięta.
export class StoreContext {
  constructor({ strict = true, db = '', table = '', ignore = false, noZeroDate = RT.noZeroDate, noZeroInDate = RT.noZeroInDate } = {}) {
    this.strict = strict && !ignore;
    this.db = db;
    this.table = table;
    this.row = 1;
    this.noZeroDate = !!noZeroDate;
    this.noZeroInDate = !!noZeroInDate;
    this.alter = false;
  }
}

// błędna data/czas: STRICT -> błąd 1292, inaczej ostrzeżenie 1265 i wartość zerowa
function temporalFail(ctx, col, what, s, zeroValue, warnCode = 1265) {
  if (ctx.strict) throw err(1292, what, s, ctx.db, ctx.table, col.name, ctx.row);
  if (warnCode === 1264) warn(1264, `Out of range value for column '${col.name}' at row ${ctx.row}`);
  else warn(1265, `Data truncated for column '${col.name}' at row ${ctx.row}`);
  return zeroValue;
}

function fail(ctx, code, args, adjusted) {
  if (ctx.strict) throw err(code, ...args);
  const e = err(code, ...args);
  warn(code, e.message);
  return adjusted;
}

const fq = (ctx, col) => [ctx.db, ctx.table, col.name];

function intRange(col) {
  const b = col.type.base;
  if (b === 'bit') return { min: 0, max: 2 ** (col.type.len || 1) - 1 };
  // BIGINT: dokładne granice jako BigInt (porównania liczba–BigInt w JS są dokładne)
  if (b === 'bigint') return col.type.unsigned ? { min: 0, max: U64_MAX } : { min: I64_MIN, max: I64_MAX };
  const inf = INT_INFO[b];
  return col.type.unsigned ? { min: 0, max: inf.umax } : { min: inf.min, max: inf.max };
}

function storeNumericFromString(s, col, ctx, kindWord) {
  const p = parseNumPrefix(s);
  if (p.empty) {
    fail(ctx, 1366, [kindWord, s, ...fq(ctx, col), ctx.row], null);
    return { text: '0', bad: true };
  }
  if (p.trailingSpaces) note(1265, `Data truncated for column '${col.name}' at row ${ctx.row}`);
  else if (!p.complete) fail(ctx, 1265, [col.name, ctx.row], null);
  return { text: p.text };
}

export function storeValue(col, v, vt, ctx) {
  if (v === null || v === undefined) return null;
  const t = col.type;
  const b = t.base;
  const k = vt ? vt.k : typeof v === 'number' ? (Number.isInteger(v) ? 'int' : 'dbl') : v instanceof Dec ? 'dec' : 'str';

  // ---- liczby całkowite
  if (INT_INFO[b] || b === 'bit') {
    let n;
    if (k === 'int' || k === 'year') n = v;
    else if (k === 'dec') n = Number((v instanceof Dec ? v : Dec.fromNumber(v)).round(0).toBigIntTrunc());
    else if (k === 'dbl' || k === 'flt') n = rint(v);
    else if (k === 'date' || k === 'datetime' || k === 'time') n = Math.round(parseFloat(temporalDigits(v, k)));
    else {
      const r = storeNumericFromString(String(v), col, ctx, 'integer');
      const d = Dec.parse(r.text);
      n = d ? Number(d.round(0).toBigIntTrunc()) : 0;
    }
    const { min, max } = intRange(col);
    if (n < min || n > max) n = fail(ctx, 1264, [col.name, ctx.row], n < min ? min : max);
    return normInt(n);
  }
  // ---- DECIMAL
  if (b === 'decimal') {
    let d;
    if (k === 'str') {
      const r = storeNumericFromString(String(v), col, ctx, 'decimal');
      d = Dec.parse(r.text) || Dec.fromInt(0);
    } else d = toDecimal(v, k);
    if (d === null) return null;
    const scale = t.scale || 0;
    const r = d.rescale(scale);
    const maxInt = (t.prec || 10) - scale;
    const limit = new Dec(10n ** BigInt(maxInt + scale) - 1n, scale);
    if (r.abs().cmp(limit) > 0) return fail(ctx, 1264, [col.name, ctx.row], r.sign() < 0 ? (t.unsigned ? Dec.fromInt(0).rescale(scale) : limit.neg()) : limit);
    if (t.unsigned && r.sign() < 0) return fail(ctx, 1264, [col.name, ctx.row], Dec.fromInt(0).rescale(scale));
    if (d.s > scale && r.cmp(d) !== 0) note(1265, `Data truncated for column '${col.name}' at row ${ctx.row}`);
    return r;
  }
  // ---- FLOAT / DOUBLE
  if (b === 'float' || b === 'double') {
    let x;
    if (k === 'str') {
      const r = storeNumericFromString(String(v), col, ctx, 'double');
      x = parseFloat(r.text);
    } else x = toDouble(v, k);
    if (t.scale !== null && t.scale !== undefined) {
      const f = 10 ** t.scale;
      x = Math.round(x * f) / f;
      const lim = 10 ** ((t.prec || 10) - t.scale);
      if (Math.abs(x) >= lim) x = fail(ctx, 1264, [col.name, ctx.row], Math.sign(x) * (lim - 1 / f));
    }
    if (b === 'float') {
      if (Math.abs(x) > 3.402823466e38) x = fail(ctx, 1264, [col.name, ctx.row], Math.sign(x) * 3.402823466e38);
      x = Math.fround(x);
    }
    if (t.unsigned && x < 0) x = fail(ctx, 1264, [col.name, ctx.row], 0);
    return x;
  }
  // ---- napisy
  if (STRING_BASES.has(b)) {
    let s = toStr(v, vt || { k });
    if (b === 'enum') return storeEnum(col, s, v, k, ctx);
    if (b === 'set') return storeSet(col, s, v, k, ctx);
    if (b === 'char' || b === 'varchar' || b === 'binary' || b === 'varbinary') {
      const chars = Array.from(s);
      if (chars.length > t.len) {
        const extra = chars.slice(t.len).join('');
        if (/^ *$/.test(extra)) {
          note(1265, `Data truncated for column '${col.name}' at row ${ctx.row}`);
        } else if (ctx.strict) {
          throw err(ctx.alter ? 1265 : 1406, col.name, ctx.row);
        } else {
          warn(1265, `Data truncated for column '${col.name}' at row ${ctx.row}`);
        }
        s = chars.slice(0, t.len).join('');
      }
      if (b === 'char') s = s.replace(/ +$/, '');
      if (b === 'binary') s = s.padEnd(t.len, '\0');
      return s;
    }
    const maxB = TEXT_MAX_BYTES[b];
    if (maxB && maxB < 1e9) {
      const bytes = utf8Length(s);
      if (bytes > maxB) {
        if (ctx.strict) throw err(ctx.alter ? 1265 : 1406, col.name, ctx.row);
        warn(1265, `Data truncated for column '${col.name}' at row ${ctx.row}`);
        s = truncateBytes(s, maxB);
      }
    }
    if (t.json) {
      try { JSON.parse(s); } catch { throw err(4025, `\`${ctx.table}.${col.name}\``, `\`${ctx.db}\`.\`${ctx.table}\``); }
    }
    return s;
  }
  // ---- DATE / DATETIME / TIMESTAMP
  if (b === 'date' || b === 'datetime' || b === 'timestamp') {
    const what = b === 'date' ? 'date' : 'datetime';
    const fsp = b === 'date' ? 0 : (t.fsp || 0);
    const zeroVal = b === 'date' ? '0000-00-00' : DT.fmtDateTime({ y: 0, m: 0, d: 0, h: 0, mi: 0, s: 0, us: 0 }, fsp);
    let p;
    let orig;
    if (k === 'date' || k === 'datetime') { p = parseCanonicalDateTime(v); orig = v; }
    else if (k === 'time') { p = toDateTimeParts(v, 'time'); orig = v; }
    else {
      const s = v instanceof Dec ? v.toString() : typeof v === 'number' ? (Number.isInteger(v) ? String(v) : formatDouble(v)) : String(v);
      orig = s;
      p = (k === 'str') ? DT.parseDateTimeStr(s) : (/^\d+(\.\d+)?$/.test(s) ? DT.parseDateTimeNumber(s) : null);
      if (!p) return temporalFail(ctx, col, what, s, zeroVal);
      if (b === 'date' && (p.h || p.mi || p.s || p.us)) note(1265, `Data truncated for column '${col.name}' at row ${ctx.row}`);
    }
    const zero = p.y === 0 && p.m === 0 && p.d === 0;
    if (zero) {
      if (ctx.noZeroDate) {
        if (ctx.strict) throw err(1292, what, orig, ctx.db, ctx.table, col.name, ctx.row);
        if (b === 'timestamp') warn(1265, `Data truncated for column '${col.name}' at row ${ctx.row}`);
        else warn(1264, `Out of range value for column '${col.name}' at row ${ctx.row}`);
      }
      return zeroVal;
    }
    if ((p.m === 0 || p.d === 0) && ctx.noZeroInDate) return temporalFail(ctx, col, what, orig, zeroVal);
    if (b === 'date') return DT.fmtDate(p);
    if (fsp < 6 && p.us) {
      const f = 10 ** (6 - fsp);
      let us = Math.round(p.us / f) * f;
      if (us >= 1e6) {
        const n = DT.addInterval(p, 'SECOND', { sign: 1, parts: [1, 0] });
        p = { ...n, us: 0 };
      } else p = { ...p, us };
    }
    if (b === 'timestamp') {
      if (p.y < 1970 || p.y > 2038 || (p.y === 2038 && (p.m > 1 || (p.m === 1 && p.d > 19))) || (p.y === 1970 && p.m === 1 && p.d === 1 && p.h === 0 && p.mi === 0 && p.s === 0 && !p.us && !RT.timeZoneOffsetMin)) {
        if (ctx.strict) throw err(1292, 'datetime', orig, ctx.db, ctx.table, col.name, ctx.row);
        warn(1264, `Out of range value for column '${col.name}' at row ${ctx.row}`);
        return zeroVal;
      }
    }
    return DT.fmtDateTime(p, fsp);
  }
  if (b === 'time') {
    let tp;
    if (k === 'time') tp = DT.parseTimeStr(v);
    else if (k === 'datetime') { const p = parseCanonicalDateTime(v); tp = { neg: false, h: p.h, mi: p.mi, s: p.s, us: p.us }; }
    else if (k === 'date') tp = { neg: false, h: 0, mi: 0, s: 0, us: 0 };
    else {
      const s = v instanceof Dec ? v.toString() : typeof v === 'number' ? formatDouble(v) : String(v);
      tp = DT.parseTimeStr(s);
      if (!tp) return temporalFail(ctx, col, 'time', s, DT.fmtTime({ neg: false, h: 0, mi: 0, s: 0, us: 0 }, t.fsp || 0));
    }
    if (tp.h > 838 || (tp.h === 838 && (tp.mi > 59 || tp.s > 59))) {
      const max = { neg: tp.neg, h: 838, mi: 59, s: 59, us: 0 };
      if (ctx.strict) throw err(1292, 'time', typeof v === 'string' ? v : DT.fmtTime(tp, 0), ctx.db, ctx.table, col.name, ctx.row);
      warn(1264, `Out of range value for column '${col.name}' at row ${ctx.row}`);
      return DT.fmtTime(max, t.fsp || 0);
    }
    return DT.fmtTime(tp, t.fsp || 0);
  }
  if (b === 'year') {
    if (k === 'date' || k === 'datetime') return +v.slice(0, 4);
    let n, isStr = false;
    if (k === 'str') {
      isStr = true;
      const s = String(v).trim();
      const r = storeNumericFromString(s, col, ctx, 'integer');
      const d = Dec.parse(r.text);
      n = d ? Number(d.round(0).toBigIntTrunc()) : 0;
      if (r.bad) return 0;
    } else n = toInteger(v, k);
    if (n === 0) return isStr ? 2000 : 0;
    if (n >= 1 && n <= 69) return 2000 + n;
    if (n >= 70 && n <= 99) return 1900 + n;
    if (n >= 1901 && n <= 2155) return n;
    return fail(ctx, 1264, [col.name, ctx.row], 0);
  }
  return v;
}

function storeEnum(col, s, v, k, ctx) {
  const vals = col.type.values;
  if (k === 'int' || k === 'dec' || k === 'dbl' || k === 'flt') {
    const n = toInteger(v, k);
    if (n >= 1 && n <= vals.length) return vals[n - 1];
    return fail(ctx, 1265, [col.name, ctx.row], '');
  }
  const coll = getCollation(col.collation || 'utf8mb4_general_ci');
  const key = coll.key(s);
  for (const ev of vals) if (coll.key(ev) === key) return ev;
  // liczba zapisana jako napis -> indeks
  if (/^\s*\d+\s*$/.test(s)) {
    const n = parseInt(s, 10);
    if (n >= 1 && n <= vals.length) return vals[n - 1];
  }
  return fail(ctx, 1265, [col.name, ctx.row], '');
}
function storeSet(col, s, v, k, ctx) {
  const vals = col.type.values;
  if (k === 'int' || k === 'dec' || k === 'dbl' || k === 'flt') {
    const n = toInteger(v, k);
    const out = vals.filter((_, i) => n & (1 << i));
    if (n >= 2 ** vals.length || n < 0) return fail(ctx, 1265, [col.name, ctx.row], out.join(','));
    return out.join(',');
  }
  if (s === '') return '';
  const coll = getCollation(col.collation || 'utf8mb4_general_ci');
  const parts = s.split(',');
  const chosen = new Set();
  let bad = false;
  for (const p of parts) {
    const kp = coll.key(p);
    const i = vals.findIndex((ev) => coll.key(ev) === kp);
    if (i < 0) bad = true; else chosen.add(i);
  }
  const out = vals.filter((_, i) => chosen.has(i)).join(',');
  if (bad) return fail(ctx, 1265, [col.name, ctx.row], out);
  return out;
}

export function utf8Length(s) {
  let n = 0;
  for (const ch of s) {
    const c = ch.codePointAt(0);
    n += c < 0x80 ? 1 : c < 0x800 ? 2 : c < 0x10000 ? 3 : 4;
  }
  return n;
}
function truncateBytes(s, max) {
  let n = 0, out = '';
  for (const ch of s) {
    const c = ch.codePointAt(0);
    const l = c < 0x80 ? 1 : c < 0x800 ? 2 : c < 0x10000 ? 3 : 4;
    if (n + l > max) break;
    n += l; out += ch;
  }
  return out;
}

// domyślna wartość "zerowa" dla kolumny NOT NULL (ALTER TABLE ADD COLUMN, INSERT w trybie nie-strict)
export function implicitDefault(col) {
  const b = col.type.base;
  if (INT_INFO[b] || b === 'bit') return 0;
  if (b === 'decimal') return Dec.fromInt(0).rescale(col.type.scale || 0);
  if (b === 'float' || b === 'double') return 0;
  if (b === 'date') return '0000-00-00';
  if (b === 'datetime' || b === 'timestamp') return DT.fmtDateTime({ y: 0, m: 0, d: 0, h: 0, mi: 0, s: 0, us: 0 }, col.type.fsp || 0);
  if (b === 'time') return DT.fmtTime({ neg: false, h: 0, mi: 0, s: 0, us: 0 }, col.type.fsp || 0);
  if (b === 'year') return 0;
  if (b === 'enum') return col.type.values[0];
  return '';
}

export function charsetOfColumn(col) { return col.collation ? charsetOfCollation(col.collation) : 'utf8mb4'; }
export function defaultCollationFor(charset) { return CHARSET_DEFAULT_COLLATION[normalizeCharset(charset)] || null; }
export { normalizeCollation, SqlError };
