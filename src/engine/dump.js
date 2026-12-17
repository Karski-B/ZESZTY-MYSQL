// Zrzut SQL baz danych: format eksportu phpMyAdmin 5.2 (po polsku) oraz format mysqldump (MariaDB 10.4).

import { qi } from './printer.js';
import { columnSql, indexSql } from './ddl.js';
import { fkText } from './printer.js';
import { columnStaticType, STRING_BASES, INT_INFO } from './types.js';
import { formatValue } from './server.js';
import { charsetOfCollation } from './collation.js';

const MONTHS_PL = ['Sty', 'Lut', 'Mar', 'Kwi', 'Maj', 'Cze', 'Lip', 'Sie', 'Wrz', 'Paź', 'Lis', 'Gru'];
const p2 = (n) => String(n).padStart(2, '0');

// literał SQL dla wartości kolumny (jak w eksporcie phpMyAdmin: liczby bez apostrofów)
export function sqlLiteral(v, col) {
  if (v === null || v === undefined) return 'NULL';
  const t = columnStaticType(col);
  const s = formatValue(v, { ...t, col: null });
  const b = col.type.base;
  if (INT_INFO[b] || b === 'decimal' || b === 'float' || b === 'double' || b === 'year') return s;
  if (b === 'bit') return `b'${Number(v).toString(2)}'`;
  return "'" + String(s).replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/\n/g, '\\n').replace(/\r/g, '\\r').replace(/\0/g, '\\0').replace(/\x1a/g, '\\Z') + "'";
}

function tablesOf(db, only) {
  const all = [...db.tables.values()].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  return only ? all.filter((t) => only.some((n) => n.toLowerCase() === t.name)) : all;
}

function viewSql(session, db, v) {
  const r = session.execute(`SHOW CREATE VIEW ${qi(db.name)}.${qi(v.name)}`)[0];
  if (r.kind === 'resultset' && r.rows[0]) return r.rows[0][1];
  return `CREATE VIEW ${qi(v.name)} AS ${v.queryText}`;
}

// CREATE TABLE bez kluczy i AUTO_INCREMENT (phpMyAdmin dodaje je później przez ALTER TABLE)
function pmaCreate(t, { ifNotExists = false } = {}) {
  const parts = t.columns.map((c) => '  ' + columnSql({ ...c, autoIncrement: false, default: c.autoIncrement ? { kind: 'none' } : c.default }, t));
  for (const c of t.checks) parts.push(`  CONSTRAINT ${qi(c.name)} CHECK (${c.text || ''})`);
  let s = `CREATE TABLE ${ifNotExists ? 'IF NOT EXISTS ' : ''}${qi(t.name)} (\n${parts.join(',\n')}\n) ENGINE=${t.engine} DEFAULT CHARSET=${charsetOfCollation(t.collation)} COLLATE=${t.collation}`;
  if (t.rowFormat) s += ` ROW_FORMAT=${t.rowFormat}`;
  if (t.comment) s += ` COMMENT=${"'" + t.comment.replace(/'/g, "''") + "'"}`;
  return s + ';';
}

function insertBlock(t, rows, { complete = true, ignore = false } = {}) {
  if (!rows.length) return '';
  const cols = t.columns;
  const head = `INSERT ${ignore ? 'IGNORE ' : ''}INTO ${qi(t.name)} ${complete ? '(' + cols.map((c) => qi(c.name)).join(', ') + ') ' : ''}VALUES\n`;
  const out = [];
  let chunk = [];
  let size = 0;
  for (const r of rows) {
    const line = '(' + cols.map((c, i) => sqlLiteral(r[i], c)).join(', ') + ')';
    chunk.push(line);
    size += line.length;
    if (size > 50000) { out.push(head + chunk.join(',\n') + ';'); chunk = []; size = 0; }
  }
  if (chunk.length) out.push(head + chunk.join(',\n') + ';');
  return out.join('\n');
}

/**
 * Eksport w formacie phpMyAdmin.
 * dbs: [{ name, tables?: [nazwy] }]
 * opts: { structure, data, dropTable, createDb, ifNotExists, phpVersion, host }
 */
export function pmaDump(server, session, dbs, opts = {}) {
  const o = { structure: true, data: true, dropTable: false, createDb: false, ifNotExists: false, ...opts };
  const now = o.date || new Date();
  const L = [];
  L.push('-- phpMyAdmin SQL Dump', '-- version 5.2.1', '-- https://www.phpmyadmin.net/', '--', '-- Host: 127.0.0.1',
    `-- Czas generowania: ${p2(now.getDate())} ${MONTHS_PL[now.getMonth()]} ${now.getFullYear()}, ${p2(now.getHours())}:${p2(now.getMinutes())}`,
    '-- Wersja serwera: 10.4.32-MariaDB', '-- Wersja PHP: 8.2.12', '',
    'SET SQL_MODE = "NO_AUTO_VALUE_ON_ZERO";', 'START TRANSACTION;', 'SET time_zone = "+00:00";', '', '',
    '/*!40101 SET @OLD_CHARACTER_SET_CLIENT=@@CHARACTER_SET_CLIENT */;', '/*!40101 SET @OLD_CHARACTER_SET_RESULTS=@@CHARACTER_SET_RESULTS */;',
    '/*!40101 SET @OLD_COLLATION_CONNECTION=@@COLLATION_CONNECTION */;', '/*!40101 SET NAMES utf8mb4 */;', '');
  for (const spec of dbs) {
    const db = server.getDb(spec.name);
    if (!db) continue;
    L.push('--', `-- Baza danych: ${qi(db.name)}`, '--');
    if (o.createDb) {
      L.push(`CREATE DATABASE IF NOT EXISTS ${qi(db.name)} DEFAULT CHARACTER SET ${charsetOfCollation(db.collation)} COLLATE ${db.collation};`, `USE ${qi(db.name)};`);
    }
    L.push('');
    const objs = tablesOf(db, spec.tables);
    const tables = objs.filter((t) => t.kind === 'BASE TABLE');
    const views = objs.filter((t) => t.kind === 'VIEW');
    const struct = (t) => (spec.structure ? spec.structure.includes(t.name) : o.structure);
    const data = (t) => (spec.data ? spec.data.includes(t.name) : o.data);
    for (const t of tables) {
      if (struct(t)) {
        L.push('-- --------------------------------------------------------', '', '--', `-- Struktura tabeli dla tabeli ${qi(t.name)}`, '--', '');
        if (o.dropTable) L.push(`DROP TABLE IF EXISTS ${qi(t.name)};`);
        L.push(pmaCreate(t, o), '');
      }
      if (data(t) && t.rows.length) {
        L.push('--', `-- Zrzut danych tabeli ${qi(t.name)}`, '--', '', insertBlock(t, t.rows), '');
      }
    }
    for (const v of views) {
      if (!struct(v)) continue;
      L.push('-- --------------------------------------------------------', '', '--', `-- Struktura widoku ${qi(v.name)}`, '--', '');
      L.push(`DROP TABLE IF EXISTS ${qi(v.name)};`, '', viewSql(session, db, v) + ';', '');
    }
    const withIdx = tables.filter((t) => struct(t) && t.indexes.length);
    if (withIdx.length) {
      L.push('--', '-- Indeksy dla zrzutów tabel', '--', '');
      for (const t of withIdx) {
        L.push('--', `-- Indeksy dla tabeli ${qi(t.name)}`, '--', `ALTER TABLE ${qi(t.name)}`);
        L.push(t.indexes.map((ix) => '  ADD ' + indexSql(ix)).join(',\n') + ';', '');
      }
    }
    const withAi = tables.filter((t) => struct(t) && t.columns.some((c) => c.autoIncrement));
    if (withAi.length) {
      L.push('--', '-- AUTO_INCREMENT dla zrzuconych tabel', '--', '');
      for (const t of withAi) {
        const c = t.columns.find((x) => x.autoIncrement);
        L.push('--', `-- AUTO_INCREMENT dla tabeli ${qi(t.name)}`, '--', `ALTER TABLE ${qi(t.name)}`);
        L.push(`  MODIFY ${columnSql(c, t)}${t.autoInc > 1 ? ', AUTO_INCREMENT=' + t.autoInc : ''};`, '');
      }
    }
    const withFk = tables.filter((t) => struct(t) && t.fks.length);
    if (withFk.length) {
      L.push('--', '-- Ograniczenia dla zrzutów tabel', '--', '');
      for (const t of withFk) {
        L.push('--', `-- Ograniczenia dla tabeli ${qi(t.name)}`, '--', `ALTER TABLE ${qi(t.name)}`);
        L.push(t.fks.map((fk) => '  ADD ' + fkText(fk, t.db)).join(',\n') + ';', '');
      }
    }
  }
  if (L[L.length - 1] === '') L.pop();
  L.push('COMMIT;', '', '/*!40101 SET CHARACTER_SET_CLIENT=@OLD_CHARACTER_SET_CLIENT */;', '/*!40101 SET CHARACTER_SET_RESULTS=@OLD_CHARACTER_SET_RESULTS */;', '/*!40101 SET COLLATION_CONNECTION=@OLD_COLLATION_CONNECTION */;', '');
  return L.join('\n');
}

/** Zrzut w formacie mysqldump (konsola). */
export function mysqlDump(server, session, dbName, tables = null, { databases = false } = {}) {
  const db = server.getDb(dbName);
  const now = new Date();
  const L = [];
  L.push('-- MariaDB dump 10.19  Distrib 10.4.32-MariaDB, for Win64 (AMD64)', '--', `-- Host: localhost    Database: ${db.name}`, '-- ------------------------------------------------------', '-- Server version\t10.4.32-MariaDB', '',
    '/*!40101 SET @OLD_CHARACTER_SET_CLIENT=@@CHARACTER_SET_CLIENT */;', '/*!40101 SET @OLD_CHARACTER_SET_RESULTS=@@CHARACTER_SET_RESULTS */;', '/*!40101 SET @OLD_COLLATION_CONNECTION=@@COLLATION_CONNECTION */;', '/*!40101 SET NAMES utf8mb4 */;',
    '/*!40103 SET @OLD_TIME_ZONE=@@TIME_ZONE */;', "/*!40103 SET TIME_ZONE='+00:00' */;", '/*!40014 SET @OLD_UNIQUE_CHECKS=@@UNIQUE_CHECKS, UNIQUE_CHECKS=0 */;', '/*!40014 SET @OLD_FOREIGN_KEY_CHECKS=@@FOREIGN_KEY_CHECKS, FOREIGN_KEY_CHECKS=0 */;',
    "/*!40101 SET @OLD_SQL_MODE=@@SQL_MODE, SQL_MODE='NO_AUTO_VALUE_ON_ZERO' */;", '/*!40111 SET @OLD_SQL_NOTES=@@SQL_NOTES, SQL_NOTES=0 */;', '');
  if (databases) {
    L.push('--', `-- Current Database: ${qi(db.name)}`, '--', '', `CREATE DATABASE /*!32312 IF NOT EXISTS*/ ${qi(db.name)} /*!40100 DEFAULT CHARACTER SET ${charsetOfCollation(db.collation)} COLLATE ${db.collation} */;`, '', `USE ${qi(db.name)};`, '');
  }
  for (const t of tablesOf(db, tables)) {
    if (t.kind !== 'BASE TABLE') continue;
    const r = session.execute(`SHOW CREATE TABLE ${qi(db.name)}.${qi(t.name)}`)[0];
    L.push('--', `-- Table structure for table ${qi(t.name)}`, '--', '', `DROP TABLE IF EXISTS ${qi(t.name)};`, '/*!40101 SET @saved_cs_client     = @@character_set_client */;', '/*!40101 SET character_set_client = utf8 */;',
      (r.kind === 'resultset' ? r.rows[0][1] : '') + ';', '/*!40101 SET character_set_client = @saved_cs_client */;', '', '--', `-- Dumping data for table ${qi(t.name)}`, '--', '', `LOCK TABLES ${qi(t.name)} WRITE;`, `/*!40000 ALTER TABLE ${qi(t.name)} DISABLE KEYS */;`);
    if (t.rows.length) L.push(`INSERT INTO ${qi(t.name)} VALUES ` + t.rows.map((row) => '(' + t.columns.map((c, i) => sqlLiteral(row[i], c).replace(/^(-?\d+(\.\d+)?)$/, '$1')).join(',') + ')').join(',') + ';');
    L.push(`/*!40000 ALTER TABLE ${qi(t.name)} ENABLE KEYS */;`, 'UNLOCK TABLES;', '');
  }
  L.push('/*!40103 SET TIME_ZONE=@OLD_TIME_ZONE */;', '', '/*!40101 SET SQL_MODE=@OLD_SQL_MODE */;', '/*!40014 SET FOREIGN_KEY_CHECKS=@OLD_FOREIGN_KEY_CHECKS */;', '/*!40014 SET UNIQUE_CHECKS=@OLD_UNIQUE_CHECKS */;',
    '/*!40101 SET CHARACTER_SET_CLIENT=@OLD_CHARACTER_SET_CLIENT */;', '/*!40101 SET CHARACTER_SET_RESULTS=@OLD_CHARACTER_SET_RESULTS */;', '/*!40101 SET COLLATION_CONNECTION=@OLD_COLLATION_CONNECTION */;', '/*!40111 SET SQL_NOTES=@OLD_SQL_NOTES */;', '',
    `-- Dump completed on ${now.getFullYear()}-${p2(now.getMonth() + 1)}-${p2(now.getDate())} ${p2(now.getHours())}:${p2(now.getMinutes())}:${p2(now.getSeconds())}`, '');
  return L.join('\n');
}

export { STRING_BASES };
