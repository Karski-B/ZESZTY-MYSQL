// Drobne narzędzia DOM: h('div.klasa#id', {atrybuty}, ...dzieci), formatowanie i ikony.

export function h(sel, props, ...children) {
  let tag = 'div';
  let id = null;
  const classes = [];
  const m = String(sel).match(/^[a-zA-Z0-9-]+/);
  if (m) tag = m[0];
  String(sel).slice(m ? m[0].length : 0).replace(/([.#])([^.#]+)/g, (_, k, v) => {
    if (k === '.') classes.push(v); else id = v;
    return '';
  });
  const el = document.createElement(tag);
  if (id) el.id = id;
  if (classes.length) el.className = classes.join(' ');
  if (props && (typeof props !== 'object' || props instanceof Node || Array.isArray(props))) {
    children.unshift(props);
    props = null;
  }
  if (props) {
    for (const [k, v] of Object.entries(props)) {
      if (v === undefined || v === null || v === false) continue;
      if (k === 'class') el.className = (el.className ? el.className + ' ' : '') + v;
      else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
      else if (k === 'dataset') Object.assign(el.dataset, v);
      else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
      else if (k === 'html') el.innerHTML = v;
      else if (k === 'value') el.value = v;
      else if (k === 'checked' || k === 'selected' || k === 'disabled' || k === 'readOnly' || k === 'multiple') el[k] = !!v;
      else if (v === true) el.setAttribute(k, '');
      else el.setAttribute(k, v);
    }
  }
  append(el, children);
  return el;
}

export function append(el, children) {
  for (const c of children) {
    if (c === null || c === undefined || c === false || c === true) continue;
    if (Array.isArray(c)) append(el, c);
    else if (c instanceof Node) el.appendChild(c);
    else el.appendChild(document.createTextNode(String(c)));
  }
  return el;
}

export function clear(el) { while (el.firstChild) el.removeChild(el.firstChild); return el; }

export function esc(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

// sprintf w stylu PHP: %s, %d, %1$s, %01.4f
export function fmt(str, ...args) {
  let i = 0;
  return String(str).replace(/%(?:(\d+)\$)?(0?\d*(?:\.\d+)?)?([sdf%])/g, (m, pos, spec, type) => {
    if (type === '%') return '%';
    const v = pos ? args[+pos - 1] : args[i++];
    if (type === 'd') return String(Math.trunc(Number(v)));
    if (type === 'f') {
      const p = spec && spec.includes('.') ? +spec.split('.')[1] : 6;
      return Number(v).toFixed(p);
    }
    return String(v);
  });
}

// polska odmiana: 1 wiersz, 2-4 wiersze, 5+ wierszy
export function plural(n, one, few, many) {
  const a = Math.abs(n);
  if (a === 1) return one;
  const d = a % 10, dd = a % 100;
  if (d >= 2 && d <= 4 && !(dd >= 12 && dd <= 14)) return few;
  return many;
}

export function debounce(fn, ms) {
  let t = null;
  return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
}

export function downloadText(name, text, mime = 'text/plain') {
  const blob = new Blob([text], { type: mime + ';charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
}

export function pad2(n) { return String(n).padStart(2, '0'); }
export function timeHMS(d = new Date()) { return `${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`; }

// ---------------------------------------------------------------- ikony (własne, proste SVG)
const P = {
  db: '<ellipse cx="8" cy="3.5" rx="5.5" ry="2" fill="#c9d7e8" stroke="#4d6c8f"/><path d="M2.5 3.5v9c0 1.1 2.5 2 5.5 2s5.5-.9 5.5-2v-9" fill="#dfe8f3" stroke="#4d6c8f"/><path d="M2.5 7c0 1.1 2.5 2 5.5 2s5.5-.9 5.5-2M2.5 10c0 1.1 2.5 2 5.5 2s5.5-.9 5.5-2" fill="none" stroke="#4d6c8f"/>',
  table: '<rect x="1.5" y="2.5" width="13" height="11" fill="#fff" stroke="#5c7a99"/><rect x="1.5" y="2.5" width="13" height="3" fill="#8fb0d3" stroke="#5c7a99"/><path d="M1.5 8.5h13M1.5 11h13M6 5.5v8M10.5 5.5v8" stroke="#9fb6cc"/>',
  view: '<rect x="1.5" y="2.5" width="13" height="11" fill="#fff" stroke="#7a8a5c"/><path d="M3 8c1.5-2.5 8.5-2.5 10 0-1.5 2.5-8.5 2.5-10 0z" fill="#e6f0d0" stroke="#5f7a2e"/><circle cx="8" cy="8" r="1.6" fill="#5f7a2e"/>',
  col: '<rect x="5" y="1.5" width="6" height="13" fill="#fff" stroke="#5c7a99"/><path d="M5 5h6M5 8h6M5 11h6" stroke="#9fb6cc"/>',
  key: '<circle cx="5" cy="8" r="3.2" fill="#f2c94c" stroke="#a07800"/><circle cx="4.3" cy="8" r="1" fill="#fff"/><path d="M8 8h6.5M12 8v2.5M14 8v2" stroke="#a07800" stroke-width="1.6" fill="none"/>',
  keyu: '<circle cx="5" cy="8" r="3.2" fill="#c8c8c8" stroke="#777"/><circle cx="4.3" cy="8" r="1" fill="#fff"/><path d="M8 8h6.5M12 8v2.5M14 8v2" stroke="#777" stroke-width="1.6" fill="none"/>',
  home: '<path d="M2 8L8 2.5 14 8" fill="none" stroke="#555" stroke-width="1.5"/><path d="M4 7v6.5h3v-4h2v4h3V7" fill="#f4f4f4" stroke="#555"/>',
  docs: '<path d="M3 2.5h7l3 3v8H3z" fill="#fff" stroke="#666"/><path d="M5 7h6M5 9h6M5 11h4" stroke="#888"/>',
  help: '<circle cx="8" cy="8" r="6.3" fill="#e8f0fb" stroke="#3d6db5"/><path d="M6.2 6.3a1.9 1.9 0 1 1 2.7 1.7c-.6.3-.9.7-.9 1.4v.4" fill="none" stroke="#3d6db5" stroke-width="1.4"/><circle cx="8" cy="11.8" r=".9" fill="#3d6db5"/>',
  gear: '<circle cx="8" cy="8" r="2.2" fill="none" stroke="#555" stroke-width="1.4"/><path d="M8 1.5v2.2M8 12.3v2.2M1.5 8h2.2M12.3 8h2.2M3.4 3.4l1.6 1.6M11 11l1.6 1.6M3.4 12.6L5 11M11 5l1.6-1.6" stroke="#555" stroke-width="1.6"/>',
  reload: '<path d="M13 8a5 5 0 1 1-1.6-3.7" fill="none" stroke="#2f7d32" stroke-width="1.6"/><path d="M13.6 1.8v3.6H10" fill="none" stroke="#2f7d32" stroke-width="1.6"/>',
  plus: '<circle cx="8" cy="8" r="6.3" fill="#e9f6e2" stroke="#3a8a2a"/><path d="M8 4.5v7M4.5 8h7" stroke="#3a8a2a" stroke-width="1.8"/>',
  browse: '<rect x="1.5" y="2.5" width="13" height="11" fill="#fff" stroke="#5c7a99"/><path d="M1.5 6h13M1.5 9.5h13M5.5 2.5v11" stroke="#9fb6cc"/><path d="M8 8l4 1.6-1.6.7-.7 1.6z" fill="#333"/>',
  structure: '<rect x="1.5" y="1.5" width="13" height="13" fill="#fff" stroke="#5c7a99"/><path d="M4 5h8M4 8h8M4 11h8" stroke="#5c7a99" stroke-width="1.3"/>',
  search: '<circle cx="6.5" cy="6.5" r="4" fill="#eef4fb" stroke="#3d5f86" stroke-width="1.5"/><path d="M9.5 9.5L14 14" stroke="#3d5f86" stroke-width="2"/>',
  insert: '<rect x="1.5" y="3.5" width="13" height="9" fill="#fff" stroke="#5c7a99"/><path d="M8 5v6M5 8h6" stroke="#3a8a2a" stroke-width="1.8"/>',
  empty: '<path d="M3 4h10l-1 10H4z" fill="#fff" stroke="#777"/><path d="M2 4h12M6 2.5h4" stroke="#777"/>',
  drop: '<circle cx="8" cy="8" r="6.3" fill="#fbe5e5" stroke="#c0392b"/><path d="M5.3 5.3l5.4 5.4M10.7 5.3l-5.4 5.4" stroke="#c0392b" stroke-width="1.8"/>',
  edit: '<path d="M3 13l1-3.5 7-7 2.5 2.5-7 7z" fill="#fff4c2" stroke="#8a6d00"/><path d="M10 3.5l2.5 2.5" stroke="#8a6d00"/>',
  copy: '<rect x="2.5" y="2.5" width="8" height="9" fill="#fff" stroke="#666"/><rect x="5.5" y="4.5" width="8" height="9" fill="#fff" stroke="#666"/>',
  sql: '<rect x="1" y="3" width="14" height="10" rx="1.5" fill="#fff" stroke="#6b5b95"/><text x="8" y="10.6" text-anchor="middle" font-size="6.2" font-family="Arial" font-weight="bold" fill="#6b5b95">SQL</text>',
  export: '<path d="M3 3h6v2H5v6h6V9h2v4H3z" fill="#eaf1f8" stroke="#3d5f86"/><path d="M8 8l5-5M9.5 3H13v3.5" fill="none" stroke="#3d5f86" stroke-width="1.6"/>',
  import: '<path d="M3 3h6v2H5v6h6V9h2v4H3z" fill="#eaf1f8" stroke="#3d5f86"/><path d="M13 3L8 8M8 4.5V8h3.5" fill="none" stroke="#3d5f86" stroke-width="1.6"/>',
  ops: '<path d="M10.5 1.8a3.5 3.5 0 0 0-3.3 4.6L2 11.6 4.4 14l5.2-5.2a3.5 3.5 0 0 0 4.6-3.3l-2 2-2-.5-.5-2z" fill="#ddd" stroke="#555"/>',
  users: '<circle cx="6" cy="5" r="2.6" fill="#f3d9b1" stroke="#8a6a3a"/><path d="M1.5 14c0-3 2-4.6 4.5-4.6S10.5 11 10.5 14z" fill="#7da7d9" stroke="#3d5f86"/><circle cx="11.5" cy="5.5" r="2.1" fill="#f3d9b1" stroke="#8a6a3a"/><path d="M11 9.4c2 0 3.5 1.3 3.5 4.1h-3" fill="#a7c4e6" stroke="#3d5f86"/>',
  status: '<path d="M1.5 14.5h13" stroke="#555"/><rect x="2.5" y="8" width="2.5" height="6" fill="#7da7d9"/><rect x="6.5" y="4" width="2.5" height="10" fill="#5c8fd0"/><rect x="10.5" y="6" width="2.5" height="8" fill="#7da7d9"/>',
  vars: '<rect x="1.5" y="2.5" width="13" height="11" fill="#fff" stroke="#666"/><path d="M3.5 6h3M3.5 9h3M3.5 12h3M8 6h5M8 9h5M8 12h5" stroke="#888"/>',
  charset: '<text x="8" y="12" text-anchor="middle" font-size="10" font-family="Georgia" fill="#3d5f86">Aą</text>',
  engine: '<rect x="2" y="4" width="12" height="8" rx="1" fill="#ddd" stroke="#555"/><circle cx="5.5" cy="8" r="1.5" fill="#555"/><path d="M9 6.5h3.5M9 9.5h3.5" stroke="#555"/>',
  plugin: '<path d="M4 6h3V3.5a1.5 1.5 0 0 1 3 0V6h2v3h-1.5a1.5 1.5 0 0 0 0 3H12v2H4z" fill="#e0e8f0" stroke="#3d5f86"/>',
  more: '<circle cx="4" cy="8" r="1.4" fill="#555"/><circle cx="8" cy="8" r="1.4" fill="#555"/><circle cx="12" cy="8" r="1.4" fill="#555"/>',
  ok: '<circle cx="8" cy="8" r="6.5" fill="#5cb85c"/><path d="M4.8 8.2l2.2 2.2 4.3-4.6" fill="none" stroke="#fff" stroke-width="1.8"/>',
  err: '<circle cx="8" cy="8" r="6.5" fill="#d9534f"/><path d="M5.5 5.5l5 5M10.5 5.5l-5 5" stroke="#fff" stroke-width="1.8"/>',
  notice: '<path d="M8 1.5L15 14H1z" fill="#f0ad4e" stroke="#b77b1c"/><path d="M8 6v4" stroke="#fff" stroke-width="1.8"/><circle cx="8" cy="12" r=".9" fill="#fff"/>',
  info: '<circle cx="8" cy="8" r="6.5" fill="#3d7fc1"/><path d="M8 7v5" stroke="#fff" stroke-width="1.8"/><circle cx="8" cy="4.6" r="1" fill="#fff"/>',
  folder: '<path d="M1.5 4V13h13V5.5H7.5L6 4z" fill="#f6d36b" stroke="#b08a1e"/>',
  file: '<path d="M3.5 1.5h6l3 3v10h-9z" fill="#fff" stroke="#777"/><path d="M9.5 1.5v3h3" fill="none" stroke="#777"/>',
  print: '<rect x="4" y="2" width="8" height="4" fill="#fff" stroke="#555"/><rect x="2" y="6" width="12" height="5" fill="#ddd" stroke="#555"/><rect x="4" y="9" width="8" height="5" fill="#fff" stroke="#555"/>',
  sort: '<path d="M5 2v12M2.5 11.5L5 14l2.5-2.5M11 14V2M8.5 4.5L11 2l2.5 2.5" fill="none" stroke="#555" stroke-width="1.3"/>',
  asc: '<path d="M8 4l4.5 7h-9z" fill="#555"/>',
  desc: '<path d="M8 12L3.5 5h9z" fill="#555"/>',
  lock: '<rect x="3" y="7" width="10" height="7" rx="1" fill="#f2c94c" stroke="#8a6d00"/><path d="M5 7V5a3 3 0 0 1 6 0v2" fill="none" stroke="#8a6d00" stroke-width="1.4"/>',
  unlock: '<rect x="3" y="7" width="10" height="7" rx="1" fill="#ddd" stroke="#666"/><path d="M5 7V5a3 3 0 0 1 6 0" fill="none" stroke="#666" stroke-width="1.4"/>',
  rename: '<rect x="1.5" y="4.5" width="13" height="7" fill="#fff" stroke="#666"/><path d="M4 6.5v3M7 6v4" stroke="#333"/>',
  chart: '<path d="M2 14V2M2 14h12" stroke="#555"/><path d="M3 11l3-4 3 2 4-6" fill="none" stroke="#c0392b" stroke-width="1.5"/>',
  php: '<ellipse cx="8" cy="8" rx="7" ry="4.3" fill="#8892bf"/><text x="8" y="10" text-anchor="middle" font-size="5.5" font-family="Arial" font-weight="bold" fill="#fff">php</text>',
  explain: '<circle cx="8" cy="8" r="6.3" fill="#fff" stroke="#555"/><path d="M8 7v4.5" stroke="#555" stroke-width="1.6"/><circle cx="8" cy="4.8" r="1" fill="#555"/>',
  trigger: '<path d="M9 1.5L3 9h4l-1 5.5L12.5 7h-4z" fill="#f6d36b" stroke="#8a6d00"/>',
  routine: '<text x="8" y="12" text-anchor="middle" font-size="10" font-style="italic" font-family="Georgia" fill="#3d5f86">ƒ</text>',
  event: '<rect x="2" y="3" width="12" height="11" fill="#fff" stroke="#666"/><path d="M2 6h12" stroke="#c0392b" stroke-width="2"/><path d="M5 2v2M11 2v2" stroke="#666"/>',
  track: '<path d="M2 12l3-5 3 3 4-7 2 3" fill="none" stroke="#3d5f86" stroke-width="1.5"/>',
  designer: '<rect x="1.5" y="2" width="6" height="5" fill="#fff" stroke="#5c7a99"/><rect x="8.5" y="9" width="6" height="5" fill="#fff" stroke="#5c7a99"/><path d="M7.5 4.5h3v4.5" fill="none" stroke="#5c7a99"/>',
  replication: '<ellipse cx="5" cy="5" rx="3.3" ry="1.4" fill="#dfe8f3" stroke="#4d6c8f"/><path d="M1.7 5v5c0 .8 1.5 1.4 3.3 1.4" fill="none" stroke="#4d6c8f"/><path d="M9 10h5M12 8l2 2-2 2" fill="none" stroke="#4d6c8f" stroke-width="1.3"/>',
  close: '<path d="M4 4l8 8M12 4l-8 8" stroke="#333" stroke-width="1.5"/>',
  arrowL: '<path d="M10 3L5 8l5 5" fill="none" stroke="#444" stroke-width="1.8"/>',
  arrowR: '<path d="M6 3l5 5-5 5" fill="none" stroke="#444" stroke-width="1.8"/>',
  playR: '<path d="M10 3L5 8l5 5M13 3L8 8l5 5" fill="none" stroke="#444" stroke-width="1.5"/>',
  down: '<path d="M3 6l5 5 5-5" fill="none" stroke="#444" stroke-width="1.6"/>',
  console: '<rect x="1" y="2.5" width="14" height="11" rx="1" fill="#1e1e1e"/><path d="M3.5 6l2.5 2-2.5 2M7.5 10.5h4" stroke="#ddd" stroke-width="1.3" fill="none"/>',
  bookmark: '<path d="M4 2h8v12l-4-3-4 3z" fill="#f6d36b" stroke="#8a6d00"/>',
};

export function icon(name, cls = '') {
  const span = document.createElement('span');
  span.className = 'ic' + (cls ? ' ' + cls : '');
  span.innerHTML = `<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">${P[name] || P.file}</svg>`;
  return span;
}

// duże ikony aplikacji (pulpit, pasek zadań) – własne rysunki, bez logotypów
const APP = {
  xampp: '<rect x="3" y="3" width="42" height="42" rx="9" fill="#e8742c"/><rect x="11" y="13" width="26" height="4" rx="2" fill="#fff"/><rect x="11" y="22" width="26" height="4" rx="2" fill="#fff"/><rect x="11" y="31" width="26" height="4" rx="2" fill="#fff"/><circle cx="18" cy="15" r="3.6" fill="#7a3510" stroke="#fff" stroke-width="1.6"/><circle cx="30" cy="24" r="3.6" fill="#7a3510" stroke="#fff" stroke-width="1.6"/><circle cx="22" cy="33" r="3.6" fill="#7a3510" stroke="#fff" stroke-width="1.6"/>',
  browser: '<circle cx="24" cy="24" r="20" fill="#3b82c4"/><ellipse cx="24" cy="24" rx="8.5" ry="20" fill="none" stroke="#dcefff" stroke-width="2.2"/><path d="M4 24h40M7.5 13.5h33M7.5 34.5h33" stroke="#dcefff" stroke-width="2.2"/><circle cx="24" cy="24" r="20" fill="none" stroke="#1f5f99" stroke-width="2"/>',
  cmd: '<rect x="3" y="6" width="42" height="36" rx="3" fill="#1d1d1d" stroke="#555" stroke-width="1.5"/><rect x="3" y="6" width="42" height="6" rx="3" fill="#3a3a3a"/><path d="M10 19l7 5.5-7 5.5" fill="none" stroke="#e6e6e6" stroke-width="2.6"/><path d="M21 33h11" stroke="#e6e6e6" stroke-width="2.6"/>',
  notepad: '<rect x="8" y="5" width="32" height="39" rx="2" fill="#fff" stroke="#6d8fb5" stroke-width="2"/><rect x="8" y="5" width="32" height="7" fill="#9bc0e6"/><path d="M14 19h20M14 25h20M14 31h20M14 37h13" stroke="#8aa1bb" stroke-width="2"/>',
  tasks: '<rect x="7" y="5" width="34" height="39" rx="3" fill="#fff" stroke="#2f7d32" stroke-width="2"/><rect x="17" y="2.5" width="14" height="6" rx="2" fill="#2f7d32"/><path d="M12 18l3 3 5-6M12 29l3 3 5-6M12 39l3 3" fill="none" stroke="#2f7d32" stroke-width="2.4"/><path d="M24 19h12M24 30h12M24 40h8" stroke="#7a8a7a" stroke-width="2.2"/>',
  book: '<path d="M6 8c6-2 12-2 18 2 6-4 12-4 18-2v32c-6-2-12-2-18 2-6-4-12-4-18-2z" fill="#fff" stroke="#8e44ad" stroke-width="2"/><path d="M24 10v32" stroke="#8e44ad" stroke-width="2"/><path d="M10 16h10M10 22h10M28 16h10M28 22h10M28 28h7" stroke="#b892cc" stroke-width="2"/>',
  folder: '<path d="M4 11v29h40V15H22l-4-4z" fill="#f6c94a" stroke="#b08a1e" stroke-width="2"/><path d="M4 18h40" stroke="#e0b23a" stroke-width="2"/>',
  sqlfile: '<path d="M10 4h20l9 9v31H10z" fill="#fff" stroke="#777" stroke-width="2"/><path d="M30 4v9h9" fill="none" stroke="#777" stroke-width="2"/><rect x="13" y="24" width="23" height="11" rx="2" fill="#6b5b95"/><text x="24.5" y="32.5" text-anchor="middle" font-size="8.5" font-family="Arial" font-weight="bold" fill="#fff">SQL</text>',
  txtfile: '<path d="M10 4h20l9 9v31H10z" fill="#fff" stroke="#777" stroke-width="2"/><path d="M30 4v9h9" fill="none" stroke="#777" stroke-width="2"/><path d="M15 21h19M15 27h19M15 33h19M15 39h12" stroke="#999" stroke-width="2"/>',
  start: '<g fill="#fff"><circle cx="12" cy="12" r="4.5"/><circle cx="24" cy="12" r="4.5"/><circle cx="36" cy="12" r="4.5"/><circle cx="12" cy="24" r="4.5"/><circle cx="24" cy="24" r="4.5"/><circle cx="36" cy="24" r="4.5"/><circle cx="12" cy="36" r="4.5"/><circle cx="24" cy="36" r="4.5"/><circle cx="36" cy="36" r="4.5"/></g>',
  pc: '<rect x="4" y="7" width="40" height="27" rx="2" fill="#2b5d8f" stroke="#1b3c5e" stroke-width="2"/><rect x="8" y="11" width="32" height="19" fill="#9fd0f5"/><path d="M18 34l-2 7h16l-2-7" fill="#c9cfd6" stroke="#7d8790" stroke-width="2"/><path d="M13 42h22" stroke="#7d8790" stroke-width="2.4"/>',
};

export function appIcon(name, size = 32) {
  const span = document.createElement('span');
  span.className = 'appic';
  span.innerHTML = `<svg viewBox="0 0 48 48" width="${size}" height="${size}" aria-hidden="true">${APP[name] || APP.txtfile}</svg>`;
  return span;
}
