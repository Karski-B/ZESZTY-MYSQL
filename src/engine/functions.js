// Funkcje wbudowane (skalarne). Każda definicja:
//   n: [min, max] liczba argumentów (max = -1: dowolnie)
//   ret(ts, nodes, cx): typ wyniku
//   make(ts, nodes, cx): zwraca (vals, env) => wartość   (vals = obliczone argumenty)
//   lazy: make dostaje skompilowane argumenty [{f,t}] i zwraca (env) => wartość
//   keepNull: nie zwracaj automatycznie NULL gdy któryś argument jest NULL

import { Dec } from './decimal.js';
import { err } from './errors.js';
import * as DT from './datetime.js';
import { getCollation } from './collation.js';
import {
  RT, warn, toStr, toDouble, toInteger, toDecimal, toDateTimeParts, toTimeParts, makeComparator, aggregateType, convertTo,
  pickCollation, utf8Length, rint, formatDouble, parseCanonicalDateTime,
} from './types.js';
import { sha1Hex, md5Hex, sha256Hex, sha512Hex, sha224Hex, sha384Hex, crc32 } from './hash.js';

const STR = (ts, extra) => ({ k: 'str', coll: pickCollation(...(ts || [])), coer: Math.min(4, ...(ts || []).filter((t) => t && t.k === 'str').map((t) => (t.coer === undefined ? 4 : t.coer))), ...extra });
const INT = { k: 'int' };
const DBL = { k: 'dbl' };
const DATE = { k: 'date' };
const conv = {
  s: (t) => (v) => toStr(v, t),
  d: (t) => (v) => toDouble(v, t.k),
  i: (t) => (v) => toInteger(v, t.k),
  m: (t) => (v) => toDecimal(v, t.k),
  dt: (t, name = 'datetime') => (v) => toDateTimeParts(v, t.k, { warnName: name }),
  tm: (t) => (v) => toTimeParts(v, t.k),
};
const numK = (t) => (t.k === 'flt' ? 'dbl' : t.k === 'year' ? 'int' : t.k === 'str' || t.k === 'date' || t.k === 'datetime' || t.k === 'time' ? 'dbl' : t.k);

function isConstNode(n) {
  return n && (n.type === 'num' || n.type === 'str' || n.type === 'null' || n.type === 'bool' || (n.type === 'unary' && n.op === '-' && isConstNode(n.expr)));
}
function constIntValue(n) {
  if (!n) return null;
  if (n.type === 'num') return Math.trunc(Number(n.value));
  if (n.type === 'unary' && n.op === '-' && n.expr.type === 'num') return -Math.trunc(Number(n.expr.value));
  return null;
}

// ---------------------------------------------------------------- pomocnicze dla napisów
const chars = (s) => Array.from(s);
function upperMy(s) {
  let out = '';
  for (const c of s) { const u = c.toUpperCase(); out += u.length === c.length ? u : c; }
  return out;
}
function lowerMy(s) {
  let out = '';
  for (const c of s) { const l = c.toLowerCase(); out += l.length === c.length ? l : c; }
  return out;
}
function utf8Bytes(s) { return new TextEncoder().encode(s); }
function hexOfStr(s) { return Array.from(utf8Bytes(s)).map((b) => b.toString(16).padStart(2, '0')).join('').toUpperCase(); }
function substrMy(s, pos, len) {
  const a = chars(s);
  if (pos === 0 || pos === null) return '';
  let start = pos > 0 ? pos - 1 : a.length + pos;
  if (start < 0 || start >= a.length) return '';
  if (len === undefined) return a.slice(start).join('');
  if (len <= 0) return '';
  return a.slice(start, start + len).join('');
}
// pozycja podnapisu z uwzględnieniem collation (1-based, 0 gdy brak)
function locateMy(sub, str, coll, from = 1) {
  const a = chars(str), b = chars(sub);
  if (from < 1) return 0;
  if (b.length === 0) return from <= a.length + 1 ? from : 0;
  const ka = a.map((c) => coll.key(c)), kb = b.map((c) => coll.key(c));
  outer: for (let i = from - 1; i + b.length <= a.length; i++) {
    for (let j = 0; j < b.length; j++) {
      const x = ka[i + j], y = kb[j];
      if (x !== y && !(x === '' && y === '' && a[i + j] === b[j])) {
        // klucz pustego znaku (spacja przy PAD SPACE) – porównaj dosłownie
        if (a[i + j] === b[j]) continue;
        continue outer;
      }
    }
    return i + 1;
  }
  return 0;
}

function formatNumber(x, d, locale) {
  // x: Dec lub number
  let dec = x instanceof Dec ? x : Dec.fromNumber(x);
  if (dec === null) return null;
  d = Math.max(0, Math.min(d, 38));
  dec = dec.rescale(d);
  let s = dec.toString();
  let neg = false;
  if (s[0] === '-') { neg = true; s = s.slice(1); }
  let [ip, fp] = s.split('.');
  let thou = ',', point = '.';
  const loc = (locale || 'en_US').toLowerCase();
  if (loc === 'pl_pl') { thou = ''; point = ','; }
  else if (loc === 'de_de' || loc === 'it_it' || loc === 'es_es' || loc === 'nl_nl' || loc === 'pt_br' || loc === 'tr_tr' || loc === 'id_id') { thou = '.'; point = ','; }
  else if (loc === 'fr_fr' || loc === 'ru_ru' || loc === 'cs_cz' || loc === 'sv_se' || loc === 'uk_ua') { thou = ' '; point = ','; }
  else if (loc === 'de_ch') { thou = "'"; point = '.'; }
  if (thou) ip = ip.replace(/\B(?=(\d{3})+(?!\d))/g, thou);
  return (neg && !/^[0.,\s]*$/.test(ip + (fp || '')) ? '-' : '') + ip + (fp ? point + fp : '');
}

function soundex(s) {
  const codes = { B: 1, F: 1, P: 1, V: 1, C: 2, G: 2, J: 2, K: 2, Q: 2, S: 2, X: 2, Z: 2, D: 3, T: 3, L: 4, M: 5, N: 5, R: 6 };
  const up = upperMy(s).replace(/[^A-Z]/g, '');
  if (!up) return '';
  let out = up[0];
  let last = codes[up[0]] || 0;
  for (let i = 1; i < up.length; i++) {
    const c = up[i];
    const code = codes[c] || 0;
    if (code && code !== last) out += code;
    if (c !== 'H' && c !== 'W') last = code;
  }
  return out.padEnd(4, '0');
}

function mysqlRegex(pat, ci) {
  let p = String(pat)
    .replace(/\[\[:<:\]\]/g, '\\b').replace(/\[\[:>:\]\]/g, '\\b')
    .replace(/\[:alpha:\]/g, 'a-zA-Z\\u00C0-\\u024F').replace(/\[:digit:\]/g, '0-9').replace(/\[:alnum:\]/g, 'a-zA-Z0-9\\u00C0-\\u024F')
    .replace(/\[:space:\]/g, '\\s').replace(/\[:upper:\]/g, 'A-Z').replace(/\[:lower:\]/g, 'a-z').replace(/\[:punct:\]/g, '!-\\/:-@\\[-`{-~')
    .replace(/\[:xdigit:\]/g, '0-9A-Fa-f').replace(/\[:blank:\]/g, ' \\t').replace(/\[:cntrl:\]/g, '\\x00-\\x1f');
  try {
    return new RegExp(p, (ci ? 'i' : '') + 'u');
  } catch (e) {
    try { return new RegExp(p, ci ? 'i' : ''); } catch (e2) {
      throw err(1139, `Got error '${e2.message}' from regexp`);
    }
  }
}
export { mysqlRegex };

// ---------------------------------------------------------------- daty – pomocnicze
const fmtD = DT.fmtDate;
function nowDate() { return RT.now || new Date(); }
function tzNow() {
  const d = nowDate();
  const off = RT.timeZoneOffsetMin; // null = SYSTEM
  if (off === null || off === undefined) return DT.nowParts(d);
  const u = new Date(d.getTime() + off * 60000);
  return { y: u.getUTCFullYear(), m: u.getUTCMonth() + 1, d: u.getUTCDate(), h: u.getUTCHours(), mi: u.getUTCMinutes(), s: u.getUTCSeconds(), us: 0 };
}
export function currentDateTimeStr(fsp = 0) {
  const p = tzNow();
  if (fsp) p.us = (nowDate().getMilliseconds() * 1000);
  return DT.fmtDateTime(p, fsp);
}
const complete = (p) => p && p.m >= 1 && p.d >= 1;
function unitIsDateOnly(u) { return ['YEAR', 'QUARTER', 'MONTH', 'WEEK', 'DAY', 'YEAR_MONTH'].includes(u); }

// wynik DATE_ADD: typ zależy od typu argumentu i jednostki
export function dateAddType(t, unit) {
  if (t.k === 'date') return unitIsDateOnly(unit) ? DATE : { k: 'datetime', fsp: unit.includes('MICRO') ? 6 : 0 };
  if (t.k === 'datetime') return { k: 'datetime', fsp: Math.max(t.fsp || 0, unit.includes('MICRO') ? 6 : 0) };
  if (t.k === 'time') return { k: 'time', fsp: t.fsp || 0 };
  return { k: 'str', coll: 'utf8mb4_general_ci', coer: 4, dateAddStr: true };
}
export function dateAddImpl(t, unit, sub) {
  return (v, n, nt) => {
    if (v === null || n === null) return null;
    const ivs = nt.k === 'str' ? String(n) : toStr(n, nt);
    const iv = DT.parseIntervalValue(unit, ivs);
    if (sub) iv.sign = -iv.sign;
    if (t.k === 'time') {
      const tp = DT.parseTimeStr(v);
      let sec = DT.timeToSeconds(tp);
      const r = DT.addInterval({ y: 0, m: 0, d: 0, h: 0, mi: 0, s: 0, us: 0 }, unit, iv);
      void r;
      const delta = intervalSeconds(unit, iv);
      if (delta === null) return null;
      sec += delta;
      return DT.fmtTime(DT.secondsToTime(sec), t.fsp || 0);
    }
    const p = toDateTimeParts(v, t.k);
    if (!p || !complete(p)) return null;
    const r = DT.addInterval(p, unit, iv);
    if (!r) return null;
    if (t.k === 'date') return unitIsDateOnly(unit) ? fmtD(r) : DT.fmtDateTime(r, unit.includes('MICRO') ? 6 : 0);
    if (t.k === 'datetime') return DT.fmtDateTime(r, Math.max(t.fsp || 0, unit.includes('MICRO') ? 6 : 0));
    // napis: wynik jako DATE jeśli wejście bez czasu i jednostka "dniowa"
    if (!p.hasTime && unitIsDateOnly(unit)) return fmtD(r);
    return DT.fmtDateTime(r, r.us ? 6 : 0);
  };
}
function intervalSeconds(unit, iv) {
  const P = iv.parts;
  const m = { DAY: 86400, HOUR: 3600, MINUTE: 60, SECOND: 1, WEEK: 604800 };
  if (m[unit]) return iv.sign * P[0] * m[unit] + (unit === 'SECOND' ? iv.sign * (P[1] || 0) / 1e6 : 0);
  if (unit === 'HOUR_MINUTE') return iv.sign * (P[0] * 3600 + P[1] * 60);
  if (unit === 'HOUR_SECOND') return iv.sign * (P[0] * 3600 + P[1] * 60 + P[2]);
  if (unit === 'MINUTE_SECOND') return iv.sign * (P[0] * 60 + P[1]);
  if (unit === 'DAY_HOUR') return iv.sign * (P[0] * 86400 + P[1] * 3600);
  if (unit === 'DAY_MINUTE') return iv.sign * (P[0] * 86400 + P[1] * 3600 + P[2] * 60);
  if (unit === 'DAY_SECOND') return iv.sign * (P[0] * 86400 + P[1] * 3600 + P[2] * 60 + P[3]);
  return null;
}

function timestampDiff(unit, a, b) {
  // b - a w jednostkach
  if (['YEAR', 'QUARTER', 'MONTH'].includes(unit)) {
    let months = (b.y - a.y) * 12 + (b.m - a.m);
    const aRest = ((a.d * 24 + a.h) * 60 + a.mi) * 60 + a.s + a.us / 1e6;
    const bRest = ((b.d * 24 + b.h) * 60 + b.mi) * 60 + b.s + b.us / 1e6;
    if (months > 0 && bRest < aRest) months--;
    else if (months < 0 && bRest > aRest) months++;
    if (unit === 'YEAR') return Math.trunc(months / 12);
    if (unit === 'QUARTER') return Math.trunc(months / 3);
    return months;
  }
  const us = (p) => ((DT.toDays(p.y, p.m, p.d) * 86400 + p.h * 3600 + p.mi * 60 + p.s) * 1e6 + p.us);
  const diff = us(b) - us(a);
  const div = { WEEK: 604800e6, DAY: 86400e6, HOUR: 3600e6, MINUTE: 60e6, SECOND: 1e6, MICROSECOND: 1 }[unit];
  if (!div) return null;
  return Math.trunc(diff / div);
}

function extractUnit(unit, p, isTime) {
  switch (unit) {
    case 'YEAR': return p.y;
    case 'QUARTER': return Math.floor((p.m + 2) / 3);
    case 'MONTH': return p.m;
    case 'WEEK': return DT.calcWeek(p.y, p.m, p.d, 0).week;
    case 'DAY': return p.d;
    case 'HOUR': return p.h;
    case 'MINUTE': return p.mi;
    case 'SECOND': return p.s;
    case 'MICROSECOND': return p.us;
    case 'YEAR_MONTH': return p.y * 100 + p.m;
    case 'DAY_HOUR': return p.d * 100 + p.h;
    case 'DAY_MINUTE': return (p.d * 100 + p.h) * 100 + p.mi;
    case 'DAY_SECOND': return ((p.d * 100 + p.h) * 100 + p.mi) * 100 + p.s;
    case 'HOUR_MINUTE': return p.h * 100 + p.mi;
    case 'HOUR_SECOND': return (p.h * 100 + p.mi) * 100 + p.s;
    case 'MINUTE_SECOND': return p.mi * 100 + p.s;
    case 'DAY_MICROSECOND': return (((p.d * 100 + p.h) * 100 + p.mi) * 100 + p.s) * 1e6 + p.us;
    case 'HOUR_MICROSECOND': return ((p.h * 100 + p.mi) * 100 + p.s) * 1e6 + p.us;
    case 'MINUTE_MICROSECOND': return (p.mi * 100 + p.s) * 1e6 + p.us;
    case 'SECOND_MICROSECOND': return p.s * 1e6 + p.us;
    default: void isTime; return null;
  }
}

// ---------------------------------------------------------------- definicje
const F = {};
const def = (names, d) => { for (const n of names.split(' ')) F[n] = d; };

// ===== napisy
def('CONCAT', { n: [1, -1], ret: (ts) => STR(ts), make: (ts) => { const c = ts.map(conv.s); return (a) => a.map((v, i) => c[i](v)).join(''); } });
def('CONCAT_WS', {
  n: [2, -1], keepNull: true, ret: (ts) => STR(ts),
  make: (ts) => { const c = ts.map(conv.s); return (a) => { if (a[0] === null) return null; const parts = []; for (let i = 1; i < a.length; i++) if (a[i] !== null) parts.push(c[i](a[i])); return parts.join(c[0](a[0])); }; },
});
def('LENGTH OCTET_LENGTH', { n: [1, 1], ret: () => INT, make: (ts) => { const c = conv.s(ts[0]); return (a) => utf8Length(c(a[0])); } });
def('BIT_LENGTH', { n: [1, 1], ret: () => INT, make: (ts) => { const c = conv.s(ts[0]); return (a) => utf8Length(c(a[0])) * 8; } });
def('CHAR_LENGTH CHARACTER_LENGTH', { n: [1, 1], ret: () => INT, make: (ts) => { const c = conv.s(ts[0]); const bin = ts[0].coll === 'binary'; return (a) => (bin ? utf8Length(c(a[0])) : chars(c(a[0])).length); } });
def('UPPER UCASE', { n: [1, 1], ret: (ts) => STR(ts), make: (ts) => { const c = conv.s(ts[0]); return (a) => upperMy(c(a[0])); } });
def('LOWER LCASE', { n: [1, 1], ret: (ts) => STR(ts), make: (ts) => { const c = conv.s(ts[0]); return (a) => lowerMy(c(a[0])); } });
def('SUBSTRING', {
  n: [2, 3], ret: (ts) => STR([ts[0]]),
  make: (ts) => { const c = conv.s(ts[0]), p = conv.i(ts[1]), l = ts[2] ? conv.i(ts[2]) : null; return (a) => substrMy(c(a[0]), p(a[1]), l ? l(a[2]) : undefined); },
});
def('LEFT', { n: [2, 2], ret: (ts) => STR([ts[0]]), make: (ts) => { const c = conv.s(ts[0]), n = conv.i(ts[1]); return (a) => { const k = n(a[1]); return k <= 0 ? '' : chars(c(a[0])).slice(0, k).join(''); }; } });
def('RIGHT', { n: [2, 2], ret: (ts) => STR([ts[0]]), make: (ts) => { const c = conv.s(ts[0]), n = conv.i(ts[1]); return (a) => { const k = n(a[1]); if (k <= 0) return ''; const x = chars(c(a[0])); return x.slice(Math.max(0, x.length - k)).join(''); }; } });
def('TRIM', {
  n: [1, 1], ret: (ts) => STR([ts[0]]),
  make: () => null, // obsługiwane specjalnie w kompilatorze (trimMode/trimRem)
});
def('LTRIM', { n: [1, 1], ret: (ts) => STR(ts), make: (ts) => { const c = conv.s(ts[0]); return (a) => c(a[0]).replace(/^ +/, ''); } });
def('RTRIM', { n: [1, 1], ret: (ts) => STR(ts), make: (ts) => { const c = conv.s(ts[0]); return (a) => c(a[0]).replace(/ +$/, ''); } });
def('REPLACE', {
  n: [3, 3], ret: (ts) => STR(ts),
  make: (ts) => { const c = ts.map(conv.s); return (a) => { const s = c[0](a[0]), f = c[1](a[1]), t = c[2](a[2]); return f === '' ? s : s.split(f).join(t); }; },
});
def('REVERSE', { n: [1, 1], ret: (ts) => STR(ts), make: (ts) => { const c = conv.s(ts[0]); return (a) => chars(c(a[0])).reverse().join(''); } });
def('REPEAT', { n: [2, 2], ret: (ts) => STR([ts[0]]), make: (ts) => { const c = conv.s(ts[0]), n = conv.i(ts[1]); return (a) => { const k = n(a[1]); return k <= 0 ? '' : c(a[0]).repeat(Math.min(k, 1e6)); }; } });
def('SPACE', { n: [1, 1], ret: () => STR([]), make: (ts) => { const n = conv.i(ts[0]); return (a) => ' '.repeat(Math.max(0, Math.min(n(a[0]), 1e6))); } });
function padImpl(left) {
  return (ts) => {
    const c = conv.s(ts[0]), n = conv.i(ts[1]), p = ts[2] ? conv.s(ts[2]) : () => ' ';
    return (a) => {
      const s = chars(c(a[0])); const len = n(a[1]); const pad = chars(ts[2] ? p(a[2]) : ' ');
      if (len < 0) return null;
      if (s.length >= len) return s.slice(0, len).join('');
      if (!pad.length) return null;
      const need = len - s.length;
      let fill = [];
      while (fill.length < need) fill = fill.concat(pad);
      fill = fill.slice(0, need);
      return left ? fill.join('') + s.join('') : s.join('') + fill.join('');
    };
  };
}
def('LPAD', { n: [2, 3], ret: (ts) => STR([ts[0]]), make: padImpl(true) });
def('RPAD', { n: [2, 3], ret: (ts) => STR([ts[0]]), make: padImpl(false) });
def('INSTR', { n: [2, 2], ret: () => INT, make: (ts) => { const c = ts.map(conv.s); const coll = getCollation(pickCollation(...ts)); return (a) => locateMy(c[1](a[1]), c[0](a[0]), coll); } });
def('LOCATE', {
  n: [2, 3], ret: () => INT,
  make: (ts) => { const c = ts.map(conv.s); const p = ts[2] ? conv.i(ts[2]) : null; const coll = getCollation(pickCollation(ts[0], ts[1])); return (a) => locateMy(c[0](a[0]), c[1](a[1]), coll, p ? p(a[2]) : 1); },
});
def('FORMAT', {
  n: [2, 3], ret: () => STR([]),
  make: (ts) => {
    const k = numK(ts[0]); const n = conv.i(ts[1]); const l = ts[2] ? conv.s(ts[2]) : null;
    return (a) => {
      const x = k === 'dec' || k === 'int' ? toDecimal(a[0], ts[0].k) : toDouble(a[0], ts[0].k);
      return formatNumber(x, n(a[1]), l ? l(a[2]) : null);
    };
  },
});
def('INSERT', {
  n: [4, 4], ret: (ts) => STR([ts[0], ts[3]]),
  make: (ts) => {
    const s = conv.s(ts[0]), p = conv.i(ts[1]), l = conv.i(ts[2]), r = conv.s(ts[3]);
    return (a) => { const x = chars(s(a[0])); const pos = p(a[1]); const len = l(a[2]); if (pos < 1 || pos > x.length) return x.join(''); const ln = len < 0 || pos - 1 + len > x.length ? x.length - pos + 1 : len; return x.slice(0, pos - 1).join('') + r(a[3]) + x.slice(pos - 1 + ln).join(''); };
  },
});
def('ASCII', { n: [1, 1], ret: () => INT, make: (ts) => { const c = conv.s(ts[0]); return (a) => { const s = c(a[0]); if (!s) return 0; return utf8Bytes(s)[0]; }; } });
def('ORD', { n: [1, 1], ret: () => INT, make: (ts) => { const c = conv.s(ts[0]); return (a) => { const s = c(a[0]); if (!s) return 0; const b = utf8Bytes(Array.from(s)[0]); let n = 0; for (const x of b) n = n * 256 + x; return n; }; } });
def('CHAR', {
  n: [1, -1], keepNull: true, ret: () => ({ k: 'str', coll: 'binary', coer: 4 }),
  make: (ts) => { const c = ts.map(conv.i); return (a) => { const bytes = []; a.forEach((v, i) => { if (v === null) return; let n = c[i](v); const bs = []; do { bs.unshift(n & 255); n = Math.floor(n / 256); } while (n > 0); bytes.push(...bs); }); try { return new TextDecoder('utf-8', { fatal: true }).decode(new Uint8Array(bytes)); } catch { return String.fromCharCode(...bytes); } }; },
});
def('HEX', {
  n: [1, 1], ret: () => STR([]),
  make: (ts) => {
    const k = ts[0].k;
    if (k === 'int' || k === 'dec' || k === 'dbl' || k === 'flt') { const c = conv.i(ts[0]); return (a) => { const n = c(a[0]); return (n < 0 ? (BigInt(n) + (1n << 64n)) : BigInt(n)).toString(16).toUpperCase(); }; }
    const c = conv.s(ts[0]); return (a) => hexOfStr(c(a[0]));
  },
});
def('UNHEX', { n: [1, 1], ret: () => ({ k: 'str', coll: 'binary', coer: 4 }), make: (ts) => { const c = conv.s(ts[0]); return (a) => { const s = c(a[0]); if (!/^[0-9a-fA-F]*$/.test(s)) return null; const h = s.length % 2 ? '0' + s : s; const bytes = []; for (let i = 0; i < h.length; i += 2) bytes.push(parseInt(h.slice(i, i + 2), 16)); try { return new TextDecoder('utf-8', { fatal: true }).decode(new Uint8Array(bytes)); } catch { return String.fromCharCode(...bytes); } }; } });
def('BIN', { n: [1, 1], ret: () => STR([]), make: (ts) => { const c = conv.i(ts[0]); return (a) => { const n = BigInt(c(a[0])); return (n < 0n ? n + (1n << 64n) : n).toString(2); }; } });
def('OCT', { n: [1, 1], ret: () => STR([]), make: (ts) => { const c = conv.i(ts[0]); return (a) => { const n = BigInt(c(a[0])); return (n < 0n ? n + (1n << 64n) : n).toString(8); }; } });
def('CONV', {
  n: [3, 3], ret: () => STR([]),
  make: (ts) => { const s = conv.s(ts[0]), f = conv.i(ts[1]), t = conv.i(ts[2]); return (a) => { const from = Math.abs(f(a[1])), to = Math.abs(t(a[2])); if (from < 2 || from > 36 || to < 2 || to > 36) return null; const m = new RegExp(`^-?[${'0123456789abcdefghijklmnopqrstuvwxyz'.slice(0, from)}]+`, 'i').exec(s(a[0]).trim()); if (!m) return '0'; let neg = m[0][0] === '-'; let v = 0n; for (const ch of m[0].replace('-', '').toLowerCase()) v = v * BigInt(from) + BigInt(parseInt(ch, 36)); if (neg) v = -v; if (v < 0n) v += 1n << 64n; return v.toString(to).toUpperCase(); }; },
});
def('STRCMP', { n: [2, 2], ret: () => INT, make: (ts) => { const coll = getCollation(pickCollation(...ts)); const c = ts.map(conv.s); return (a) => { const r = coll.compare(c[0](a[0]), c[1](a[1])); return r < 0 ? -1 : r > 0 ? 1 : 0; }; } });
def('FIELD', {
  n: [2, -1], keepNull: true, ret: () => INT,
  make: (ts) => {
    const allStr = ts.every((t) => t.k === 'str' || t.k === 'null');
    if (allStr) { const coll = getCollation(pickCollation(...ts)); const c = ts.map(conv.s); return (a) => { if (a[0] === null) return 0; const k = coll.key(c[0](a[0])); for (let i = 1; i < a.length; i++) if (a[i] !== null && coll.key(c[i](a[i])) === k) return i; return 0; }; }
    const c = ts.map(conv.d); return (a) => { if (a[0] === null) return 0; const x = c[0](a[0]); for (let i = 1; i < a.length; i++) if (a[i] !== null && c[i](a[i]) === x) return i; return 0; };
  },
});
def('FIND_IN_SET', { n: [2, 2], ret: () => INT, make: (ts) => { const coll = getCollation(pickCollation(...ts)); const c = ts.map(conv.s); return (a) => { const s = c[0](a[0]); if (s.includes(',')) return 0; const k = coll.key(s); const list = c[1](a[1]); if (list === '') return 0; const parts = list.split(','); for (let i = 0; i < parts.length; i++) if (coll.key(parts[i]) === k) return i + 1; return 0; }; } });
def('ELT', { n: [2, -1], keepNull: true, ret: (ts) => STR(ts.slice(1)), make: (ts) => { const n = conv.i(ts[0]); const c = ts.map(conv.s); return (a) => { if (a[0] === null) return null; const i = n(a[0]); if (i < 1 || i >= a.length || a[i] === null) return null; return c[i](a[i]); }; } });
def('SUBSTRING_INDEX', {
  n: [3, 3], ret: (ts) => STR([ts[0]]),
  make: (ts) => { const s = conv.s(ts[0]), d = conv.s(ts[1]), n = conv.i(ts[2]); return (a) => { const str = s(a[0]), del = d(a[1]), cnt = n(a[2]); if (!del || cnt === 0) return ''; const parts = str.split(del); if (cnt > 0) return parts.slice(0, cnt).join(del); return parts.slice(Math.max(0, parts.length + cnt)).join(del); }; },
});
def('QUOTE', { n: [1, 1], keepNull: true, ret: (ts) => STR(ts), make: (ts) => { const c = conv.s(ts[0]); return (a) => (a[0] === null ? 'NULL' : "'" + c(a[0]).replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/\0/g, '\\0').replace(/\x1a/g, '\\Z') + "'"); } });
def('MD5', { n: [1, 1], ret: () => STR([]), make: (ts) => { const c = conv.s(ts[0]); return (a) => md5Hex(c(a[0])); } });
def('SHA1 SHA', { n: [1, 1], ret: () => STR([]), make: (ts) => { const c = conv.s(ts[0]); return (a) => sha1Hex(c(a[0])); } });
def('SHA2', {
  n: [2, 2], ret: () => STR([]),
  make: (ts) => { const c = conv.s(ts[0]), l = conv.i(ts[1]); return (a) => { const len = l(a[1]); const s = c(a[0]); if (len === 0 || len === 256) return sha256Hex(s); if (len === 224) return sha224Hex(s); if (len === 384) return sha384Hex(s); if (len === 512) return sha512Hex(s); return null; }; },
});
def('PASSWORD', { n: [1, 1], ret: () => STR([]), make: (ts) => { const c = conv.s(ts[0]); return (a) => mysqlPassword(c(a[0])); } });
def('CRC32', { n: [1, 1], ret: () => INT, make: (ts) => { const c = conv.s(ts[0]); return (a) => crc32(c(a[0])); } });
def('TO_BASE64', { n: [1, 1], ret: () => STR([]), make: (ts) => { const c = conv.s(ts[0]); return (a) => { const b = utf8Bytes(c(a[0])); let bin = ''; b.forEach((x) => { bin += String.fromCharCode(x); }); const s = btoa(bin); return s.replace(/(.{76})/g, '$1\n').replace(/\n$/, ''); }; } });
def('FROM_BASE64', { n: [1, 1], ret: () => ({ k: 'str', coll: 'binary', coer: 4 }), make: (ts) => { const c = conv.s(ts[0]); return (a) => { try { const bin = atob(c(a[0]).replace(/\s/g, '')); const bytes = Uint8Array.from(bin, (ch) => ch.charCodeAt(0)); try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch { return bin; } } catch { return null; } }; } });
def('UUID', { n: [0, 0], ret: () => STR([]), make: () => () => uuidV1() });
def('UUID_SHORT', { n: [0, 0], ret: () => INT, make: () => { let c = Math.floor(Math.random() * 1e6); return () => 98000000000000000 + c++; } });
def('SOUNDEX', { n: [1, 1], ret: (ts) => STR(ts), make: (ts) => { const c = conv.s(ts[0]); return (a) => soundex(c(a[0])); } });
def('CHARSET', { n: [1, 1], keepNull: true, ret: () => ({ k: 'str', coll: 'utf8_general_ci', coer: 3 }), make: (ts) => { const t = ts[0]; return () => (t.k === 'str' ? (t.coll === 'binary' ? 'binary' : (t.coll || 'utf8mb4_general_ci').split('_')[0]) : 'binary'); } });
def('COLLATION', { n: [1, 1], keepNull: true, ret: () => ({ k: 'str', coll: 'utf8_general_ci', coer: 3 }), make: (ts) => { const t = ts[0]; return () => (t.k === 'str' ? t.coll || RT.collationConnection : 'binary'); } });
def('COERCIBILITY', { n: [1, 1], keepNull: true, ret: () => INT, make: (ts) => { const t = ts[0]; return () => (t.k === 'str' ? (t.coer === undefined ? 4 : t.coer) : t.k === 'null' ? 6 : 5); } });
def('REGEXP_REPLACE', {
  n: [3, 3], ret: (ts) => STR([ts[0]]),
  make: (ts) => { const c = ts.map(conv.s); const ci = !/_bin$|^binary$/.test(pickCollation(ts[0], ts[1])); return (a) => { const re = mysqlRegex(c[1](a[1]), ci); return c[0](a[0]).replace(new RegExp(re.source, re.flags + 'g'), c[2](a[2]).replace(/\\(\d)/g, '$$$1')); }; },
});
def('REGEXP_SUBSTR', { n: [2, 2], ret: (ts) => STR([ts[0]]), make: (ts) => { const c = ts.map(conv.s); const ci = !/_bin$|^binary$/.test(pickCollation(...ts)); return (a) => { const m = mysqlRegex(c[1](a[1]), ci).exec(c[0](a[0])); return m ? m[0] : ''; }; } });
def('REGEXP_INSTR', { n: [2, 2], ret: () => INT, make: (ts) => { const c = ts.map(conv.s); const ci = !/_bin$|^binary$/.test(pickCollation(...ts)); return (a) => { const s = c[0](a[0]); const m = mysqlRegex(c[1](a[1]), ci).exec(s); return m ? chars(s.slice(0, m.index)).length + 1 : 0; }; } });
def('INET_ATON', { n: [1, 1], ret: () => INT, make: (ts) => { const c = conv.s(ts[0]); return (a) => { const p = c(a[0]).split('.'); if (p.length > 4 || p.some((x) => !/^\d+$/.test(x) || +x > 255)) return null; while (p.length < 4) p.splice(p.length - 1, 0, '0'); return p.reduce((acc, x) => acc * 256 + +x, 0); }; } });
def('INET_NTOA', { n: [1, 1], ret: () => STR([]), make: (ts) => { const c = conv.i(ts[0]); return (a) => { const n = c(a[0]); if (n < 0 || n > 4294967295) return null; return [n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255].join('.'); }; } });
def('JSON_VALID', { n: [1, 1], keepNull: true, ret: () => INT, make: (ts) => { const c = conv.s(ts[0]); return (a) => { if (a[0] === null) return null; try { JSON.parse(c(a[0])); return 1; } catch { return 0; } }; } });
def('LOAD_FILE', { n: [1, 1], ret: () => STR([]), make: () => () => null });

// ===== liczby
function numRetSame(ts) {
  const k = numK(ts[0]);
  if (k === 'int') return { k: 'int', unsigned: ts[0].unsigned };
  if (k === 'dec') return { k: 'dec', scale: ts[0].scale || 0 };
  if (k === 'null') return { k: 'null' };
  return { k: 'dbl', fixed: ts[0].fixed ?? null };
}
def('ABS', {
  n: [1, 1], ret: numRetSame,
  make: (ts) => { const k = numK(ts[0]); if (k === 'int') return (a) => Math.abs(a[0]); if (k === 'dec') { const c = conv.m(ts[0]); return (a) => c(a[0]).abs(); } const c = conv.d(ts[0]); return (a) => Math.abs(c(a[0])); },
});
def('SIGN', { n: [1, 1], ret: () => INT, make: (ts) => { const k = numK(ts[0]); if (k === 'dec') { const c = conv.m(ts[0]); return (a) => c(a[0]).sign(); } const c = conv.d(ts[0]); return (a) => Math.sign(c(a[0])); } });
function ceilFloor(isCeil) {
  return {
    n: [1, 1],
    ret: (ts) => { const k = numK(ts[0]); return k === 'int' || k === 'dec' ? INT : DBL; },
    make: (ts) => {
      const k = numK(ts[0]);
      if (k === 'int') return (a) => a[0];
      if (k === 'dec') { const c = conv.m(ts[0]); return (a) => Number((isCeil ? c(a[0]).ceil() : c(a[0]).floor()).i); }
      const c = conv.d(ts[0]); return (a) => (isCeil ? Math.ceil(c(a[0])) : Math.floor(c(a[0]))) + 0;
    },
  };
}
def('CEIL CEILING', ceilFloor(true));
def('FLOOR', ceilFloor(false));
function roundLike(isTrunc) {
  return {
    n: [1, 2],
    ret: (ts, nodes) => {
      const k = numK(ts[0]);
      const d = nodes[1] ? constIntValue(nodes[1]) : 0;
      if (k === 'int') return INT;
      if (k === 'dec') {
        const s = ts[0].scale || 0;
        if (d === null) return { k: 'dec', scale: s };
        return { k: 'dec', scale: Math.max(0, Math.min(d, s)) };
      }
      if (k === 'null') return { k: 'null' };
      return { k: 'dbl', fixed: d !== null && d >= 0 && (ts[0].fixed !== null && ts[0].fixed !== undefined) ? Math.min(d, ts[0].fixed) : null };
    },
    make: (ts, nodes) => {
      const k = numK(ts[0]);
      const dc = ts[1] ? conv.i(ts[1]) : () => 0;
      if (k === 'int') {
        return (a) => {
          const d = ts[1] ? dc(a[1]) : 0;
          if (d >= 0) return a[0];
          const p = 10 ** -d;
          if (isTrunc) return Math.trunc(a[0] / p) * p;
          const r = Math.abs(a[0]) / p;
          const q = Math.floor(r + 0.5);
          return Math.sign(a[0]) * q * p;
        };
      }
      if (k === 'dec') {
        const c = conv.m(ts[0]);
        const s = ts[0].scale || 0;
        const constD = nodes[1] ? constIntValue(nodes[1]) : 0;
        return (a) => {
          const x = c(a[0]);
          const d = ts[1] ? dc(a[1]) : 0;
          const r = isTrunc ? x.truncate(d) : x.round(d);
          if (constD === null) return r.rescale(s);
          return r.rescale(Math.max(0, Math.min(d, s)));
        };
      }
      const c = conv.d(ts[0]);
      return (a) => {
        const x = c(a[0]);
        const d = ts[1] ? dc(a[1]) : 0;
        const p = Number('1e' + Math.abs(d));
        if (isTrunc) {
          if (d >= 0) { const r = Math.trunc(x * p) / p; return Number.isFinite(r) ? r : x; }
          return Math.trunc(x / p) * p;
        }
        if (d >= 0) {
          const y = x * p;
          if (!Number.isFinite(y)) return x;
          return rint(y) / p;
        }
        return rint(x / p) * p;
      };
    },
  };
}
def('ROUND', roundLike(false));
def('TRUNCATE', { ...roundLike(true), n: [2, 2] });
function dblFn(fn, n = [1, 1]) {
  return { n, ret: () => DBL, make: (ts) => { const c = ts.map(conv.d); return (a) => { const r = fn(...a.map((v, i) => c[i](v))); return Number.isFinite(r) ? r : null; }; } };
}
def('SQRT', dblFn((x) => (x < 0 ? NaN : Math.sqrt(x))));
def('EXP', dblFn(Math.exp));
def('LN', dblFn((x) => (x <= 0 ? NaN : Math.log(x))));
def('LOG', { n: [1, 2], ret: () => DBL, make: (ts) => { const c = ts.map(conv.d); return (a) => { if (a.length === 1) { const x = c[0](a[0]); return x <= 0 ? null : Math.log(x); } const b = c[0](a[0]), x = c[1](a[1]); if (b <= 0 || b === 1 || x <= 0) return null; return Math.log(x) / Math.log(b); }; } });
def('LOG2', dblFn((x) => (x <= 0 ? NaN : Math.log2(x))));
def('LOG10', dblFn((x) => (x <= 0 ? NaN : Math.log10(x))));
def('POW POWER', dblFn((x, y) => Math.pow(x, y), [2, 2]));
def('SIN', dblFn(Math.sin)); def('COS', dblFn(Math.cos)); def('TAN', dblFn(Math.tan));
def('ASIN', dblFn((x) => (x < -1 || x > 1 ? NaN : Math.asin(x)))); def('ACOS', dblFn((x) => (x < -1 || x > 1 ? NaN : Math.acos(x))));
def('ATAN', { n: [1, 2], ret: () => DBL, make: (ts) => { const c = ts.map(conv.d); return (a) => (a.length === 2 ? Math.atan2(c[0](a[0]), c[1](a[1])) : Math.atan(c[0](a[0]))); } });
def('ATAN2', dblFn(Math.atan2, [2, 2]));
def('COT', dblFn((x) => 1 / Math.tan(x)));
def('DEGREES', dblFn((x) => (x * 180) / Math.PI));
def('RADIANS', dblFn((x) => (x * Math.PI) / 180));
def('PI', { n: [0, 0], ret: () => ({ k: 'dbl', fixed: 6 }), make: () => () => Math.PI });
def('RAND', {
  n: [0, 1], keepNull: true, ret: () => DBL,
  make: (ts) => {
    if (!ts.length) return () => Math.random();
    const c = conv.i(ts[0]);
    let state = null, lastSeed;
    return (a) => {
      const seed = a[0] === null ? 0 : c(a[0]);
      if (state === null || seed !== lastSeed) { state = mysqlRandInit(seed); lastSeed = seed; }
      return mysqlRand(state);
    };
  },
});
def('MOD', { n: [2, 2], ret: null, make: null, alias: 'MOD' }); // obsługiwane w kompilatorze jako operator %
def('GREATEST LEAST', {
  n: [2, -1], keepNull: false,
  ret: (ts) => { const t = aggregateType(ts); return t.k === 'str' ? { ...t } : t; },
  make: (ts, nodes, cx, name) => {
    const rt = aggregateType(ts);
    const greatest = name === 'GREATEST';
    // tryb porównania: jak w MySQL – napisy gdy wszystkie napisy, liczby gdy któryś liczbą
    const allStr = ts.every((t) => t.k === 'str' || t.k === 'null');
    const cmpT = allStr ? rt : ts.some((t) => t.k === 'date' || t.k === 'datetime') && ts.every((t) => t.k !== 'int' && t.k !== 'dec' && t.k !== 'dbl') ? { k: 'datetime' } : rt.k === 'str' ? { k: 'dbl' } : rt;
    const cmp = makeComparator(cmpT, cmpT, allStr ? pickCollation(...ts) : null);
    return (a) => {
      let best = null, bestV = null;
      for (let i = 0; i < a.length; i++) {
        const v = convertTo(a[i], ts[i], cmpT);
        if (best === null) { best = v; bestV = convertTo(a[i], ts[i], rt); continue; }
        const r = cmp(v, best);
        if ((greatest && r > 0) || (!greatest && r < 0)) { best = v; bestV = convertTo(a[i], ts[i], rt); }
      }
      return bestV;
    };
  },
});
def('BIT_COUNT', { n: [1, 1], ret: () => INT, make: (ts) => { const c = conv.i(ts[0]); return (a) => { let n = BigInt(c(a[0])); if (n < 0n) n += 1n << 64n; let k = 0; while (n) { k += Number(n & 1n); n >>= 1n; } return k; }; } });

// ===== kontrola przepływu (leniwe)
def('IF', {
  n: [3, 3], lazy: true,
  ret: (ts) => aggregateType([ts[1], ts[2]]),
  make: (cs, ts, rt, h) => { const c = cs[0], a = cs[1], b = cs[2]; return (env) => { const v = c.f(env); return h.truth(v, c.t) ? convertTo(a.f(env), a.t, rt) : convertTo(b.f(env), b.t, rt); }; },
});
def('IFNULL NVL', {
  n: [2, 2], lazy: true,
  ret: (ts) => aggregateType(ts),
  make: (cs, ts, rt) => (env) => { const v = cs[0].f(env); if (v !== null) return convertTo(v, cs[0].t, rt); return convertTo(cs[1].f(env), cs[1].t, rt); },
});
def('COALESCE', {
  n: [1, -1], lazy: true,
  ret: (ts) => aggregateType(ts),
  make: (cs, ts, rt) => (env) => { for (const c of cs) { const v = c.f(env); if (v !== null) return convertTo(v, c.t, rt); } return null; },
});
def('NULLIF', {
  n: [2, 2], lazy: true,
  ret: (ts) => ({ ...ts[0], col: undefined }),
  make: (cs) => { const cmp = makeComparator(cs[0].t, cs[1].t); return (env) => { const a = cs[0].f(env); if (a === null) return null; const b = cs[1].f(env); return cmp(a, b) === 0 ? null : a; }; },
});
def('ISNULL', { n: [1, 1], keepNull: true, ret: () => INT, make: () => (a) => (a[0] === null ? 1 : 0) });
def('INTERVAL', {
  n: [2, -1], keepNull: true, ret: () => INT,
  make: (ts) => { const c = ts.map(conv.d); return (a) => { if (a[0] === null) return -1; const x = c[0](a[0]); let i = 1; for (; i < a.length; i++) { if (a[i] === null) continue; if (x < c[i](a[i])) break; } return i - 1; }; },
});

// ===== informacje
def('DATABASE SCHEMA', { n: [0, 0], keepNull: true, ret: () => ({ k: 'str', coll: 'utf8_general_ci', coer: 3 }), make: (ts, nodes, cx) => () => cx.session.currentDb || null });
def('USER SESSION_USER SYSTEM_USER', { n: [0, 0], ret: () => ({ k: 'str', coll: 'utf8_general_ci', coer: 3 }), make: (ts, nodes, cx) => () => `${cx.session.user}@${cx.session.clientHost || cx.session.host}` });
def('CURRENT_USER', { n: [0, 0], ret: () => ({ k: 'str', coll: 'utf8_general_ci', coer: 3 }), make: (ts, nodes, cx) => () => `${cx.session.user}@${cx.session.host}` });
def('CURRENT_ROLE', { n: [0, 0], keepNull: true, ret: () => STR([]), make: () => () => null });
def('VERSION', { n: [0, 0], ret: () => ({ k: 'str', coll: 'utf8_general_ci', coer: 3 }), make: () => () => '10.4.32-MariaDB' });
def('CONNECTION_ID', { n: [0, 0], ret: () => INT, make: (ts, nodes, cx) => () => cx.session.id });
def('LAST_INSERT_ID', {
  n: [0, 1], keepNull: true, ret: () => ({ k: 'int', unsigned: true }),
  make: (ts, nodes, cx) => { if (!ts.length) return () => cx.session.lastInsertId; const c = conv.i(ts[0]); return (a) => { const v = a[0] === null ? 0 : c(a[0]); cx.session.lastInsertId = v; return v; }; },
});
def('ROW_COUNT', { n: [0, 0], ret: () => INT, make: (ts, nodes, cx) => () => cx.session.rowCount });
def('FOUND_ROWS', { n: [0, 0], ret: () => INT, make: (ts, nodes, cx) => () => cx.session.foundRows });
def('SLEEP', { n: [1, 1], ret: () => INT, make: () => () => 0 });
def('BENCHMARK', { n: [2, 2], ret: () => INT, make: () => () => 0 });
def('GET_LOCK', { n: [2, 2], ret: () => INT, make: () => () => 1 });
def('RELEASE_LOCK', { n: [1, 1], ret: () => INT, make: () => () => 1 });

// ===== daty i czas
function nowT(nodes) { const f = nodes[0] ? constIntValue(nodes[0]) || 0 : 0; return { k: 'datetime', fsp: f }; }
def('NOW CURRENT_TIMESTAMP LOCALTIME LOCALTIMESTAMP SYSDATE', { n: [0, 1], ret: (ts, nodes) => nowT(nodes), make: (ts, nodes) => { const f = nodes[0] ? constIntValue(nodes[0]) || 0 : 0; return () => currentDateTimeStr(f); } });
def('CURDATE CURRENT_DATE', { n: [0, 0], ret: () => DATE, make: () => () => fmtD(tzNow()) });
def('CURTIME CURRENT_TIME', { n: [0, 1], ret: (ts, nodes) => ({ k: 'time', fsp: nodes[0] ? constIntValue(nodes[0]) || 0 : 0 }), make: (ts, nodes) => { const f = nodes[0] ? constIntValue(nodes[0]) || 0 : 0; return () => DT.fmtTime({ neg: false, ...tzNow() }, f); } });
function utcParts() { const d = nowDate(); return { y: d.getUTCFullYear(), m: d.getUTCMonth() + 1, d: d.getUTCDate(), h: d.getUTCHours(), mi: d.getUTCMinutes(), s: d.getUTCSeconds(), us: 0 }; }
def('UTC_TIMESTAMP', { n: [0, 1], ret: () => ({ k: 'datetime', fsp: 0 }), make: () => () => DT.fmtDateTime(utcParts(), 0) });
def('UTC_DATE', { n: [0, 0], ret: () => DATE, make: () => () => fmtD(utcParts()) });
def('UTC_TIME', { n: [0, 1], ret: () => ({ k: 'time', fsp: 0 }), make: () => () => DT.fmtTime({ neg: false, ...utcParts() }, 0) });
def('DATE', { n: [1, 1], ret: () => DATE, make: (ts) => { const c = conv.dt(ts[0]); return (a) => { const p = c(a[0]); return p ? fmtD(p) : null; }; } });
def('TIME', { n: [1, 1], ret: (ts) => ({ k: 'time', fsp: ts[0].fsp || 0 }), make: (ts) => { const c = conv.tm(ts[0]); return (a) => { const p = c(a[0]); return p ? DT.fmtTime(p, ts[0].fsp || (p.us ? 6 : 0)) : null; }; } });
def('TIMESTAMP', {
  n: [1, 2], ret: () => ({ k: 'datetime', fsp: 0 }),
  make: (ts) => { const c = conv.dt(ts[0]); const t2 = ts[1] ? conv.tm(ts[1]) : null; return (a) => { const p = c(a[0]); if (!p) return null; if (!t2) return DT.fmtDateTime(p, p.us ? 6 : 0); const tt = t2(a[1]); if (!tt) return null; const sec = DT.timeToSeconds(tt); const r = DT.addInterval(p, 'SECOND', { sign: sec < 0 ? -1 : 1, parts: [Math.floor(Math.abs(sec)), 0] }); return r ? DT.fmtDateTime(r, 0) : null; }; },
});
function datePart(fn, needComplete = false) {
  return { n: [1, 1], ret: () => INT, make: (ts) => { const c = conv.dt(ts[0]); return (a) => { const p = c(a[0]); if (!p) return null; if (needComplete && !complete(p)) return null; return fn(p); }; } };
}
function timePart(fn) {
  return { n: [1, 1], ret: () => INT, make: (ts) => { const k = ts[0].k; const c = k === 'date' || k === 'datetime' ? conv.dt(ts[0]) : conv.tm(ts[0]); return (a) => { const p = c(a[0]); if (!p) return null; return fn(p); }; } };
}
def('YEAR', datePart((p) => p.y));
def('MONTH', datePart((p) => p.m));
def('DAY DAYOFMONTH', datePart((p) => p.d));
def('QUARTER', datePart((p) => Math.floor((p.m + 2) / 3)));
def('HOUR', timePart((p) => p.h));
def('MINUTE', timePart((p) => p.mi));
def('SECOND', timePart((p) => p.s));
def('MICROSECOND', timePart((p) => p.us || 0));
def('DAYOFWEEK', datePart((p) => ((DT.weekday(p.y, p.m, p.d) + 1) % 7) + 1, true));
def('WEEKDAY', datePart((p) => DT.weekday(p.y, p.m, p.d), true));
def('DAYOFYEAR', datePart((p) => DT.dayOfYear(p.y, p.m, p.d), true));
def('WEEK', { n: [1, 2], ret: () => INT, make: (ts) => { const c = conv.dt(ts[0]); const md = ts[1] ? conv.i(ts[1]) : () => 0; return (a) => { const p = c(a[0]); if (!p || !complete(p)) return null; return DT.calcWeek(p.y, p.m, p.d, ts[1] ? md(a[1]) : 0).week; }; } });
def('WEEKOFYEAR', datePart((p) => DT.calcWeek(p.y, p.m, p.d, 3).week, true));
def('YEARWEEK', { n: [1, 2], ret: () => INT, make: (ts) => { const c = conv.dt(ts[0]); const md = ts[1] ? conv.i(ts[1]) : () => 0; return (a) => { const p = c(a[0]); if (!p || !complete(p)) return null; const r = DT.calcWeek(p.y, p.m, p.d, (ts[1] ? md(a[1]) : 0) | 2, true); return r.year * 100 + r.week; }; } });
def('DAYNAME', { n: [1, 1], ret: () => STR([]), make: (ts) => { const c = conv.dt(ts[0]); return (a) => { const p = c(a[0]); if (!p || !complete(p)) return null; return DT.DAY_NAMES[DT.weekday(p.y, p.m, p.d)]; }; } });
def('MONTHNAME', { n: [1, 1], ret: () => STR([]), make: (ts) => { const c = conv.dt(ts[0]); return (a) => { const p = c(a[0]); if (!p || p.m < 1) return null; return DT.MONTH_NAMES[p.m - 1]; }; } });
def('LAST_DAY', { n: [1, 1], ret: () => DATE, make: (ts) => { const c = conv.dt(ts[0]); return (a) => { const p = c(a[0]); if (!p || p.m < 1) return null; return fmtD({ y: p.y, m: p.m, d: DT.daysInMonth(p.y, p.m) }); }; } });
def('DATEDIFF', { n: [2, 2], ret: () => INT, make: (ts) => { const c = ts.map((t) => conv.dt(t)); return (a) => { const x = c[0](a[0]), y = c[1](a[1]); if (!x || !y || !complete(x) || !complete(y)) return null; return DT.toDays(x.y, x.m, x.d) - DT.toDays(y.y, y.m, y.d); }; } });
def('TIMEDIFF', {
  n: [2, 2], ret: () => ({ k: 'time', fsp: 0 }),
  make: (ts) => {
    const isDT = (t) => t.k === 'date' || t.k === 'datetime';
    return (a) => {
      const sa = String(toStr(a[0], ts[0])), sb = String(toStr(a[1], ts[1]));
      const dtA = isDT(ts[0]) || (/^\d{2,4}-/.test(sa) && DT.parseDateTimeStr(sa));
      const dtB = isDT(ts[1]) || (/^\d{2,4}-/.test(sb) && DT.parseDateTimeStr(sb));
      if (!!dtA !== !!dtB) return null;
      let x, y;
      if (dtA) {
        const p = toDateTimeParts(a[0], ts[0].k), q = toDateTimeParts(a[1], ts[1].k);
        if (!p || !q) return null;
        x = (DT.toDays(p.y, p.m, p.d) * 86400 + p.h * 3600 + p.mi * 60 + p.s) + p.us / 1e6;
        y = (DT.toDays(q.y, q.m, q.d) * 86400 + q.h * 3600 + q.mi * 60 + q.s) + q.us / 1e6;
      } else {
        const p = toTimeParts(a[0], ts[0].k), q = toTimeParts(a[1], ts[1].k);
        if (!p || !q) return null;
        x = DT.timeToSeconds(p); y = DT.timeToSeconds(q);
      }
      const d = x - y;
      return DT.fmtTime(DT.secondsToTime(d), Number.isInteger(d) ? 0 : 6);
    };
  },
});
def('TIMESTAMPDIFF', {
  n: [2, 2], ret: () => INT,
  make: (ts, nodes, cx, name, node) => { const unit = node.unit; const c = ts.map((t) => conv.dt(t)); return (a) => { const x = c[0](a[0]), y = c[1](a[1]); if (!x || !y) return null; return timestampDiff(unit, x, y); }; },
});
def('TIMESTAMPADD', {
  n: [2, 2], ret: (ts, nodes, cx, node) => dateAddType(ts[1], node.unit),
  make: (ts, nodes, cx, name, node) => { const f = dateAddImpl(ts[1], node.unit, false); return (a) => f(a[1], a[0], ts[0]); },
});
def('EXTRACT', {
  n: [1, 1], ret: () => INT,
  make: (ts, nodes, cx, name, node) => {
    const unit = node.unit;
    const timeUnits = ['HOUR', 'MINUTE', 'SECOND', 'MICROSECOND', 'HOUR_MINUTE', 'HOUR_SECOND', 'MINUTE_SECOND', 'HOUR_MICROSECOND', 'MINUTE_MICROSECOND', 'SECOND_MICROSECOND'];
    if (ts[0].k === 'time' && timeUnits.includes(unit)) { const c = conv.tm(ts[0]); return (a) => { const p = c(a[0]); if (!p) return null; const r = extractUnit(unit, { y: 0, m: 0, d: 0, ...p }, true); return p.neg ? -r : r; }; }
    const c = conv.dt(ts[0]); return (a) => { const p = c(a[0]); if (!p) return null; return extractUnit(unit, p); };
  },
});
def('DATE_FORMAT', {
  n: [2, 3], ret: () => STR([]),
  make: (ts) => { const c = conv.dt(ts[0]); const f = conv.s(ts[1]); return (a) => { const p = c(a[0]); if (!p) return null; const fm = f(a[1]); if (/%[WaDwUuVvXxj]/.test(fm) && !complete(p) && /%[Wawj]/.test(fm)) return null; return DT.dateFormat(p, fm); }; },
});
def('TIME_FORMAT', {
  n: [2, 2], ret: () => STR([]),
  make: (ts) => { const c = conv.tm(ts[0]); const f = conv.s(ts[1]); return (a) => { const p = c(a[0]); if (!p) return null; const fm = f(a[1]); if (/%[YymcdeDjMbWawUuVvXx]/.test(fm) && /%[YymcdeDjMbWa]/.test(fm.replace(/%[HkhIlisSfprT%]/g, ''))) return null; return (p.neg ? '-' : '') + DT.dateFormat({ y: 0, m: 0, d: 0, ...p }, fm, true); }; },
});
def('STR_TO_DATE', {
  n: [2, 2],
  ret: (ts, nodes) => {
    const f = nodes[1] && nodes[1].type === 'str' ? nodes[1].value : null;
    if (f === null) return { k: 'datetime', fsp: 6 };
    const hasDate = /%[YymcdeDjMbaWUuVvXx]/.test(f), hasTime = /%[HkhIlisSfprT]/.test(f);
    if (hasDate && !hasTime) return DATE;
    if (!hasDate && hasTime) return { k: 'time', fsp: /%f/.test(f) ? 6 : 0 };
    return { k: 'datetime', fsp: /%f/.test(f) ? 6 : 0 };
  },
  make: (ts, nodes) => {
    const s = conv.s(ts[0]), f = conv.s(ts[1]);
    const ff = nodes[1] && nodes[1].type === 'str' ? nodes[1].value : null;
    return (a) => {
      const str = s(a[0]), fmt = f(a[1]);
      const r = DT.strToDate(str, fmt);
      if (!r) { warn(1411, `Incorrect datetime value: '${str}' for function str_to_date`); return null; }
      const hasDate = /%[YymcdeDjMbaWUuVvXx]/.test(ff || fmt), hasTime = /%[HkhIlisSfprT]/.test(ff || fmt);
      if (r.h > 23 || r.mi > 59 || r.s > 59) return null;
      if (hasDate && !hasTime) return fmtD(r);
      if (!hasDate && hasTime) return DT.fmtTime({ neg: false, ...r }, /%f/.test(fmt) ? 6 : 0);
      return DT.fmtDateTime(r, /%f/.test(fmt) ? 6 : 0);
    };
  },
});
def('FROM_DAYS', { n: [1, 1], ret: () => DATE, make: (ts) => { const c = conv.i(ts[0]); return (a) => fmtD(DT.fromDays(c(a[0]))); } });
def('TO_DAYS', datePart((p) => DT.toDays(p.y, p.m, p.d), true));
def('TO_SECONDS', datePart((p) => DT.toDays(p.y, p.m, p.d) * 86400 + p.h * 3600 + p.mi * 60 + p.s, true));
def('UNIX_TIMESTAMP', {
  n: [0, 1], ret: () => ({ k: 'int', unsigned: true }),
  make: (ts) => {
    if (!ts.length) return () => Math.floor(nowDate().getTime() / 1000);
    const c = conv.dt(ts[0]);
    return (a) => { const p = c(a[0]); if (!p || !complete(p)) return null; const d = new Date(p.y, p.m - 1, p.d, p.h, p.mi, p.s); const r = Math.floor(d.getTime() / 1000); return r < 0 ? 0 : r; };
  },
});
def('FROM_UNIXTIME', {
  n: [1, 2], ret: (ts) => (ts.length === 2 ? STR([]) : { k: 'datetime', fsp: 0 }),
  make: (ts) => { const c = conv.d(ts[0]); const f = ts[1] ? conv.s(ts[1]) : null; return (a) => { const n = c(a[0]); if (n < 0) return null; const d = new Date(Math.floor(n) * 1000); const p = { y: d.getFullYear(), m: d.getMonth() + 1, d: d.getDate(), h: d.getHours(), mi: d.getMinutes(), s: d.getSeconds(), us: 0 }; return f ? DT.dateFormat(p, f(a[1])) : DT.fmtDateTime(p, 0); }; },
});
def('MAKEDATE', { n: [2, 2], ret: () => DATE, make: (ts) => { const y = conv.i(ts[0]), d = conv.i(ts[1]); return (a) => { let yy = y(a[0]); const dd = d(a[1]); if (dd <= 0) return null; if (yy < 100) yy = yy < 70 ? 2000 + yy : 1900 + yy; const n = DT.toDays(yy, 1, 1) + dd - 1; const r = DT.fromDays(n); return r.y > 9999 ? null : fmtD(r); }; } });
def('MAKETIME', { n: [3, 3], ret: () => ({ k: 'time', fsp: 0 }), make: (ts) => { const c = ts.map(conv.d); return (a) => { const h = c[0](a[0]), m = c[1](a[1]), s = c[2](a[2]); if (m < 0 || m > 59 || s < 0 || s >= 60) return null; const neg = h < 0; return DT.fmtTime(DT.secondsToTime((neg ? -1 : 1) * (Math.abs(Math.trunc(h)) * 3600 + m * 60 + s)), 0); }; } });
def('SEC_TO_TIME', { n: [1, 1], ret: () => ({ k: 'time', fsp: 0 }), make: (ts) => { const c = conv.d(ts[0]); return (a) => { const s = c(a[0]); return DT.fmtTime(DT.secondsToTime(s), Number.isInteger(s) ? 0 : 6); }; } });
def('TIME_TO_SEC', { n: [1, 1], ret: () => INT, make: (ts) => { const c = conv.tm(ts[0]); return (a) => { const p = c(a[0]); return p ? Math.trunc(DT.timeToSeconds(p)) : null; }; } });
def('PERIOD_ADD', { n: [2, 2], ret: () => INT, make: (ts) => { const p = conv.i(ts[0]), n = conv.i(ts[1]); return (a) => { let per = p(a[0]); if (per === 0) return 0; let y = Math.floor(per / 100), m = per % 100; if (y < 100) y += y < 70 ? 2000 : 1900; const tot = y * 12 + m - 1 + n(a[1]); return Math.floor(tot / 12) * 100 + (tot % 12) + 1; }; } });
def('PERIOD_DIFF', { n: [2, 2], ret: () => INT, make: (ts) => { const p = ts.map(conv.i); const tm = (per) => { let y = Math.floor(per / 100); const m = per % 100; if (y < 100) y += y < 70 ? 2000 : 1900; return y * 12 + m - 1; }; return (a) => tm(p[0](a[0])) - tm(p[1](a[1])); } });
def('ADDTIME SUBTIME', {
  n: [2, 2], ret: (ts) => (ts[0].k === 'date' || ts[0].k === 'datetime' ? { k: 'datetime', fsp: 0 } : ts[0].k === 'time' ? { k: 'time', fsp: 0 } : STR([])),
  make: (ts, nodes, cx, name) => {
    const sign = name === 'SUBTIME' ? -1 : 1;
    return (a) => {
      const tt = toTimeParts(a[1], ts[1].k); if (!tt) return null;
      const delta = sign * DT.timeToSeconds(tt);
      const s = String(toStr(a[0], ts[0]));
      const isDT = ts[0].k === 'date' || ts[0].k === 'datetime' || (ts[0].k === 'str' && /^\d{2,4}-\d{1,2}-\d{1,2}/.test(s.trim()));
      if (isDT) {
        const p = toDateTimeParts(a[0], ts[0].k); if (!p) return null;
        const r = DT.addInterval(p, 'SECOND', { sign: delta < 0 ? -1 : 1, parts: [Math.floor(Math.abs(delta)), Math.round((Math.abs(delta) % 1) * 1e6)] });
        return r ? DT.fmtDateTime(r, r.us ? 6 : 0) : null;
      }
      const p = toTimeParts(a[0], ts[0].k); if (!p) return null;
      const x = DT.timeToSeconds(p) + delta;
      return DT.fmtTime(DT.secondsToTime(x), Number.isInteger(x) ? 0 : 6);
    };
  },
});
def('CONVERT_TZ', {
  n: [3, 3], ret: () => ({ k: 'datetime', fsp: 0 }),
  make: (ts) => {
    const c = conv.dt(ts[0]); const f = conv.s(ts[1]), t = conv.s(ts[2]);
    const off = (z) => { const m = /^([+-])(\d{1,2}):(\d{2})$/.exec(z.trim()); if (!m) return null; return (m[1] === '-' ? -1 : 1) * (+m[2] * 60 + +m[3]); };
    return (a) => { const p = c(a[0]); if (!p) return null; const o1 = off(f(a[1])), o2 = off(t(a[2])); if (o1 === null || o2 === null) return null; const d = o2 - o1; const r = DT.addInterval(p, 'MINUTE', { sign: d < 0 ? -1 : 1, parts: [Math.abs(d)] }); return r ? DT.fmtDateTime(r, 0) : null; };
  },
});
def('GET_FORMAT', {
  n: [2, 2], ret: () => STR([]),
  make: (ts) => { const c = ts.map(conv.s); const T = { DATE: { USA: '%m.%d.%Y', JIS: '%Y-%m-%d', ISO: '%Y-%m-%d', EUR: '%d.%m.%Y', INTERNAL: '%Y%m%d' }, DATETIME: { USA: '%Y-%m-%d %H.%i.%s', JIS: '%Y-%m-%d %H:%i:%s', ISO: '%Y-%m-%d %H:%i:%s', EUR: '%Y-%m-%d %H.%i.%s', INTERNAL: '%Y%m%d%H%i%s' }, TIME: { USA: '%h:%i:%s %p', JIS: '%H:%i:%s', ISO: '%H:%i:%s', EUR: '%H.%i.%s', INTERNAL: '%H%i%s' } }; return (a) => { const g = T[c[0](a[0]).toUpperCase()]; return g ? g[c[1](a[1]).toUpperCase()] || null : null; }; },
});

export const FUNCS = F;

// ---------------------------------------------------------------- PASSWORD() i RAND() jak w MySQL
export function mysqlPassword(p) {
  if (p === '' || p === null) return '';
  const first = sha1Bytes(utf8Bytes(p));
  return '*' + sha1Hex(first).toUpperCase();
}
import { sha1Bytes } from './hash.js';

function mysqlRandInit(seed) {
  const max = 0x3fffffff;
  const s1 = ((seed * 0x10001 + 55555555) >>> 0) % max;
  const s2 = ((seed * 0x10000001) >>> 0) % max;
  return { s1, s2, max };
}
function mysqlRand(st) {
  st.s1 = (st.s1 * 3 + st.s2) % st.max;
  st.s2 = (st.s1 + st.s2 + 33) % st.max;
  return st.s1 / st.max;
}
let uuidSeq = Math.floor(Math.random() * 0x3fff);
function uuidV1() {
  const t = BigInt(Date.now()) * 10000n + 0x01b21dd213814000n;
  const tl = (t & 0xffffffffn).toString(16).padStart(8, '0');
  const tm = ((t >> 32n) & 0xffffn).toString(16).padStart(4, '0');
  const th = (((t >> 48n) & 0x0fffn) | 0x1000n).toString(16).padStart(4, '0');
  uuidSeq = (uuidSeq + 1) & 0x3fff;
  const cs = (uuidSeq | 0x8000).toString(16).padStart(4, '0');
  const node = Array.from({ length: 6 }, () => Math.floor(Math.random() * 256).toString(16).padStart(2, '0')).join('');
  return `${tl}-${tm}-${th}-${cs}-${node}`;
}
void parseCanonicalDateTime; void formatDouble; void isConstNode;
