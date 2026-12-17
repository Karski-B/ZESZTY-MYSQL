// Zapisuje oczekiwane wyniki przypadków testowych z prawdziwego serwera MariaDB (sesja w trybie XAMPP).
// Użycie: MARIADB_SOCKET=/ścieżka/mysql.sock MARIADB_MODULE=/ścieżka/node_modules/mariadb node tests/diff/capture.mjs [nazwa_przypadku]
import fs from 'node:fs';
import path from 'node:path';
import { splitStatements } from '../../src/engine/lexer.js';

const here = path.dirname(new URL(import.meta.url).pathname);
const modPath = process.env.MARIADB_MODULE ? path.join(process.env.MARIADB_MODULE, 'promise.js') : 'mariadb';
const mariadb = (await import(modPath)).default || (await import(modPath));

const XAMPP_INIT = "SET sql_mode='NO_ZERO_IN_DATE,NO_ZERO_DATE,NO_ENGINE_SUBSTITUTION', explicit_defaults_for_timestamp=0, NAMES utf8mb4 COLLATE utf8mb4_general_ci";

// różnice 10.11 -> 10.4 (wersja w XAMPP)
// 10.11 opisuje miejsce błędu nazwą klauzuli ('SELECT', 'WHERE'...), 10.4 starymi nazwami ('field list', 'where clause'...)
const PLACE_10_4 = { 'SELECT': 'field list', 'SET': 'field list', 'INSERT INTO': 'field list', 'VALUES': 'field list', 'UPDATE': 'field list', 'WHERE': 'where clause', 'FROM': 'from clause', 'ON': 'on clause', 'HAVING': 'having clause', 'ORDER BY': 'order clause', 'GROUP BY': 'group statement' };
const PLACES = Object.keys(PLACE_10_4).join('|');
function norm10_4(s) {
  if (typeof s !== 'string') return s;
  return s.replace(/utf8mb3/g, 'utf8').replace(/BINLOG MONITOR/g, 'REPLICATION CLIENT')
    .replace(new RegExp(`^(Unknown column '.*' in ')(${PLACES})'$`), (m, a, b) => `${a}${PLACE_10_4[b]}'`)
    .replace(new RegExp(`^(Column '.*' in )(${PLACES})( is ambiguous)$`), (m, a, b, c) => `${a}${PLACE_10_4[b]}${c}`);
}
// notatki, których 10.4 nie zgłasza (artefakty nowszej wersji)
const NOT_IN_10_4 = new Set([4173]);

async function runCase(conn, name) {
  const src = fs.readFileSync(path.join(here, 'cases', name + '.sql'), 'utf8');
  const { statements } = splitStatements(src);
  // każdy przypadek zaczyna od czystego stanu kont (bez użytkowników z poprzednich uruchomień)
  for (const [u, h] of await conn.query({ sql: "SELECT user, host FROM mysql.global_priv WHERE user NOT IN ('root', 'mysql', 'mariadb.sys', '', 'PUBLIC') AND IFNULL(JSON_VALUE(priv, '$.is_role'), 0) = 0", rowsAsArray: true })) {
    await conn.query(`DROP USER '${u}'@'${h}'`);
  }
  await conn.query('DROP DATABASE IF EXISTS difftest');
  await conn.query('CREATE DATABASE difftest');
  await conn.query('USE difftest');
  await conn.query(XAMPP_INIT);
  const out = [];
  for (const st of statements.filter((s) => !s.empty)) {
    const r = { sql: st.text };
    try {
      const res = await conn.query({ sql: st.text, rowsAsArray: true, typeCast: (col, next) => col.string() });
      if (Array.isArray(res)) {
        r.kind = 'resultset';
        r.columns = res.meta.map((m) => m.name());
        r.rows = res.map((row) => row.map((v) => (v === null ? null : norm10_4(String(v)))));
        if (/^\s*show\s+(index|keys|indexes)/i.test(st.text)) { const ig = r.columns.indexOf('Ignored'); if (ig >= 0) { r.columns.splice(ig, 1); r.rows.forEach((x) => x.splice(ig, 1)); } }
      } else {
        r.kind = 'ok';
        r.affectedRows = Number(res.affectedRows);
        r.insertId = Number(res.insertId);
      }
    } catch (e) {
      r.kind = 'error';
      r.error = { code: e.errno, message: norm10_4(e.sqlMessage || e.text || e.message) };
    }
    const w = await conn.query({ sql: 'SHOW WARNINGS', rowsAsArray: true, typeCast: (col) => col.string() });
    r.warnings = w.filter((x) => x[0] !== 'Error' && !NOT_IN_10_4.has(Number(x[1]))).map((x) => ({ level: x[0], code: Number(x[1]), message: norm10_4(x[2]) }));
    out.push(r);
  }
  fs.writeFileSync(path.join(here, 'expected', name + '.json'), JSON.stringify(out, null, 1));
  console.log(`zapisano ${name}: ${out.length} instrukcji`);
}

// foundRows: false – affectedRows jak w PHP/mysqli i konsoli (zmienione wiersze, nie dopasowane)
const conn = await mariadb.createConnection({ socketPath: process.env.MARIADB_SOCKET, user: 'root', multipleStatements: false, timezone: 'local', foundRows: false });
try {
  const only = process.argv[2];
  const names = fs.readdirSync(path.join(here, 'cases')).filter((f) => f.endsWith('.sql')).map((f) => f.slice(0, -4)).filter((n) => !only || n === only);
  for (const n of names) await runCase(conn, n);
  await conn.query('DROP DATABASE IF EXISTS difftest');
} finally {
  await conn.end();
}
