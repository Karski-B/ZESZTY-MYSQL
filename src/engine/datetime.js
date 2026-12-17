// Daty i czas w stylu MySQL. DATE = 'YYYY-MM-DD', DATETIME = 'YYYY-MM-DD HH:MM:SS[.ffffff]', TIME = '[-]HH:MM:SS'.

const pad = (n, w = 2) => String(n).padStart(w, '0');

export function isLeap(y) { return (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0; }
export function daysInMonth(y, m) { return [31, isLeap(y) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][m - 1]; }

// liczba dni od 0000-00-00 (jak TO_DAYS w MySQL)
export function toDays(y, m, d) {
  if (y === 0 && m === 0 && d === 0) return 0;
  let delsum = 365 * y + 31 * (m - 1) + d;
  let year = y;
  if (m <= 2) year--;
  else delsum -= Math.floor((m * 4 + 23) / 10);
  const temp = Math.floor((Math.floor(year / 100) + 1) * 3 / 4);
  return delsum + Math.floor(year / 4) - temp;
}
export function fromDays(daynr) {
  if (daynr <= 365 || daynr >= 3652500) return { y: 0, m: 0, d: 0 };
  let year = Math.floor(daynr * 100 / 36525);
  let temp = Math.floor((Math.floor((year - 1) / 100) + 1) * 3 / 4);
  let dayOfYear = daynr - year * 365 - Math.floor((year - 1) / 4) + temp;
  let diy;
  while (dayOfYear > (diy = isLeap(year) ? 366 : 365)) { dayOfYear -= diy; year++; }
  let leapDay = 0;
  if (diy === 366 && dayOfYear > 31 + 28) { dayOfYear--; if (dayOfYear === 31 + 28) leapDay = 1; }
  let month = 1;
  const dm = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  for (let i = 0; dayOfYear > dm[i]; i++) { dayOfYear -= dm[i]; month++; }
  return { y: year, m: month, d: dayOfYear + leapDay };
}

// zeroInDate: dopuszcza miesiąc/dzień = 0 (domyślny sql_mode bez NO_ZERO_IN_DATE)
export function validDate(y, m, d, allowZero = true, zeroInDate = true) {
  if (y === 0 && m === 0 && d === 0) return allowZero;
  if (y < 0 || y > 9999) return false;
  if (m > 12 || d > 31) return false;
  if (m === 0 || d === 0) return zeroInDate;
  if (d > daysInMonth(y || 2000, m)) return false;
  return true;
}
// czy data jest "pełna" (bez zer) – wymagane np. przez DAYNAME, DATE_ADD
export function isCompleteDate(o) { return o && o.m >= 1 && o.d >= 1; }

/**
 * Parsowanie daty/daty z czasem wg reguł MySQL.
 * Zwraca { y, m, d, h, mi, s, us, hasTime } albo null (zła wartość).
 */
export function parseDateTimeStr(str, { allowZero = true, zeroInDate = true } = {}) {
  if (str === null || str === undefined) return null;
  const s = String(str).trim();
  if (s === '') return null;
  // samo cyfry: YYYYMMDD, YYMMDD, YYYYMMDDHHMMSS, YYMMDDHHMMSS
  if (/^\d+(\.\d+)?$/.test(s)) return parseDateTimeNumber(s, allowZero, zeroInDate);
  const m = /^(\d{1,4})[^\d](\d{1,2})[^\d](\d{1,2})(?:(?:[T ]|[^\d])+(\d{1,2})(?:[^\d](\d{1,2})(?:[^\d](\d{1,2})(?:\.(\d{1,6})\d*)?)?)?)?\s*$/.exec(s);
  if (!m) return null;
  let y = parseInt(m[1], 10);
  if (m[1].length <= 2) y = y < 70 ? 2000 + y : 1900 + y;
  const mo = parseInt(m[2], 10), d = parseInt(m[3], 10);
  const h = m[4] !== undefined ? parseInt(m[4], 10) : 0;
  const mi = m[5] !== undefined ? parseInt(m[5], 10) : 0;
  const se = m[6] !== undefined ? parseInt(m[6], 10) : 0;
  const us = m[7] !== undefined ? parseInt(m[7].padEnd(6, '0'), 10) : 0;
  if (!validDate(y, mo, d, allowZero, zeroInDate)) return null;
  if (h > 23 || mi > 59 || se > 59) return null;
  return { y, m: mo, d, h, mi, s: se, us, hasTime: m[4] !== undefined };
}

export function parseDateTimeNumber(s, allowZero = true, zeroInDate = true) {
  const [ip, fp] = s.split('.');
  let digits = ip;
  let y, mo, d, h = 0, mi = 0, se = 0;
  let hasTime = false;
  if (digits === '0') return allowZero ? { y: 0, m: 0, d: 0, h: 0, mi: 0, s: 0, us: 0, hasTime: false } : null;
  if (digits.length === 8) { y = +digits.slice(0, 4); mo = +digits.slice(4, 6); d = +digits.slice(6, 8); }
  else if (digits.length === 6) { y = +digits.slice(0, 2); y = y < 70 ? 2000 + y : 1900 + y; mo = +digits.slice(2, 4); d = +digits.slice(4, 6); }
  else if (digits.length === 14) { y = +digits.slice(0, 4); mo = +digits.slice(4, 6); d = +digits.slice(6, 8); h = +digits.slice(8, 10); mi = +digits.slice(10, 12); se = +digits.slice(12, 14); hasTime = true; }
  else if (digits.length === 12) { y = +digits.slice(0, 2); y = y < 70 ? 2000 + y : 1900 + y; mo = +digits.slice(2, 4); d = +digits.slice(4, 6); h = +digits.slice(6, 8); mi = +digits.slice(8, 10); se = +digits.slice(10, 12); hasTime = true; }
  else if (digits.length === 5 || digits.length === 7) { digits = '0' + digits; return parseDateTimeNumber(digits + (fp ? '.' + fp : ''), allowZero, zeroInDate); }
  else return null;
  if (!validDate(y, mo, d, allowZero, zeroInDate)) return null;
  if (h > 23 || mi > 59 || se > 59) return null;
  return { y, m: mo, d, h, mi, s: se, us: fp ? parseInt(fp.slice(0, 6).padEnd(6, '0'), 10) : 0, hasTime };
}

export function fmtDate(o) { return `${pad(o.y, 4)}-${pad(o.m)}-${pad(o.d)}`; }
export function fmtDateTime(o, fsp = 0) {
  let s = `${fmtDate(o)} ${pad(o.h)}:${pad(o.mi)}:${pad(o.s)}`;
  if (fsp > 0) s += '.' + pad(o.us || 0, 6).slice(0, fsp);
  return s;
}

// TIME: 'HH:MM:SS', 'D HH:MM:SS', 'HH:MM', 'HHMMSS', 'SS'; zakres -838:59:59..838:59:59
export function parseTimeStr(str) {
  if (str === null || str === undefined) return null;
  let s = String(str).trim();
  if (s === '') return null;
  let neg = false;
  if (s[0] === '-') { neg = true; s = s.slice(1); }
  let m = /^(?:(\d+)\s+)?(\d+):(\d{1,2})(?::(\d{1,2})(?:\.(\d{1,6})\d*)?)?$/.exec(s);
  let h, mi, se, us = 0;
  if (m) {
    h = parseInt(m[2], 10) + (m[1] ? parseInt(m[1], 10) * 24 : 0);
    mi = parseInt(m[3], 10);
    se = m[4] ? parseInt(m[4], 10) : 0;
    us = m[5] ? parseInt(m[5].padEnd(6, '0'), 10) : 0;
  } else if ((m = /^(\d+)(?:\.(\d{1,6})\d*)?$/.exec(s))) {
    const dg = m[1];
    const v = dg.padStart(6, '0');
    if (dg.length > 7) {
      // pełna data z czasem
      const dt = parseDateTimeStr(s);
      if (!dt) return null;
      return { neg: false, h: dt.h, mi: dt.mi, s: dt.s, us: dt.us };
    }
    h = parseInt(v.slice(0, v.length - 4), 10);
    mi = parseInt(v.slice(-4, -2), 10);
    se = parseInt(v.slice(-2), 10);
    us = m[2] ? parseInt(m[2].padEnd(6, '0'), 10) : 0;
  } else {
    const dt = parseDateTimeStr(s);
    if (dt && dt.hasTime) return { neg: false, h: dt.h, mi: dt.mi, s: dt.s, us: dt.us };
    return null;
  }
  if (mi > 59 || se > 59) return null;
  if (h > 838) { h = 838; mi = 59; se = 59; }
  return { neg, h, mi, s: se, us };
}
export function fmtTime(t, fsp = 0) {
  let s = `${t.neg && (t.h || t.mi || t.s || t.us) ? '-' : ''}${pad(t.h)}:${pad(t.mi)}:${pad(t.s)}`;
  if (fsp > 0) s += '.' + pad(t.us || 0, 6).slice(0, fsp);
  return s;
}
export function timeToSeconds(t) { const v = t.h * 3600 + t.mi * 60 + t.s + (t.us || 0) / 1e6; return t.neg ? -v : v; }
export function secondsToTime(sec) {
  const neg = sec < 0;
  let a = Math.abs(sec);
  const us = Math.round((a - Math.floor(a)) * 1e6);
  a = Math.floor(a);
  let h = Math.floor(a / 3600);
  const mi = Math.floor((a % 3600) / 60);
  const s = a % 60;
  if (h > 838) return { neg, h: 838, mi: 59, s: 59, us: 0 };
  return { neg, h, mi, s, us };
}

export function weekday(y, m, d) {
  // 0 = poniedziałek ... 6 = niedziela (WEEKDAY w MySQL)
  return (toDays(y, m, d) + 5) % 7;
}

export const DAY_NAMES = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
export const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

export function dayOfYear(y, m, d) { return toDays(y, m, d) - toDays(y, 1, 1) + 1; }

// WEEK(date, mode) – implementacja algorytmu z MySQL (calc_week)
export function calcWeek(y, m, d, mode, withYear = false) {
  const WEEK_MONDAY_FIRST = 1, WEEK_YEAR = 2, WEEK_FIRST_WEEKDAY = 4;
  let weekBehaviour = mode & 7;
  if (!(weekBehaviour & WEEK_MONDAY_FIRST)) weekBehaviour ^= WEEK_FIRST_WEEKDAY;
  const mondayFirst = !!(weekBehaviour & WEEK_MONDAY_FIRST);
  let weekYear = !!(weekBehaviour & WEEK_YEAR) || withYear;
  const firstWeekday = !!(weekBehaviour & WEEK_FIRST_WEEKDAY);
  let daynr = toDays(y, m, d);
  let firstDaynr = toDays(y, 1, 1);
  let wd = calcWeekday(firstDaynr, !mondayFirst);
  let year = y;
  if (m === 1 && d <= 7 - wd) {
    if (!weekYear && ((firstWeekday && wd !== 0) || (!firstWeekday && wd >= 4))) return { week: 0, year };
    weekYear = true;
    year--;
    const days = isLeap(year) ? 366 : 365;
    firstDaynr -= days;
    wd = (wd + 53 * 7 - days) % 7;
  }
  let days;
  if ((firstWeekday && wd !== 0) || (!firstWeekday && wd >= 4)) days = daynr - (firstDaynr + (7 - wd));
  else days = daynr - (firstDaynr - wd);
  if (weekYear && days >= 52 * 7) {
    wd = (wd + (isLeap(year) ? 366 : 365)) % 7;
    if ((!firstWeekday && wd < 4) || (firstWeekday && wd === 0)) { year++; return { week: 1, year }; }
  }
  return { week: Math.floor(days / 7) + 1, year };
}
function calcWeekday(daynr, sundayFirst) { return (daynr + 5 + (sundayFirst ? 1 : 0)) % 7; }

// DATE_FORMAT
export function dateFormat(dt, fmt, isTime = false) {
  let out = '';
  for (let i = 0; i < fmt.length; i++) {
    const c = fmt[i];
    if (c !== '%' || i === fmt.length - 1) { out += c; continue; }
    const f = fmt[++i];
    const { y, m, d } = dt;
    const h = dt.h || 0, mi = dt.mi || 0, s = dt.s || 0, us = dt.us || 0;
    switch (f) {
      case 'Y': out += pad(y, 4); break;
      case 'y': out += pad(y % 100); break;
      case 'm': out += pad(m); break;
      case 'c': out += String(m); break;
      case 'd': out += pad(d); break;
      case 'e': out += String(d); break;
      case 'H': out += pad(h); break;
      case 'k': out += String(h); break;
      case 'h': case 'I': out += pad(h % 12 === 0 ? 12 : h % 12); break;
      case 'l': out += String(h % 12 === 0 ? 12 : h % 12); break;
      case 'i': out += pad(mi); break;
      case 's': case 'S': out += pad(s); break;
      case 'f': out += pad(us, 6); break;
      case 'p': out += h < 12 ? 'AM' : 'PM'; break;
      case 'r': out += `${pad(h % 12 === 0 ? 12 : h % 12)}:${pad(mi)}:${pad(s)} ${h < 12 ? 'AM' : 'PM'}`; break;
      case 'T': out += `${pad(h)}:${pad(mi)}:${pad(s)}`; break;
      case 'M': out += isTime ? '' : (m ? MONTH_NAMES[m - 1] : ''); break;
      case 'b': out += isTime ? '' : (m ? MONTH_NAMES[m - 1].slice(0, 3) : ''); break;
      case 'W': out += (y || m || d) ? DAY_NAMES[weekday(y, m, d)] : ''; break;
      case 'a': out += (y || m || d) ? DAY_NAMES[weekday(y, m, d)].slice(0, 3) : ''; break;
      case 'w': out += (y || m || d) ? String((weekday(y, m, d) + 1) % 7) : ''; break;
      case 'j': out += pad(dayOfYear(y, m, d), 3); break;
      case 'D': { const suf = (d % 10 === 1 && d !== 11) ? 'st' : (d % 10 === 2 && d !== 12) ? 'nd' : (d % 10 === 3 && d !== 13) ? 'rd' : 'th'; out += d + suf; break; }
      case 'U': out += pad(calcWeek(y, m, d, 0).week); break;
      case 'u': out += pad(calcWeek(y, m, d, 1).week); break;
      case 'V': out += pad(calcWeek(y, m, d, 2).week); break;
      case 'v': out += pad(calcWeek(y, m, d, 3).week); break;
      case 'X': out += pad(calcWeek(y, m, d, 2, true).year, 4); break;
      case 'x': out += pad(calcWeek(y, m, d, 3, true).year, 4); break;
      case '%': out += '%'; break;
      default: out += f;
    }
  }
  return out;
}

// STR_TO_DATE – obsługa najczęstszych specyfikatorów
export function strToDate(str, fmt) {
  const r = { y: 0, m: 0, d: 0, h: 0, mi: 0, s: 0, us: 0 };
  let pm = null;
  let si = 0;
  let hasDate = false, hasTime = false;
  const readNum = (maxLen) => {
    const m = new RegExp(`^\\d{1,${maxLen}}`).exec(str.slice(si));
    if (!m) return null;
    si += m[0].length;
    return parseInt(m[0], 10);
  };
  for (let i = 0; i < fmt.length; i++) {
    const c = fmt[i];
    if (c === '%' && i + 1 < fmt.length) {
      const f = fmt[++i];
      let v;
      switch (f) {
        case 'Y': v = readNum(4); if (v === null) return null; r.y = v; hasDate = true; break;
        case 'y': v = readNum(2); if (v === null) return null; r.y = v < 70 ? 2000 + v : 1900 + v; hasDate = true; break;
        case 'm': case 'c': v = readNum(2); if (v === null) return null; r.m = v; hasDate = true; break;
        case 'd': case 'e': v = readNum(2); if (v === null) return null; r.d = v; hasDate = true; break;
        case 'H': case 'k': case 'h': case 'I': case 'l': v = readNum(2); if (v === null) return null; r.h = v; hasTime = true; break;
        case 'i': v = readNum(2); if (v === null) return null; r.mi = v; hasTime = true; break;
        case 's': case 'S': v = readNum(2); if (v === null) return null; r.s = v; hasTime = true; break;
        case 'f': v = readNum(6); if (v === null) return null; r.us = v; break;
        case 'p': { const t = str.slice(si, si + 2).toUpperCase(); if (t !== 'AM' && t !== 'PM') return null; pm = t === 'PM'; si += 2; break; }
        case 'M': case 'b': {
          const rest = str.slice(si).toLowerCase();
          const idx = MONTH_NAMES.findIndex((mn) => rest.startsWith(f === 'M' ? mn.toLowerCase() : mn.slice(0, 3).toLowerCase()));
          if (idx < 0) return null;
          r.m = idx + 1; si += f === 'M' ? MONTH_NAMES[idx].length : 3; hasDate = true; break;
        }
        case 'W': case 'a': {
          const rest = str.slice(si).toLowerCase();
          const idx = DAY_NAMES.findIndex((dn) => rest.startsWith(f === 'W' ? dn.toLowerCase() : dn.slice(0, 3).toLowerCase()));
          if (idx < 0) return null;
          si += f === 'W' ? DAY_NAMES[idx].length : 3; break;
        }
        case 'T': { const t = /^(\d{1,2}):(\d{1,2}):(\d{1,2})/.exec(str.slice(si)); if (!t) return null; r.h = +t[1]; r.mi = +t[2]; r.s = +t[3]; si += t[0].length; hasTime = true; break; }
        case '%': if (str[si] !== '%') return null; si++; break;
        default: si++;
      }
    } else if (c === ' ') {
      while (str[si] === ' ') si++;
    } else {
      if (str[si] !== c) return null;
      si++;
    }
  }
  if (pm !== null) { if (r.h === 12) r.h = 0; if (pm) r.h += 12; }
  if (hasDate && !validDate(r.y, r.m, r.d, true) && !(r.d === 0 || r.m === 0)) return null;
  return { ...r, hasDate, hasTime };
}

// Dodawanie interwału do daty/czasu. dt = {y,m,d,h,mi,s,us}; zwraca nowy obiekt albo null (poza zakresem)
export function addInterval(dt, unit, amount) {
  // amount: dla jednostek złożonych – tablica części
  let { y, m, d, h = 0, mi = 0, s = 0, us = 0 } = dt;
  const sign = amount.sign;
  const p = amount.parts;
  switch (unit) {
    case 'YEAR': case 'QUARTER': case 'MONTH': case 'YEAR_MONTH': {
      let months;
      if (unit === 'YEAR') months = p[0] * 12;
      else if (unit === 'QUARTER') months = p[0] * 3;
      else if (unit === 'MONTH') months = p[0];
      else months = p[0] * 12 + (p[1] || 0);
      months *= sign;
      let total = y * 12 + (m - 1) + months;
      if (total < 0 || total >= 120000) return null;
      y = Math.floor(total / 12);
      m = (total % 12) + 1;
      const dim = daysInMonth(y, m);
      if (d > dim) d = dim;
      return { y, m, d, h, mi, s, us };
    }
    default: {
      let sec = 0, micro = 0;
      const P = p;
      switch (unit) {
        case 'WEEK': sec = P[0] * 7 * 86400; break;
        case 'DAY': sec = P[0] * 86400; break;
        case 'HOUR': sec = P[0] * 3600; break;
        case 'MINUTE': sec = P[0] * 60; break;
        case 'SECOND': sec = P[0]; micro = P[1] || 0; break;
        case 'MICROSECOND': micro = P[0]; break;
        case 'DAY_HOUR': sec = P[0] * 86400 + (P[1] || 0) * 3600; break;
        case 'DAY_MINUTE': sec = P[0] * 86400 + (P[1] || 0) * 3600 + (P[2] || 0) * 60; break;
        case 'DAY_SECOND': sec = P[0] * 86400 + (P[1] || 0) * 3600 + (P[2] || 0) * 60 + (P[3] || 0); break;
        case 'HOUR_MINUTE': sec = P[0] * 3600 + (P[1] || 0) * 60; break;
        case 'HOUR_SECOND': sec = P[0] * 3600 + (P[1] || 0) * 60 + (P[2] || 0); break;
        case 'MINUTE_SECOND': sec = P[0] * 60 + (P[1] || 0); break;
        case 'DAY_MICROSECOND': sec = P[0] * 86400 + (P[1] || 0) * 3600 + (P[2] || 0) * 60 + (P[3] || 0); micro = P[4] || 0; break;
        case 'HOUR_MICROSECOND': sec = P[0] * 3600 + (P[1] || 0) * 60 + (P[2] || 0); micro = P[3] || 0; break;
        case 'MINUTE_MICROSECOND': sec = P[0] * 60 + (P[1] || 0); micro = P[2] || 0; break;
        case 'SECOND_MICROSECOND': sec = P[0]; micro = P[1] || 0; break;
        default: return null;
      }
      const totalUs = (((toDays(y, m, d) * 86400 + h * 3600 + mi * 60 + s) * 1e6 + us) + sign * (sec * 1e6 + micro));
      if (totalUs < 0) return null;
      let daynr = Math.floor(totalUs / 86400e6);
      let rem = totalUs - daynr * 86400e6;
      const nd = fromDays(daynr);
      if (nd.y === 0 && daynr > 0) return null;
      if (nd.y > 9999) return null;
      const H = Math.floor(rem / 3600e6); rem -= H * 3600e6;
      const MI = Math.floor(rem / 60e6); rem -= MI * 60e6;
      const S = Math.floor(rem / 1e6); rem -= S * 1e6;
      return { y: nd.y, m: nd.m, d: nd.d, h: H, mi: MI, s: S, us: Math.round(rem) };
    }
  }
}

// Rozbiór wartości interwału, np. '1:30' dla HOUR_MINUTE
export function parseIntervalValue(unit, value) {
  const str = String(value).trim();
  let sign = 1;
  let s = str;
  if (s.startsWith('-')) { sign = -1; s = s.slice(1); }
  const simple = ['YEAR', 'QUARTER', 'MONTH', 'WEEK', 'DAY', 'HOUR', 'MINUTE', 'MICROSECOND'];
  if (simple.includes(unit)) {
    const n = parseFloat(s);
    if (Number.isNaN(n)) return { sign, parts: [0] };
    return { sign, parts: [Math.round(Math.abs(n))] };
  }
  if (unit === 'SECOND') {
    const n = parseFloat(s);
    if (Number.isNaN(n)) return { sign, parts: [0, 0] };
    const whole = Math.trunc(n);
    return { sign, parts: [whole, Math.round((n - whole) * 1e6)] };
  }
  const nums = s.split(/[^\d]+/).filter((x) => x !== '').map((x) => parseInt(x, 10));
  const counts = { YEAR_MONTH: 2, DAY_HOUR: 2, DAY_MINUTE: 3, DAY_SECOND: 4, HOUR_MINUTE: 2, HOUR_SECOND: 3, MINUTE_SECOND: 2, DAY_MICROSECOND: 5, HOUR_MICROSECOND: 4, MINUTE_MICROSECOND: 3, SECOND_MICROSECOND: 2 };
  const want = counts[unit] || 1;
  while (nums.length < want) nums.unshift(0);
  return { sign, parts: nums.slice(nums.length - want) };
}

export function nowParts(date = new Date()) {
  return { y: date.getFullYear(), m: date.getMonth() + 1, d: date.getDate(), h: date.getHours(), mi: date.getMinutes(), s: date.getSeconds(), us: 0 };
}
