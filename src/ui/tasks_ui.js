// Okno „Zadania INF.03” (tymczasowa wersja – pełna wersja w kolejnym kroku).
import { h } from './dom.js';
export function openTasks(app) {
  return app.wm.open({ id: 'tasks', title: 'Zadania INF.03', icon: 'tasks', width: 760, height: 560, content: h('div.tasks', h('p', 'Zadania – w przygotowaniu.')) });
}
