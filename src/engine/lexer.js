// Lekser i dzielenie skryptu na instrukcje – reguły leksykalne MySQL/MariaDB.
import { err, nearText } from './errors.js';

export const SERVER_VERSION_ID = 100432; // MariaDB 10.4.32 (XAMPP 8.2.12)

const isDigit = (c) => c >= '0' && c <= '9';
const isIdentChar = (c) => (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || isDigit(c) || c === '_' || c === '$' || (c >= '\u0080' && c !== '\u00a0' && c !== '\u2028');
const isSpace = (c) => c === ' ' || c === '\t' || c === '\n' || c === '\r' || c === '\f' || c === '\v' || c === '\u00a0';

/**
 * Dzieli skrypt na instrukcje. Uwzględnia cudzysłowy, komentarze i polecenie DELIMITER.
 * Zwraca [{ text, offset, line }], gdzie text to instrukcja bez separatora.
 */
export function splitStatements(src, delimiter = ';') {
  const out = [];
  let i = 0;
  const n = src.length;
  let start = -1; // początek bieżącej instrukcji (pierwszy znak nie-biały)
  let line = 1;
  let startLine = 1;
  let lineStart = true; // czy jesteśmy na początku linii (dla DELIMITER)

  const push = (end) => {
    if (start >= 0) {
      const text = src.slice(start, end);
      if (stripCommentsAndSpace(text) !== '') out.push({ text, offset: start, line: startLine });
      else if (text.trim() !== '') out.push({ text, offset: start, line: startLine, empty: true });
    }
    start = -1;
  };

  while (i < n) {
    const c = src[i];
    // polecenie DELIMITER (tylko na początku instrukcji)
    if (start < 0 && lineStart && (c === 'D' || c === 'd') && /^delimiter[ \t]+/i.test(src.slice(i, i + 11))) {
      let j = i + 9;
      while (j < n && (src[j] === ' ' || src[j] === '\t')) j++;
      let k = j;
      while (k < n && src[k] !== '\n' && src[k] !== '\r') k++;
      const d = src.slice(j, k).trim();
      if (d) delimiter = d;
      i = k;
      continue;
    }
    if (c === '\n') { line++; lineStart = true; i++; continue; }
    if (isSpace(c)) { i++; continue; }
    lineStart = false;

    // komentarze
    if (c === '#' || (c === '-' && src[i + 1] === '-' && (i + 2 >= n || isSpace(src[i + 2])))) {
      if (start < 0) { /* komentarz przed instrukcją – pomijamy */ }
      while (i < n && src[i] !== '\n') i++;
      continue;
    }
    if (c === '/' && src[i + 1] === '*') {
      const exec = src[i + 2] === '!' || (src[i + 2] === 'M' && src[i + 3] === '!');
      if (exec && start < 0) { start = i; startLine = line; }
      let j = i + 2;
      while (j < n && !(src[j] === '*' && src[j + 1] === '/')) { if (src[j] === '\n') line++; j++; }
      i = Math.min(n, j + 2);
      continue;
    }

    if (start < 0) { start = i; startLine = line; }

    // separator
    if (src.startsWith(delimiter, i)) {
      push(i);
      i += delimiter.length;
      continue;
    }
    // literały w cudzysłowach
    if (c === "'" || c === '"' || c === '`') {
      let j = i + 1;
      while (j < n) {
        const d = src[j];
        if (d === '\n') line++;
        if (d === '\\' && c !== '`') { j += 2; continue; }
        if (d === c) {
          if (src[j + 1] === c) { j += 2; continue; }
          break;
        }
        j++;
      }
      i = j + 1;
      continue;
    }
    i++;
  }
  push(n);
  return { statements: out, delimiter };
}

function stripCommentsAndSpace(text) {
  let out = '';
  let i = 0;
  const n = text.length;
  while (i < n) {
    const c = text[i];
    if (c === '#' || (c === '-' && text[i + 1] === '-' && (i + 2 >= n || isSpace(text[i + 2])))) {
      while (i < n && text[i] !== '\n') i++;
      continue;
    }
    if (c === '/' && text[i + 1] === '*') {
      const exec = text[i + 2] === '!' || (text[i + 2] === 'M' && text[i + 3] === '!');
      if (exec) {
        // komentarz wykonywalny zawiera kod
        return 'x';
      }
      let j = i + 2;
      while (j < n && !(text[j] === '*' && text[j + 1] === '/')) j++;
      i = j + 2;
      continue;
    }
    if (!isSpace(c)) return 'x';
    i++;
  }
  return out;
}

/**
 * Tokenizacja pojedynczej instrukcji.
 * token: { t: typ, v: wartość, u: WIELKIE (dla id), pos, end, line, sp: czy przed tokenem był odstęp }
 * typy: id, qid, str, num, hex, bin, var, sysvar, op, eof
 */
export function tokenize(src) {
  const toks = [];
  let i = 0;
  const n = src.length;
  let line = 1;
  let sp = true;
  let execDepth = 0; // wewnątrz /*! ... */

  const lineAt = () => line;

  while (i < n) {
    const c = src[i];
    if (c === '\n') { line++; i++; sp = true; continue; }
    if (isSpace(c)) { i++; sp = true; continue; }
    // komentarze
    if (c === '#' || (c === '-' && src[i + 1] === '-' && (i + 2 >= n || isSpace(src[i + 2]) || src[i + 2] === '\n'))) {
      while (i < n && src[i] !== '\n') i++;
      sp = true;
      continue;
    }
    if (c === '/' && src[i + 1] === '*') {
      let j = i + 2;
      let isExec = false;
      if (src[j] === '!' || (src[j] === 'M' && src[j + 1] === '!')) {
        const mariaOnly = src[j] === 'M';
        j += mariaOnly ? 2 : 1;
        let k = j;
        while (k < n && isDigit(src[k])) k++;
        const ver = k > j ? parseInt(src.slice(j, k), 10) : 0;
        if (ver <= SERVER_VERSION_ID) {
          isExec = true;
          i = k;
          execDepth++;
          sp = true;
          continue;
        }
      }
      if (!isExec) {
        while (j < n && !(src[j] === '*' && src[j + 1] === '/')) { if (src[j] === '\n') line++; j++; }
        i = Math.min(n, j + 2);
        sp = true;
        continue;
      }
    }
    if (execDepth > 0 && c === '*' && src[i + 1] === '/') {
      execDepth--;
      i += 2;
      sp = true;
      continue;
    }

    const pos = i;
    const tokLine = lineAt();
    const push = (t, v, extra) => {
      const tok = { t, v, pos, end: i, line: tokLine, sp };
      if (extra) Object.assign(tok, extra);
      toks.push(tok);
      sp = false;
    };

    // łańcuchy znaków
    if (c === "'" || c === '"') {
      const r = readQuoted(src, i, c);
      if (!r) {
        // niezamknięty cudzysłów
        i = n;
        push('bad', src.slice(pos));
        break;
      }
      for (let k = i; k < r.end; k++) if (src[k] === '\n') line++;
      i = r.end;
      push('str', r.value, { q: c });
      continue;
    }
    if (c === '`') {
      let j = i + 1;
      let v = '';
      let ok = false;
      while (j < n) {
        if (src[j] === '`') {
          if (src[j + 1] === '`') { v += '`'; j += 2; continue; }
          ok = true;
          break;
        }
        if (src[j] === '\n') line++;
        v += src[j];
        j++;
      }
      if (!ok) { i = n; push('bad', src.slice(pos)); break; }
      i = j + 1;
      push('qid', v);
      continue;
    }

    // liczby
    if (isDigit(c) || (c === '.' && isDigit(src[i + 1] || '') && !(toks.length && (toks[toks.length - 1].t === 'id' || toks[toks.length - 1].t === 'qid') && !sp))) {
      // 0x..., 0b...
      if (c === '0' && (src[i + 1] === 'x' || src[i + 1] === 'X') && /[0-9a-fA-F]/.test(src[i + 2] || '')) {
        let j = i + 2;
        while (j < n && /[0-9a-fA-F]/.test(src[j])) j++;
        if (!(j < n && isIdentChar(src[j]))) { i = j; push('hex', src.slice(pos + 2, j)); continue; }
      }
      if (c === '0' && (src[i + 1] === 'b') && /[01]/.test(src[i + 2] || '')) {
        let j = i + 2;
        while (j < n && (src[j] === '0' || src[j] === '1')) j++;
        if (!(j < n && isIdentChar(src[j]))) { i = j; push('bin', src.slice(pos + 2, j)); continue; }
      }
      let j = i;
      while (j < n && isDigit(src[j])) j++;
      let kind = 'int';
      // identyfikator zaczynający się od cyfr, np. 1abc
      if (j < n && isIdentChar(src[j]) && !(src[j] === 'e' || src[j] === 'E')) {
        let k = j;
        while (k < n && isIdentChar(src[k])) k++;
        i = k;
        push('id', src.slice(pos, k), { u: src.slice(pos, k).toUpperCase() });
        continue;
      }
      if (src[j] === '.') {
        kind = 'dec';
        j++;
        while (j < n && isDigit(src[j])) j++;
      }
      if ((src[j] === 'e' || src[j] === 'E') && (isDigit(src[j + 1] || '') || ((src[j + 1] === '+' || src[j + 1] === '-') && isDigit(src[j + 2] || '')))) {
        kind = 'dbl';
        j += 2;
        while (j < n && isDigit(src[j])) j++;
      } else if (kind === 'int' && (src[j] === 'e' || src[j] === 'E')) {
        // np. 1e (identyfikator)
        let k = j;
        while (k < n && isIdentChar(src[k])) k++;
        i = k;
        push('id', src.slice(pos, k), { u: src.slice(pos, k).toUpperCase() });
        continue;
      }
      i = j;
      push('num', src.slice(pos, j), { kind });
      continue;
    }

    // identyfikatory / słowa kluczowe (w tym X'..', B'..', N'..', _utf8'..')
    if (isIdentChar(c)) {
      let j = i;
      while (j < n && isIdentChar(src[j])) j++;
      const word = src.slice(i, j);
      const W = word.toUpperCase();
      if ((W === 'X' || W === 'B') && src[j] === "'") {
        const r = readQuoted(src, j, "'");
        if (r) {
          i = r.end;
          push(W === 'X' ? 'hex' : 'bin', r.value, { quotedForm: true });
          continue;
        }
      }
      if (W === 'N' && src[j] === "'") {
        const r = readQuoted(src, j, "'");
        if (r) { i = r.end; push('str', r.value, { q: "'" }); continue; }
      }
      if (word[0] === '_' && (src[j] === "'" || src[j] === '"') && /^_(utf8|utf8mb4|utf8mb3|latin1|latin2|binary|ascii|cp1250)$/i.test(word)) {
        const r = readQuoted(src, j, src[j]);
        if (r) { i = r.end; push('str', r.value, { q: src[j], introducer: word.slice(1).toLowerCase() }); continue; }
      }
      i = j;
      push('id', word, { u: W });
      continue;
    }

    // zmienne @x, @@x
    if (c === '@') {
      if (src[i + 1] === '@') {
        let j = i + 2;
        while (j < n && (isIdentChar(src[j]) || src[j] === '.')) j++;
        const name = src.slice(i + 2, j);
        i = j;
        push('sysvar', name);
        continue;
      }
      const nx = src[i + 1];
      if (nx === "'" || nx === '"' || nx === '`') {
        if (nx === '`') {
          let j = i + 2; let v = '';
          while (j < n && src[j] !== '`') { v += src[j]; j++; }
          i = Math.min(n, j + 1);
          push('var', v, { quoted: true });
          continue;
        }
        const r = readQuoted(src, i + 1, nx);
        if (r) { i = r.end; push('var', r.value, { quoted: true }); continue; }
      }
      let j = i + 1;
      while (j < n && (isIdentChar(src[j]) || src[j] === '.')) j++;
      if (j > i + 1) {
        const name = src.slice(i + 1, j);
        i = j;
        push('var', name);
        continue;
      }
      i++;
      push('op', '@');
      continue;
    }

    // operatory
    const three = src.substr(i, 3);
    if (three === '<=>') { i += 3; push('op', three); continue; }
    const two = src.substr(i, 2);
    if (['<=', '>=', '<>', '!=', '<<', '>>', '&&', '||', ':='].includes(two)) {
      i += 2;
      push('op', two);
      continue;
    }
    if ('=<>+-*/%^&|~!(),.;?:{}'.includes(c)) {
      i++;
      push('op', c);
      continue;
    }
    // nieznany znak
    i++;
    push('bad', c);
  }
  toks.push({ t: 'eof', v: '', pos: n, end: n, line, sp });
  return toks;
}

// Odczyt literału w cudzysłowie z obsługą sekwencji \ i podwojonego cudzysłowu.
function readQuoted(src, i, q) {
  const n = src.length;
  let j = i + 1;
  let v = '';
  while (j < n) {
    const d = src[j];
    if (d === '\\') {
      const e = src[j + 1];
      if (e === undefined) return null;
      switch (e) {
        case 'n': v += '\n'; break;
        case 't': v += '\t'; break;
        case 'r': v += '\r'; break;
        case '0': v += '\0'; break;
        case 'b': v += '\b'; break;
        case 'Z': v += '\x1a'; break;
        case '%': v += '\\%'; break;
        case '_': v += '\\_'; break;
        default: v += e;
      }
      j += 2;
      continue;
    }
    if (d === q) {
      if (src[j + 1] === q) { v += q; j += 2; continue; }
      // sklejanie sąsiednich literałów: 'a' 'b'
      let k = j + 1;
      while (k < n && isSpace(src[k])) k++;
      if (src[k] === q && k > j + 1) {
        const r = readQuoted(src, k, q);
        if (r) return { value: v + r.value, end: r.end };
      }
      return { value: v, end: j + 1 };
    }
    v += d;
    j++;
  }
  return null;
}

export function syntaxError(src, tok) {
  const rest = src.slice(tok.pos).replace(/\s+$/, '');
  return err(1064, nearText(rest), tok.line);
}
