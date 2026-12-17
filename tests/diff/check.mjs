// Porównuje wyniki silnika symulatora z wynikami zapisanymi z prawdziwego MariaDB (tests/diff/expected).
// Użycie: node tests/diff/check.mjs [nazwa_przypadku] [--verbose]
import fs from 'node:fs';
import path from 'node:path';
import { Server } from '../../src/engine/server.js';
import { splitStatements } from '../../src/engine/lexer.js';

const here = path.dirname(new URL(import.meta.url).pathname);
const args = process.argv.slice(2);
const verbose = args.includes('--verbose');
const only = args.find((a) => !a.startsWith('--'));

export function runEngineCase(name) {
  const src = fs.readFileSync(path.join(here, 'cases', name + '.sql'), 'utf8');
  const srv = Server.createXampp();
  const s = srv.createSession({ user: 'root', host: 'localhost' });
  s.execute('CREATE DATABASE difftest; USE difftest');
  const { statements } = splitStatements(src);
  return statements.filter((x) => !x.empty).map((st) => {
    const r = s.execute(st.text)[0];
    // jak przy nagrywaniu: ostrzeżenia to wynik SHOW WARNINGS po instrukcji (bez wierszy Error)
    const w = s.execute('SHOW WARNINGS')[0];
    r.shownWarnings = w.rows.filter((x) => x[0] !== 'Error').map((x) => ({ level: x[0], code: Number(x[1]), message: x[2] }));
    return r;
  });
}

function cmp(exp, got) {
  const d = [];
  if (exp.kind !== got.kind) {
    d.push(`rodzaj: oczekiwano ${exp.kind}${exp.error ? ` (${exp.error.code} ${exp.error.message})` : ''}, jest ${got.kind}${got.error ? ` (${got.error.code} ${got.error.message})` : ''}`);
    return d;
  }
  if (exp.kind === 'error') {
    // znana różnica wersji: MariaDB 10.4 przy ALTER TABLE ... ADD FOREIGN KEY podaje nazwę tabeli tymczasowej `#sql-...`,
    // a 10.11 (na której nagrywamy) – nazwę zmienianej tabeli
    if (exp.error.code === 1005 && /^ALTER/i.test(exp.sql)) got = { ...got, error: { ...got.error, message: got.error.message.replace(/`#sql-[0-9a-f_]+`/, () => (/`\.(`[^`]+`)/.exec(exp.error.message) || [])[1] || '') } };
    if (exp.error.code !== got.error.code || exp.error.message !== got.error.message) d.push(`błąd: oczekiwano ${exp.error.code} ${exp.error.message}\n            jest ${got.error.code} ${got.error.message}`);
  } else if (exp.kind === 'resultset') {
    // Cardinality w SHOW INDEX to szacunek statystyk InnoDB (aktualizowany w tle) – nie porównujemy
    if (/^\s*show\s+(index|keys|indexes)\b/i.test(exp.sql)) {
      const ci = exp.columns.indexOf('Cardinality');
      if (ci >= 0) { exp = { ...exp, rows: exp.rows.map((r) => r.map((v, i) => (i === ci ? '*' : v))) }; got = { ...got, rows: got.rows.map((r) => r.map((v, i) => (i === ci ? '*' : v))) }; }
    }
    const gc = got.columns.map((c) => c.name);
    if (JSON.stringify(exp.columns) !== JSON.stringify(gc)) d.push(`kolumny: oczekiwano ${JSON.stringify(exp.columns)}, jest ${JSON.stringify(gc)}`);
    if (JSON.stringify(exp.rows) !== JSON.stringify(got.rows)) {
      const n = Math.max(exp.rows.length, got.rows.length);
      for (let i = 0; i < n && d.length < 8; i++) if (JSON.stringify(exp.rows[i]) !== JSON.stringify(got.rows[i])) d.push(`wiersz ${i + 1}: oczekiwano ${JSON.stringify(exp.rows[i])}, jest ${JSON.stringify(got.rows[i])}`);
    }
  } else {
    if (exp.affectedRows !== got.affectedRows) d.push(`affectedRows: oczekiwano ${exp.affectedRows}, jest ${got.affectedRows}`);
    if (exp.insertId !== (got.insertId || 0)) d.push(`insertId: oczekiwano ${exp.insertId}, jest ${got.insertId}`);
  }
  const ew = JSON.stringify(exp.warnings || []);
  const gw = JSON.stringify(got.shownWarnings || []);
  if (ew !== gw) d.push(`ostrzeżenia: oczekiwano ${ew}\n            jest ${gw}`);
  return d;
}

export function checkCase(name) {
  const expected = JSON.parse(fs.readFileSync(path.join(here, 'expected', name + '.json'), 'utf8'));
  const got = runEngineCase(name);
  const fails = [];
  expected.forEach((e, i) => {
    const g = got[i];
    if (!g) { fails.push({ sql: e.sql, diffs: ['brak wyniku'] }); return; }
    const diffs = cmp(e, g);
    if (diffs.length) fails.push({ sql: e.sql, diffs });
  });
  return { total: expected.length, fails };
}

if (process.argv[1] && process.argv[1].endsWith('check.mjs')) {
  const names = fs.readdirSync(path.join(here, 'expected')).filter((f) => f.endsWith('.json')).map((f) => f.slice(0, -5)).filter((n) => !only || n === only);
  let total = 0, failed = 0;
  for (const n of names) {
    const r = checkCase(n);
    total += r.total; failed += r.fails.length;
    console.log(`${r.fails.length ? '✗' : '✓'} ${n}: ${r.total - r.fails.length}/${r.total}`);
    for (const f of r.fails.slice(0, verbose ? 1000 : 15)) {
      console.log(`  ▸ ${f.sql.replace(/\s+/g, ' ').slice(0, 160)}`);
      for (const d of f.diffs) console.log('      ' + d);
    }
  }
  console.log(`\nRazem: ${total - failed}/${total} zgodnych`);
  process.exitCode = failed ? 1 : 0;
}
