// Dokładna arytmetyka DECIMAL (jak w MySQL) na BigInt: wartość = i / 10^s.

const TEN = 10n;
const POW = [];
function p10(n) {
  if (n < 0) throw new Error('p10 < 0');
  if (POW[n] === undefined) POW[n] = TEN ** BigInt(n);
  return POW[n];
}

function absBig(x) { return x < 0n ? -x : x; }

// dzielenie z zaokrągleniem "half away from zero"
function divRound(a, b) {
  if (b === 0n) throw new Error('div0');
  const neg = (a < 0n) !== (b < 0n);
  const A = absBig(a), B = absBig(b);
  let q = A / B;
  const r = A % B;
  if (r * 2n >= B) q += 1n;
  return neg ? -q : q;
}

export const DIV_PRECISION_INCREMENT = 4;
export const MAX_SCALE = 38;

export class Dec {
  constructor(i, s) {
    this.i = i; // BigInt
    this.s = s; // liczba cyfr po przecinku
  }

  static isDec(v) { return v instanceof Dec; }

  static fromInt(n) {
    return new Dec(typeof n === 'bigint' ? n : BigInt(Math.trunc(n)), 0);
  }

  // "123.4500", "-0.5", ".5", "5.", "1e3", "1.5E-2"
  static parse(str) {
    let s = String(str).trim();
    const m = /^([+-]?)(\d*)(?:\.(\d*))?(?:[eE]([+-]?\d+))?$/.exec(s);
    if (!m || (m[2] === '' && (m[3] === undefined || m[3] === ''))) return null;
    const sign = m[1] === '-' ? -1n : 1n;
    let intPart = m[2] || '0';
    let frac = m[3] || '';
    let exp = m[4] ? parseInt(m[4], 10) : 0;
    if (exp > 0) {
      if (frac.length <= exp) { intPart += frac.padEnd(exp, '0'); frac = ''; }
      else { intPart += frac.slice(0, exp); frac = frac.slice(exp); }
    } else if (exp < 0) {
      const e = -exp;
      if (intPart.length <= e) { frac = intPart.padStart(e, '0') + frac; intPart = '0'; }
      else { frac = intPart.slice(intPart.length - e) + frac; intPart = intPart.slice(0, intPart.length - e); }
    }
    if (frac.length > MAX_SCALE) frac = frac.slice(0, MAX_SCALE);
    const i = BigInt((intPart + frac) || '0') * sign;
    return new Dec(i, frac.length);
  }

  // z liczby zmiennoprzecinkowej – najkrótsza reprezentacja (jak dtoa w MySQL)
  static fromNumber(x) {
    if (!Number.isFinite(x)) return null;
    if (Number.isInteger(x) && Math.abs(x) < 1e21) return new Dec(BigInt(x), 0);
    return Dec.parse(String(x));
  }

  toNumber() {
    return Number(this.toString());
  }

  toString() {
    const neg = this.i < 0n;
    let digits = absBig(this.i).toString();
    if (this.s > 0) {
      if (digits.length <= this.s) digits = digits.padStart(this.s + 1, '0');
      digits = digits.slice(0, digits.length - this.s) + '.' + digits.slice(digits.length - this.s);
    }
    return (neg && this.i !== 0n ? '-' : '') + digits;
  }

  isZero() { return this.i === 0n; }
  sign() { return this.i > 0n ? 1 : this.i < 0n ? -1 : 0; }

  // zmiana skali z zaokrągleniem half-up (jak przy zapisie do DECIMAL(M,D))
  rescale(s) {
    if (s === this.s) return this;
    if (s > this.s) return new Dec(this.i * p10(s - this.s), s);
    return new Dec(divRound(this.i, p10(this.s - s)), s);
  }

  truncScale(s) {
    if (s >= this.s) return this.rescale(s);
    return new Dec(this.i / p10(this.s - s), s);
  }

  static align(a, b) {
    const s = Math.max(a.s, b.s);
    return [a.rescale(s).i, b.rescale(s).i, s];
  }

  add(b) { const [x, y, s] = Dec.align(this, b); return new Dec(x + y, s); }
  sub(b) { const [x, y, s] = Dec.align(this, b); return new Dec(x - y, s); }
  mul(b) {
    let s = this.s + b.s;
    let i = this.i * b.i;
    if (s > MAX_SCALE) { i = divRound(i, p10(s - MAX_SCALE)); s = MAX_SCALE; }
    return new Dec(i, s);
  }
  // Dzielenie jak do_div_mod w MariaDB: wynik liczony wewnętrznie na całych słowach po 9 cyfr
  // i obcinany (nie zaokrąglany). Typ wyniku ma skalę this.s + div_precision_increment –
  // do niej wartość jest zaokrąglana dopiero przy wyświetlaniu, zapisie i porównaniu.
  div(b, inc = DIV_PRECISION_INCREMENT) {
    if (b.i === 0n) return null;
    const f1 = Math.ceil(this.s / 9) * 9, f2 = Math.ceil(b.s / 9) * 9;
    const incr = Math.max(0, inc - (f1 - this.s) - (f2 - b.s));
    const s = Math.min(Math.ceil((f1 + f2 + incr) / 9) * 9, 81);
    // this.i/10^this.s / (b.i/10^b.s) = this.i*10^b.s / (b.i*10^this.s); wynik * 10^s
    const num = this.i * p10(b.s + s);
    const den = b.i * p10(this.s);
    return new Dec(num / den, s);
  }
  // reszta z dzielenia (znak jak dzielna)
  mod(b) {
    if (b.i === 0n) return null;
    const [x, y, s] = Dec.align(this, b);
    return new Dec(x % y, s);
  }
  intDiv(b) {
    if (b.i === 0n) return null;
    const [x, y] = Dec.align(this, b);
    return x / y; // BigInt, obcięcie w stronę zera
  }
  neg() { return new Dec(-this.i, this.s); }
  abs() { return this.i < 0n ? this.neg() : this; }
  cmp(b) {
    const [x, y] = Dec.align(this, b);
    return x < y ? -1 : x > y ? 1 : 0;
  }

  // ROUND(x, d) – half away from zero; skala wyniku = max(0, min(d, s))
  round(d) {
    if (d >= this.s) return this;
    if (d >= 0) return this.rescale(d);
    // d < 0: zaokrąglenie do dziesiątek, setek...
    const k = this.s - d; // > s
    const q = divRound(this.i, p10(k));
    return new Dec(q * p10(-d), 0);
  }
  truncate(d) {
    if (d >= this.s) return this;
    if (d >= 0) return this.truncScale(d);
    const k = this.s - d;
    const q = this.i / p10(k);
    return new Dec(q * p10(-d), 0);
  }
  floor() {
    if (this.s === 0) return this;
    const d = p10(this.s);
    let q = this.i / d;
    if (this.i < 0n && this.i % d !== 0n) q -= 1n;
    return new Dec(q, 0);
  }
  ceil() {
    if (this.s === 0) return this;
    const d = p10(this.s);
    let q = this.i / d;
    if (this.i > 0n && this.i % d !== 0n) q += 1n;
    return new Dec(q, 0);
  }
  // liczba cyfr części całkowitej (do sprawdzania zakresu DECIMAL(M,D))
  intDigits() {
    const a = absBig(this.i) / p10(this.s);
    return a === 0n ? 0 : a.toString().length;
  }
  isInteger() { return this.s === 0 || this.i % p10(this.s) === 0n; }
  toBigIntTrunc() { return this.i / p10(this.s); }
}
