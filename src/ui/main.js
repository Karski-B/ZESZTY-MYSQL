// Pulpit symulatora: ikony, menu Start, okna aplikacji i pierwsze uruchomienie.

import { h, clear, appIcon, downloadText } from './dom.js';
import { state, initState, on, vfs, DESKTOP, resetEverything, exportEverything, importEverything, saveServerNow, mysqlRunning, apacheRunning } from './store.js';
import { WindowManager } from './wm.js';
import { openXampp, startService } from './xampp.js';
import { openBrowser } from './browser.js';
import { openConsole } from './console.js';
import { openNotepad, openExplorer, isTextFile } from './notepad.js';
import { openTasks } from './tasks_ui.js';
import { openCheat } from './cheat.js';

const APPS = [
  { id: 'xampp', label: 'XAMPP Control Panel', icon: 'xampp', open: (app) => app.openXampp() },
  { id: 'browser', label: 'Przeglądarka', icon: 'browser', open: (app) => app.openBrowser() },
  { id: 'cmd', label: 'Wiersz polecenia', icon: 'cmd', open: (app) => app.openConsole({ mode: 'cmd' }) },
  { id: 'explorer', label: 'Ten komputer', icon: 'pc', open: (app) => app.openExplorer('C:\\') },
  { id: 'notepad', label: 'Notatnik', icon: 'notepad', open: (app) => app.openNotepad(null) },
  { id: 'tasks', label: 'Zadania INF.03', icon: 'tasks', open: (app) => app.openTasks() },
  { id: 'cheat', label: 'Ściąga SQL', icon: 'book', open: (app) => app.openCheat() },
];

function boot() {
  initState();
  const root = document.getElementById('app');
  clear(root);
  const desktop = h('div.desktop');
  root.append(desktop);
  const wm = new WindowManager(desktop);
  const app = {
    wm,
    settings: state.settings,
    accessLog: [],
    openXampp: () => openXampp(app),
    openBrowser: (url) => openBrowser(app, url),
    openConsole: (opts) => openConsole(app, opts),
    openNotepad: (path, opts) => openNotepad(app, path, opts),
    openExplorer: (path) => openExplorer(app, path),
    openTasks: (id) => openTasks(app, id),
    openCheat: (section) => openCheat(app, section),
  };
  window.__sim = app; // do testów i debugowania

  // ---------------------------------------------------------------- ikony pulpitu
  const icons = h('div.desk-icons', { role: 'list' });
  wm.area.prepend(icons);
  const openOnTap = (el, fn) => {
    el.addEventListener('dblclick', fn);
    el.addEventListener('keydown', (e) => { if (e.key === 'Enter') fn(); });
    // na ekranach dotykowych wystarczy jedno dotknięcie
    el.addEventListener('click', (e) => { if (e.pointerType === 'touch' || window.matchMedia('(pointer: coarse)').matches) fn(); });
    el.addEventListener('focus', () => { icons.querySelectorAll('.desk-icon.sel').forEach((x) => x.classList.remove('sel')); el.classList.add('sel'); });
  };
  const renderIcons = () => {
    clear(icons);
    for (const a of APPS) {
      const el = h('div.desk-icon', { tabindex: '0', role: 'listitem', title: a.label }, appIcon(a.icon, 40), h('span.di-l', a.label));
      openOnTap(el, () => a.open(app));
      icons.append(el);
    }
    for (const it of vfs.list(DESKTOP) || []) {
      const p = DESKTOP + '\\' + it.name;
      const ic = it.isDir ? 'folder' : /\.sql$/i.test(it.name) ? 'sqlfile' : 'txtfile';
      const el = h('div.desk-icon.file', { tabindex: '0', role: 'listitem', title: it.name }, appIcon(ic, 40), h('span.di-l', it.name));
      openOnTap(el, () => { if (it.isDir) app.openExplorer(p); else if (isTextFile(it.name)) app.openNotepad(p); });
      icons.append(el);
    }
  };
  renderIcons();
  on('fs', (d) => { if (!d || !d.path || d.path.toLowerCase().startsWith(DESKTOP.toLowerCase())) renderIcons(); });
  desktop.addEventListener('pointerdown', (e) => { if (!e.target.closest('.desk-icon')) icons.querySelectorAll('.desk-icon.sel').forEach((x) => x.classList.remove('sel')); });

  // ---------------------------------------------------------------- menu Start
  const fileInput = h('input', { type: 'file', accept: '.json', style: { display: 'none' } });
  fileInput.addEventListener('change', async () => {
    const f = fileInput.files[0];
    fileInput.value = '';
    if (!f) return;
    try {
      importEverything(JSON.parse(await f.text()));
      location.reload();
    } catch (e) { wm.alert('Nie udało się wczytać pliku: ' + e.message, { title: 'Wczytaj stan', icon: 'warn' }); }
  });
  root.append(fileInput);
  const startMenu = h('div.start-menu', { hidden: true, role: 'menu' },
    h('div.sm-head', h('b', 'Symulator XAMPP + MySQL'), h('span', 'nauka do egzaminu INF.03')),
    h('div.sm-apps', APPS.map((a) => h('button.sm-item', { role: 'menuitem', onclick: () => { hideStart(); a.open(app); } }, appIcon(a.icon, 24), a.label))),
    h('div.sm-sep'),
    h('button.sm-item', { onclick: () => { hideStart(); saveServerNow(); downloadText(`symulator-stan-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify(exportEverything()), 'application/json'); } }, appIcon('folder', 24), 'Zapisz stan do pliku…'),
    h('button.sm-item', { onclick: () => { hideStart(); fileInput.click(); } }, appIcon('folder', 24), 'Wczytaj stan z pliku…'),
    h('button.sm-item', { onclick: async () => {
      hideStart();
      if (await wm.confirm('Zresetować symulator? Wszystkie bazy danych, konta, pliki na pulpicie i postępy w zadaniach zostaną usunięte (stan jak po świeżej instalacji XAMPP).', { title: 'Resetuj symulator', ok: 'Resetuj', cancel: 'Anuluj', icon: 'warn' })) {
        resetEverything();
        location.reload();
      }
    } }, appIcon('cmd', 24), 'Zresetuj symulator…'),
    h('button.sm-item', { onclick: () => { hideStart(); about(app); } }, appIcon('book', 24), 'O symulatorze'));
  desktop.append(startMenu);
  const hideStart = () => { startMenu.hidden = true; wm.startBtn.classList.remove('active'); };
  wm.startBtn.addEventListener('click', (e) => { e.stopPropagation(); startMenu.hidden = !startMenu.hidden; wm.startBtn.classList.toggle('active', !startMenu.hidden); });
  document.addEventListener('pointerdown', (e) => { if (!startMenu.hidden && !startMenu.contains(e.target) && !wm.startBtn.contains(e.target)) hideStart(); });

  // wskaźniki usług w zasobniku
  const tray = h('div.tray-svc', { title: 'Stan usług XAMPP' });
  const renderTray = () => {
    clear(tray).append(h('span.ts' + (apacheRunning() ? '.on' : ''), { title: apacheRunning() ? 'Apache działa' : 'Apache zatrzymany' }, 'Apache'), h('span.ts' + (mysqlRunning() ? '.on' : ''), { title: mysqlRunning() ? 'MySQL działa' : 'MySQL zatrzymany' }, 'MySQL'));
  };
  renderTray();
  on('services', renderTray);
  tray.addEventListener('click', () => app.openXampp());
  wm.trayExtra.append(tray);

  // zapis przy zamykaniu karty
  window.addEventListener('beforeunload', () => saveServerNow());

  // ---------------------------------------------------------------- pierwsze uruchomienie
  if (state.firstRun) {
    openXampp(app);
    welcome(app);
  } else {
    openXampp(app);
    // usługi uruchomione w poprzedniej sesji „startują” ponownie po włączeniu komputera? – nie: XAMPP nie ma autostartu
    if (state.services.apache || state.services.mysql) {
      // zachowujemy stan z poprzedniej wizyty (jak przy wznowieniu z hibernacji)
    }
  }
  return app;
}

function welcome(app) {
  const body = h('div.welcome',
    h('p', 'Ten program symuluje komputer egzaminacyjny z pakietem XAMPP: panel sterowania, serwer MariaDB (MySQL), phpMyAdmin w przeglądarce, konsolę ', h('code', 'mysql'), ' i Notatnik.'),
    h('ol',
      h('li', 'W oknie ', h('b', 'XAMPP Control Panel'), ' kliknij ', h('b', 'Start'), ' przy Apache i MySQL.'),
      h('li', 'Kliknij ', h('b', 'Admin'), ' przy MySQL – otworzy się phpMyAdmin.'),
      h('li', 'Otwórz ', h('b', 'Zadania INF.03'), ' i wybierz arkusz. Na pulpicie pojawi się folder arkusza (np. ', h('b', 'INF03_schronisko'), ') z plikiem bazy i plikiem ', h('b', 'kwerendy.txt'), ' na Twoje zapytania. Każde zapytanie możesz sprawdzić od razu albo wszystkie naraz z pliku.')),
    h('p.muted', 'Wszystko działa w Twojej przeglądarce i zapisuje się automatycznie. To nieoficjalny symulator do nauki – nie jest produktem Apache Friends (XAMPP), projektu phpMyAdmin ani MariaDB Foundation.'));
  return app.wm.modal({ title: 'Witaj w symulatorze XAMPP + MySQL', body, buttons: [{ label: 'Otwórz zadania', value: 'tasks', primary: true }, { label: 'Zamknij', value: null, cancel: true }] }).then((v) => { if (v === 'tasks') app.openTasks(); });
}

function about(app) {
  app.wm.alert(h('div.about',
    h('p', h('b', 'Symulator XAMPP + MySQL do nauki INF.03')),
    h('p', 'Silnik SQL napisany od zera w JavaScript, zgodny z dialektem MariaDB 10.4 (XAMPP 8.2.12): typy danych, ostrzeżenia, komunikaty błędów, uprawnienia, klucze obce, transakcje.'),
    h('p', 'Nieoficjalny projekt edukacyjny. Nie jest powiązany z Apache Friends (XAMPP), projektem phpMyAdmin, MariaDB Foundation ani Microsoft. Wygląd okien jest uproszczonym naśladowaniem – bez oryginalnych logotypów.'),
    h('p.muted', 'Dane są przechowywane tylko w tej przeglądarce (localStorage). Menu Start → „Zapisz stan do pliku” robi kopię zapasową.')), { title: 'O symulatorze' });
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
else boot();

export { startService };
