// Notatnik (kwerendy.txt), okna „Otwórz/Zapisz jako” i prosty Eksplorator plików na wirtualnym dysku.

import { h, clear, icon, appIcon } from './dom.js';
import { vfs, on, DESKTOP, DOWNLOADS, HOME } from './store.js';

const TEXT_EXT = /\.(txt|sql|ini|php|html?|css|js|log|conf|bat|md|csv|json|xml)$/i;
export function isTextFile(name) { return TEXT_EXT.test(name) || !/\.[a-z0-9]+$/i.test(name); }

// ---------------------------------------------------------------- okno wyboru pliku
export function fileDialog(app, { mode = 'open', title, startDir = DESKTOP, defaultName = '', filter = null, allowUpload = false, container = null } = {}) {
  return new Promise((resolve) => {
    let dir = vfs.canonicalDir(startDir) || DESKTOP;
    const list = h('div.fd-list', { tabindex: '0' });
    const pathBox = h('input.inp.fd-path', { type: 'text', value: dir });
    const nameInp = h('input.inp.fd-name', { type: 'text', value: defaultName });
    let selected = null;
    const render = () => {
      pathBox.value = dir;
      clear(list);
      const items = vfs.list(dir) || [];
      for (const it of items) {
        if (!it.isDir && filter && !filter.test(it.name)) continue;
        const row = h('div.fd-item', { tabindex: '-1', onclick: () => { selected = it; list.querySelectorAll('.fd-item').forEach((x) => x.classList.remove('sel')); row.classList.add('sel'); if (!it.isDir) nameInp.value = it.name; },
          ondblclick: () => { if (it.isDir) { dir = vfs.norm(dir + '\\' + it.name); render(); } else { nameInp.value = it.name; done(); } } },
          icon(it.isDir ? 'folder' : 'file'), h('span.fd-n', it.name), h('span.fd-s', it.isDir ? 'Folder plików' : sizeKb(it.size)));
        list.append(row);
      }
      if (!list.childNodes.length) list.append(h('div.fd-empty', 'Ten folder jest pusty.'));
    };
    const go = (d) => { const c = vfs.canonicalDir(d); if (c) { dir = c; render(); } };
    const places = [['Pulpit', DESKTOP], ['Dokumenty', HOME + '\\Documents'], ['Pobrane', DOWNLOADS], ['Dysk C:', 'C:\\'], ['C:\\xampp', 'C:\\xampp']];
    const upload = allowUpload ? h('button.btn', { onclick: () => {
      const fi = h('input', { type: 'file', accept: '.sql,.txt', style: { display: 'none' } });
      fi.addEventListener('change', async () => {
        const f = fi.files[0];
        if (!f) return;
        const text = await f.text();
        finish({ path: null, name: f.name, text, size: f.size, uploaded: true });
      });
      document.body.append(fi);
      fi.click();
      setTimeout(() => fi.remove(), 60000);
    } }, 'Z dysku tego komputera…') : null;
    const done = () => {
      const name = nameInp.value.trim();
      if (!name) return;
      const p = /^[a-z]:/i.test(name) ? vfs.norm(name) : vfs.norm(dir + '\\' + name);
      if (vfs.isDir(p)) { dir = vfs.canonicalDir(p); nameInp.value = ''; render(); return; }
      if (mode === 'open' && !vfs.exists(p)) { app.wm.alert(`Nie można odnaleźć pliku ${name}. Sprawdź nazwę pliku i spróbuj ponownie.`, { title: title || 'Otwórz', icon: 'warn', container }); return; }
      finish({ path: p, name: vfs.basename(p) });
    };
    const finish = (v) => { overlay.remove(); resolve(v); };
    const box = h('div.dlg.fd', { role: 'dialog' },
      h('div.dlg-title', h('span', title || (mode === 'open' ? 'Otwieranie' : 'Zapisywanie jako')), h('button.dlg-x', { onclick: () => finish(null) }, '✕')),
      h('div.fd-top', h('button.btn.sm', { title: 'W górę', onclick: () => go(vfs.dirname(dir)) }, '↑'), pathBox),
      h('div.fd-main', h('div.fd-places', places.map(([n, p]) => h('div.fd-place', { onclick: () => go(p) }, icon('folder'), n))), list),
      h('div.fd-bottom', h('label', 'Nazwa pliku:'), nameInp),
      h('div.dlg-btns', upload, h('button.btn.primary', { onclick: done }, mode === 'open' ? 'Otwórz' : 'Zapisz'), h('button.btn', { onclick: () => finish(null) }, 'Anuluj')));
    pathBox.addEventListener('keydown', (e) => { if (e.key === 'Enter') go(pathBox.value); });
    nameInp.addEventListener('keydown', (e) => { if (e.key === 'Enter') done(); if (e.key === 'Escape') finish(null); });
    const overlay = h('div.dlg-overlay', box);
    (container || app.wm.root).append(overlay);
    render();
    nameInp.focus();
  });
}

function sizeKb(n) { return n === undefined ? '' : `${Math.max(1, Math.ceil(n / 1024)).toLocaleString('pl-PL')} KB`; }

// ---------------------------------------------------------------- Notatnik
let npSeq = 0;
export function openNotepad(app, path = null, opts = {}) {
  const id = path ? 'np:' + path.toLowerCase() : 'np' + ++npSeq;
  const existing = app.wm.get(id);
  if (existing && !opts.text) { existing.restore(); existing.focus(); return existing; }
  let file = path;
  const readOnly = !!opts.readOnly;
  const ta = h('textarea.np-text', { spellcheck: 'false', wrap: 'off', 'aria-label': 'Treść pliku' });
  ta.value = opts.text !== undefined ? opts.text : (file ? vfs.read(file) ?? '' : '');
  if (file && vfs.read(file) === null && opts.text === undefined && !vfs.exists(file)) {
    ta.value = '';
  }
  ta.readOnly = readOnly;
  let saved = ta.value;
  const status = h('div.np-status', h('span.np-pos', 'Wiersz 1, kolumna 1'), h('span', '100%'), h('span', 'Windows (CRLF)'), h('span', 'UTF-8'));
  const updateTitle = () => {
    const name = file ? vfs.basename(file) : 'Bez tytułu';
    const dirty = ta.value !== saved && !readOnly;
    win.setTitle(`${dirty ? '*' : ''}${name} — Notatnik`, `${name} — Notatnik`);
  };
  const updatePos = () => {
    const before = ta.value.slice(0, ta.selectionStart);
    const lines = before.split('\n');
    status.querySelector('.np-pos').textContent = `Wiersz ${lines.length}, kolumna ${lines[lines.length - 1].length + 1}`;
  };
  const save = async (as = false) => {
    if (readOnly) { await app.wm.alert('Ten plik jest tylko do odczytu w symulatorze.', { title: 'Notatnik' }); return false; }
    if (!file || as) {
      const r = await fileDialog(app, { mode: 'save', title: 'Zapisywanie jako', defaultName: file ? vfs.basename(file) : '*.txt', startDir: file ? vfs.dirname(file) : DESKTOP });
      if (!r) return false;
      let p = r.path;
      if (!/\.[a-z0-9]+$/i.test(p)) p += '.txt';
      if (vfs.exists(p) && p.toLowerCase() !== (file || '').toLowerCase()) {
        const ok = await app.wm.confirm(`Plik ${vfs.basename(p)} już istnieje.\nCzy chcesz go zamienić?`, { title: 'Potwierdzanie zapisania jako', ok: 'Tak', cancel: 'Nie' });
        if (!ok) return false;
      }
      file = p;
    }
    vfs.write(file, ta.value);
    saved = ta.value;
    updateTitle();
    return true;
  };
  const open = async () => {
    if (!(await askSave())) return;
    const r = await fileDialog(app, { mode: 'open', title: 'Otwieranie', startDir: file ? vfs.dirname(file) : DESKTOP });
    if (!r) return;
    file = r.path;
    ta.value = vfs.read(file) ?? '';
    saved = ta.value;
    updateTitle();
  };
  const askSave = async () => {
    if (readOnly || ta.value === saved) return true;
    const name = file ? vfs.basename(file) : 'Bez tytułu';
    const r = await app.wm.modal({ title: 'Notatnik', body: `Czy chcesz zapisać zmiany w pliku ${file || name}?`, buttons: [{ label: 'Zapisz', value: 'save', primary: true }, { label: 'Nie zapisuj', value: 'no' }, { label: 'Anuluj', value: null, cancel: true }] });
    if (r === null) return false;
    if (r === 'save') return save();
    return true;
  };
  let wrap = false;
  const menus = {
    Plik: [['Nowy', 'Ctrl+N', async () => { if (await askSave()) { file = null; ta.value = ''; saved = ''; updateTitle(); } }], ['Nowe okno', '', () => openNotepad(app)], ['Otwórz…', 'Ctrl+O', open], ['Zapisz', 'Ctrl+S', () => save()], ['Zapisz jako…', 'Ctrl+Shift+S', () => save(true)], null, ['Zakończ', '', () => win.close()]],
    Edycja: [['Zaznacz wszystko', 'Ctrl+A', () => { ta.focus(); ta.select(); }], ['Godzina/data', 'F5', () => insertText(new Date().toLocaleString('pl-PL'))]],
    Format: [['Zawijanie wierszy', '', () => { wrap = !wrap; ta.setAttribute('wrap', wrap ? 'soft' : 'off'); ta.classList.toggle('wrap', wrap); }]],
    Widok: [['Powiększ', 'Ctrl+Plus', () => zoom(1)], ['Pomniejsz', 'Ctrl+Minus', () => zoom(-1)], ['Przywróć domyślne powiększenie', 'Ctrl+0', () => zoom(0)]],
    Pomoc: [['Informacje o Notatniku', '', () => app.wm.alert('Notatnik (symulator). Zapisuj tu swoje kwerendy – plik kwerendy.txt każdego arkusza leży w jego folderze na pulpicie (np. INF03_schronisko) i można go sprawdzić w oknie „Zadania INF.03”.', { title: 'Notatnik' })]],
  };
  let fontSize = 15;
  const zoom = (d) => { fontSize = d === 0 ? 15 : Math.min(32, Math.max(9, fontSize + d * 2)); ta.style.fontSize = fontSize + 'px'; };
  const insertText = (t) => { const s = ta.selectionStart; ta.setRangeText(t, s, ta.selectionEnd, 'end'); ta.dispatchEvent(new Event('input')); };
  const menuBar = h('div.np-menu');
  for (const [name, items] of Object.entries(menus)) {
    const btn = h('button.np-mb', name);
    btn.addEventListener('click', (e) => {
      document.querySelectorAll('.np-drop').forEach((d) => d.remove());
      const r = btn.getBoundingClientRect();
      const drop = h('div.np-drop', items.map((it) => (it ? h('div.np-di', { onclick: () => { drop.remove(); it[2](); } }, h('span', it[0]), h('span.np-sc', it[1])) : h('div.np-sep'))));
      Object.assign(drop.style, { left: r.left + 'px', top: r.bottom + 'px' });
      document.body.append(drop);
      e.stopPropagation();
      setTimeout(() => document.addEventListener('pointerdown', function off(ev) { if (!drop.contains(ev.target)) { drop.remove(); document.removeEventListener('pointerdown', off); } }), 0);
    });
    menuBar.append(btn);
  }
  const content = h('div.np', menuBar, ta, status);
  ta.addEventListener('input', () => { updateTitle(); updatePos(); });
  ta.addEventListener('click', updatePos);
  ta.addEventListener('keyup', updatePos);
  ta.addEventListener('keydown', (e) => {
    if (e.ctrlKey && (e.key === 's' || e.key === 'S')) { e.preventDefault(); save(e.shiftKey); }
    if (e.ctrlKey && (e.key === 'o' || e.key === 'O')) { e.preventDefault(); open(); }
    if (e.key === 'F5') { e.preventDefault(); insertText(new Date().toLocaleString('pl-PL')); }
    if (e.key === 'Tab') { e.preventDefault(); insertText('\t'); }
  });
  const win = app.wm.open({ id, title: 'Notatnik', icon: 'notepad', width: 680, height: 480, minWidth: 320, minHeight: 200, content, className: 'win-notepad', beforeClose: askSave, onFocus: () => setTimeout(() => ta.focus(), 0) });
  // odśwież, gdy plik zmieni się z zewnątrz (np. zadania dopisały treść), a w oknie nie ma niezapisanych zmian
  const off = on('fs', ({ path: p }) => {
    if (file && p.toLowerCase() === file.toLowerCase() && ta.value === saved) { ta.value = vfs.read(file) ?? ''; saved = ta.value; updateTitle(); }
  });
  const prevClose = win.onClose;
  win.onClose = () => { off(); if (prevClose) prevClose(); };
  updateTitle();
  setTimeout(() => ta.focus(), 30);
  return win;
}

// ---------------------------------------------------------------- Eksplorator plików
export function openExplorer(app, startPath = DESKTOP) {
  let dir = vfs.canonicalDir(startPath) || DESKTOP;
  const hist = [];
  const addr = h('input.inp.ex-addr', { type: 'text' });
  const list = h('div.ex-list');
  const status = h('div.ex-status');
  const render = () => {
    addr.value = dir;
    clear(list);
    list.append(h('div.ex-row.ex-head', h('span', 'Nazwa'), h('span', 'Data modyfikacji'), h('span', 'Typ'), h('span', 'Rozmiar')));
    const items = vfs.list(dir) || [];
    for (const it of items) {
      const p = vfs.norm(dir + '\\' + it.name);
      const st = !it.isDir ? vfs.stat(p) : null;
      const row = h('div.ex-row', { tabindex: '0', ondblclick: () => openItem(it, p), onkeydown: (e) => { if (e.key === 'Enter') openItem(it, p); if (e.key === 'Delete' && st && st.user) del(p); } },
        h('span.ex-n', icon(it.isDir ? 'folder' : 'file'), it.name),
        h('span', it.mtime ? new Date(it.mtime).toLocaleString('pl-PL', { dateStyle: 'short', timeStyle: 'short' }) : ''),
        h('span', it.isDir ? 'Folder plików' : typeName(it.name)),
        h('span.ex-size', it.isDir ? '' : sizeKb(it.size)));
      if (st && st.user) row.append(h('button.ex-del', { title: 'Usuń plik', onclick: (e) => { e.stopPropagation(); del(p); } }, '🗑'));
      list.append(row);
    }
    status.textContent = `Elementy: ${items.length}`;
    win.setTitle(dir === 'C:\\' ? 'Dysk lokalny (C:)' : vfs.basename(dir) || dir, 'Eksplorator plików');
  };
  const del = async (p) => {
    if (await app.wm.confirm(`Czy na pewno chcesz trwale usunąć plik „${vfs.basename(p)}”?`, { title: 'Usuwanie pliku', ok: 'Tak', cancel: 'Nie' })) vfs.remove(p);
  };
  const go = (d, push = true) => {
    const c = vfs.canonicalDir(d);
    if (!c) { app.wm.alert(`System Windows nie może odnaleźć „${d}”. Sprawdź pisownię i spróbuj ponownie.`, { title: 'Eksplorator plików', icon: 'warn' }); return; }
    if (push && c !== dir) hist.push(dir);
    dir = c;
    render();
  };
  const openItem = (it, p) => {
    if (it.isDir) go(p);
    else if (isTextFile(it.name)) app.openNotepad(p);
    else if (/\.exe$/i.test(it.name)) {
      const n = it.name.toLowerCase();
      if (n === 'xampp-control.exe') app.openXampp();
      else if (n === 'mysql.exe' || n === 'mariadb.exe') app.openConsole({ mode: 'xampp' });
      else app.wm.alert(`Program ${it.name} nie jest symulowany.`, { title: it.name });
    } else app.wm.alert('Ten typ pliku nie jest obsługiwany w symulatorze.', { title: it.name });
  };
  addr.addEventListener('keydown', (e) => { if (e.key === 'Enter') go(addr.value); });
  const places = [['Pulpit', DESKTOP], ['Dokumenty', HOME + '\\Documents'], ['Pobrane', DOWNLOADS], ['Dysk lokalny (C:)', 'C:\\'], ['xampp', 'C:\\xampp'], ['htdocs', 'C:\\xampp\\htdocs']];
  const content = h('div.ex',
    h('div.ex-bar', h('button.btn.sm', { title: 'Wstecz', onclick: () => { if (hist.length) go(hist.pop(), false); } }, '←'), h('button.btn.sm', { title: 'W górę', onclick: () => go(vfs.dirname(dir)) }, '↑'), addr),
    h('div.ex-main', h('div.ex-side', places.map(([n, p]) => h('div.ex-place', { onclick: () => go(p) }, icon('folder'), n))), list),
    status);
  const win = app.wm.open({ title: 'Eksplorator plików', icon: 'folder', width: 760, height: 460, content, className: 'win-explorer' });
  const off = on('fs', () => render());
  const prevClose = win.onClose;
  win.onClose = () => { off(); if (prevClose) prevClose(); };
  render();
  return win;
}

function typeName(n) {
  const ext = (n.match(/\.([a-z0-9]+)$/i) || [])[1];
  if (!ext) return 'Plik';
  const m = { txt: 'Dokument tekstowy', sql: 'Plik SQL', exe: 'Aplikacja', ini: 'Ustawienia konfiguracji', php: 'Plik PHP', html: 'Dokument HTML', bat: 'Plik wsadowy Windows', log: 'Dokument tekstowy', conf: 'Plik CONF', ico: 'Ikona' };
  return m[ext.toLowerCase()] || `Plik ${ext.toUpperCase()}`;
}

export { appIcon };
