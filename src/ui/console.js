// Wiersz polecenia Windows / powłoka XAMPP oraz klient MariaDB (mysql.exe) w trybie tekstowym.

import { h, clear } from './dom.js';
import { state, vfs, serverChanged, USER_NAME, PC_NAME, HOME, mysqlRunning, on } from './store.js';
import { splitStatements } from '../engine/lexer.js';
import { mysqlDump } from '../engine/dump.js';

const VERSION_LINE = 'mysql  Ver 15.1 Distrib 10.4.32-MariaDB, for Win64 (AMD64), source revision c4143f909528e3fab0677a28631d10389354c491';
const NOT_RECOGNIZED = (c) => `'${c}' nie jest rozpoznawane jako polecenie wewnętrzne lub zewnętrzne,\nprogram wykonywalny lub plik wsadowy.`;

// ================================================================ terminal (wyjście + linia wejścia)
class Terminal {
  constructor() {
    this.out = h('pre.term-out');
    this.promptEl = h('span.term-prompt');
    this.input = h('input.term-in', { type: 'text', spellcheck: 'false', autocomplete: 'off', autocapitalize: 'off', 'aria-label': 'Wiersz poleceń' });
    this.line = h('div.term-line', this.promptEl, this.input);
    this.el = h('div.term', this.out, this.line);
    this.history = [];
    this.hpos = -1;
    this.onLine = null;
    this.onCtrlC = null;
    this.password = false;
    this.nodes = 0;
    this.el.addEventListener('mouseup', () => {
      const sel = window.getSelection();
      if (!sel || sel.isCollapsed) this.focus();
    });
    this.input.addEventListener('keydown', (e) => this.onKey(e));
    this.input.addEventListener('paste', (e) => this.onPaste(e));
  }

  focus() { this.input.focus({ preventScroll: true }); this.scroll(); }
  scroll() { this.el.scrollTop = this.el.scrollHeight; }

  write(text, cls = null) {
    if (text === '' || text === null || text === undefined) return;
    const node = cls ? h('span.' + cls, String(text)) : document.createTextNode(String(text));
    this.out.appendChild(node);
    this.nodes++;
    if (this.nodes > 3000) {
      for (let i = 0; i < 500 && this.out.firstChild; i++) this.out.removeChild(this.out.firstChild);
      this.nodes -= 500;
    }
    this.scroll();
  }
  writeln(text = '', cls = null) { this.write(String(text) + '\n', cls); }
  clearScreen() { clear(this.out); this.nodes = 0; }
  setPrompt(p) { this.promptEl.textContent = p; }
  setPassword(on) {
    this.password = on;
    this.input.type = on ? 'password' : 'text';
    this.input.classList.toggle('pw', on);
  }
  setBusy(b) { this.line.style.visibility = b ? 'hidden' : ''; }

  submit(value) {
    const shown = this.password ? '*'.repeat(value.length) : value;
    this.write(this.promptEl.textContent + shown + '\n');
    if (!this.password && value.trim() !== '') {
      if (this.history[this.history.length - 1] !== value) this.history.push(value);
      if (this.history.length > 200) this.history.shift();
    }
    this.hpos = -1;
    this.input.value = '';
    if (this.onLine) this.onLine(value);
  }

  onKey(e) {
    if (e.key === 'Enter') { e.preventDefault(); this.submit(this.input.value); return; }
    if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      if (this.password || !this.history.length) return;
      e.preventDefault();
      if (e.key === 'ArrowUp') this.hpos = this.hpos < 0 ? this.history.length - 1 : Math.max(0, this.hpos - 1);
      else this.hpos = this.hpos < 0 ? -1 : this.hpos + 1;
      if (this.hpos >= this.history.length) this.hpos = -1;
      this.input.value = this.hpos < 0 ? '' : this.history[this.hpos];
      setTimeout(() => this.input.setSelectionRange(this.input.value.length, this.input.value.length), 0);
      return;
    }
    if (e.key === 'Escape') { e.preventDefault(); this.input.value = ''; return; }
    if (e.key === 'Tab') { e.preventDefault(); return; }
    if ((e.key === 'c' || e.key === 'C') && e.ctrlKey && this.input.selectionStart === this.input.selectionEnd) {
      e.preventDefault();
      this.write(this.promptEl.textContent + this.input.value + '^C\n');
      this.input.value = '';
      if (this.onCtrlC) this.onCtrlC();
    }
  }

  onPaste(e) {
    const text = (e.clipboardData || window.clipboardData).getData('text');
    if (!text || !/[\r\n]/.test(text)) return;
    e.preventDefault();
    const lines = text.replace(/\r\n?/g, '\n').split('\n');
    const before = this.input.value.slice(0, this.input.selectionStart);
    const after = this.input.value.slice(this.input.selectionEnd);
    lines[0] = before + lines[0];
    lines[lines.length - 1] += after;
    const last = lines.pop();
    for (const l of lines) { this.input.value = l; this.submit(l); }
    this.input.value = last;
  }
}

// ================================================================ pomocnicze
function splitArgs(s) {
  const out = [];
  let cur = '';
  let q = false;
  let has = false;
  for (const c of s) {
    if (c === '"') { q = !q; has = true; continue; }
    if (!q && /\s/.test(c)) { if (has || cur) out.push(cur); cur = ''; has = false; continue; }
    cur += c;
    has = true;
  }
  if (has || cur) out.push(cur);
  return out;
}

function fmtThousands(n) { return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, '\u00a0'); }
function dosDate(ms) {
  const d = new Date(ms);
  const p = (x) => String(x).padStart(2, '0');
  return `${p(d.getDate())}.${p(d.getMonth() + 1)}.${d.getFullYear()}  ${p(d.getHours())}:${p(d.getMinutes())}`;
}

const strLen = (s) => [...s].length;
function cell(v) { return v === null || v === undefined ? 'NULL' : String(v); }

export function asciiTable(columns, rows) {
  const w = columns.map((c) => strLen(c.name));
  const vals = rows.map((r) => r.map(cell));
  for (const r of vals) r.forEach((v, i) => { const l = Math.max(...v.split('\n').map(strLen)); if (l > w[i]) w[i] = l; });
  const sep = '+' + w.map((x) => '-'.repeat(x + 2)).join('+') + '+';
  const L = [sep, '|' + columns.map((c, i) => ' ' + c.name + ' '.repeat(w[i] - strLen(c.name)) + ' ').join('|') + '|', sep];
  for (const r of vals) {
    L.push('|' + r.map((v, i) => {
      const pad = ' '.repeat(Math.max(0, w[i] - strLen(v)));
      return ' ' + (columns[i].numeric ? pad + v : v + pad) + ' ';
    }).join('|') + '|');
  }
  L.push(sep);
  return L.join('\n');
}

function verticalTable(columns, rows) {
  const w = Math.max(...columns.map((c) => strLen(c.name)));
  const L = [];
  rows.forEach((r, i) => {
    L.push(`*************************** ${i + 1}. row ***************************`);
    columns.forEach((c, j) => L.push(' '.repeat(w - strLen(c.name)) + c.name + ': ' + cell(r[j])));
  });
  return L.join('\n');
}

const secs = (r) => `(${(Math.max(0, r.timeMs || 0) / 1000).toFixed(3)} sec)`;
const warnSuffix = (n) => (n ? `, ${n} warning${n === 1 ? '' : 's'}` : '');

// ================================================================ klient mysql
class MysqlClient {
  constructor(shell, opts) {
    this.shell = shell;
    this.term = shell.term;
    this.opts = opts;
    this.done = false;
    this.buffer = '';
    this.scan = { q: null, comment: false };
    this.delimiter = ';';
    this.showWarnings = false;
    this.session = null;
    this.lastDb = null;
  }

  start() {
    if (this.opts.askPassword) {
      this.state = 'password';
      this.term.setPassword(true);
      this.term.setPrompt('Enter password: ');
      return;
    }
    this.connect(this.opts.password);
  }

  w(s, cls) { this.term.writeln(s, cls); }

  connect(password) {
    const o = this.opts;
    if (!mysqlRunning()) {
      this.w(`ERROR 2002 (HY000): Can't connect to MySQL server on '${o.host}' (10061)`);
      this.finish();
      return;
    }
    if (!['localhost', '127.0.0.1', '::1', '.'].includes(o.host.toLowerCase())) {
      this.w(`ERROR 2005 (HY000): Unknown MySQL server host '${o.host}' (11001)`);
      this.finish();
      return;
    }
    try {
      this.session = state.server.createSession({ user: o.user, host: 'localhost', password: password || '', checkPassword: true, kind: 'cli' });
    } catch (e) {
      this.w(`ERROR ${e.code} (${e.sqlstate}): ${e.message}`);
      if (e.code === 1045) this.hint(o.user === 'ODBC' ? 'Nie podałeś użytkownika – na Windows klient próbuje zalogować się jako ODBC. Użyj: mysql -u root' : 'Sprawdź nazwę użytkownika i hasło. W XAMPP konto root domyślnie nie ma hasła: mysql -u root');
      this.finish();
      return;
    }
    if (o.database) {
      const r = this.session.execute('USE `' + o.database.replace(/`/g, '``') + '`')[0];
      if (r.kind === 'error') {
        this.w(`ERROR ${r.error.code} (${r.error.sqlstate}): ${r.error.message}`);
        if (o.passwordArgWithSpace) this.hint(`Zapis „-p ${o.database}” oznacza: zapytaj o hasło, a potem użyj bazy „${o.database}”. Hasło podaje się bez spacji: -p${o.database} (albo samo -p).`);
        this.session.close();
        this.finish();
        return;
      }
    }
    if (o.execute !== null && o.execute !== undefined) {
      this.runBatch(o.execute, { file: null, tabs: !!o.fromFile });
      this.session.close();
      this.finish();
      return;
    }
    this.w('Welcome to the MariaDB monitor.  Commands end with ; or \\g.');
    this.w(`Your MariaDB connection id is ${this.session.id}`);
    this.w('Server version: 10.4.32-MariaDB mariadb.org binary distribution');
    this.w('');
    this.w('Copyright (c) 2000, 2018, Oracle, MariaDB Corporation Ab and others.');
    this.w('');
    this.w("Type 'help;' or '\\h' for help. Type '\\c' to clear the current input statement.");
    this.w('');
    this.shell.setTitleSuffix(this.opts.cmdline);
    this.prompt();
  }

  hint(text) { this.term.writeln('   » ' + text, 'hint'); }

  finish() {
    this.done = true;
    this.term.setPassword(false);
    this.shell.setTitleSuffix(null);
  }

  dbName() {
    if (this.session && !this.session.closed) this.lastDb = this.session.currentDb;
    return this.lastDb;
  }

  prompt() {
    if (this.done) return;
    if (!this.buffer.trim()) {
      const db = this.dbName();
      this.term.setPrompt(`MariaDB [${db || '(none)'}]> `);
      return;
    }
    const s = this.scan;
    if (s.comment) this.term.setPrompt('   /*> ');
    else if (s.q === "'") this.term.setPrompt("    '> ");
    else if (s.q === '"') this.term.setPrompt('    "> ');
    else if (s.q === '`') this.term.setPrompt('    `> ');
    else this.term.setPrompt('    -> ');
  }

  onLine(line) {
    if (this.state === 'password') {
      this.state = null;
      this.term.setPassword(false);
      this.connect(line);
      return;
    }
    this.processLine(line);
    if (!this.done) this.prompt();
  }

  onCtrlC() {
    this.w('Ctrl-C -- exit!');
    this.quit();
  }

  quit() {
    this.w('Bye');
    if (this.session) this.session.close();
    this.finish();
  }

  // komendy klienta rozpoznawane na początku pustego bufora
  namedCommand(line) {
    const m = /^\s*([a-zA-Z?]+)(?:\s+(.*?))?\s*$/.exec(line);
    if (!m) return false;
    const cmd = m[1].toLowerCase();
    let arg = (m[2] || '').trim();
    const stripDelim = (a) => (a.endsWith(this.delimiter) ? a.slice(0, -this.delimiter.length).trim() : a.endsWith(';') ? a.slice(0, -1).trim() : a);
    switch (cmd) {
      case 'quit': case 'exit':
        if (arg && stripDelim(arg) !== '') return false;
        this.quit(); return true;
      case 'use': this.cmdUse(stripDelim(arg)); return true;
      case 'source': this.cmdSource(stripDelim(arg)); return true;
      case 'status': if (stripDelim(arg)) return false; this.cmdStatus(); return true;
      case 'help': case '?':
        if (arg && stripDelim(arg)) return false;
        this.cmdHelp(); return true;
      case 'delimiter': this.cmdDelimiter(arg); return true;
      case 'clear': if (stripDelim(arg)) return false; this.buffer = ''; this.scan = { q: null, comment: false }; return true;
      case 'warnings': this.showWarnings = true; this.w('Show warnings enabled.'); return true;
      case 'nowarning': this.showWarnings = false; this.w('Show warnings disabled.'); return true;
      case 'connect': this.cmdConnect(stripDelim(arg)); return true;
      case 'tee': this.w('Logging to file \'' + (stripDelim(arg) || 'tee.log') + '\' (symulator: plik nie jest zapisywany)'); return true;
      case 'notee': this.w('Outfile disabled.'); return true;
      case 'pager': case 'nopager': this.w('PAGER set to stdout'); return true;
      case 'system': this.w("'system' command received, but the --enable-system-command option is off. Skipping."); return true;
      case 'charset': this.w('Charset changed'); return true;
      case 'prompt': this.w('Returning to default PROMPT of \\N [\\d]> '); return true;
      case 'rehash': return true;
      default: return false;
    }
  }

  backslash(c, rest) {
    switch (c) {
      case 'q': this.quit(); return 'stop';
      case 'c': this.buffer = ''; this.scan = { q: null, comment: false }; return 'stop';
      case 's': this.cmdStatus(); return 'stop';
      case 'h': case '?': this.cmdHelp(); return 'stop';
      case 'u': this.cmdUse(rest.trim().replace(/;$/, '')); return 'stop';
      case '.': this.cmdSource(rest.trim().replace(/;$/, '')); return 'stop';
      case 'd': this.cmdDelimiter(rest); return 'stop';
      case 'W': this.showWarnings = true; this.w('Show warnings enabled.'); return 'cont';
      case 'w': this.showWarnings = false; this.w('Show warnings disabled.'); return 'cont';
      case 'p': this.w('--------------'); this.w(this.buffer); this.w('--------------'); return 'cont';
      case 'r': this.cmdConnect(rest.trim()); return 'stop';
      case 't': this.w('Outfile disabled.'); return 'cont';
      case 'T': this.w('Logging to file (symulator: plik nie jest zapisywany)'); return 'stop';
      case 'C': this.w('Charset changed'); return 'stop';
      case 'e': this.w('Edytor zewnętrzny nie jest dostępny w symulatorze.'); return 'cont';
      case '#': return 'cont';
      default: return 'unknown';
    }
  }

  processLine(line) {
    if (!this.buffer.trim() && this.namedCommand(line)) return;
    let i = 0;
    const n = line.length;
    let segStart = 0;
    const s = this.scan;
    while (i < n) {
      const c = line[i];
      if (s.comment) {
        if (c === '*' && line[i + 1] === '/') { s.comment = false; i += 2; continue; }
        i++; continue;
      }
      if (s.q) {
        if (c === '\\' && s.q !== '`') { i += 2; continue; }
        if (c === s.q) { s.q = null; }
        i++; continue;
      }
      if (c === "'" || c === '"' || c === '`') { s.q = c; i++; continue; }
      if (c === '/' && line[i + 1] === '*' && line[i + 2] !== '!') { s.comment = true; i += 2; continue; }
      if (c === '#' || (c === '-' && line[i + 1] === '-' && (i + 2 >= n || /\s/.test(line[i + 2])))) { i = n; break; }
      if (c === '\\' && i + 1 < n) {
        const cmd = line[i + 1];
        if (cmd === 'g' || cmd === 'G') {
          this.buffer += line.slice(segStart, i);
          this.executeBuffer(cmd === 'G');
          if (this.done) return;
          i += 2; segStart = i; continue;
        }
        this.buffer += line.slice(segStart, i);
        const r = this.backslash(cmd, line.slice(i + 2));
        if (r === 'stop' || this.done) return;
        if (r === 'unknown') { this.w(`Unknown command '\\${cmd}'.`); }
        i += 2; segStart = i; continue;
      }
      if (line.startsWith(this.delimiter, i)) {
        this.buffer += line.slice(segStart, i);
        this.executeBuffer(false);
        if (this.done) return;
        i += this.delimiter.length; segStart = i;
        // reszta linii może być kolejną instrukcją albo komendą klienta
        const rest = line.slice(i);
        if (rest.trim() && !this.buffer.trim() && /^\s*(use|source|status|exit|quit|help|delimiter)\b/i.test(rest)) {
          if (this.namedCommand(rest)) return;
        }
        continue;
      }
      i++;
    }
    const tail = line.slice(segStart);
    if (this.buffer.trim() || tail.trim()) this.buffer += tail + '\n';
    else this.buffer = '';
  }

  ensureConnection() {
    if (this.session && !this.session.closed && mysqlRunning()) return true;
    this.w('ERROR 2006 (HY000): MySQL server has gone away');
    this.w('No connection. Trying to reconnect...');
    if (!mysqlRunning()) {
      this.w("ERROR 2002 (HY000): Can't connect to MySQL server on 'localhost' (10061)");
      this.w("ERROR: Can't connect to the server");
      this.w('');
      this.hint('Serwer MySQL jest zatrzymany – uruchom go w panelu XAMPP (przycisk Start przy MySQL).');
      return false;
    }
    const db = this.lastDb;
    try {
      this.session = state.server.createSession({ user: this.opts.user, host: 'localhost', kind: 'cli' });
    } catch (e) {
      this.w(`ERROR ${e.code} (${e.sqlstate}): ${e.message}`);
      return false;
    }
    if (db) this.session.execute('USE `' + db + '`');
    this.w(`Connection id:    ${this.session.id}`);
    this.w(`Current database: ${this.session.currentDb || '*** NONE ***'}`);
    this.w('');
    return true;
  }

  executeBuffer(vertical) {
    const text = this.buffer;
    this.buffer = '';
    this.scan = { q: null, comment: false };
    if (!text.trim()) { this.w('ERROR: No query specified'); this.w(''); return; }
    if (!this.ensureConnection()) return;
    this.runText(text, { vertical });
  }

  runText(text, { vertical = false, batch = false } = {}) {
    const results = this.session.execute(text);
    for (const r of results) this.printResult(r, { vertical, batch });
    serverChanged();
  }

  // tryb wsadowy (-e "…" albo mysql < plik.sql): bez „Query OK”, zatrzymanie na pierwszym błędzie
  runBatch(text, { file = null, tabs = false } = {}) {
    const { statements } = splitStatements(text, ';');
    for (const st of statements) {
      if (st.empty) continue;
      const results = this.session.execute(st.text);
      let failed = false;
      for (const r of results) {
        if (r.kind === 'error') {
          this.w(`ERROR ${r.error.code} (${r.error.sqlstate}) at line ${st.line}${file ? ` in file: '${file}'` : ''}: ${r.error.message}`);
          if (r.error.hint) this.hint(r.error.hint);
          failed = true;
          break;
        }
        if (r.kind === 'resultset' && r.columns.length) {
          if (tabs) { this.w(r.columns.map((c) => c.name).join('\t')); for (const row of r.rows) this.w(row.map((v) => (v === null ? 'NULL' : v)).join('\t')); }
          else if (r.rows.length) this.w(asciiTable(r.columns, r.rows));
        }
      }
      if (failed) break;
    }
    serverChanged();
  }

  printResult(r, { vertical = false, batch = false, source = null } = {}) {
    if (r.kind === 'error') {
      const where = source ? ` at line ${source.line} in file: '${source.file}'` : '';
      this.w(`ERROR ${r.error.code} (${r.error.sqlstate})${where}: ${r.error.message}`);
      if (r.error.hint) this.hint(r.error.hint);
      return;
    }
    const wc = r.warningCount || 0;
    if (r.kind === 'resultset') {
      if (r.columns.length && r.rows.length) this.w(vertical ? verticalTable(r.columns, r.rows) : asciiTable(r.columns, r.rows));
      if (!batch) this.w(r.rows.length ? `${r.rows.length} row${r.rows.length === 1 ? '' : 's'} in set${warnSuffix(wc)} ${secs(r)}` : `Empty set${warnSuffix(wc)} ${secs(r)}`);
    } else if (r.stmtType === 'use') {
      if (!batch) this.w('Database changed');
      this.showWarningList(r);
      return;
    } else if (!batch) {
      const n = r.affectedRows || 0;
      this.w(`Query OK, ${n} row${n === 1 ? '' : 's'} affected${warnSuffix(wc)} ${secs(r)}`);
      if (r.info) this.w(r.info);
    }
    if (!batch) this.w('');
    this.showWarningList(r);
  }

  showWarningList(r) {
    if (!this.showWarnings || !r.warnings || !r.warnings.length) return;
    for (const wn of r.warnings) this.w(`${wn.level} (Code ${wn.code}): ${wn.message}`);
  }

  cmdUse(db) {
    db = db.replace(/^`(.*)`$/, '$1');
    if (!db) { this.w('USE must be followed by a database name'); return; }
    if (!this.ensureConnection()) return;
    const r = this.session.execute('USE `' + db.replace(/`/g, '``') + '`')[0];
    if (r.kind === 'error') { this.printResult(r); return; }
    this.w('Database changed');
  }

  cmdDelimiter(arg) {
    const d = (arg || '').trim().split(/\s+/)[0];
    if (!d) { this.w('DELIMITER must be followed by a \'delimiter\' character or string'); return; }
    if (d.includes('\\')) { this.w('DELIMITER cannot contain a backslash character'); return; }
    this.delimiter = d;
  }

  cmdConnect(arg) {
    const [db] = arg.split(/\s+/).filter(Boolean);
    if (this.session) this.session.close();
    this.session = null;
    this.w('Connection id:    ' + (state.server.nextConnId));
    if (!mysqlRunning()) { this.w("ERROR 2002 (HY000): Can't connect to MySQL server on 'localhost' (10061)"); return; }
    this.session = state.server.createSession({ user: this.opts.user, host: 'localhost', kind: 'cli' });
    if (db) this.session.execute('USE `' + db + '`');
    this.w(`Current database: ${this.session.currentDb || '*** NONE ***'}`);
    this.w('');
  }

  cmdSource(file) {
    file = file.replace(/^['"](.*)['"]$/, '$1');
    if (!file) { this.w('Usage: \\. <filename> | source <filename>'); return; }
    const path = vfs.resolve(this.shell.cwd, file);
    const text = vfs.read(path);
    if (text === null || vfs.isDir(path)) { this.w(`ERROR: Failed to open file '${file}', error: 2`); this.hint(`Nie znaleziono pliku ${path}. Podaj pełną ścieżkę, np. source C:/Users/${USER_NAME}/Desktop/baza.sql`); return; }
    if (!this.ensureConnection()) return;
    const { statements } = splitStatements(text, ';');
    for (const st of statements) {
      if (st.empty) continue;
      const results = this.session.execute(st.text);
      let failed = false;
      for (const r of results) {
        this.printResult(r, { source: { line: st.line, file } });
        if (r.kind === 'error') { failed = true; break; }
      }
      if (failed) break;
    }
    serverChanged();
  }

  cmdStatus() {
    const s = this.session && !this.session.closed ? this.session : null;
    const up = Math.floor((Date.now() - state.server.startTime) / 1000);
    const upTxt = up >= 3600 ? `${Math.floor(up / 3600)} hour ${Math.floor((up % 3600) / 60)} min ${up % 60} sec` : up >= 60 ? `${Math.floor(up / 60)} min ${up % 60} sec` : `${up} sec`;
    const L = ['--------------', VERSION_LINE, '',
      `Connection id:\t\t${s ? s.id : ''}`, `Current database:\t${s && s.currentDb ? s.currentDb : ''}`, `Current user:\t\t${this.opts.user}@localhost`, 'SSL:\t\t\tNot in use',
      `Using delimiter:\t${this.delimiter}`, 'Server:\t\t\tMariaDB', 'Server version:\t\t10.4.32-MariaDB mariadb.org binary distribution', 'Protocol version:\t10',
      'Connection:\t\tlocalhost via TCP/IP', 'Server characterset:\tutf8mb4', 'Db     characterset:\tutf8mb4', 'Client characterset:\tcp852', 'Conn.  characterset:\tcp852', 'TCP port:\t\t3306',
      `Uptime:\t\t\t${upTxt}`, '', `Threads: ${Math.max(1, state.server.sessions.size)}  Questions: ${state.server.questions}  Slow queries: 0  Opens: 18  Flush tables: 1  Open tables: 11  Queries per second avg: ${(state.server.questions / Math.max(1, up)).toFixed(3)}`, '--------------', ''];
    for (const l of L) this.w(expandTabs(l));
  }

  cmdHelp() {
    const L = ['', 'General information about MariaDB can be found at', 'http://mariadb.org', '', 'List of all client commands:', "Note that all text commands must be first on line and end with ';'",
      "?         (\\?) Synonym for `help'.", 'clear     (\\c) Clear the current input statement.', 'connect   (\\r) Reconnect to the server. Optional arguments are db and host.',
      'delimiter (\\d) Set statement delimiter.', 'ego       (\\G) Send command to MariaDB server, display result vertically.', 'exit      (\\q) Exit mysql. Same as quit.',
      'go        (\\g) Send command to MariaDB server.', 'help      (\\h) Display this help.', "notee     (\\t) Don't write into outfile.", 'print     (\\p) Print current command.',
      'prompt    (\\R) Change your mysql prompt.', 'quit      (\\q) Quit mysql.', 'rehash    (\\#) Rebuild completion hash.', 'source    (\\.) Execute an SQL script file. Takes a file name as an argument.',
      'status    (\\s) Get status information from the server.', 'tee       (\\T) Set outfile [to_outfile]. Append everything into given outfile.', 'use       (\\u) Use another database. Takes database name as argument.',
      'charset   (\\C) Switch to another charset. Might be needed for processing binlog with multi-byte charsets.', 'warnings  (\\W) Show warnings after every statement.',
      "nowarning (\\w) Don't show warnings after every statement.", '', "For server side help, type 'help contents'", ''];
    for (const l of L) this.w(l);
  }
}

function expandTabs(s) {
  let out = '';
  for (const c of s) {
    if (c === '\t') { const n = 8 - (out.length % 8); out += ' '.repeat(n); } else out += c;
  }
  return out;
}

// ================================================================ wiersz polecenia
class Shell {
  constructor(app, term, win, mode) {
    this.app = app;
    this.term = term;
    this.win = win;
    this.mode = mode;
    this.cwd = mode === 'xampp' ? 'C:\\xampp' : HOME;
    this.client = null;
    this.baseTitle = mode === 'xampp' ? 'XAMPP for Windows' : 'Wiersz polecenia';
    term.onLine = (l) => this.onLine(l);
    term.onCtrlC = () => { if (this.client) { this.client.onCtrlC(); if (this.client.done) { this.client = null; } } this.prompt(false); };
    if (mode === 'xampp') {
      term.writeln('');
      term.writeln('Setting environment for using XAMPP for Windows.');
    } else {
      term.writeln('Wiersz polecenia systemu Windows (symulator)');
      term.writeln('Wpisz help, aby zobaczyć dostępne polecenia.');
      term.writeln('');
    }
    this.prompt(false);
  }

  setTitleSuffix(cmd) {
    const t = cmd ? `${this.baseTitle} - ${cmd}` : this.baseTitle;
    this.win.setTitle(t, this.baseTitle);
  }

  displayCwd() { return this.mode === 'xampp' && this.cwd.toLowerCase().startsWith('c:\\xampp') ? 'c' + this.cwd.slice(1) : this.cwd; }

  prompt(blank) {
    if (this.client && !this.client.done) { this.client.prompt(); return; }
    if (blank) this.term.writeln('');
    if (this.mode === 'xampp') {
      this.term.writeln(`${USER_NAME}@${PC_NAME} ${this.displayCwd()}`);
      this.term.setPrompt('# ');
    } else this.term.setPrompt(this.displayCwd() + '>');
  }

  onLine(line) {
    if (this.client) {
      this.client.onLine(line);
      if (this.client.done) { this.client = null; this.prompt(true); }
      return;
    }
    if (!line.trim()) { this.prompt(false); return; }
    this.noBlank = false;
    this.run(line.trim());
    if (this.client && !this.client.done) return;
    this.client = null;
    if (!this.closed) this.prompt(!this.noBlank);
  }

  out(s = '', cls) { this.term.writeln(s, cls); }

  findExe(name) {
    const base = name.replace(/^"|"$/g, '');
    const lower = base.toLowerCase().replace(/\.exe$/, '');
    const short = lower.split(/[\\/]/).pop();
    if (/[\\/]/.test(base)) {
      const p = vfs.resolve(this.cwd, base.toLowerCase().endsWith('.exe') ? base : base + '.exe');
      return vfs.exists(p) ? short : null;
    }
    const known = ['mysql', 'mariadb', 'mysqldump', 'mariadb-dump', 'mysqladmin', 'php'];
    if (!known.includes(short)) return null;
    const inBin = (dir) => vfs.exists(dir + '\\' + short + '.exe');
    if (inBin(this.cwd)) return short;
    if (this.mode === 'xampp' && (inBin('C:\\xampp\\mysql\\bin') || inBin('C:\\xampp\\php'))) return short;
    return null;
  }

  run(cmdline) {
    // przekierowanie wyjścia (mysqldump > plik.sql, echo > plik)
    let redirect = null;
    const rm = /^(.*?)\s*(>>?)\s*("[^"]+"|[^\s>]+)\s*$/.exec(cmdline);
    if (rm && !/^\s*mysql(\.exe)?\b/i.test(cmdline)) { cmdline = rm[1]; redirect = { append: rm[2] === '>>', file: rm[3].replace(/"/g, '') }; }
    const m = /^(\S+)(.*)$/.exec(cmdline);
    let cmd = m[1];
    let rest = m[2] || '';
    const lcmd = cmd.toLowerCase();
    // cd.. / cd\ bez spacji
    const cdm = /^(cd|chdir)([.\\/].*)$/i.exec(cmd);
    if (cdm) { cmd = cdm[1]; rest = cdm[2] + rest; return this.cd(rest.trim()); }
    if (/^[a-z]:$/i.test(cmd)) { if (lcmd !== 'c:') this.out('System nie może odnaleźć określonego dysku.'); return; }
    const capture = [];
    const write = redirect ? (s) => capture.push(s) : (s) => this.out(s);
    switch (lcmd) {
      case 'cd': case 'chdir': return this.cd(rest.trim());
      case 'cls': this.term.clearScreen(); this.noBlank = true; return;
      case 'dir': this.dir(rest.trim(), write); break;
      case 'echo': {
        const t = rest.replace(/^ /, '');
        if (/^\.?$/.test(rest) || rest === '.') write('');
        else if (/^\s*(on|off)\s*$/i.test(t)) { if (!redirect) this.out('ECHO jest włączone.'); }
        else write(t);
        break;
      }
      case 'echo.': write(''); break;
      case 'type': {
        const f = rest.trim().replace(/"/g, '');
        if (!f) { this.out('Składnia polecenia jest niepoprawna.'); return; }
        const p = vfs.resolve(this.cwd, f);
        const t = vfs.read(p);
        if (t === null) this.out(vfs.exists(p) ? '' : 'System nie może odnaleźć określonego pliku.');
        else write(t.replace(/\n$/, ''));
        break;
      }
      case 'help': this.help(); return;
      case 'exit': this.closed = true; this.win.close(); return;
      case 'ver': this.out(''); this.out('Windows [wersja 10.0.19045.3693] (symulator)'); return;
      case 'whoami': this.out(`${PC_NAME.toLowerCase()}\\${USER_NAME}`); return;
      case 'hostname': this.out(PC_NAME); return;
      case 'title': this.baseTitle = rest.trim() || this.baseTitle; this.setTitleSuffix(null); return;
      case 'date': case 'time': this.out(`Bieżąca ${lcmd === 'date' ? 'data' : 'godzina'}: ${lcmd === 'date' ? new Date().toLocaleDateString('pl-PL') : new Date().toLocaleTimeString('pl-PL')}`); return;
      case 'notepad': case 'notepad.exe': {
        const f = rest.trim().replace(/"/g, '');
        this.app.openNotepad(f ? vfs.resolve(this.cwd, f) : null);
        return;
      }
      case 'explorer': case 'explorer.exe': this.app.openExplorer(rest.trim() ? vfs.resolve(this.cwd, rest.trim().replace(/"/g, '')) : this.cwd); return;
      case 'start': {
        const a = rest.trim().replace(/"/g, '');
        if (/^https?:\/\//i.test(a) || /^localhost/i.test(a)) this.app.openBrowser(a);
        else if (/^notepad/i.test(a)) this.app.openNotepad(null);
        else if (a === '.' || !a) this.app.openExplorer(this.cwd);
        else if (vfs.isDir(vfs.resolve(this.cwd, a))) this.app.openExplorer(vfs.resolve(this.cwd, a));
        else if (vfs.exists(vfs.resolve(this.cwd, a))) this.app.openNotepad(vfs.resolve(this.cwd, a));
        else this.out(`System Windows nie może odnaleźć '${a}'. Upewnij się, że nazwa została wpisana prawidłowo, a następnie spróbuj ponownie.`);
        return;
      }
      default: {
        const exe = this.findExe(cmd);
        if (!exe) { this.out(NOT_RECOGNIZED(cmd)); return; }
        if (exe === 'mysql' || exe === 'mariadb') return this.startMysql(splitArgs(rest), cmdline);
        if (exe === 'mysqldump' || exe === 'mariadb-dump') { this.mysqldump(splitArgs(rest), write); break; }
        if (exe === 'php') { if (/-v|--version/.test(rest)) this.out('PHP 8.2.12 (cli) (built: Oct 24 2023 21:15:15) (ZTS Visual C++ 2019 x64)\nCopyright (c) The PHP Group\nZend Engine v4.2.12, Copyright (c) Zend Technologies'); else this.out('Symulator: interpreter PHP nie jest dostępny – ćwicz SQL w phpMyAdmin albo w konsoli mysql.'); return; }
        if (exe === 'mysqladmin') { this.out('Symulator: mysqladmin nie jest obsługiwany. Do zatrzymania/uruchomienia serwera użyj panelu XAMPP.'); return; }
        this.out(NOT_RECOGNIZED(cmd));
        return;
      }
    }
    if (redirect) {
      const p = vfs.resolve(this.cwd, redirect.file);
      const dir = vfs.dirname(p);
      if (!vfs.isDir(dir)) { this.out('System nie może odnaleźć określonej ścieżki.'); return; }
      const prev = redirect.append ? (vfs.read(p) || '') : '';
      vfs.write(p, prev + capture.join('\n') + (capture.length ? '\n' : ''));
    }
  }

  cd(arg) {
    arg = arg.replace(/^\/d\s+/i, '').replace(/"/g, '').trim();
    if (!arg) { this.out(this.cwd); return; }
    const target = vfs.resolve(this.cwd, arg);
    const canon = vfs.canonicalDir(target);
    if (!canon) { this.out('System nie może odnaleźć określonej ścieżki.'); return; }
    this.cwd = canon;
  }

  dir(arg, write) {
    const flags = (arg.match(/\/\w/g) || []).map((f) => f.toLowerCase());
    const path = arg.replace(/\/\w/g, '').replace(/"/g, '').trim();
    const target = path ? vfs.resolve(this.cwd, path) : this.cwd;
    let list = vfs.list(target);
    let dirPath = vfs.canonicalDir(target);
    let pattern = null;
    if (!list) {
      // dir plik.sql albo *.sql
      const d = vfs.dirname(target);
      pattern = vfs.basename(target);
      list = vfs.list(d);
      dirPath = vfs.canonicalDir(d);
      if (list) {
        const re = new RegExp('^' + pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.') + '$', 'i');
        list = list.filter((e) => re.test(e.name));
      }
      if (!list || !list.length) { write(' Wolumin w stacji C nie ma etykiety.'); write(' Numer seryjny woluminu: 6A2C-1F0B'); write(''); write(` Katalog: ${dirPath || d}`); write(''); write('Nie można odnaleźć pliku'); return; }
    }
    if (flags.includes('/b')) { for (const e of list) write(e.name); return; }
    write(' Wolumin w stacji C nie ma etykiety.');
    write(' Numer seryjny woluminu: 6A2C-1F0B');
    write('');
    write(` Katalog: ${dirPath}`);
    write('');
    let files = 0, dirs = 0, bytes = 0;
    const now = Date.now();
    if (!pattern && dirPath.length > 3) { write(`${dosDate(now)}    <DIR>          .`); write(`${dosDate(now)}    <DIR>          ..`); dirs += 2; }
    for (const e of list) {
      if (e.isDir) { write(`${dosDate(e.mtime || now)}    <DIR>          ${e.name}`); dirs++; }
      else { write(`${dosDate(e.mtime || now)}${fmtThousands(e.size || 0).padStart(18)} ${e.name}`); files++; bytes += e.size || 0; }
    }
    write(`${String(files).padStart(16)} plik(ów)${fmtThousands(bytes).padStart(15)} bajtów`);
    write(`${String(dirs).padStart(16)} katalog(ów)${fmtThousands(102345678848).padStart(16)} bajtów wolnych`);
  }

  parseMysqlArgs(args) {
    const o = { user: 'ODBC', password: null, askPassword: false, host: 'localhost', database: null, execute: null, version: false, help: false, error: null };
    for (let i = 0; i < args.length; i++) {
      const a = args[i];
      const next = () => { if (i + 1 >= args.length) { o.error = `mysql: option '${a}' requires an argument`; return null; } return args[++i]; };
      let m;
      if ((m = /^--user=(.*)$/.exec(a))) o.user = m[1];
      else if (a === '-u' || a === '--user') { const v = next(); if (v !== null) o.user = v; }
      else if ((m = /^-u(.+)$/.exec(a))) o.user = m[1];
      else if (a === '-p' || a === '--password') { o.askPassword = true; if (args[i + 1] && !args[i + 1].startsWith('-')) o.passwordArgWithSpace = true; }
      else if ((m = /^--password=(.*)$/.exec(a))) o.password = m[1];
      else if ((m = /^-p(.+)$/.exec(a))) o.password = m[1];
      else if (a === '-h' || a === '--host') { const v = next(); if (v !== null) o.host = v; }
      else if ((m = /^--host=(.*)$/.exec(a)) || (m = /^-h(.+)$/.exec(a))) o.host = m[1];
      else if (a === '-P' || a === '--port') next();
      else if (/^--port=/.test(a) || /^-P\d+$/.test(a)) { /* port */ }
      else if (a === '-D' || a === '--database') { const v = next(); if (v !== null) o.database = v; }
      else if ((m = /^--database=(.*)$/.exec(a)) || (m = /^-D(.+)$/.exec(a))) o.database = m[1];
      else if (a === '-e' || a === '--execute') { const v = next(); if (v !== null) o.execute = v; }
      else if ((m = /^--execute=(.*)$/.exec(a))) o.execute = m[1];
      else if ((m = /^-e(.+)$/.exec(a))) o.execute = m[1];
      else if (a === '-V' || a === '--version') o.version = true;
      else if (a === '-?' || a === '--help' || a === '-I') o.help = true;
      else if (/^--default-character-set=/.test(a) || a === '-t' || a === '--table' || a === '-v' || a === '-f' || a === '--force' || a === '--protocol=tcp') { /* bez znaczenia w symulatorze */ }
      else if (a.startsWith('-')) { o.error = `mysql: unknown option '${a}'`; break; }
      else if (o.database === null) o.database = a;
    }
    return o;
  }

  startMysql(args, cmdline) {
    // mysql -u root baza < plik.sql
    let input = null;
    const ri = args.indexOf('<');
    if (ri >= 0) { input = args[ri + 1] || ''; args = args.slice(0, ri).concat(args.slice(ri + 2)); }
    else { const k = args.findIndex((a) => a.startsWith('<')); if (k >= 0) { input = args[k].slice(1); args = args.slice(0, k).concat(args.slice(k + 1)); } }
    const o = this.parseMysqlArgs(args);
    if (input !== null) {
      const p = vfs.resolve(this.cwd, input);
      const t = vfs.read(p);
      if (!input || t === null) { this.out('System nie może odnaleźć określonego pliku.'); return; }
      o.execute = t;
      o.fromFile = true;
    }
    if (o.error) { this.out(o.error); return; }
    if (o.version) { this.out(VERSION_LINE); return; }
    if (o.help) {
      this.out(VERSION_LINE);
      this.out('Usage: mysql [OPTIONS] [database]');
      this.out('  -u, --user=name     User for login if not current user.');
      this.out('  -p, --password[=name]  Password to use when connecting to server. If password is not given it\'s asked from the tty.');
      this.out('  -h, --host=name     Connect to host.');
      this.out('  -D, --database=name Database to use.');
      this.out('  -e, --execute=name  Execute command and quit.');
      this.out('  -V, --version       Output version information and exit.');
      return;
    }
    o.cmdline = cmdline.replace(/^\S+/, (s) => s.split(/[\\/]/).pop().replace(/\.exe$/i, ''));
    this.client = new MysqlClient(this, o);
    this.client.start();
    if (this.client.done) this.client = null;
  }

  mysqldump(args, write) {
    let user = 'ODBC', pass = null, ask = false, dbs = false;
    const pos = [];
    for (let i = 0; i < args.length; i++) {
      const a = args[i];
      let m;
      if (a === '-u' || a === '--user') user = args[++i] || user;
      else if ((m = /^(?:-u|--user=)(.+)$/.exec(a))) user = m[1];
      else if (a === '-p' || a === '--password') ask = true;
      else if ((m = /^(?:-p|--password=)(.+)$/.exec(a))) pass = m[1];
      else if (a === '--databases' || a === '-B') dbs = true;
      else if (a.startsWith('-')) { /* pomijamy */ }
      else pos.push(a);
    }
    if (ask) { this.out('Enter password: '); }
    if (!pos.length) { this.out('Usage: mysqldump [OPTIONS] database [tables]'); this.out('OR     mysqldump [OPTIONS] --databases [OPTIONS] DB1 [DB2 DB3...]'); return; }
    if (!mysqlRunning()) { this.out("mysqldump: Got error: 2002: \"Can't connect to MySQL server on 'localhost' (10061)\" when trying to connect"); return; }
    let s;
    try { s = state.server.createSession({ user, host: 'localhost', password: pass || '', checkPassword: true }); } catch (e) {
      this.out(`mysqldump: Got error: ${e.code}: "${e.message}" when trying to connect`);
      return;
    }
    try {
      const db = state.server.getDb(pos[0]);
      if (!db) { this.out(`mysqldump: Got error: 1049: "Unknown database '${pos[0]}'" when selecting the database`); return; }
      write(mysqlDump(state.server, s, db.name, dbs ? null : (pos.length > 1 ? pos.slice(1) : null), { databases: dbs }).replace(/\n$/, ''));
    } finally { s.close(); }
  }

  help() {
    const L = ['Polecenia dostępne w symulatorze:', '',
      'CD        Wyświetla nazwę lub zmienia bieżący katalog (np. cd C:\\xampp\\mysql\\bin).', 'CLS       Czyści ekran.', 'DIR       Wyświetla listę plików i katalogów.',
      'ECHO      Wyświetla tekst.', 'EXIT      Zamyka okno.', 'TYPE      Wyświetla zawartość pliku tekstowego.', 'NOTEPAD   Otwiera Notatnik (np. notepad kwerendy.txt).', 'START     Otwiera adres w przeglądarce (np. start http://localhost/phpmyadmin).', '',
      'MYSQL     Klient bazy danych (w katalogu C:\\xampp\\mysql\\bin albo w powłoce XAMPP):', '            mysql -u root            – logowanie jako root bez hasła', '            mysql -u root -p         – z pytaniem o hasło', '            mysql -u jan -pHaslo123 sklep – od razu z hasłem i bazą',
      'MYSQLDUMP Eksport bazy do pliku: mysqldump -u root sklep > C:\\Users\\uczen\\Desktop\\sklep.sql'];
    for (const l of L) this.out(l);
  }
}

// ================================================================ okno
export function openConsole(app, { mode = 'cmd' } = {}) {
  const term = new Terminal();
  const win = app.wm.open({ title: mode === 'xampp' ? 'XAMPP for Windows' : 'Wiersz polecenia', icon: 'cmd', width: 780, height: 470, minWidth: 360, minHeight: 200, content: term.el, className: 'win-term', onFocus: () => setTimeout(() => term.focus(), 0) });
  const shell = new Shell(app, term, win, mode);
  const off = on('services', () => {});
  const origClose = win.onClose;
  win.onClose = () => { off(); if (shell.client && shell.client.session) shell.client.session.close(); if (origClose) origClose(); };
  setTimeout(() => term.focus(), 30);
  return win;
}
