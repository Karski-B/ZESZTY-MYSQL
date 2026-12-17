// Okno „Zadania INF.03”: arkusze w stylu egzaminu (import bazy + kwerendy) i ćwiczenia tematyczne
// z automatycznym sprawdzaniem, podpowiedziami, rozwiązaniami i zapisem postępów.

import { h, clear, icon, debounce } from './dom.js';
import { state, vfs, DESKTOP, loadKey, saveKey, serverChanged, mysqlRunning, apacheRunning, on } from './store.js';
import { ARKUSZE, TOPICS, DATASETS } from '../tasks/data.js';
import { checkTask, checkImport, makeDump, assignAnswers, expectedOutcome, describeDataset } from '../tasks/checker.js';
import { highlightSql } from './pma/core.js';

const prog = loadKey('tasks', null) || { done: {}, ans: {}, last: null, exam: false, examStart: null };
prog.done = prog.done || {};
prog.ans = prog.ans || {};
const saveProg = debounce(() => saveKey('tasks', prog), 250);
const saveNow = () => saveKey('tasks', prog);

const folderOf = (a) => `${DESKTOP}\\INF03_${a.id}`;
const levelCls = { łatwy: 'easy', średni: 'mid', trudny: 'hard' };

export function openTasks(app, id) {
  const existing = app.wm.get('tasks');
  if (existing) {
    existing.restore(); existing.focus();
    if (id && existing.selectItem) existing.selectItem(id);
    return existing;
  }
  const side = h('div.tk-side');
  const main = h('div.tk-main', { tabindex: '-1' });
  const root = h('div.tk', side, main);
  const win = app.wm.open({ id: 'tasks', title: 'Zadania INF.03 – bazy danych', icon: 'tasks', width: 1000, height: 660, content: root });

  let current = id || prog.last || `ark:${ARKUSZE[0].id}`;
  let mode = current.startsWith('cw:') ? 'cw' : 'ark';
  let timerId = null;

  const select = (key) => {
    current = key;
    mode = key.startsWith('cw:') ? 'cw' : 'ark';
    prog.last = key;
    saveProg();
    renderSide();
    renderMain();
  };
  win.selectItem = (key) => select(key.includes(':') ? key : `ark:${key}`);

  // ---------------------------------------------------------------- panel boczny
  const countDone = (tasks) => tasks.filter((t) => prog.done[t.key]).length;
  function renderSide() {
    clear(side);
    const tab = (m, label) => h('button.tk-tab' + (mode === m ? '.on' : ''), { onclick: () => { mode = m; renderSide(); if (m === 'ark' && !current.startsWith('ark:')) select(`ark:${ARKUSZE[0].id}`); if (m === 'cw' && !current.startsWith('cw:')) select(`cw:${TOPICS[0].id}`); } }, label);
    side.append(h('div.tk-tabs', tab('ark', 'Arkusze egzaminacyjne'), tab('cw', 'Ćwiczenia')));
    const list = h('div.tk-list', { role: 'list' });
    const items = mode === 'ark'
      ? ARKUSZE.map((a) => ({ key: `ark:${a.id}`, title: a.title, sub: h('span.tk-lvl.' + (levelCls[a.level] || 'mid'), a.level), tasks: a.tasks }))
      : TOPICS.map((t) => ({ key: `cw:${t.id}`, title: t.title, sub: null, tasks: t.items }));
    for (const it of items) {
      const n = countDone(it.tasks);
      const all = it.tasks.length;
      list.append(h('button.tk-item' + (current === it.key ? '.on' : '') + (n === all ? '.full' : ''), { role: 'listitem', onclick: () => select(it.key) },
        h('span.tk-item-t', it.title), it.sub, h('span.tk-badge', `${n}/${all}`)));
    }
    side.append(list);
    // mobilny wybór
    const mob = h('select.tk-mobsel', { 'aria-label': 'Wybierz zestaw', onchange: (e) => select(e.target.value) },
      h('optgroup', { label: 'Arkusze egzaminacyjne' }, ARKUSZE.map((a) => h('option', { value: `ark:${a.id}`, selected: current === `ark:${a.id}` }, `${a.title} (${countDone(a.tasks)}/${a.tasks.length})`))),
      h('optgroup', { label: 'Ćwiczenia' }, TOPICS.map((t) => h('option', { value: `cw:${t.id}`, selected: current === `cw:${t.id}` }, `${t.title} (${countDone(t.items)}/${t.items.length})`))));
    side.append(mob);
    const total = ARKUSZE.reduce((s, a) => s + a.tasks.length, 0) + TOPICS.reduce((s, t) => s + t.items.length, 0);
    const done = Object.keys(prog.done).filter((k) => prog.done[k]).length;
    const exam = h('input', { type: 'checkbox', checked: !!prog.exam, onchange: (e) => { prog.exam = e.target.checked; prog.examStart = prog.exam ? Date.now() : null; saveNow(); renderMain(); } });
    side.append(h('div.tk-foot',
      h('div.tk-total', h('div.tk-bar', h('div', { style: { width: `${Math.round((done / total) * 100)}%` } })), `Rozwiązane: ${done} z ${total}`),
      h('label.tk-exam', exam, ' Tryb egzaminu (bez podpowiedzi, z czasem)'),
      h('button.tk-link', { onclick: async () => {
        if (await app.wm.confirm('Wyzerować wszystkie postępy i zapisane odpowiedzi?', { title: 'Zadania INF.03' })) { prog.done = {}; prog.ans = {}; saveNow(); renderSide(); renderMain(); }
      } }, 'Wyzeruj postępy')));
  }

  // ---------------------------------------------------------------- część główna
  function renderMain() {
    if (timerId) { clearInterval(timerId); timerId = null; }
    clear(main);
    main.scrollTop = 0;
    if (current.startsWith('ark:')) {
      const a = ARKUSZE.find((x) => `ark:${x.id}` === current) || ARKUSZE[0];
      renderArkusz(a);
      win.setTitle(`Zadania INF.03 – ${a.title}`, 'Zadania INF.03');
    } else {
      const t = TOPICS.find((x) => `cw:${x.id}` === current) || TOPICS[0];
      renderTopic(t);
      win.setTitle(`Zadania INF.03 – ćwiczenia: ${t.title}`, 'Zadania INF.03');
    }
  }

  function ensureFiles(a) {
    const dir = folderOf(a);
    if (!vfs.exists(`${dir}\\baza.sql`)) vfs.write(`${dir}\\baza.sql`, makeDump(DATASETS[a.dataset]));
    if (!vfs.exists(`${dir}\\kwerendy.txt`)) vfs.write(`${dir}\\kwerendy.txt`, a.tasks.map((t) => `zapytanie ${t.n}: `).join('\r\n') + '\r\n');
  }

  function svcChips() {
    return h('span.tk-svc', h('span.tk-chip' + (apacheRunning() ? '.ok' : ''), 'Apache'), h('span.tk-chip' + (mysqlRunning() ? '.ok' : ''), 'MySQL'));
  }

  function renderArkusz(a) {
    const ds = DATASETS[a.dataset];
    try { ensureFiles(a); } catch (e) { console.warn(e); }
    const dir = folderOf(a);
    const head = h('div.tk-head',
      h('h2', 'Arkusz: ', a.title, ' ', h('span.tk-lvl.' + (levelCls[a.level] || 'mid'), a.level)),
      prog.exam ? timerEl() : null);
    const importOut = h('div.tk-out');
    const prep = h('section.tk-sec',
      h('h3', 'Operacje na bazie danych'),
      h('p.tk-story', a.story),
      h('ol.tk-steps',
        h('li', 'Uruchom usługi Apache i MySQL w panelu sterowania XAMPP. ', svcChips(), ' ', h('button.tk-btn.sm', { onclick: () => app.openXampp() }, 'Otwórz panel XAMPP')),
        h('li', 'Za pomocą narzędzia phpMyAdmin utwórz bazę danych o nazwie ', h('b', ds.db), '. ', h('button.tk-btn.sm', { onclick: () => app.openBrowser('http://localhost/phpmyadmin/') }, 'Otwórz phpMyAdmin')),
        h('li', 'Do bazy ', h('b', ds.db), ' zaimportuj plik ', h('b', 'baza.sql'), ' z folderu ', h('code', `Pulpit\\INF03_${a.id}`), '. ', h('button.tk-btn.sm', { onclick: () => app.openExplorer(dir) }, 'Pokaż folder')),
        h('li', 'Wykonaj poniższe zapytania SQL. Treść zapytań zapisz w pliku ', h('b', 'kwerendy.txt'), ' w tym samym folderze (na egzaminie dołącza się też zrzuty ekranu wyników). ',
          h('button.tk-btn.sm', { onclick: () => app.openNotepad(`${dir}\\kwerendy.txt`) }, 'Otwórz kwerendy.txt'))),
      h('div.tk-row',
        h('button.tk-btn', { onclick: () => {
          const r = checkImport(state.server, ds);
          showSimple(importOut, r, r.ok ? `Baza ${ds.db} jest poprawnie zaimportowana.` : null);
        } }, icon('ok'), ' Sprawdź import'),
        h('button.tk-btn.ghost', { onclick: () => loadDataset(ds, importOut) }, 'Utwórz bazę automatycznie')),
      importOut);
    const tasks = h('section.tk-sec', h('h3', 'Zapytania'), h('p.tk-muted', 'Wpisz zapytanie i kliknij „Sprawdź”. Każde zapytanie jest sprawdzane na świeżej kopii bazy zaimportowanej z pliku baza.sql – zmiany na Twoim serwerze nie wpływają na wynik.'));
    const cards = a.tasks.map((t) => taskCard(ds, t, `Zapytanie ${t.n}: `));
    tasks.append(...cards.map((c) => c.el));
    const fileOut = h('div.tk-out');
    const fileSec = h('section.tk-sec',
      h('h3', 'Sprawdzenie pliku kwerendy.txt'),
      h('p.tk-muted', 'Zapisz zapytania w pliku kwerendy.txt (np. „zapytanie 1: SELECT …;” w kolejnych wierszach) i sprawdź wszystkie naraz.'),
      h('div.tk-row', h('button.tk-btn', { onclick: () => checkFile(a, ds, cards, fileOut) }, icon('ok'), ' Sprawdź plik kwerendy.txt')),
      fileOut);
    main.append(head, prep, structureBox(ds), tasks, fileSec);
  }

  function renderTopic(tp) {
    const ds = DATASETS.sklep;
    const out = h('div.tk-out');
    main.append(
      h('div.tk-head', h('h2', 'Ćwiczenia: ', tp.title), prog.exam ? timerEl() : null),
      h('section.tk-sec',
        h('p', 'Ćwiczenia wykonujesz na bazie ', h('b', 'sklep'), ' (tabele kategorie, produkty, klienci, zamowienia). Każde rozwiązanie jest sprawdzane na świeżej kopii bazy. Żeby samodzielnie poeksperymentować w phpMyAdmin albo w konsoli, wczytaj bazę do MySQL.'),
        h('div.tk-row', h('button.tk-btn', { onclick: () => loadDataset(ds, out) }, 'Wczytaj bazę sklep do MySQL'), ' ',
          h('button.tk-btn.ghost', { onclick: () => app.openBrowser('http://localhost/phpmyadmin/index.php?route=/database/structure&db=sklep') }, 'Otwórz w phpMyAdmin')),
        out),
      structureBox(ds));
    const sec = h('section.tk-sec');
    for (const t of tp.items) sec.append(taskCard(ds, t, `Ćwiczenie ${t.n}. `).el);
    main.append(sec);
  }

  // ---------------------------------------------------------------- karta zadania
  function taskCard(ds, t, prefix) {
    const status = h('span.tk-status');
    const setStatus = () => { status.className = 'tk-status' + (prog.done[t.key] ? ' ok' : prog.ans[t.key] ? ' tried' : ''); status.textContent = prog.done[t.key] ? '✔ zaliczone' : ''; };
    setStatus();
    const ta = h('textarea.tk-sql', { spellcheck: 'false', rows: 3, placeholder: 'Wpisz zapytanie SQL…', 'aria-label': `${prefix}odpowiedź` });
    ta.value = prog.ans[t.key] || '';
    const autosize = () => { ta.style.height = 'auto'; ta.style.height = Math.min(320, Math.max(64, ta.scrollHeight + 2)) + 'px'; };
    ta.addEventListener('input', () => { prog.ans[t.key] = ta.value; saveProg(); autosize(); });
    ta.addEventListener('keydown', (e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); run(); } });
    setTimeout(autosize, 0);
    const out = h('div.tk-out');
    const extra = h('div.tk-extra');
    const run = () => {
      clear(out).append(h('div.tk-wait', 'Sprawdzam…'));
      setTimeout(() => {
        let r;
        try { r = checkTask(ds, t, ta.value); } catch (e) { clear(out).append(h('div.tk-res.bad', h('b', 'Błąd sprawdzarki: '), e.message)); return; }
        const was = !!prog.done[t.key];
        if (r.ok) prog.done[t.key] = true;
        prog.ans[t.key] = ta.value;
        saveNow();
        setStatus();
        renderResult(out, r, t);
        if (r.ok !== was) renderSide();
      }, 20);
    };
    const btns = h('div.tk-row',
      h('button.tk-btn', { onclick: run, title: 'Ctrl+Enter' }, icon('ok'), ' Sprawdź'),
      prog.exam ? null : h('button.tk-btn.ghost', { onclick: () => toggleExtra(extra, 'hint', () => h('div.tk-hint', h('b', 'Podpowiedź: '), t.hint || 'Przeczytaj uważnie treść – każde słowo („jedynie”, „posortowane”, „alias”) ma znaczenie.')) }, 'Podpowiedź'),
      prog.exam ? null : h('button.tk-btn.ghost', { onclick: () => toggleExtra(extra, 'exp', () => expectedBox(ds, t)) }, 'Oczekiwany wynik'),
      prog.exam ? null : h('button.tk-btn.ghost', { onclick: async () => {
        if (extra.dataset.kind !== 'sol' && !prog.done[t.key] && !(await app.wm.confirm('Pokazać rozwiązanie? Najpierw spróbuj samodzielnie – na egzaminie nie będzie podpowiedzi.', { title: 'Rozwiązanie' }))) return;
        toggleExtra(extra, 'sol', () => solutionBox(t, ta, autosize));
      } }, 'Rozwiązanie'),
      h('button.tk-btn.ghost', { title: 'Wykonaj w phpMyAdmin na swoim serwerze', onclick: () => {
        if (!ta.value.trim()) { ta.focus(); return; }
        app.openBrowser(`http://localhost/phpmyadmin/index.php?route=/database/sql&db=${ds.db}`);
        setTimeout(() => { const ed = document.querySelector('.win-browser .ce-ta'); if (ed) { ed.value = ta.value; ed.dispatchEvent(new Event('input', { bubbles: true })); } }, 150);
      } }, 'Wklej do phpMyAdmin'));
    const setupNote = t.setup ? h('p.tk-setup', 'Stan początkowy (wykonany przed sprawdzeniem): ', h('code', t.setup)) : null;
    const el = h('div.tk-card', h('div.tk-card-h', h('span.tk-q', prefix.trim()), status), h('p.tk-text', t.text), setupNote, ta, btns, extra, out);
    return { el, ta, out, t, run, setStatus, autosize };
  }

  function toggleExtra(box, kind, make) {
    if (box.dataset.kind === kind) { clear(box); box.dataset.kind = ''; return; }
    clear(box);
    box.dataset.kind = kind;
    try { box.append(make()); } catch (e) { box.append(h('div.tk-res.bad', e.message)); }
  }

  function solutionBox(t, ta, autosize) {
    const pre = h('pre.tk-code', highlightSql(t.sql.replace(/;\s+(?=\S)/g, ';\n')));
    return h('div.tk-sol', h('div.tk-sol-h', h('b', 'Rozwiązanie wzorcowe'), ' ',
      h('button.tk-btn.sm', { onclick: () => { ta.value = t.sql.replace(/;\s+(?=\S)/g, ';\n'); ta.dispatchEvent(new Event('input')); autosize(); } }, 'Wstaw do pola'), ' ',
      h('button.tk-btn.sm', { onclick: () => navigator.clipboard?.writeText(t.sql).catch(() => {}) }, 'Kopiuj')), pre,
      h('p.tk-muted', 'To nie jedyna poprawna wersja – sprawdzarka porównuje wynik i stan bazy, a nie sam tekst zapytania.'));
  }

  function expectedBox(ds, t) {
    const e = expectedOutcome(ds, t);
    if (e.kind === 'select') return h('div.tk-exp', h('b', 'Oczekiwany wynik:'), resultTable(e.result.columns.map((c) => c.name), e.result.rows),
      t.check.ordered ? h('p.tk-muted', 'Kolejność wierszy ma znaczenie.') : h('p.tk-muted', 'Kolejność wierszy nie ma znaczenia.'));
    return h('div.tk-exp', h('b', 'Oczekiwany stan po wykonaniu:'), ...e.parts.map((p) => h('div.tk-part', h('div.tk-part-t', p.title, p.note ? h('span.tk-muted', ` – ${p.note}`) : null),
      p.columns.length ? resultTable(p.columns, p.rows, p.mark) : null)));
  }

  // ---------------------------------------------------------------- wyniki
  function renderResult(out, r, t) {
    clear(out);
    if (r.ok) {
      out.append(h('div.tk-res.good', h('b', '✔ Dobrze!'), ' ', t.check.type === 'select' ? 'Wynik zgadza się z oczekiwanym.' : 'Stan bazy po wykonaniu polecenia jest taki, jak trzeba.'));
    } else {
      out.append(h('div.tk-res.bad', h('b', '✘ Jeszcze nie.'), h('ul', r.msgs.map((m) => h('li', m)))));
    }
    if (r.warn.length) out.append(h('div.tk-res.warn', h('b', 'Uwagi: '), h('ul', r.warn.map((m) => h('li', m)))));
    if (r.got) out.append(h('div.tk-got', h('div.tk-part-t', 'Twój wynik', h('span.tk-muted', ` (${r.got.rows.length} ${r.got.rows.length === 1 ? 'wiersz' : 'wierszy'})`)), resultTable(r.got.columns.map((c) => c.name), r.got.rows)));
    else if (r.results && r.results.length && !r.error && t.check.type === 'state') {
      out.append(h('div.tk-log', r.results.filter((x) => x.kind !== 'error').map((x) => h('div', x.kind === 'ok' ? `✓ ${short(x.sql)} – ${x.affectedRows ? `zmienione wiersze: ${x.affectedRows}` : 'OK'}` : `✓ ${short(x.sql)} – ${x.rows.length} wierszy`))));
    }
  }

  function showSimple(out, r, okText) {
    clear(out);
    if (r.ok) out.append(h('div.tk-res.good', h('b', '✔ '), okText || 'OK'));
    else out.append(h('div.tk-res.bad', h('ul', r.msgs.map((m) => h('li', m)))));
    if (r.warn && r.warn.length) out.append(h('div.tk-res.warn', h('ul', r.warn.map((m) => h('li', m)))));
  }

  async function checkFile(a, ds, cards, out) {
    const path = `${folderOf(a)}\\kwerendy.txt`;
    let text = vfs.read(path);
    let note = null;
    clear(out);
    // plik zapisany „obok” – bezpośrednio na pulpicie – też przyjmujemy, z uwagą
    const alt = `${DESKTOP}\\kwerendy.txt`;
    const hasSql = (s) => s !== null && assignAnswers(a.tasks, s).some((x) => x.trim());
    if (!hasSql(text) && hasSql(vfs.read(alt))) { text = vfs.read(alt); note = `W folderze arkusza nie ma zapytań, więc sprawdzam plik ${alt}. Na egzaminie zapisuj plik tam, gdzie każe polecenie.`; }
    if (text === null) { out.append(h('div.tk-res.bad', `Nie znaleziono pliku ${path}. Utwórz go w Notatniku i zapisz w folderze arkusza.`)); return; }
    const answers = assignAnswers(a.tasks, text);
    if (answers.every((x) => !x.trim())) { out.append(h('div.tk-res.bad', 'Plik kwerendy.txt nie zawiera jeszcze żadnych zapytań. Wpisz je w Notatniku (np. „zapytanie 1: SELECT …;”) i zapisz plik (Ctrl+S).')); return; }
    const filled = cards.filter((c, i) => c.ta.value.trim() && answers[i].trim() && c.ta.value.trim() !== answers[i].trim());
    if (filled.length && !(await app.wm.confirm('Zapytania z pliku zastąpią odpowiedzi wpisane w polach tego arkusza. Kontynuować?', { title: 'kwerendy.txt' }))) return;
    out.append(h('div.tk-wait', 'Sprawdzam…'));
    setTimeout(() => {
      let ok = 0;
      const rows = [];
      cards.forEach((c, i) => {
        const ans = answers[i] || '';
        c.ta.value = ans;
        c.autosize();
        prog.ans[c.t.key] = ans;
        if (!ans.trim()) { clear(c.out).append(h('div.tk-res.bad', 'Brak tego zapytania w pliku kwerendy.txt.')); rows.push([c.t.n, '—', 'brak w pliku']); return; }
        let r;
        try { r = checkTask(ds, c.t, ans); } catch (e) { r = { ok: false, msgs: [e.message], warn: [] }; }
        if (r.ok) { ok++; prog.done[c.t.key] = true; }
        renderResult(c.out, r, c.t);
        c.setStatus();
        rows.push([c.t.n, r.ok ? '✔' : '✘', r.ok ? (r.warn.length ? 'poprawne (z uwagami)' : 'poprawne') : r.msgs[0]]);
      });
      saveNow();
      renderSide();
      clear(out).append(...[h('div.tk-res' + (ok === cards.length ? '.good' : '.warn'), h('b', `Wynik: ${ok} / ${cards.length} poprawnych zapytań.`)),
        note ? h('div.tk-res.warn', note) : null,
        resultTable(['Nr', '', 'Ocena'], rows.map((r) => r.map(String)), null, '.wrap')].filter(Boolean));
    }, 20);
  }

  async function loadDataset(ds, out) {
    const live = state.server;
    if (live.getDb(ds.db) && !(await app.wm.confirm(`Baza ${ds.db} już istnieje na Twoim serwerze. Usunąć ją i utworzyć od nowa z pliku baza.sql?`, { title: 'Utwórz bazę' }))) return;
    const s = live.createSession({ internal: true });
    const res = s.execute(`DROP DATABASE IF EXISTS \`${ds.db}\`; CREATE DATABASE \`${ds.db}\` DEFAULT CHARACTER SET utf8mb4 COLLATE ${ds.collation}; USE \`${ds.db}\`;\n${makeDump(ds)}`, { stopOnError: true });
    s.close();
    serverChanged();
    const err = res.find((x) => x.kind === 'error');
    clear(out).append(err ? h('div.tk-res.bad', `Błąd: ${err.error.message}`)
      : h('div.tk-res.good', h('b', '✔ '), `Utworzono bazę ${ds.db} i zaimportowano dane.`, mysqlRunning() ? '' : ' Uruchom MySQL w panelu XAMPP, aby z niej korzystać.'));
  }

  function structureBox(ds) {
    const det = h('details.tk-struct');
    det.append(h('summary', 'Struktura bazy ', h('b', ds.db)));
    det.addEventListener('toggle', () => {
      if (!det.open || det.dataset.done) return;
      det.dataset.done = '1';
      const grid = h('div.tk-tables');
      for (const t of describeDataset(ds)) {
        grid.append(h('div.tk-tbl', h('div.tk-tbl-h', icon('table'), ' ', t.name, h('span.tk-muted', ` (${t.rows} wierszy)`)),
          h('ul', t.columns.map((c) => h('li', h('span.tk-col' + (c.pk ? '.pk' : ''), c.name), ' ', h('span.tk-type', c.type), c.pk ? h('span.tk-tag', 'PK') : null, c.ai ? h('span.tk-tag', 'AI') : null,
            c.fk ? h('span.tk-tag.fk', `→ ${c.fk}`) : null, c.nullable ? null : h('span.tk-tag.nn', 'NOT NULL'))))));
      }
      det.append(grid);
    });
    return det;
  }

  function timerEl() {
    const el = h('span.tk-timer');
    const tick = () => {
      const s = Math.floor((Date.now() - (prog.examStart || Date.now())) / 1000);
      el.textContent = `⏱ ${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
    };
    tick();
    timerId = setInterval(tick, 1000);
    return el;
  }

  const off = on('services', () => { if (current.startsWith('ark:')) main.querySelectorAll('.tk-svc').forEach((x) => x.replaceWith(svcChips())); });
  win.onClose = () => { if (timerId) clearInterval(timerId); if (typeof off === 'function') off(); };

  renderSide();
  renderMain();
  return win;
}

function short(sql) { const s = String(sql || '').replace(/\s+/g, ' ').trim(); return s.length > 60 ? s.slice(0, 57) + '…' : s; }

export function resultTable(columns, rows, mark, cls = '') {
  const max = 50;
  return h('div.tk-tblwrap', h('table.tk-grid' + cls,
    h('thead', h('tr', columns.map((c) => h('th', c)))),
    h('tbody', rows.slice(0, max).map((r, i) => h('tr' + (mark && mark[i] ? '.mark' : ''), r.map((v) => (v === null ? h('td', h('i.tk-null', 'NULL')) : h('td', String(v)))))))),
    rows.length > max ? h('div.tk-muted', `… i jeszcze ${rows.length - max} wierszy`) : null);
}
