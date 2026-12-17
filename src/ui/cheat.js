// Ściąga SQL (tymczasowa wersja).
import { h } from './dom.js';
export function openCheat(app) {
  return app.wm.open({ id: 'cheat', title: 'Ściąga SQL', icon: 'book', width: 760, height: 560, content: h('div.cheat', h('p', 'Ściąga – w przygotowaniu.')) });
}
