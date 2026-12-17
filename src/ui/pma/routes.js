// Rejestr stron phpMyAdmin (parametr route w adresie index.php?route=...).

import { h } from '../dom.js';
import { msg, link } from './core.js';
import { pageHome, pageDatabases, pageSql, pageSqlResults, pageStatus, pageVariables, pageCollations, pageEngines, pagePlugins, pageStub } from './pages_sql.js';
import { pageDbStructure, pageCreateTable, pageAddField, pageChangeColumn, pageDbOperations, pageDbSearch } from './pages_db.js';
import { pageTableStructure, pageIndexEdit, pageRelation, pageInsertEdit, pageTableSearch, pageTableOperations } from './pages_table.js';
import { pageImport, pageExport } from './pages_io.js';
import { pageUsers, pageUserEdit, pageDbPrivileges } from './pages_users.js';

const needDb = (fn) => (pma, ctx) => {
  if (!ctx.db || !pma.server.getDb(ctx.db)) return h('div', msg('error', `#1049 - Unknown database '${ctx.params.db || ''}'`), h('p', link('Wróć do listy baz danych', () => pma.go('/server/databases'))));
  return fn(pma, ctx);
};
const needTable = (fn) => needDb((pma, ctx) => {
  if (!ctx.table || !pma.tableObj(ctx.db, ctx.table)) return h('div', msg('error', `#1146 - Table '${ctx.db}.${ctx.params.table || ''}' doesn't exist`), h('p', link(`Wróć do bazy ${ctx.db}`, () => pma.go('/database/structure', { db: ctx.db }))));
  return fn(pma, ctx);
});

export function registerPages(pma) {
  Object.assign(pma.pages, {
    '/': pageHome,
    '/server/databases': pageDatabases,
    '/server/sql': pageSql,
    '/database/sql': needDb(pageSql),
    '/table/sql': needTable(pageSql),
    '/sql': pageSqlResults,
    '/server/status': pageStatus,
    '/server/variables': pageVariables,
    '/server/collations': pageCollations,
    '/server/engines': pageEngines,
    '/server/plugins': pagePlugins,
    '/server/privileges': pageUsers,
    '/server/user-edit': pageUserEdit,
    '/server/export': pageExport,
    '/server/import': pageImport,
    '/server/replication': pageStub('Replikacja', 'Replikacja serwerów nie jest symulowana – nie występuje na egzaminie INF.03.'),
    '/preferences/manage': pageStub('Ustawienia', 'Ustawienia phpMyAdmina nie są symulowane. Liczbę wierszy na stronie zmienisz w widoku przeglądania tabeli („Liczba wierszy”).'),
    '/database/structure': needDb(pageDbStructure),
    '/database/search': needDb(pageDbSearch),
    '/database/operations': needDb(pageDbOperations),
    '/database/export': needDb(pageExport),
    '/database/import': needDb(pageImport),
    '/database/privileges': needDb(pageDbPrivileges),
    '/database/multi-table-query': pageStub('Zapytanie przez przykład', 'Kreator zapytań wielotabelowych nie jest symulowany. Zapytanie z JOIN wpisz w zakładce SQL – na egzaminie i tak zapisujesz kwerendy w pliku tekstowym.'),
    '/database/routines': pageStub('Procedury i funkcje', 'Procedury składowane nie są symulowane.'),
    '/database/events': pageStub('Zdarzenia', 'Zdarzenia (harmonogram) nie są symulowane.'),
    '/database/triggers': pageStub('Wyzwalacze', 'Wyzwalacze nie są symulowane.'),
    '/database/tracking': pageStub('Śledzenie', 'Śledzenie zmian nie jest symulowane.'),
    '/database/designer': pageStub('Widok projektu', 'Graficzny projektant relacji nie jest symulowany. Relacje (klucze obce) dodasz w strukturze tabeli → „Widok relacyjny”.'),
    '/database/central-columns': pageStub('Kolumny centralne', 'Kolumny centralne nie są symulowane.'),
    '/table/create': needDb(pageCreateTable),
    '/table/structure': needTable(pageTableStructure),
    '/table/addfield': needTable(pageAddField),
    '/table/structure/change': needTable(pageChangeColumn),
    '/table/indexes': needTable(pageIndexEdit),
    '/table/relation': needTable(pageRelation),
    '/table/change': needTable(pageInsertEdit),
    '/table/search': needTable(pageTableSearch),
    '/table/operations': needTable(pageTableOperations),
    '/table/export': needTable(pageExport),
    '/table/import': needTable(pageImport),
    '/table/privileges': needTable(pageDbPrivileges),
    '/table/tracking': pageStub('Śledzenie', 'Śledzenie zmian nie jest symulowane.'),
    '/table/triggers': pageStub('Wyzwalacze', 'Wyzwalacze nie są symulowane.'),
  });
}
