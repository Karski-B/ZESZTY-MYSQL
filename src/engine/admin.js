// Konta użytkowników i uprawnienia: CREATE/DROP/RENAME/ALTER USER, SET PASSWORD, GRANT, REVOKE, SHOW GRANTS,
// sprawdzanie uprawnień sesji (MariaDB 10.4, sql_mode z XAMPP – bez NO_AUTO_CREATE_USER).

import { err, SqlError } from './errors.js';
import { note } from './types.js';
import { mysqlPassword } from './functions.js';
import { PRIVILEGES } from './parser.js';
import { qi } from './printer.js';

export const PRIV_ORDER = PRIVILEGES; // kolejność bitów jak w MariaDB
const ALL_GLOBAL = PRIVILEGES.filter((p) => p !== 'GRANT OPTION');
const DB_PRIVS = ['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'CREATE', 'DROP', 'REFERENCES', 'INDEX', 'ALTER', 'CREATE TEMPORARY TABLES',
  'LOCK TABLES', 'EXECUTE', 'CREATE VIEW', 'SHOW VIEW', 'CREATE ROUTINE', 'ALTER ROUTINE', 'EVENT', 'TRIGGER', 'DELETE HISTORY'];
const TABLE_PRIVS = ['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'CREATE', 'DROP', 'REFERENCES', 'INDEX', 'ALTER', 'CREATE VIEW', 'SHOW VIEW', 'TRIGGER', 'DELETE HISTORY'];
const COLUMN_PRIVS = ['SELECT', 'INSERT', 'UPDATE', 'REFERENCES'];
export const LEVEL_PRIVS = { global: ALL_GLOBAL, db: DB_PRIVS, table: TABLE_PRIVS, column: COLUMN_PRIVS };

const lc = (s) => String(s).toLowerCase();
export const acct = (u, h) => `'${u}'@'${h}'`;
const acctQ = (u, h) => `${qi(u)}@${qi(h)}`;

// ---------------------------------------------------------------- konta
export function newAccount(user, host, opts = {}) {
  return {
    user, host: lc(host), auth: opts.auth || '', plugin: opts.plugin || 'mysql_native_password',
    global: new Set(opts.global || []), grant: !!opts.grant, proxy: !!opts.proxy, locked: false,
    created: opts.created || Date.now(),
  };
}

export function findAccount(server, user, host) {
  const h = lc(host);
  return server.users.find((a) => a.user === user && a.host === h) || null;
}

// dopasowanie wzorca hosta / bazy (% i _ jak w LIKE, \ – ucieczka)
export function wildMatch(pattern, value, ci = true) {
  let re = '^';
  for (let i = 0; i < pattern.length; i++) {
    const c = pattern[i];
    if (c === '\\' && i + 1 < pattern.length) { re += pattern[++i].replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); continue; }
    if (c === '%') re += '.*';
    else if (c === '_') re += '.';
    else re += c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }
  return new RegExp(re + '$', ci ? 'is' : 's').test(value);
}

// logowanie: wybór konta jak w MariaDB (najbardziej szczegółowy host, potem nazwa)
export function matchLogin(server, user, clientHost) {
  const hostSpec = (h) => (h === '%' ? 0 : /[%_]/.test(h) ? 1 : 2);
  const cands = server.users.filter((a) => (a.user === user || a.user === '') && hostMatches(a.host, clientHost));
  cands.sort((a, b) => hostSpec(b.host) - hostSpec(a.host) || (b.user === '' ? 0 : 1) - (a.user === '' ? 0 : 1));
  return cands[0] || null;
}
function hostMatches(pattern, clientHost) {
  if (pattern === clientHost) return true;
  const aliases = clientHost === 'localhost' ? ['localhost', '127.0.0.1', '::1'] : [clientHost];
  return aliases.some((h) => wildMatch(pattern, h));
}

export function checkPasswordHash(h) {
  if (h === '') return '';
  if (!/^\*[0-9A-Fa-f]{40}$/.test(h)) throw err(1372);
  return h.toUpperCase();
}

function authFromSpec(u) {
  if (u.password !== undefined) return { auth: u.password === '' ? '' : mysqlPassword(u.password), plugin: 'mysql_native_password' };
  if (u.passwordHash !== undefined) return { auth: checkPasswordHash(u.passwordHash), plugin: 'mysql_native_password' };
  if (u.plugin) {
    const p = lc(u.plugin);
    if (p === 'mysql_native_password') return { auth: u.authString ? checkPasswordHash(u.authString) : '', plugin: p };
    if (p === 'unix_socket' || p === 'named_pipe' || p === 'ed25519') return { auth: u.authString || '', plugin: p };
    throw err(1524, u.plugin);
  }
  return null;
}

function resolveUser(u, cx) {
  if (u.current) return { user: cx.session.account.user, host: cx.session.account.host };
  return { user: u.user, host: lc(u.host) };
}

function requireCreateUser(cx) {
  const s = cx.session;
  if (s.hasGlobal('CREATE USER') || s.hasDbPriv('INSERT', 'mysql')) return;
  throw err(1227, 'CREATE USER');
}

// ---------------------------------------------------------------- CREATE / DROP / RENAME / ALTER USER
export function execCreateUser(st, cx) {
  requireCreateUser(cx);
  cx.commitImplicit();
  const server = cx.server;
  const failed = [];
  for (const spec of st.users) {
    const { user, host } = resolveUser(spec, cx);
    const ex = findAccount(server, user, host);
    if (ex) {
      if (st.ifNotExists) { note(1973, `Can't create user '${user}'@'${host}'; it already exists`); continue; }
      if (st.orReplace) dropAccount(server, ex);
      else { failed.push(acct(user, host)); continue; }
    }
    if (user.length > 80) throw err(1470, user, 'user name', 80);
    const a = newAccount(user, host);
    const au = authFromSpec(spec);
    if (au) { a.auth = au.auth; a.plugin = au.plugin; }
    server.users.push(a);
  }
  server.schemaChanged = true;
  if (failed.length) throw err(1396, 'CREATE USER', failed.join(','));
  return { affectedRows: 0 };
}

function dropAccount(server, a) {
  server.users = server.users.filter((x) => x !== a);
  server.dbGrants = server.dbGrants.filter((g) => !(g.user === a.user && g.host === a.host));
  server.tableGrants = server.tableGrants.filter((g) => !(g.user === a.user && g.host === a.host));
}

export function execDropUser(st, cx) {
  requireCreateUser(cx);
  cx.commitImplicit();
  const server = cx.server;
  const failed = [];
  for (const spec of st.users) {
    const { user, host } = resolveUser(spec, cx);
    const ex = findAccount(server, user, host);
    if (!ex) {
      if (st.ifExists) { note(1974, `Can't drop user '${user}'@'${host}'; it doesn't exist`); continue; }
      failed.push(acct(user, host));
      continue;
    }
    if (user === 'mariadb.sys') throw err(1105, 'Symulator: konto systemowe mariadb.sys nie może zostać usunięte');
    dropAccount(server, ex);
  }
  server.schemaChanged = true;
  if (failed.length) throw err(1396, 'DROP USER', failed.join(','));
  return { affectedRows: 0 };
}

export function execRenameUser(st, cx) {
  requireCreateUser(cx);
  cx.commitImplicit();
  const server = cx.server;
  const failed = [];
  for (const p of st.pairs) {
    const from = resolveUser(p.from, cx);
    const to = resolveUser(p.to, cx);
    const a = findAccount(server, from.user, from.host);
    if (!a || findAccount(server, to.user, to.host)) { failed.push(acct(from.user, from.host)); continue; }
    for (const g of [...server.dbGrants, ...server.tableGrants]) if (g.user === a.user && g.host === a.host) { g.user = to.user; g.host = to.host; }
    a.user = to.user; a.host = to.host;
  }
  server.schemaChanged = true;
  if (failed.length) throw err(1396, 'RENAME USER', failed.join(','));
  return { affectedRows: 0 };
}

export function execAlterUser(st, cx) {
  const self = st.users.length === 1 && (st.users[0].current || (st.users[0].user === cx.session.account.user && lc(st.users[0].host) === cx.session.account.host));
  if (!self) requireCreateUser(cx);
  cx.commitImplicit();
  const failed = [];
  for (const spec of st.users) {
    const { user, host } = resolveUser(spec, cx);
    const a = findAccount(cx.server, user, host);
    if (!a) {
      if (st.ifExists) { note(1974, `Can't alter user '${user}'@'${host}'; it doesn't exist`); continue; }
      failed.push(acct(user, host)); continue;
    }
    const au = authFromSpec(spec);
    if (au) { a.auth = au.auth; a.plugin = au.plugin; }
  }
  cx.server.schemaChanged = true;
  if (failed.length) throw err(1396, 'ALTER USER', failed.join(','));
  return { affectedRows: 0 };
}

export function execSetPassword(st, cx) {
  const target = st.user ? resolveUser(st.user, cx) : { user: cx.session.account.user, host: cx.session.account.host };
  const self = target.user === cx.session.account.user && target.host === cx.session.account.host;
  if (!self && !cx.session.hasDbPriv('UPDATE', 'mysql') && !cx.session.hasGlobal('CREATE USER')) throw err(1044, cx.session.user, cx.session.host, 'mysql');
  const a = findAccount(cx.server, target.user, target.host);
  if (!a) throw err(1133);
  const auth = st.password !== null && st.password !== undefined ? (st.password === '' ? '' : mysqlPassword(st.password)) : checkPasswordHash(st.hash);
  a.auth = auth;
  a.plugin = 'mysql_native_password';
  cx.server.schemaChanged = true;
  return { affectedRows: 0 };
}

// ---------------------------------------------------------------- GRANT / REVOKE
function resolveLevel(level, cx) {
  if (level.kind === 'global') return { kind: 'global' };
  if (level.kind === 'current_db') {
    if (!cx.session.currentDb) throw err(1046);
    return { kind: 'db', db: lc(cx.session.currentDb) };
  }
  if (level.kind === 'db') return { kind: 'db', db: level.db };
  const db = level.db ? lc(level.db) : (cx.session.currentDb ? lc(cx.session.currentDb) : null);
  if (!db) throw err(1046);
  return { kind: 'table', db, table: lc(level.table) };
}

function expandPrivs(privs, levelKind) {
  const tablePrivs = new Set();
  const colPrivs = new Map(); // priv -> Set(kolumn)
  let grantOpt = false;
  const valid = LEVEL_PRIVS[levelKind];
  for (const p of privs) {
    if (p.name === 'GRANT OPTION') { grantOpt = true; continue; }
    if (p.name === 'USAGE') continue;
    if (p.name === 'ALL') { valid.forEach((x) => tablePrivs.add(x)); continue; }
    if (p.name === 'PROXY') throw err(1144);
    if (p.columns) {
      if (levelKind !== 'table') throw err(1221, 'COLUMN GRANT', 'NON-COLUMN PRIVILEGES');
      if (!COLUMN_PRIVS.includes(p.name)) throw err(1144);
      const set = colPrivs.get(p.name) || new Set();
      p.columns.forEach((c) => set.add(c));
      colPrivs.set(p.name, set);
      continue;
    }
    if (!valid.includes(p.name)) {
      if (levelKind === 'db') throw err(1221, 'DB GRANT', 'GLOBAL PRIVILEGES');
      throw err(1144);
    }
    tablePrivs.add(p.name);
  }
  return { tablePrivs, colPrivs, grantOpt };
}

function checkGrantRights(cx, lv, ex) {
  const s = cx.session;
  if (s.isSuperRoot()) return;
  const need = [...ex.tablePrivs, ...ex.colPrivs.keys()];
  const has = (p) => (lv.kind === 'global' ? s.hasGlobal(p) : lv.kind === 'db' ? s.hasDbPriv(p, lv.db) : s.hasTablePriv(p, lv.db, lv.table));
  const ok = has('GRANT OPTION') && need.every(has);
  if (ok) return;
  if (lv.kind === 'global') throw err(1045, s.user, s.host, 'YES');
  if (lv.kind === 'db') throw err(1044, s.user, s.host, lv.db);
  throw err(1142, 'GRANT', s.user, s.host, lv.table);
}

export function execGrant(st, cx) {
  const lv = resolveLevel(st.level, cx);
  const server = cx.server;
  const ex = expandPrivs(st.privs, lv.kind);
  if (st.withGrant) ex.grantOpt = true;
  // obiekt docelowy
  let tableObj = null;
  if (lv.kind === 'table') {
    tableObj = server.getTableOrView(lv.db, lv.table, cx.session);
    if (!tableObj || tableObj.kind === 'VIRTUAL' && lv.db === 'information_schema') throw err(1146, lv.db, lv.table);
    for (const [, cols] of ex.colPrivs) {
      for (const c of cols) {
        const names = tableObj.kind === 'BASE TABLE' ? tableObj.columns.map((x) => x.name) : (tableObj.columns || []).map((x) => x.name);
        if (tableObj.kind === 'BASE TABLE' && !names.some((n) => lc(n) === lc(c))) throw err(1054, c, lv.table);
      }
    }
  } else if (lv.kind === 'db') {
    if (lc(lv.db) === 'information_schema') throw err(1044, cx.session.user, cx.session.host, 'information_schema');
  }
  checkGrantRights(cx, lv, ex);
  cx.commitImplicit();
  for (const spec of st.users) {
    const { user, host } = resolveUser(spec, cx);
    let a = findAccount(server, user, host);
    const au = authFromSpec(spec);
    if (!a) {
      if (cx.session.sqlModeHas('NO_AUTO_CREATE_USER') && !au) throw err(1133);
      requireCreateUser(cx);
      a = newAccount(user, host);
      server.users.push(a);
    }
    if (au) { a.auth = au.auth; a.plugin = au.plugin; }
    if (lv.kind === 'global') {
      ex.tablePrivs.forEach((p) => a.global.add(p));
      if (ex.grantOpt) a.grant = true;
    } else if (lv.kind === 'db') {
      let g = server.dbGrants.find((x) => x.user === a.user && x.host === a.host && x.db === lv.db);
      if (!g) { g = { user: a.user, host: a.host, db: lv.db, privs: new Set(), grant: false }; server.dbGrants.push(g); }
      ex.tablePrivs.forEach((p) => g.privs.add(p));
      if (ex.grantOpt) g.grant = true;
    } else {
      let g = server.tableGrants.find((x) => x.user === a.user && x.host === a.host && x.db === lv.db && x.table === lv.table);
      if (!g) { g = { user: a.user, host: a.host, db: lv.db, table: lv.table, privs: new Set(), grant: false, cols: new Map() }; server.tableGrants.push(g); }
      ex.tablePrivs.forEach((p) => g.privs.add(p));
      for (const [p, cols] of ex.colPrivs) {
        const set = g.cols.get(p) || new Set();
        const tcols = tableObj && tableObj.columns ? tableObj.columns : [];
        for (const c of cols) { const real = tcols.find((x) => lc(x.name) === lc(c)); set.add(real ? real.name : c); }
        g.cols.set(p, set);
      }
      if (ex.grantOpt) g.grant = true;
    }
  }
  server.schemaChanged = true;
  return { affectedRows: 0 };
}

export function execRevoke(st, cx) {
  const server = cx.server;
  if (st.all) {
    requireCreateUser(cx);
    cx.commitImplicit();
    let bad = false;
    for (const u of st.users) {
      const { user, host } = resolveUser(u, cx);
      const a = findAccount(server, user, host);
      if (!a) { bad = true; continue; }
      a.global.clear(); a.grant = false;
      server.dbGrants = server.dbGrants.filter((g) => !(g.user === a.user && g.host === a.host));
      server.tableGrants = server.tableGrants.filter((g) => !(g.user === a.user && g.host === a.host));
    }
    server.schemaChanged = true;
    if (bad) throw err(1269);
    return { affectedRows: 0 };
  }
  const lv = resolveLevel(st.level, cx);
  const ex = expandPrivs(st.privs, lv.kind);
  checkGrantRights(cx, lv, ex);
  cx.commitImplicit();
  for (const u of st.users) {
    const { user, host } = resolveUser(u, cx);
    const a = findAccount(server, user, host);
    if (lv.kind === 'global') {
      if (!a) throw err(1141, user, host);
      ex.tablePrivs.forEach((p) => a.global.delete(p));
      if (ex.grantOpt) a.grant = false;
    } else if (lv.kind === 'db') {
      const g = a && server.dbGrants.find((x) => x.user === a.user && x.host === a.host && x.db === lv.db);
      if (!g) throw err(1141, user, host);
      ex.tablePrivs.forEach((p) => g.privs.delete(p));
      if (ex.grantOpt) g.grant = false;
      if (!g.privs.size && !g.grant) server.dbGrants = server.dbGrants.filter((x) => x !== g);
    } else {
      const g = a && server.tableGrants.find((x) => x.user === a.user && x.host === a.host && x.db === lv.db && x.table === lv.table);
      if (!g) throw err(1147, user, host, lv.table);
      for (const [p, cols] of ex.colPrivs) {
        const set = g.cols.get(p);
        if (!set || ![...cols].some((c) => [...set].some((x) => lc(x) === lc(c)))) throw err(1147, user, host, lv.table);
      }
      ex.tablePrivs.forEach((p) => { g.privs.delete(p); g.cols.delete(p); });
      for (const [p, cols] of ex.colPrivs) {
        const set = g.cols.get(p);
        for (const c of cols) for (const x of [...set]) if (lc(x) === lc(c)) set.delete(x);
        if (!set.size) g.cols.delete(p);
      }
      if (ex.grantOpt) g.grant = false;
      if (!g.privs.size && !g.cols.size && !g.grant) server.tableGrants = server.tableGrants.filter((x) => x !== g);
    }
  }
  server.schemaChanged = true;
  return { affectedRows: 0 };
}

// ---------------------------------------------------------------- SHOW GRANTS
function privText(set, levelKind, cols = null) {
  const valid = LEVEL_PRIVS[levelKind];
  if (!cols && valid.every((p) => set.has(p)) && set.size) return 'ALL PRIVILEGES';
  const parts = [];
  for (const p of PRIV_ORDER) {
    if (p === 'GRANT OPTION') continue;
    if (set.has(p)) parts.push(p);
    if (cols && cols.has(p)) {
      const names = [...cols.get(p)].sort((a, b) => (lc(a) < lc(b) ? -1 : lc(a) > lc(b) ? 1 : 0));
      parts.push(`${p} (${names.map(qi).join(', ')})`);
    }
  }
  return parts.join(', ');
}

export function grantsFor(server, user, host) {
  const a = findAccount(server, user, host);
  if (!a) return null;
  const lines = [];
  const to = acctQ(a.user, a.host);
  let auth = '';
  if (a.plugin === 'mysql_native_password') { if (a.auth) auth = ` IDENTIFIED BY PASSWORD '${a.auth}'`; }
  else auth = ` IDENTIFIED VIA ${a.plugin}${a.auth ? ` USING '${a.auth}'` : ''}`;
  const gtxt = a.global.size ? privText(a.global, 'global') : 'USAGE';
  lines.push(`GRANT ${gtxt} ON *.* TO ${to}${auth}${a.grant ? ' WITH GRANT OPTION' : ''}`);
  if (a.proxy) lines.push(`GRANT PROXY ON ''@'%' TO '${a.user}'@'${a.host}' WITH GRANT OPTION`);
  for (const g of server.dbGrants) {
    if (g.user !== a.user || g.host !== a.host) continue;
    const t = g.privs.size ? privText(g.privs, 'db') : 'USAGE';
    lines.push(`GRANT ${t} ON ${qi(g.db)}.* TO ${to}${g.grant ? ' WITH GRANT OPTION' : ''}`);
  }
  for (const g of server.tableGrants) {
    if (g.user !== a.user || g.host !== a.host) continue;
    const t = (g.privs.size || g.cols.size) ? privText(g.privs, 'table', g.cols.size ? g.cols : null) : 'USAGE';
    lines.push(`GRANT ${t} ON ${qi(g.db)}.${qi(g.table)} TO ${to}${g.grant ? ' WITH GRANT OPTION' : ''}`);
  }
  return lines;
}

export function execShowGrants(st, cx) {
  const s = cx.session;
  const target = st.user ? resolveUser(st.user, cx) : { user: s.account.user, host: s.account.host };
  const self = target.user === s.account.user && target.host === s.account.host;
  if (!self && !s.hasDbPriv('SELECT', 'mysql')) throw err(1044, s.user, s.host, 'mysql');
  const lines = grantsFor(cx.server, target.user, target.host);
  if (!lines) throw err(1141, target.user, target.host);
  return { columns: [{ name: `Grants for ${target.user}@${target.host}`, t: { k: 'str' } }], rows: lines.map((l) => [l]) };
}

// ---------------------------------------------------------------- sprawdzanie uprawnień sesji
export function makePrivChecker(server, getAccount) {
  const acc = () => getAccount();
  const dbGrantsFor = (a, db) => server.dbGrants.filter((g) => g.user === a.user && g.host === a.host && wildMatch(g.db, db));
  const tableGrantFor = (a, db, t) => server.tableGrants.find((g) => g.user === a.user && g.host === a.host && g.db === lc(db) && g.table === lc(t)) || null;
  const api = {
    hasGlobal(p) { const a = acc(); return !!a && a.global.has(p); },
    hasDbPriv(p, db) {
      const a = acc(); if (!a) return false;
      if (a.global.has(p)) return true;
      return dbGrantsFor(a, lc(db)).some((g) => (p === 'GRANT OPTION' ? g.grant : g.privs.has(p)));
    },
    hasTablePriv(p, db, t) {
      if (api.hasDbPriv(p, db)) return true;
      const a = acc(); if (!a) return false;
      const g = tableGrantFor(a, db, t);
      return !!g && (p === 'GRANT OPTION' ? g.grant : g.privs.has(p));
    },
    hasColumnPriv(p, db, t, col) {
      if (api.hasTablePriv(p, db, t)) return true;
      const a = acc(); if (!a) return false;
      const g = tableGrantFor(a, db, t);
      const set = g && g.cols.get(p);
      return !!set && [...set].some((x) => lc(x) === lc(col));
    },
    hasAnyColumnPriv(p, db, t) {
      const a = acc(); if (!a) return false;
      const g = tableGrantFor(a, db, t);
      return !!g && g.cols.has(p) && g.cols.get(p).size > 0;
    },
    // czy użytkownik ma jakiekolwiek uprawnienie w bazie (widoczność w SHOW DATABASES / USE)
    hasAnyInDb(db) {
      const a = acc(); if (!a) return false;
      if ([...a.global].some((p) => p !== 'USAGE')) return true;
      const d = lc(db);
      if (dbGrantsFor(a, d).some((g) => g.privs.size || g.grant)) return true;
      return server.tableGrants.some((g) => g.user === a.user && g.host === a.host && g.db === d);
    },
    hasAnyOnTable(db, t) {
      const a = acc(); if (!a) return false;
      if ([...a.global].some((p) => p !== 'USAGE')) return true;
      if (dbGrantsFor(a, lc(db)).some((g) => g.privs.size)) return true;
      return !!tableGrantFor(a, db, t);
    },
  };
  return api;
}

export function privError(s, priv, table) {
  return err(1142, priv, s.user, s.host, table);
}

export { SqlError };
