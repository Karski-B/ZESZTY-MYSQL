// Metody porównywania napisów (collations) – emulacja utf8mb4_general_ci, *_polish_ci, *_unicode_ci, *_bin.

export const CHARSET_DEFAULT_COLLATION = {
  utf8mb4: 'utf8mb4_general_ci',
  utf8: 'utf8_general_ci',
  utf8mb3: 'utf8_general_ci',
  latin1: 'latin1_swedish_ci',
  latin2: 'latin2_general_ci',
  cp1250: 'cp1250_general_ci',
  ascii: 'ascii_general_ci',
  binary: 'binary',
  ucs2: 'ucs2_general_ci',
  utf16: 'utf16_general_ci',
};

export const CHARSET_DESCRIPTIONS = {
  utf8mb4: 'UTF-8 Unicode',
  utf8: 'UTF-8 Unicode',
  latin1: 'cp1252 West European',
  latin2: 'ISO 8859-2 Central European',
  cp1250: 'Windows Central European',
  ascii: 'US ASCII',
  binary: 'Binary pseudo charset',
  ucs2: 'UCS-2 Unicode',
  utf16: 'UTF-16 Unicode',
};

export const COLLATIONS = [
  'utf8mb4_general_ci', 'utf8mb4_bin', 'utf8mb4_unicode_ci', 'utf8mb4_unicode_520_ci', 'utf8mb4_polish_ci', 'utf8mb4_general_nopad_ci', 'utf8mb4_nopad_bin',
  'utf8_general_ci', 'utf8_bin', 'utf8_unicode_ci', 'utf8_unicode_520_ci', 'utf8_polish_ci',
  'latin1_swedish_ci', 'latin1_general_ci', 'latin1_general_cs', 'latin1_bin',
  'latin2_general_ci', 'latin2_bin',
  'cp1250_general_ci', 'cp1250_polish_ci', 'cp1250_bin',
  'ascii_general_ci', 'ascii_bin',
  'ucs2_general_ci', 'ucs2_bin', 'utf16_general_ci', 'utf16_bin',
  'binary',
];

export function normalizeCharset(cs) {
  if (!cs) return null;
  cs = String(cs).toLowerCase();
  if (cs === 'utf8mb3') return 'utf8';
  return cs;
}

export function normalizeCollation(c) {
  if (!c) return null;
  c = String(c).toLowerCase();
  if (c.startsWith('utf8mb3_')) c = 'utf8_' + c.slice(8);
  return c;
}

export function charsetOfCollation(coll) {
  coll = normalizeCollation(coll);
  if (coll === 'binary') return 'binary';
  const i = coll.indexOf('_');
  return i > 0 ? coll.slice(0, i) : coll;
}

export function isKnownCollation(c) {
  c = normalizeCollation(c);
  return COLLATIONS.includes(c) || /^(utf8mb4|utf8|latin1|latin2|cp1250|ascii|ucs2|utf16)_[a-z0-9_]+_(ci|cs|bin)$|_bin$/.test(c);
}
export function isKnownCharset(cs) {
  return Object.prototype.hasOwnProperty.call(CHARSET_DEFAULT_COLLATION, normalizeCharset(cs));
}

// ---------------------------------------------------------------- general_ci
const COMBINING = /[\u0300-\u036f]/g;
const genCache = new Map();
function generalWeight(ch) {
  let w = genCache.get(ch);
  if (w !== undefined) return w;
  const cp = ch.codePointAt(0);
  if (cp > 0xffff) w = '\ufffd';
  else if (ch === 'ß') w = 'S';
  else {
    const d = ch.normalize('NFD');
    const b = d[0];
    const up = b.toUpperCase();
    w = up.length === 1 ? up : b;
  }
  genCache.set(ch, w);
  return w;
}

// ---------------------------------------------------------------- UCA (uproszczone, poziom pierwszy)
const PUNCT_ORDER = '\t\n\u000b\f\r _-,;:!?.\'"()[]{}@*/\\&#%`^+<=>|~$';
const PUNCT_RANK = new Map([...PUNCT_ORDER].map((c, i) => [c, i]));
const POLISH_TAIL = { 'ą': ['a', 1], 'ć': ['c', 1], 'ę': ['e', 1], 'ł': ['l', 1], 'ń': ['n', 1], 'ó': ['o', 1], 'ś': ['s', 1], 'ź': ['z', 1], 'ż': ['z', 2] };
const SPECIAL_BASE = { 'ł': 'l', 'đ': 'd', 'ħ': 'h', 'ŧ': 't', 'ø': 'o', 'ı': 'i', 'ŀ': 'l' };
const EXPANSIONS = { 'ß': 'ss', 'æ': 'ae', 'œ': 'oe', 'ĳ': 'ij', 'ﬁ': 'fi', 'ﬂ': 'fl' };

function letterWeight(base, off) {
  return 0x2000 + (base.charCodeAt(0) - 97) * 4 + off;
}

function ucaCharWeights(ch, polish) {
  let lower = ch.toLowerCase();
  if (lower.length !== 1) lower = ch;
  if (EXPANSIONS[lower]) return [...EXPANSIONS[lower]].map((c) => letterWeight(c, 0));
  if (polish && POLISH_TAIL[lower]) { const [b, o] = POLISH_TAIL[lower]; return [letterWeight(b, o)]; }
  if (!polish && lower === 'ł') return [letterWeight('l', 1)];
  if (SPECIAL_BASE[lower]) return [letterWeight(SPECIAL_BASE[lower], 0)];
  const base = lower.normalize('NFD').replace(COMBINING, '');
  const b = base[0] || lower;
  if (b >= 'a' && b <= 'z') return [letterWeight(b, 0)];
  if (b >= '0' && b <= '9') return [0x1000 + (b.charCodeAt(0) - 48)];
  const pr = PUNCT_RANK.get(b);
  if (pr !== undefined) return [0x100 + pr];
  const cp = b.codePointAt(0);
  if (cp < 0x80) return [0x200 + cp]; // pozostałe symbole ASCII
  if (/\p{L}/u.test(b)) return [0x3000 + cp];
  return [0x200 + cp];
}

function encW(w) { return String.fromCharCode(0x100 + (w >>> 12), 0x100 + (w & 0xfff)); }

const ucaCache = [new Map(), new Map()];
function ucaCharKey(ch, polish) {
  const c = ucaCache[polish ? 1 : 0];
  let k = c.get(ch);
  if (k === undefined) { k = ucaCharWeights(ch, polish).map(encW).join(''); c.set(ch, k); }
  return k;
}

// ---------------------------------------------------------------- obiekty collation
function stripTrailingSpaces(s) {
  let e = s.length;
  while (e > 0 && s.charCodeAt(e - 1) === 32) e--;
  return e === s.length ? s : s.slice(0, e);
}

function makeCollation(name) {
  const cs = charsetOfCollation(name);
  let kind;
  if (name === 'binary' || name.endsWith('_bin') || name.endsWith('_cs')) kind = 'bin';
  else if (name.includes('polish') || name.startsWith('latin2_') || name.startsWith('cp1250_polish')) kind = 'polish';
  else if (name.includes('unicode')) kind = 'unicode';
  else kind = 'general';
  const nopad = name.includes('nopad') || name === 'binary';
  let charKey;
  if (kind === 'bin') charKey = (ch) => ch;
  else if (kind === 'general') charKey = generalWeight;
  else { const pl = kind === 'polish'; charKey = (ch) => ucaCharKey(ch, pl); }

  const keyCache = new Map();
  const key = (s) => {
    if (s === null || s === undefined) return null;
    s = String(s);
    let k = keyCache.get(s);
    if (k !== undefined) return k;
    const t = nopad ? s : stripTrailingSpaces(s);
    if (kind === 'bin') k = t;
    else { let out = ''; for (const ch of t) out += charKey(ch); k = out; }
    if (keyCache.size > 5000) keyCache.clear();
    keyCache.set(s, k);
    return k;
  };
  const compare = (a, b) => {
    const ka = key(a), kb = key(b);
    if (kind === 'bin') {
      // porównanie po punktach kodowych
      return cmpCodePoints(ka, kb);
    }
    return ka < kb ? -1 : ka > kb ? 1 : 0;
  };
  const charKeys = (s) => { const arr = []; for (const ch of String(s)) arr.push(charKey(ch)); return arr; };
  return { name, charset: cs, kind, key, compare, charKeys, nopad };
}

function cmpCodePoints(a, b) {
  if (a === b) return 0;
  const n = Math.min(a.length, b.length);
  let i = 0;
  while (i < n) {
    const ca = a.codePointAt(i), cb = b.codePointAt(i);
    if (ca !== cb) return ca < cb ? -1 : 1;
    i += ca > 0xffff ? 2 : 1;
  }
  return a.length < b.length ? -1 : a.length > b.length ? 1 : 0;
}

const collCache = new Map();
export function getCollation(name) {
  name = normalizeCollation(name || 'utf8mb4_general_ci');
  let c = collCache.get(name);
  if (!c) { c = makeCollation(name); collCache.set(name, c); }
  return c;
}

// ---------------------------------------------------------------- LIKE
// Zwraca funkcję (str) => bool. Wzorzec: % – dowolny ciąg, _ – jeden znak, escape – domyślnie \.
export function compileLike(pattern, collName, escape = '\\') {
  const coll = getCollation(collName);
  const toks = [];
  const chars = [...String(pattern)];
  for (let i = 0; i < chars.length; i++) {
    const c = chars[i];
    if (escape && c === escape && i + 1 < chars.length) { toks.push({ t: 'c', k: coll.charKeys(chars[++i])[0] }); continue; }
    if (c === '%') { if (!toks.length || toks[toks.length - 1].t !== '%') toks.push({ t: '%' }); continue; }
    if (c === '_') { toks.push({ t: '_' }); continue; }
    toks.push({ t: 'c', k: coll.charKeys(c)[0] });
  }
  // szybkie ścieżki
  return (str) => {
    const s = coll.charKeys(String(str));
    return likeMatch(s, toks);
  };
}

function likeMatch(s, p) {
  let si = 0, pi = 0, starP = -1, starS = 0;
  while (si < s.length) {
    if (pi < p.length && (p[pi].t === '_' || (p[pi].t === 'c' && p[pi].k === s[si]))) { si++; pi++; continue; }
    if (pi < p.length && p[pi].t === '%') { starP = pi++; starS = si; continue; }
    if (starP >= 0) { pi = starP + 1; si = ++starS; continue; }
    return false;
  }
  while (pi < p.length && p[pi].t === '%') pi++;
  return pi === p.length;
}
