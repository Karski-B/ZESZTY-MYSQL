// Planowanie i wykonywanie zapytań SELECT / UNION / VALUES.

import { err, notSupported } from './errors.js';
import { Scope, makeSource, compileExpr, makeAccumulator, truth, cmpKeyFn, resolveColumn } from './compile.js';
import { RT, makeComparator, groupKeyFn, aggregateType, convertTo, cmpMode, pickCollation, toInteger } from './types.js';
import { parseStatement } from './parser.js';

// cx = { session, server, planSubquery, ctes, currentDb, printExpr, columnDefaultValue }

export function planQuery(ast, cx, outerScope = null) {
  const subCx = withCtes(cx, ast.with);
  if (ast.type === 'union') return planUnion(ast, subCx, outerScope);
  if (ast.type === 'values') return planValues(ast, subCx, outerScope);
  if (ast.type === 'select') return planSelect(ast, subCx, outerScope);
  throw notSupported(`zapytanie ${ast.type}`);
}

function withCtes(cx, ctes) {
  if (!ctes || !ctes.length) return cx;
  const map = new Map(cx.ctes || []);
  const nc = { ...cx, ctes: map };
  for (const c of ctes) {
    const lc = c.name.toLowerCase();
    if (map.has(lc) && ctes.filter((x) => x.name.toLowerCase() === lc).length > 1) throw err(1066, c.name);
    map.set(lc, { name: c.name, query: c.query, columns: c.columns });
  }
  return nc;
}

// ---------------------------------------------------------------- FROM: źródła
function buildFrom(fromList, cx, state) {
  // zwraca drzewo złączeń; liście dodawane do state.sources
  let tree = null;
  for (const ref of fromList) {
    const node = buildRef(ref, cx, state);
    tree = tree ? { type: 'join', kind: 'cross', left: tree, right: node, on: null, onAst: null } : node;
  }
  return tree;
}

function addSource(state, spec) {
  const aliasLc = spec.alias.toLowerCase();
  if (state.sources.some((s) => s.aliasLc === aliasLc)) throw err(1066, spec.alias);
  const src = makeSource({ ...spec, idx: state.sources.length });
  state.sources.push(src);
  return src;
}

function buildRef(ref, cx, state) {
  if (ref.type === 'table') {
    const lcName = ref.name.toLowerCase();
    // CTE
    if (!ref.db && cx.ctes && cx.ctes.has(lcName)) {
      const cte = cx.ctes.get(lcName);
      const sub = planQuery(cte.query, { ...cx, ctes: new Map([...cx.ctes].filter(([k]) => k !== lcName)) }, null);
      const names = cte.columns || sub.columns.map((c) => c.name);
      if (names.length !== sub.columns.length) throw err(1353);
      const src = addSource(state, { alias: ref.alias || ref.name, db: null, tableName: null, kind: 'derived', cols: sub.columns.map((c, i) => ({ name: names[i], t: stripCol(c.t), def: null })) });
      return { type: 'leaf', src, rows: (env) => sub.run(null, {}) };
    }
    const db = (ref.db || cx.session.currentDb || '').toLowerCase();
    if (!db) throw err(1046);
    const obj = cx.server.getTableOrView(db, lcName, cx.session);
    if (!obj) throw err(1146, db, lcName);
    const priv = cx.session.checkTablePriv ? cx.session.checkTablePriv('SELECT', db, lcName, state.privCols) : true;
    const colPriv = priv === 'cols' ? (name) => cx.session.checkColumnPriv('SELECT', db, lcName, name) : null;
    if (obj.kind === 'VIEW') {
      const sub = planView(obj, cx);
      const names = obj.columnNames || sub.columns.map((c) => c.name);
      const src = addSource(state, { alias: ref.alias || lcName, db, tableName: lcName, kind: 'view', cols: sub.columns.map((c, i) => ({ name: names[i], t: stripCol(c.t), def: c.def || null })) });
      return { type: 'leaf', src, rows: () => sub.run(null, {}) };
    }
    if (obj.kind === 'VIRTUAL') {
      const src = addSource(state, { alias: ref.alias || lcName, db, tableName: lcName, kind: 'virtual', cols: obj.columns.map((c) => ({ name: c.name, t: c.t, def: null })) });
      if (obj.tableType === 'VIEW') src.realNames = true;
      return { type: 'leaf', src, rows: () => obj.rows(cx.session) };
    }
    const table = obj;
    const src = addSource(state, { alias: ref.alias || lcName, db, tableName: lcName, kind: 'table', table, cols: table.columns.map((c) => ({ name: c.name, t: c.st, def: c, invisible: c.invisible })) });
    if (colPriv) src.colPriv = colPriv;
    return { type: 'leaf', src, rows: () => table.rows, table };
  }
  if (ref.type === 'derived') {
    if (!ref.alias) throw err(1248);
    const sub = planQuery(ref.query, cx, null);
    const names = ref.colNames || sub.columns.map((c) => c.name);
    // zduplikowane nazwy kolumn w tabeli pochodnej
    const seen = new Set();
    for (const nm of names) { const l = nm.toLowerCase(); if (seen.has(l)) throw err(1060, nm); seen.add(l); }
    const src = addSource(state, { alias: ref.alias, db: null, tableName: null, kind: 'derived', cols: sub.columns.map((c, i) => ({ name: names[i], t: stripCol(c.t), def: null })) });
    return { type: 'leaf', src, rows: () => sub.run(null, {}) };
  }
  if (ref.type === 'join') {
    const left = buildRef(ref.left, cx, state);
    const right = buildRef(ref.right, cx, state);
    return { type: 'join', kind: ref.kind, natural: ref.natural, using: ref.using, onAst: ref.on, left, right, on: null, ast: ref };
  }
  throw notSupported(`źródło ${ref.type}`);
}
const stripCol = (t) => { const r = { ...t }; delete r.col; return r; };

function planView(view, cx) {
  let ast;
  try { ast = parseStatement(view.queryText); } catch (e) { throw err(1356, view.db, view.name); }
  const vcx = { ...cx, session: cx.session.withDb ? cx.session.withDb(view.db) : cx.session, ctes: null };
  try {
    return planQuery(ast, vcx, null);
  } catch (e) {
    if (e.code === 1146 || e.code === 1054) throw err(1356, view.db, view.name);
    throw e;
  }
}

function leaves(node, out = []) {
  if (node.type === 'leaf') out.push(node.src);
  else { leaves(node.left, out); leaves(node.right, out); }
  return out;
}

// kompilacja warunków ON / USING / NATURAL
// phase 'using': kolumny USING/NATURAL (przed listą SELECT); phase 'on': warunki ON (po WHERE, jak w MariaDB)
function compileJoins(node, cx, outerScope, allSources, phase = 'all') {
  if (node.type === 'leaf') return;
  compileJoins(node.left, cx, outerScope, allSources, phase);
  compileJoins(node.right, cx, outerScope, allSources, phase);
  const ls = leaves(node.left), rs = leaves(node.right);
  if (node.natural || node.using) {
    if (phase === 'on') return;
    let names;
    if (node.natural) {
      const lnames = new Set(); ls.forEach((s) => s.cols.forEach((c) => { if (!s.hidden.has(c.lc)) lnames.add(c.lc); }));
      names = []; rs.forEach((s) => s.cols.forEach((c) => { if (lnames.has(c.lc) && !s.hidden.has(c.lc) && !names.includes(c.lc)) names.push(c.lc); }));
    } else names = node.using.map((u) => u.toLowerCase());
    const conds = [];
    for (const nm of names) {
      const lh = ls.filter((s) => s.colIndex.has(nm) && !s.hidden.has(nm));
      const rh = rs.filter((s) => s.colIndex.has(nm) && !s.hidden.has(nm));
      if (!lh.length || !rh.length) throw err(1054, nm, 'from clause');
      if (lh.length > 1 || rh.length > 1) throw err(1052, nm, 'from clause');
      const L = lh[0], R = rh[0];
      // kolumna wspólna widoczna raz (dla RIGHT JOIN z prawej strony)
      if (node.kind === 'right') L.hidden.add(nm); else R.hidden.add(nm);
      conds.push({ L, R, li: L.colIndex.get(nm), ri: R.colIndex.get(nm) });
      (node.usingCols = node.usingCols || []).push({ name: nm, L, R });
      if (node.ast) (node.ast._usingCols = node.ast._usingCols || []).push({ name: L.cols[L.colIndex.get(nm)].name, L: L.alias, R: R.alias });
    }
    const cmps = conds.map((c) => makeComparator(c.L.cols[c.li].t, c.R.cols[c.ri].t));
    node.on = {
      f: (env) => {
        for (let i = 0; i < conds.length; i++) {
          const c = conds[i];
          const a = env.rows[c.L.idx], b = env.rows[c.R.idx];
          if (!a || !b) return 0;
          const r = cmps[i](a[c.li], b[c.ri]);
          if (r !== 0) return r === null ? null : 0;
        }
        return 1;
      },
      t: { k: 'int' },
    };
    node.eqKeys = conds.length ? conds.map((c) => ({ leftSrc: c.L, li: c.L.cols[c.li], liIdx: c.li, rightSrc: c.R, riIdx: c.ri })) : null;
    return;
  }
  if (node.onAst && phase !== 'using') {
    const scope = new Scope({ sources: [...ls, ...rs], outer: outerScope, cx, clause: 'on clause' });
    node.on = compileExpr(node.onAst, scope);
    if (node.on.agg) throw err(1111);
    node.hashKey = findHashKey(node.on, rs, ls);
  }
}

// próba znalezienia warunku równościowego prawa.kolumna = lewa.kolumna (złączenie haszujące)
function findHashKey(on, rightSrcs, leftSrcs) {
  if (rightSrcs.length !== 1) return null;
  const R = rightSrcs[0];
  const eq = on && on.eq;
  if (!eq || !eq.a.colRef || !eq.b.colRef) return null;
  const a = eq.a.colRef, b = eq.b.colRef;
  if (a.depth || b.depth) return null;
  let rr, ll, rt, lt;
  if (a.src === R && leftSrcs.includes(b.src)) { rr = a; ll = b; rt = eq.a.t; lt = eq.b.t; }
  else if (b.src === R && leftSrcs.includes(a.src)) { rr = b; ll = a; rt = eq.b.t; lt = eq.a.t; }
  else return null;
  const mode = cmpMode(lt, rt);
  const coll = pickCollation(lt, rt);
  return { R, ri: rr.ci, L: ll.src, li: ll.ci, kr: cmpKeyFn(mode, rt, coll), kl: cmpKeyFn(mode, lt, coll) };
}

// iteracja po złączeniach z wywołaniem cb dla każdej kombinacji
function makeIterator(node) {
  if (node.type === 'leaf') {
    const idx = node.src.idx;
    return (env, cb, ctx) => {
      const rows = ctx.leafRows.get(node) || node.rows(env);
      for (let i = 0; i < rows.length; i++) { env.rows[idx] = rows[i]; if (cb() === false) { env.rows[idx] = undefined; return false; } }
      env.rows[idx] = undefined;
      return true;
    };
  }
  const L = makeIterator(node.left), R = makeIterator(node.right);
  const rLeaves = leaves(node.right), lLeaves = leaves(node.left);
  const on = node.on;
  const hk = node.hashKey;
  const onTrue = (env) => !on || truth(on.f(env), on.t) === true;
  const setNull = (env, ls) => { for (const s of ls) env.rows[s.idx] = null; };
  const clear = (env, ls) => { for (const s of ls) env.rows[s.idx] = undefined; };
  // złączenie haszujące dla prawego liścia
  const rightIter = hk
    ? (env, cb, ctx) => {
        let map = ctx.hash.get(node);
        if (!map) {
          map = new Map();
          const rows = ctx.leafRows.get(node.right) || node.right.rows(env);
          for (const r of rows) { const k = hk.kr(r[hk.ri]); if (k === null) continue; let arr = map.get(k); if (!arr) map.set(k, (arr = [])); arr.push(r); }
          ctx.hash.set(node, map);
        }
        const lrow = env.rows[hk.L.idx];
        const k = lrow ? hk.kl(lrow[hk.li]) : null;
        const arr = k === null ? null : map.get(k);
        if (!arr) return true;
        const idx = hk.R.idx;
        for (const r of arr) { env.rows[idx] = r; if (cb() === false) { env.rows[idx] = undefined; return false; } }
        env.rows[idx] = undefined;
        return true;
      }
    : R;
  if (node.kind === 'left') {
    return (env, cb, ctx) => L(env, () => {
      let matched = false;
      const r = rightIter(env, () => { if (onTrue(env)) { matched = true; return cb(); } return true; }, ctx);
      if (r === false) return false;
      if (!matched) { setNull(env, rLeaves); const x = cb(); clear(env, rLeaves); return x; }
      return true;
    }, ctx);
  }
  if (node.kind === 'right') {
    const Lplain = L;
    return (env, cb, ctx) => R(env, () => {
      let matched = false;
      const r = Lplain(env, () => { if (onTrue(env)) { matched = true; return cb(); } return true; }, ctx);
      if (r === false) return false;
      if (!matched) { setNull(env, lLeaves); const x = cb(); clear(env, lLeaves); return x; }
      return true;
    }, ctx);
  }
  return (env, cb, ctx) => L(env, () => rightIter(env, () => (onTrue(env) ? cb() : true), ctx), ctx);
}

// ---------------------------------------------------------------- SELECT
function planSelect(ast, cx, outerScope) {
  const state = { sources: [] };
  let tree = null;
  if (ast.from) tree = buildFrom(ast.from, cx, state);
  if (tree) compileJoins(tree, cx, outerScope, state.sources, 'using');
  const sources = state.sources;
  const scope = new Scope({ sources, outer: outerScope, cx, clause: 'field list' });

  // kolejność jak w MariaDB (ważna, gdy zapytanie ma kilka błędów): lista SELECT, WHERE, ON, ORDER BY, GROUP BY, HAVING
  scope.clause = 'field list';
  scope.aggAllowed = true;
  const items = [];
  for (const it of ast.items) {
    if (it.star) {
      let srcs = sources;
      if (it.table) {
        const tl = it.table.toLowerCase();
        srcs = sources.filter((s) => s.aliasLc === tl && (!it.db || s.db === it.db.toLowerCase()));
        if (!srcs.length) throw err(1051, it.table);
      } else if (!sources.length) throw err(1096);
      for (const s of srcs) {
        s.cols.forEach((c, ci) => {
          if (!it.table && s.hidden.has(c.lc)) return;
          if (c.invisible) return;
          if (s.colPriv) s.colPriv(c.name);
          (it._expanded = it._expanded || []).push({ alias: s.alias, name: c.name, db: s.db, table: s.tableName, kind: s.kind });
          const si = s.idx;
          let f = (env) => { const r = env.rows[si]; return r ? r[ci] : null; };
          // kolumna USING/NATURAL: wartość z niepustej strony
          const uc = !it.table && tree ? findUsing(tree, c.lc, s) : null;
          if (uc) {
            const other = uc.L === s ? uc.R : uc.L;
            const oi = other.colIndex.get(c.lc);
            f = (env) => { const r = env.rows[si]; if (r) return r[ci]; const o = env.rows[other.idx]; return o ? o[oi] : null; };
          }
          items.push({ name: c.name, c: { f, t: c.t, colRef: { src: s, ci, depth: 0 } }, src: s, colDef: c.def || null, orgName: c.name });
        });
      }
      continue;
    }
    const c = compileExpr(it.expr, scope);
    if (c.t.k === 'row') throw err(1241, 1);
    let name = it.alias;
    if (name === null || name === undefined) {
      if (it.expr.type === 'col') {
        // tabela bazowa: nagłówek jak wpisano; widok / tabela pochodna: nazwa kolumny źródła
        const rs = c.colRef ? c.colRef.src : null;
        name = rs && (rs.realNames || rs.kind === 'view' || rs.kind === 'derived') ? rs.cols[c.colRef.ci].name : it.expr.name;
      } else name = it.text;
    }
    items.push({
      name, c, alias: it.alias, src: c.colRef ? c.colRef.src : null, colDef: c.colRef && c.colRef.depth === 0 ? c.colRef.src.cols[c.colRef.ci].def : null,
      orgName: c.colRef ? c.colRef.src.cols[c.colRef.ci].name : '', isCol: it.expr.type === 'col',
    });
  }
  // WHERE (bez aliasów z listy SELECT i bez funkcji agregujących)
  let where = null;
  if (ast.where) {
    scope.clause = 'where clause';
    scope.aggAllowed = false;
    where = compileExpr(ast.where, scope);
  }
  if (tree) compileJoins(tree, cx, outerScope, sources, 'on');

  // aliasy dla ORDER BY / HAVING / GROUP BY
  const selAliases = items.map((x, idx) => ({ name: x.name, lc: String(x.name).toLowerCase(), idx, t: x.c.t, hasAgg: !!x.c.agg, isAlias: !!x.alias, isColName: !x.alias && x.isCol }));
  scope.selAliases = selAliases;
  const selectCols = new Set(items.filter((x) => x.c.colRef && x.c.colRef.depth === 0).map((x) => x.c.colRef.src.idx + ':' + x.c.colRef.ci));

  // ORDER BY
  let orderBy = null;
  if (ast.orderBy) {
    scope.clause = 'order clause';
    scope.aggAllowed = true;
    scope.aliasFirst = true;
    orderBy = ast.orderBy.map((o) => {
      if (o.expr.type === 'num' && o.expr.kind === 'int') {
        const i = Number(o.expr.value) - 1;
        if (i < 0 || i >= items.length) throw err(1054, o.expr.value, 'order clause');
        return { f: (env) => env.sel[i], t: items[i].c.t, desc: o.desc };
      }
      const c = compileExpr(o.expr, scope);
      if (c.t.k === 'row') throw err(1241, 1);
      return { f: c.f, t: c.t, desc: o.desc, enumSort: !!(c.t.enumValues) };
    });
    scope.aliasFirst = false;
  }

  // GROUP BY
  let groupBy = null;
  if (ast.groupBy) {
    scope.clause = 'group statement';
    scope.aggAllowed = false;
    scope.aliasFirst = false;
    groupBy = ast.groupBy.map((g) => {
      if (g.expr.type === 'num' && g.expr.kind === 'int') {
        const i = Number(g.expr.value) - 1;
        if (i < 0 || i >= items.length) throw err(1054, g.expr.value, 'group statement');
        if (items[i].c.agg) throw err(1056, items[i].name);
        const idx = i;
        return { c: items[i].c, desc: g.desc, selIdx: idx };
      }
      const c = compileExpr(g.expr, scope);
      if (c.agg && c.selRef !== undefined) throw err(1056, selAliases[c.selRef].name);
      return { c, desc: g.desc, selIdx: c.selRef };
    });
    // GROUP BY alias: odwołanie do wartości z listy SELECT – policz bezpośrednio wyrażenie
    groupBy = groupBy.map((g) => (g.selIdx !== undefined ? { ...g, c: items[g.selIdx].c } : g));
  }
  const groupCols = new Set((groupBy || []).filter((g) => g.c.colRef && g.c.colRef.depth === 0).map((g) => g.c.colRef.src.idx + ':' + g.c.colRef.ci));

  // HAVING
  let having = null;
  if (ast.having) {
    scope.clause = 'having clause';
    scope.aggAllowed = true;
    scope.havingMode = true;
    scope.groupCols = groupCols;
    scope.selectCols = selectCols;
    having = compileExpr(ast.having, scope);
    scope.havingMode = false;
  }

  const limit = compileLimit(ast.limit);
  const aggs = scope.aggs;
  const grouped = !!groupBy || aggs.length > 0;
  const accs = aggs.map((d) => makeAccumulator(d));
  const iterate = tree ? makeIterator(tree) : null;
  const nSrc = sources.length;
  const distinct = ast.distinct;
  const itemFns = items.map((x) => x.c.f);
  const orderCmps = orderBy ? orderBy.map((o) => sortComparator(o.t)) : null;
  if (ast.into && ast.into.length !== items.length) throw err(1222);
  if (ast.rollup) throw notSupported('GROUP BY ... WITH ROLLUP');

  const plan = {
    kind: 'select',
    columns: items.map((x) => ({
      name: x.name, t: x.c.t, orgName: x.orgName || '', table: x.src && x.c.colRef && x.c.colRef.depth === 0 ? x.src.alias : '',
      orgTable: x.src && x.src.tableName && x.c.colRef && x.c.colRef.depth === 0 ? x.src.tableName : '', db: x.src && x.c.colRef && x.c.colRef.depth === 0 ? x.src.db || '' : '', def: x.colDef,
    })),
    correlated: scope.correlated,
    into: ast.into || null,
    calcFoundRows: !!ast.calcFoundRows,
    sources,
    run(outerEnv, opts = {}) {
      const env = { rows: new Array(nSrc), outer: outerEnv, agg: null, sel: null, sess: cx.session };
      const ctx = { leafRows: new Map(), hash: new Map() };
      // materializacja liści (tabele pochodne/widoki liczone raz)
      if (tree) {
        const mat = (node) => { if (node.type === 'leaf') ctx.leafRows.set(node, node.rows(env)); else { mat(node.left); mat(node.right); } };
        mat(tree);
      }
      const tuples = [];
      const earlyLimit = !grouped && !orderBy && !distinct && limit && !opts.noEarly ? limit.offset + limit.count : (opts.limit && !grouped && !orderBy && !distinct ? opts.limit : null);
      const onRow = () => {
        if (where && truth(where.f(env), where.t) !== true) return true;
        tuples.push(env.rows.slice());
        if (earlyLimit !== null && tuples.length >= earlyLimit) return false;
        return true;
      };
      if (iterate) iterate(env, onRow, ctx);
      else onRow();

      let out = []; // { sel, keys }
      const evalOut = (keepRows) => {
        const sel = new Array(itemFns.length);
        env.sel = sel;
        for (let i = 0; i < itemFns.length; i++) sel[i] = itemFns[i](env);
        if (having && truth(having.f(env), having.t) !== true) return;
        const keys = orderBy ? orderBy.map((o) => o.f(env)) : null;
        out.push({ sel, keys, gk: keepRows });
      };
      if (grouped) {
        const groups = new Map();
        const gFns = groupBy ? groupBy.map((g) => g.c) : [];
        const gKeyFns = gFns.map((g) => groupKeyFn(g.t));
        for (const tup of tuples) {
          env.rows = tup;
          let key = '';
          let gvals = null;
          if (gFns.length) {
            gvals = gFns.map((g) => g.f(env));
            key = gvals.map((v, i) => gKeyFns[i](v)).join('\u0001');
          }
          let g = groups.get(key);
          if (!g) { g = { first: tup, states: accs.map((a) => a.init()), gvals }; groups.set(key, g); }
          for (let i = 0; i < accs.length; i++) accs[i].add(g.states[i], env);
        }
        if (!groups.size && !groupBy) groups.set('', { first: new Array(nSrc).fill(null), states: accs.map((a) => a.init()), gvals: null });
        for (const g of groups.values()) {
          env.rows = g.first;
          env.agg = g.states.map((s, i) => accs[i].result(s));
          evalOut(g.gvals);
        }
        // niejawne sortowanie GROUP BY (MariaDB 10.4)
        if (groupBy && !orderBy) {
          const cmps = groupBy.map((g) => sortComparator(g.c.t));
          out.sort((a, b) => {
            for (let i = 0; i < cmps.length; i++) { const r = cmps[i](a.gk[i], b.gk[i]); if (r) return groupBy[i].desc ? -r : r; }
            return 0;
          });
        }
      } else {
        for (const tup of tuples) { env.rows = tup; evalOut(null); }
      }
      if (distinct) {
        const kf = items.map((x) => groupKeyFn(x.c.t));
        const seen = new Set();
        out = out.filter((o) => { const k = o.sel.map((v, i) => kf[i](v)).join('\u0001'); if (seen.has(k)) return false; seen.add(k); return true; });
      }
      if (orderBy) {
        out.sort((a, b) => {
          for (let i = 0; i < orderCmps.length; i++) {
            const r = orderCmps[i](a.keys[i], b.keys[i]);
            if (r) return orderBy[i].desc ? -r : r;
          }
          return 0;
        });
      }
      const total = out.length;
      let rows = out.map((o) => o.sel);
      if (limit) rows = rows.slice(limit.offset, limit.offset + limit.count);
      if (opts.top) { cx.session.foundRows = plan.calcFoundRows ? total : rows.length; }
      return rows;
    },
  };
  return plan;
}

function findUsing(node, lc, src) {
  if (!node || node.type === 'leaf') return null;
  if (node.usingCols) for (const u of node.usingCols) if (u.name === lc && (u.L === src || u.R === src)) return u;
  return findUsing(node.left, lc, src) || findUsing(node.right, lc, src);
}

function compileLimit(l) {
  if (!l) return null;
  const val = (n) => {
    if (!n) return 0;
    if (n.type === 'num') return Number(n.value);
    if (n.type === 'col') throw err(1327, n.name);
    throw err(1064, '', 1);
  };
  return { offset: l.offset ? val(l.offset) : 0, count: val(l.count) };
}

// porównanie do sortowania: NULL najmniejszy
export function sortComparator(t) {
  if (t && t.enumValues) {
    const idx = new Map(t.enumValues.map((v, i) => [v, i + 1]));
    return (a, b) => { if (a === b) return 0; if (a === null) return -1; if (b === null) return 1; return (idx.get(a) || 0) - (idx.get(b) || 0); };
  }
  if (t && t.setValues) {
    const vals = t.setValues;
    const num = (s) => (s === '' ? 0 : s.split(',').reduce((acc, x) => acc + (1 << vals.indexOf(x)), 0));
    return (a, b) => { if (a === b) return 0; if (a === null) return -1; if (b === null) return 1; return num(a) - num(b); };
  }
  const cmp = makeComparator(t, t);
  return (a, b) => {
    if (a === null || a === undefined) return b === null || b === undefined ? 0 : -1;
    if (b === null || b === undefined) return 1;
    return cmp(a, b) || 0;
  };
}

// ---------------------------------------------------------------- UNION
function planUnion(ast, cx, outerScope) {
  const plans = ast.selects.map((s) => planQuery(s, cx, outerScope));
  const n = plans[0].columns.length;
  for (const p of plans) if (p.columns.length !== n) throw err(1222);
  const types = plans[0].columns.map((_, i) => aggregateType(plans.map((p) => p.columns[i].t)));
  const columns = plans[0].columns.map((c, i) => ({ name: c.name, t: types[i], orgName: '', table: '', orgTable: '', db: '', def: null }));
  // ORDER BY nad wynikiem unii
  const src = makeSource({ idx: 0, alias: '__union', cols: columns.map((c) => ({ name: c.name, t: c.t })) });
  const scope = new Scope({ sources: [src], outer: outerScope, cx, clause: 'order clause' });
  let orderBy = null;
  if (ast.orderBy) {
    orderBy = ast.orderBy.map((o) => {
      if (o.expr.type === 'num' && o.expr.kind === 'int') {
        const i = Number(o.expr.value) - 1;
        if (i < 0 || i >= n) throw err(1054, o.expr.value, 'order clause');
        return { f: (env) => env.rows[0][i], t: types[i], desc: o.desc };
      }
      if (o.expr.type === 'col' && o.expr.table) throw err(1250, o.expr.table, 'global ORDER clause');
      const c = compileExpr(o.expr, scope);
      return { f: c.f, t: c.t, desc: o.desc };
    });
  }
  const limit = compileLimit(ast.limit);
  const keyFns = types.map((t) => groupKeyFn(t));
  const orderCmps = orderBy ? orderBy.map((o) => sortComparator(o.t)) : null;
  // ostatnia pozycja UNION DISTINCT – wszystko przed nią jest deduplikowane
  let lastDistinct = -1;
  ast.ops.forEach((op, i) => { if (op === 'DISTINCT') lastDistinct = i + 1; });
  const plan = {
    kind: 'union',
    columns,
    correlated: plans.some((p) => p.correlated) || scope.correlated,
    run(outerEnv, opts = {}) {
      let rows = [];
      plans.forEach((p, pi) => {
        const r = p.run(outerEnv, {});
        for (const row of r) rows.push(row.map((v, i) => convertTo(v, p.columns[i].t, types[i])));
        if (pi === lastDistinct) {
          const seen = new Set();
          rows = rows.filter((row) => { const k = row.map((v, i) => keyFns[i](v)).join('\u0001'); if (seen.has(k)) return false; seen.add(k); return true; });
        }
      });
      if (orderBy) {
        const env = { rows: [null], outer: outerEnv, sess: cx.session };
        const keyed = rows.map((r) => { env.rows[0] = r; return { r, k: orderBy.map((o) => o.f(env)) }; });
        keyed.sort((a, b) => { for (let i = 0; i < orderCmps.length; i++) { const x = orderCmps[i](a.k[i], b.k[i]); if (x) return orderBy[i].desc ? -x : x; } return 0; });
        rows = keyed.map((x) => x.r);
      }
      const total = rows.length;
      if (limit) rows = rows.slice(limit.offset, limit.offset + limit.count);
      if (opts.limit) rows = rows.slice(0, opts.limit);
      if (opts.top) cx.session.foundRows = total;
      return rows;
    },
  };
  return plan;
}

// ---------------------------------------------------------------- VALUES (...), (...)
function planValues(ast, cx, outerScope) {
  const scope = new Scope({ sources: [], outer: outerScope, cx, clause: 'field list' });
  const rows = ast.rows.map((r) => r.map((e) => compileExpr(e, scope)));
  const n = rows[0].length;
  for (const r of rows) if (r.length !== n) throw err(1222);
  const types = rows[0].map((_, i) => aggregateType(rows.map((r) => r[i].t)));
  const columns = rows[0].map((c, i) => ({ name: exprText(ast.rows[0][i]), t: types[i], orgName: '', table: '', orgTable: '', db: '', def: null }));
  return {
    kind: 'values', columns, correlated: scope.correlated,
    run(outerEnv) {
      const env = { rows: [], outer: outerEnv, sess: cx.session };
      return rows.map((r) => r.map((c, i) => convertTo(c.f(env), c.t, types[i])));
    },
  };
}
function exprText(e) {
  if (e.type === 'num') return String(e.value);
  if (e.type === 'str') return e.value;
  if (e.type === 'null') return 'NULL';
  return '?';
}

export { resolveColumn, toInteger, RT };

export { buildFrom, compileJoins, makeIterator, leaves };
