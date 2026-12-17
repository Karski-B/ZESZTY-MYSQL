// Menedżer okien: pulpit, okna (przeciąganie, zmiana rozmiaru, minimalizacja), pasek zadań i okna dialogowe.

import { h, clear, appIcon, pad2 } from './dom.js';

const MOBILE = () => window.innerWidth <= 760;

export class WindowManager {
  constructor(root) {
    this.root = root;
    this.windows = new Map();
    this.z = 20;
    this.cascade = 0;
    this.area = h('div.wm-area');
    this.taskButtons = h('div.tb-apps');
    this.startBtn = h('button.tb-start', { title: 'Start', 'aria-label': 'Start' }, appIcon('start', 22));
    this.clock = h('div.tb-clock');
    this.trayExtra = h('div.tb-tray-extra');
    this.taskbar = h('div.taskbar', this.startBtn, this.taskButtons, h('div.tb-tray', this.trayExtra, this.clock));
    root.append(this.area, this.taskbar);
    this.tickClock();
    setInterval(() => this.tickClock(), 10000);
    window.addEventListener('resize', () => this.onResize());
  }

  tickClock() {
    const d = new Date();
    clear(this.clock).append(h('div', `${pad2(d.getHours())}:${pad2(d.getMinutes())}`), h('div', `${pad2(d.getDate())}.${pad2(d.getMonth() + 1)}.${d.getFullYear()}`));
  }

  onResize() {
    for (const w of this.windows.values()) {
      if (MOBILE()) w.applyMax(true);
      else if (!w.maximized) w.clampIntoView();
      else w.applyMax(true);
    }
  }

  get(id) { return this.windows.get(id) || null; }

  open(opts) {
    if (opts.id && this.windows.has(opts.id)) {
      const w = this.windows.get(opts.id);
      w.restore();
      w.focus();
      return w;
    }
    const w = new Win(this, opts);
    this.windows.set(w.id, w);
    w.focus();
    return w;
  }

  focusTop() {
    let best = null;
    for (const w of this.windows.values()) if (!w.minimized && (!best || w.z > best.z)) best = w;
    if (best) best.focus(); else this.setActive(null);
  }

  setActive(win) {
    for (const w of this.windows.values()) {
      const a = w === win;
      w.el.classList.toggle('active', a);
      w.taskBtn.classList.toggle('active', a && !w.minimized);
    }
    this.active = win;
  }

  // ---------------------------------------------------------------- dialogi w stylu systemu
  modal({ title = 'Komunikat', body, buttons = [{ label: 'OK', value: true, primary: true }], icon = null, container = null, cls = '' }) {
    return new Promise((resolve) => {
      const host = container || this.root;
      const close = (v) => { overlay.remove(); document.removeEventListener('keydown', onKey, true); resolve(v); };
      const btns = buttons.map((b) => h('button.btn' + (b.primary ? '.primary' : ''), { onclick: () => close(typeof b.value === 'function' ? b.value() : b.value) }, b.label));
      const box = h('div.dlg' + (cls ? '.' + cls : ''), { role: 'dialog' },
        h('div.dlg-title', h('span', title), h('button.dlg-x', { onclick: () => close(buttons.find((b) => b.cancel)?.value ?? null), 'aria-label': 'Zamknij' }, '✕')),
        h('div.dlg-body', icon ? h('div.dlg-icon.' + icon) : null, h('div.dlg-text', body)),
        h('div.dlg-btns', btns));
      const overlay = h('div.dlg-overlay', box);
      const onKey = (e) => {
        if (e.key === 'Escape') { e.stopPropagation(); close(buttons.find((b) => b.cancel)?.value ?? null); }
        if (e.key === 'Enter' && !(e.target && e.target.tagName === 'TEXTAREA')) { const p = buttons.find((b) => b.primary); if (p) { e.preventDefault(); close(typeof p.value === 'function' ? p.value() : p.value); } }
      };
      document.addEventListener('keydown', onKey, true);
      host.appendChild(overlay);
      const inp = box.querySelector('input,textarea,select');
      (inp || btns.find((b) => b.classList.contains('primary')) || btns[0])?.focus();
    });
  }
  alert(text, { title = 'Komunikat', icon = 'info', container } = {}) { return this.modal({ title, body: text, icon, container }); }
  confirm(text, { title = 'Potwierdź', icon = 'question', ok = 'OK', cancel = 'Anuluj', container } = {}) {
    return this.modal({ title, body: text, icon, container, buttons: [{ label: ok, value: true, primary: true }, { label: cancel, value: false, cancel: true }] });
  }
  prompt(text, def = '', { title = 'Podaj wartość', container } = {}) {
    const inp = h('input.inp', { type: 'text', value: def, style: { width: '100%', marginTop: '8px' } });
    return this.modal({ title, container, body: h('div', h('div', text), inp), buttons: [{ label: 'OK', value: () => inp.value, primary: true }, { label: 'Anuluj', value: null, cancel: true }] });
  }
}

let winSeq = 0;
class Win {
  constructor(wm, o) {
    this.wm = wm;
    this.id = o.id || 'w' + ++winSeq;
    this.opts = o;
    this.minimized = false;
    this.maximized = false;
    this.onClose = o.onClose || null;
    this.titleText = h('span.win-title-text', o.title || '');
    this.iconEl = o.icon ? appIcon(o.icon, 16) : null;
    const btns = h('div.win-btns');
    if (o.minimizable !== false) btns.append(h('button.wb.wb-min', { title: 'Minimalizuj', 'aria-label': 'Minimalizuj', onclick: (e) => { e.stopPropagation(); this.minimize(); } }, h('span', '')));
    if (o.maximizable !== false) btns.append(h('button.wb.wb-max', { title: 'Maksymalizuj', 'aria-label': 'Maksymalizuj', onclick: (e) => { e.stopPropagation(); this.toggleMax(); } }, h('span', '')));
    btns.append(h('button.wb.wb-close', { title: 'Zamknij', 'aria-label': 'Zamknij', onclick: (e) => { e.stopPropagation(); this.close(); } }, h('span', '')));
    this.titleBar = h('div.win-title', this.iconEl, this.titleText, btns);
    this.body = h('div.win-body');
    if (o.content) this.body.append(o.content);
    this.el = h('div.win' + (o.className ? '.' + o.className : ''), { role: 'dialog', 'aria-label': o.title || '' }, this.titleBar, this.body);
    if (o.resizable !== false) {
      this.grip = h('div.win-grip');
      this.el.append(this.grip);
      this.grip.addEventListener('pointerdown', (e) => this.startResize(e));
    }
    const area = wm.area.getBoundingClientRect();
    const W = Math.min(o.width || 700, Math.max(320, area.width - 20));
    const H = Math.min(o.height || 480, Math.max(240, area.height - 20));
    let x = o.x !== undefined ? o.x : Math.max(10, (area.width - W) / 2 + (wm.cascade % 6) * 26 - 60);
    let y = o.y !== undefined ? o.y : Math.max(10, (area.height - H) / 2 + (wm.cascade % 6) * 22 - 50);
    wm.cascade++;
    Object.assign(this.el.style, { left: x + 'px', top: y + 'px', width: W + 'px', height: H + 'px' });
    this.el.addEventListener('pointerdown', () => this.focus(), true);
    this.titleBar.addEventListener('pointerdown', (e) => this.startDrag(e));
    this.titleBar.addEventListener('dblclick', (e) => { if (!e.target.closest('.wb') && o.maximizable !== false) this.toggleMax(); });
    wm.area.append(this.el);
    this.taskBtn = h('button.tb-app', { title: o.title || '', onclick: () => this.onTaskClick() }, o.icon ? appIcon(o.icon, 20) : null, h('span.tb-app-t', o.taskTitle || o.title || ''));
    wm.taskButtons.append(this.taskBtn);
    if (MOBILE() || o.maximized) this.applyMax(true);
    this.clampIntoView();
  }

  setTitle(t, taskTitle) {
    this.titleText.textContent = t;
    this.el.setAttribute('aria-label', t);
    this.taskBtn.title = t;
    this.taskBtn.querySelector('.tb-app-t').textContent = taskTitle || t;
  }

  onTaskClick() {
    if (this.minimized) { this.restore(); this.focus(); }
    else if (this.wm.active === this) this.minimize();
    else this.focus();
  }

  focus() {
    if (this.minimized) return;
    if (this.wm.active !== this) {
      this.z = ++this.wm.z;
      this.el.style.zIndex = this.z;
      this.wm.setActive(this);
      if (this.opts.onFocus) this.opts.onFocus();
    }
  }

  minimize() {
    this.minimized = true;
    this.el.classList.add('minimized');
    this.wm.focusTop();
  }
  restore() {
    if (!this.minimized) return;
    this.minimized = false;
    this.el.classList.remove('minimized');
  }

  toggleMax() { this.applyMax(!this.maximized); }
  applyMax(on) {
    if (MOBILE()) on = true;
    if (on && !this.maximized) this.saved = { left: this.el.style.left, top: this.el.style.top, width: this.el.style.width, height: this.el.style.height };
    this.maximized = on;
    this.el.classList.toggle('maximized', on);
    if (!on && this.saved) Object.assign(this.el.style, this.saved);
    if (this.opts.onResize) this.opts.onResize();
  }

  clampIntoView() {
    if (this.maximized) return;
    const a = this.wm.area.getBoundingClientRect();
    let x = parseFloat(this.el.style.left) || 0;
    let y = parseFloat(this.el.style.top) || 0;
    let w = parseFloat(this.el.style.width) || 400;
    let hh = parseFloat(this.el.style.height) || 300;
    w = Math.min(w, a.width);
    hh = Math.min(hh, a.height);
    x = Math.min(Math.max(x, -w + 120), a.width - 120);
    y = Math.min(Math.max(y, 0), a.height - 40);
    Object.assign(this.el.style, { left: x + 'px', top: y + 'px', width: w + 'px', height: hh + 'px' });
  }

  startDrag(e) {
    if (e.button !== 0 || e.target.closest('.wb') || MOBILE()) return;
    const sx = e.clientX, sy = e.clientY;
    let moved = false;
    let ox, oy;
    const move = (ev) => {
      const dx = ev.clientX - sx, dy = ev.clientY - sy;
      if (!moved && Math.abs(dx) + Math.abs(dy) < 4) return;
      if (!moved) {
        moved = true;
        if (this.maximized) {
          // „odklejenie” zmaksymalizowanego okna przy przeciąganiu
          const ratio = (sx - this.el.getBoundingClientRect().left) / this.el.offsetWidth;
          this.applyMax(false);
          const w = this.el.offsetWidth;
          const a = this.wm.area.getBoundingClientRect();
          this.el.style.left = (sx - a.left - w * ratio) + 'px';
          this.el.style.top = '0px';
        }
        ox = parseFloat(this.el.style.left) || 0;
        oy = parseFloat(this.el.style.top) || 0;
        document.body.classList.add('dragging');
      }
      const a = this.wm.area.getBoundingClientRect();
      const nx = Math.min(Math.max(ox + dx, -this.el.offsetWidth + 120), a.width - 80);
      const ny = Math.min(Math.max(oy + dy, 0), a.height - 30);
      this.el.style.left = nx + 'px';
      this.el.style.top = ny + 'px';
    };
    const up = () => {
      document.removeEventListener('pointermove', move);
      document.removeEventListener('pointerup', up);
      document.body.classList.remove('dragging');
    };
    document.addEventListener('pointermove', move);
    document.addEventListener('pointerup', up);
  }

  startResize(e) {
    if (e.button !== 0 || this.maximized) return;
    e.preventDefault();
    e.stopPropagation();
    const sx = e.clientX, sy = e.clientY;
    const ow = this.el.offsetWidth, oh = this.el.offsetHeight;
    const minW = this.opts.minWidth || 320, minH = this.opts.minHeight || 200;
    document.body.classList.add('dragging', 'resizing');
    const move = (ev) => {
      this.el.style.width = Math.max(minW, ow + ev.clientX - sx) + 'px';
      this.el.style.height = Math.max(minH, oh + ev.clientY - sy) + 'px';
      if (this.opts.onResize) this.opts.onResize();
    };
    const up = () => {
      document.removeEventListener('pointermove', move);
      document.removeEventListener('pointerup', up);
      document.body.classList.remove('dragging', 'resizing');
    };
    document.addEventListener('pointermove', move);
    document.addEventListener('pointerup', up);
  }

  async close(force = false) {
    if (!force && this.opts.beforeClose) {
      const ok = await this.opts.beforeClose();
      if (!ok) return;
    }
    this.el.remove();
    this.taskBtn.remove();
    this.wm.windows.delete(this.id);
    if (this.onClose) this.onClose();
    if (this.wm.active === this) { this.wm.active = null; this.wm.focusTop(); }
  }
}
