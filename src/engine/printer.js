// Wypisywanie SQL w formie kanonicznej MariaDB (SHOW CREATE TABLE/VIEW, komunikaty błędów, eksport).

export const qi = (s) => '`' + String(s).replace(/`/g, '``') + '`';
export const qs = (s) => "'" + String(s).replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/\n/g, '\\n').replace(/\r/g, '\\r').replace(/\0/g, '\\0').replace(/\x1a/g, '\\Z') + "'";
// cytowanie w stylu SHOW CREATE (podwojony apostrof)
export const qsShow = (s) => "'" + String(s).replace(/\\/g, '\\\\').replace(/'/g, "''") + "'";

export function fkText(fk, childDb, { qualifyRef = false } = {}) {
  let s = `CONSTRAINT ${qi(fk.name)} FOREIGN KEY (${fk.columns.map(qi).join(', ')}) REFERENCES `;
  if (qualifyRef || (fk.refDb && fk.refDb !== childDb)) s += `${qi(fk.refDb)}.`;
  s += `${qi(fk.refTable)} (${fk.refColumns.map(qi).join(', ')})`;
  if (fk.onDelete && fk.onDelete !== 'RESTRICT') s += ` ON DELETE ${fk.onDelete}`;
  if (fk.onUpdate && fk.onUpdate !== 'RESTRICT') s += ` ON UPDATE ${fk.onUpdate}`;
  return s;
}

// priorytety operatorów jak w MariaDB (Item::precedence) – nawiasy tylko gdy potrzebne
const PREC = { LOWEST: 0, ASSIGN: 1, OR: 2, XOR: 3, AND: 4, NOT: 5, CMP: 6, BETWEEN: 7, IN: 8, BITOR: 9, BITAND: 10, SHIFT: 11, INTERVAL: 12, ADD: 13, MUL: 14, BITXOR: 15, NEG: 17, COLLATE: 18, DEFAULT: 19 };
function precOf(n) {
  if (!n) return PREC.DEFAULT;
  switch (n.type) {
    case 'assign': return PREC.ASSIGN;
    case 'logic': return n.op === 'OR' ? PREC.OR : n.op === 'XOR' ? PREC.XOR : PREC.AND;
    case 'not': return PREC.NOT;
    case 'cmp': case 'is': case 'quantified': return PREC.CMP;
    case 'between': return PREC.BETWEEN;
    case 'in': case 'like': case 'regexp': return PREC.IN;
    case 'arith':
      if (n.op === '|') return PREC.BITOR;
      if (n.op === '&') return PREC.BITAND;
      if (n.op === '<<' || n.op === '>>') return PREC.SHIFT;
      if (n.op === '+' || n.op === '-') return PREC.ADD;
      if (n.op === '^') return PREC.BITXOR;
      return PREC.MUL;
    case 'dateadd': return PREC.ADD;
    case 'unary': return PREC.NEG;
    case 'collate': case 'binary': return PREC.COLLATE;
    case 'paren': return precOf(n.expr);
    default: return PREC.DEFAULT;
  }
}
function par(n, parentPrec, opts) {
  const s = printExpr(n, opts);
  return precOf(n) < parentPrec ? `(${s})` : s;
}
const LOGIC_NAMES = { AND: 'and', OR: 'or', XOR: 'xor' };

// opts.col(node) -> tekst kolumny; domyślnie `kolumna`
export function printExpr(n, opts = {}) {
  const P = (x) => printExpr(x, opts);
  if (!n) return '';
  switch (n.type) {
    case 'num': return String(n.value);
    case 'str': return (n.introducer ? n.introducer : '') + qsShow(n.value);
    case 'hex': return n.quoted ? `X'${n.value}'` : `0x${n.value}`;
    case 'bitlit': return `b'${n.value}'`;
    case 'null': return 'NULL';
    case 'bool': return n.value ? '1' : '0';
    case 'paren': return P(n.expr);
    case 'var': return '@' + qi(n.name);
    case 'sysvar': return '@@' + n.name;
    case 'col': return opts.col ? opts.col(n) : [n.db, n.table, n.name].filter(Boolean).map(qi).join('.');
    case 'logic': { const p = precOf(n); return `${par(n.left, p, opts)} ${LOGIC_NAMES[n.op] || n.op.toLowerCase()} ${par(n.right, p, opts)}`; }
    case 'not': return `!${par(n.expr, PREC.NEG, opts)}`;
    case 'is': return `${par(n.expr, PREC.CMP, opts)} is ${n.not ? 'not ' : ''}${n.what.toLowerCase()}`;
    case 'cmp': return `${par(n.left, PREC.CMP, opts)} ${n.op === '!=' ? '<>' : n.op} ${par(n.right, PREC.CMP + 1, opts)}`;
    case 'quantified': return `${par(n.left, PREC.CMP, opts)} ${n.op === '!=' ? '<>' : n.op} ${n.quant.toLowerCase()} (${opts.subquery ? opts.subquery(n.query) : 'subquery'})`;
    case 'in': return `${par(n.expr, PREC.IN, opts)} ${n.not ? 'not ' : ''}in (${n.query ? (opts.subquery ? opts.subquery(n.query) : 'subquery') : n.list.map(P).join(',')})`;
    case 'between': return `${par(n.expr, PREC.BETWEEN, opts)} ${n.not ? 'not ' : ''}between ${par(n.low, PREC.BETWEEN, opts)} and ${par(n.high, PREC.BETWEEN, opts)}`;
    case 'like': return `${par(n.expr, PREC.IN, opts)} ${n.not ? 'not ' : ''}like ${par(n.pattern, PREC.IN + 1, opts)}${n.escape ? ' escape ' + P(n.escape) : ''}`;
    case 'regexp': return `${par(n.expr, PREC.IN, opts)} ${n.not ? 'not ' : ''}regexp ${par(n.pattern, PREC.IN + 1, opts)}`;
    case 'arith': { const p = precOf(n); const op = n.op === 'MOD' ? '%' : n.op; return `${par(n.left, p, opts)} ${op} ${par(n.right, p + 1, opts)}`; }
    case 'unary': return `${n.op}${par(n.expr, PREC.NEG, opts)}`;
    case 'uplus': return P(n.expr);
    case 'binary': return `cast(${P(n.expr)} as char charset binary)`;
    case 'collate': return `${par(n.expr, PREC.COLLATE, opts)} collate ${n.collation}`;
    case 'case': {
      let s = 'case';
      if (n.operand) s += ' ' + P(n.operand);
      for (const w of n.whens) s += ` when ${P(w.when)} then ${P(w.then)}`;
      if (n.else) s += ` else ${P(n.else)}`;
      return s + ' end';
    }
    case 'cast': return `cast(${P(n.expr)} as ${castName(n.to)})`;
    case 'convert_using': return `convert(${P(n.expr)} using ${n.charset})`;
    case 'dateadd': return `${par(n.date, PREC.INTERVAL, opts)} ${n.sub ? '-' : '+'} interval ${P(n.interval.expr)} ${n.interval.unit.toLowerCase()}`;
    case 'subquery': return opts.subquery ? `(${opts.subquery(n.query)})` : '(subquery)';
    case 'exists': return opts.subquery ? `exists(${opts.subquery(n.query)})` : 'exists(subquery)';
    case 'row': return `(${n.items.map(P).join(',')})`;
    case 'default': return n.col ? `default(${P(n.col)})` : 'default';
    case 'typedlit': return `${n.kind} ${qsShow(n.value)}`;
    case 'func': {
      const name0 = (n.name || '').toLowerCase();
      const name = FUNC_PRINT[name0] || name0;
      if (n.star && name === 'count') return 'count(0)';
      if (n.noParens && ['current_timestamp', 'current_date', 'current_time', 'current_user', 'localtime', 'localtimestamp'].includes(name)) return name + '()';
      if (n.star) return `${name}(*)`;
      if (name === 'trim' && n.trimRem) return `trim(${n.trimMode.toLowerCase()} ${P(n.trimRem)} from ${P(n.args[0])})`;
      const args = n.args.map(P).join(',');
      return `${name}(${n.distinct ? 'distinct ' : ''}${args})`;
    }
    case 'assign': return `@${n.name} := ${P(n.expr)}`;
    default: return '?';
  }
}
const FUNC_PRINT = { upper: 'ucase', lower: 'lcase', substring: 'substr', mid: 'substr', length: 'octet_length', now: 'current_timestamp', localtime: 'current_timestamp',
  localtimestamp: 'current_timestamp', current_date: 'curdate', current_time: 'curtime', character_length: 'char_length', position: 'locate', ceiling: 'ceiling', pow: 'pow', power: 'pow',
  sessionuser: 'user', session_user: 'user', system_user: 'user', schema: 'database', day: 'dayofmonth', std: 'std', stddev: 'std', stddev_pop: 'std', var_pop: 'variance', lcase: 'lcase', ucase: 'ucase' };
function castName(t) {
  switch (t.base) {
    case 'SIGNED': return 'signed';
    case 'UNSIGNED': return 'unsigned';
    case 'DECIMAL': return `decimal(${t.prec || 10},${t.scale || 0})`;
    case 'CHAR': return t.len ? `char(${t.len})` : 'char';
    case 'BINARY': return t.len ? `binary(${t.len})` : 'binary';
    case 'DATETIME': return t.fsp ? `datetime(${t.fsp})` : 'datetime';
    case 'TIME': return t.fsp ? `time(${t.fsp})` : 'time';
    default: return String(t.base).toLowerCase();
  }
}

// wyrażenie w komunikacie błędu (np. 1690): kolumny w pełni kwalifikowane
export function printForError(n, resolveCol) {
  return printExpr(n, { col: (c) => (resolveCol ? resolveCol(c) : qi(c.name)) });
}
