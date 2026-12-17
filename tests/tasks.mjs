// Testy zadań: rozwiązania wzorcowe muszą przechodzić sprawdzarkę, typowe błędy muszą być wykrywane,
// a sortowanie w zadaniach „ordered” musi być jednoznaczne (bez remisów zależnych od kolejności fizycznej).
import { DATASETS, ARKUSZE, TOPICS } from '../src/tasks/data.js';
import { checkTask, baseline, makeDump, parseKwerendy, assignAnswers, checkImport, statementCount } from '../src/tasks/checker.js';
import { Server } from '../src/engine/server.js';

const verbose = process.argv.includes('-v');
let pass = 0;
let fail = 0;
const bad = (msg) => { fail++; console.log('  ✗ ' + msg); };
const good = () => { pass++; };

function expectOk(ds, task, answer, label, { allowWarn = false } = {}) {
  let r;
  try { r = checkTask(ds, task, answer); } catch (e) { bad(`${label}: wyjątek ${e.message}`); return null; }
  if (!r.ok) bad(`${label}: oczekiwano zaliczenia, a jest: ${r.msgs.join(' | ')}`);
  else if (!allowWarn && r.warn.length) bad(`${label}: niepotrzebne uwagi: ${r.warn.join(' | ')}`);
  else good();
  return r;
}
function expectFail(ds, task, answer, label, fragment) {
  let r;
  try { r = checkTask(ds, task, answer); } catch (e) { bad(`${label}: wyjątek ${e.message}`); return null; }
  if (r.ok) bad(`${label}: błędna odpowiedź została zaliczona`);
  else if (fragment && !r.msgs.join(' ').includes(fragment)) bad(`${label}: brak komunikatu „${fragment}”, są: ${r.msgs.join(' | ')}`);
  else good();
  return r;
}

// kopia serwera z odwróconą fizyczną kolejnością wierszy – wykrywa remisy w ORDER BY
function reversedRows(srv, db) {
  const c = srv.clone();
  for (const t of c.getDb(db).tables.values()) if (t.kind === 'BASE TABLE') { t.rows.reverse(); t._idx = null; t.version = (t.version || 0) + 1; }
  return c;
}
function resultOf(srv, db, sql) {
  const s = srv.createSession({ internal: true });
  s.execute('USE `' + db + '`');
  const res = s.execute(sql, { stopOnError: true });
  s.close();
  return res.filter((r) => r.kind === 'resultset').pop();
}

function checkSet(label, ds, tasks) {
  console.log(`• ${label}`);
  try { baseline(ds); } catch (e) { bad(`${label}: baza startowa: ${e.message}`); return; }
  for (const t of tasks) {
    const tl = `${label} #${t.n}`;
    const r = expectOk(ds, t, t.sql, `${tl} (wzorzec)`);
    if (!r) continue;
    if (t.check.type === 'select') {
      if (!r.expected || !r.expected.rows.length) bad(`${tl}: wzorzec zwraca pusty wynik`);
      if (verbose) console.log(`    ${tl}: ${r.expected.columns.map((c) => c.name).join(' | ')}\n      ` + r.expected.rows.map((x) => x.join(' | ')).join('\n      '));
      if (t.check.ordered && !t.check.orderCols) {
        const a = resultOf(baseline(ds), ds.db, t.sql);
        const b = resultOf(reversedRows(baseline(ds), ds.db), ds.db, t.sql);
        if (JSON.stringify(a.rows) !== JSON.stringify(b.rows)) bad(`${tl}: sortowanie niejednoznaczne (remisy w ORDER BY)`);
      }
      expectFail(ds, t, 'SELECT 1;', `${tl} (SELECT 1)`);
    } else {
      expectFail(ds, t, 'SELECT 1;', `${tl} (sam SELECT)`, 'wpisano tylko zapytanie wybierające');
    }
  }
}

for (const a of ARKUSZE) checkSet(`Arkusz ${a.id}`, DATASETS[a.dataset], a.tasks);
for (const tp of TOPICS) checkSet(`Ćwiczenia ${tp.id}`, DATASETS.sklep, tp.items);

// ---------------------------------------------------------------- typowe błędy
console.log('• Typowe błędy');
const A = Object.fromEntries(ARKUSZE.map((a) => [a.id, a]));
const ds = (id) => DATASETS[A[id].dataset];
const task = (id, n) => A[id].tasks[n - 1];
expectFail(ds('schronisko'), task('schronisko', 1), "SELECT imie, rasa, wiek FROM zwierzeta WHERE gatunek = 'pies' AND adoptowany = 0;", 'brak ORDER BY', 'kolejność wierszy');
expectFail(ds('schronisko'), task('schronisko', 1), "SELECT imie, rasa, wiek FROM zwierzeta WHERE gatunek = 'pies' AND adoptowany = 0 ORDER BY wiek DESC;", 'DESC zamiast ASC', 'kolejność wierszy');
expectFail(ds('schronisko'), task('schronisko', 1), "SELECT * FROM zwierzeta WHERE gatunek = 'pies' AND adoptowany = 0 ORDER BY wiek;", 'gwiazdka', 'Zamiast *');
expectFail(ds('schronisko'), task('schronisko', 1), "SELECT imie, rasa, wiek FROM zwierzeta WHERE gatunek = 'pies' ORDER BY wiek;", 'brak warunku', 'za dużo wierszy');
expectOk(ds('schronisko'), task('schronisko', 1), "select wiek, imie, rasa from zwierzeta where adoptowany=0 and gatunek='pies' order by wiek asc", 'kolumny w innej kolejności', { allowWarn: true });
expectFail(ds('schronisko'), task('schronisko', 2), 'SELECT imie, nazwisko, data_adopcji FROM adopcje JOIN zwierzeta ON adopcje.zwierze_id = zwierzeta.id JOIN opiekunowie ON adopcje.opiekun_id = opiekunowie.id;', 'niejednoznaczna kolumna', '#1052');
expectFail(ds('schronisko'), task('schronisko', 3), 'SELECT gatunek, COUNT(*) FROM zwierzeta WHERE adoptowany = 0 GROUP BY gatunek;', 'brak aliasu', 'AS liczba');
expectOk(ds('schronisko'), task('schronisko', 3), 'SELECT gatunek, COUNT(id) AS Liczba FROM zwierzeta WHERE adoptowany = 0 GROUP BY gatunek', 'COUNT(id) i alias wielką literą');
expectFail(ds('schronisko'), task('schronisko', 4), 'UPDATE zwierzeta SET adoptowany = 1;', 'UPDATE bez WHERE', 'nie ma klauzuli WHERE');
expectOk(ds('schronisko'), task('schronisko', 4), 'UPDATE zwierzeta SET adoptowany = 1 WHERE id = 4', 'UPDATE po id');
expectFail(ds('schronisko'), task('schronisko', 5), "CREATE USER 'wolontariusz'@'%' IDENTIFIED BY 'Pies2026!'; GRANT SELECT, UPDATE ON schronisko.zwierzeta TO 'wolontariusz'@'%';", 'zły host', "sprawdź nazwę hosta");
expectFail(ds('schronisko'), task('schronisko', 5), "CREATE USER 'wolontariusz'@'localhost' IDENTIFIED BY 'pies2026!'; GRANT SELECT, UPDATE ON schronisko.zwierzeta TO 'wolontariusz'@'localhost';", 'złe hasło', 'hasło jest inne');
expectFail(ds('schronisko'), task('schronisko', 5), "CREATE USER 'wolontariusz'@'localhost' IDENTIFIED BY 'Pies2026!'; GRANT SELECT, UPDATE ON schronisko.* TO 'wolontariusz'@'localhost';", 'uprawnienia na całą bazę', 'uprawnienia do bazy');
expectOk(ds('schronisko'), task('schronisko', 5), "CREATE USER wolontariusz@localhost IDENTIFIED BY 'Pies2026!';\nGRANT UPDATE, SELECT ON `schronisko`.`zwierzeta` TO wolontariusz@localhost;\nFLUSH PRIVILEGES;", 'GRANT w innej kolejności + FLUSH');
expectOk(ds('kino'), task('kino', 4), 'CREATE TABLE rezerwacje (id INT UNSIGNED NOT NULL AUTO_INCREMENT, seans_id INT NOT NULL, liczba_biletow INT NOT NULL DEFAULT 1, email VARCHAR(60), PRIMARY KEY (id));', 'CREATE TABLE z UNSIGNED i NOT NULL', { allowWarn: true });
expectFail(ds('kino'), task('kino', 4), 'CREATE TABLE rezerwacje (id INT AUTO_INCREMENT PRIMARY KEY, seans_id INT NOT NULL, liczba_biletow INT DEFAULT 1, email VARCHAR(50));', 'zła długość', 'oczekiwano varchar(60)');
expectFail(ds('kino'), task('kino', 4), 'CREATE TABLE rezerwacje (id INT AUTO_INCREMENT PRIMARY KEY, seans_id INT, liczba_biletow INT DEFAULT 1, email VARCHAR(60));', 'brak NOT NULL', 'NOT NULL');
expectFail(ds('kino'), task('kino', 4), 'CREATE TABLE rezerwacja (id INT AUTO_INCREMENT PRIMARY KEY, seans_id INT NOT NULL, liczba_biletow INT DEFAULT 1, email VARCHAR(60));', 'literówka w nazwie tabeli', 'Brak tabeli');
expectOk(ds('kino'), task('kino', 5), "INSERT INTO seanse VALUES (NULL, 4, 3, '2026-02-09', '18:00', 20);", 'INSERT bez listy kolumn');
expectFail(ds('kino'), task('kino', 5), "INSERT INTO seanse (film_id, sala_id, data_seansu, godzina, cena) VALUES (4, 3, '2026-09-02', '18:00', 20);", 'zła data', 'dane różnią się');
expectFail(ds('biblioteka'), task('biblioteka', 2), 'SELECT czytelnicy.imie, czytelnicy.nazwisko, ksiazki.tytul FROM wypozyczenia JOIN czytelnicy ON wypozyczenia.czytelnik_id = czytelnicy.id JOIN ksiazki ON wypozyczenia.ksiazka_id = ksiazki.id WHERE wypozyczenia.data_zwrotu = NULL;', '= NULL', 'IS NULL');
expectOk(ds('biblioteka'), task('biblioteka', 2), 'SELECT c.imie, c.nazwisko, k.tytul FROM czytelnicy c, ksiazki k, wypozyczenia w WHERE w.czytelnik_id = c.id AND w.ksiazka_id = k.id AND w.data_zwrotu IS NULL', 'złączenie w WHERE z aliasami');
expectFail(ds('liga'), task('liga', 3), 'SELECT druzyny.nazwa, COUNT(*) AS liczba_zawodnikow FROM druzyny LEFT JOIN zawodnicy ON zawodnicy.druzyna_id = druzyny.id GROUP BY druzyny.nazwa;', 'COUNT(*) przy LEFT JOIN', 'COUNT(zawodnicy.id)');
expectFail(ds('liga'), task('liga', 3), 'SELECT druzyny.nazwa, COUNT(zawodnicy.id) AS liczba_zawodnikow FROM druzyny JOIN zawodnicy ON zawodnicy.druzyna_id = druzyny.id GROUP BY druzyny.nazwa;', 'JOIN zamiast LEFT JOIN', 'LEFT JOIN');
expectOk(ds('liga'), task('liga', 4), 'SELECT data_meczu, bramki_gospodarza + bramki_goscia AS suma_bramek FROM mecze WHERE bramki_gospodarza + bramki_goscia = (SELECT MAX(bramki_gospodarza + bramki_goscia) FROM mecze);', 'podzapytanie z MAX');
expectFail(ds('liga'), task('liga', 5), 'CREATE TABLE trenerzy (id INT AUTO_INCREMENT PRIMARY KEY, imie VARCHAR(40) NOT NULL, nazwisko VARCHAR(40) NOT NULL, druzyna_id INT);', 'brak klucza obcego', 'brak klucza obcego');
expectFail(ds('przychodnia'), task('przychodnia', 5), 'ALTER TABLE pacjenci ADD telefon VARCHAR(12);', 'kolumna bez AFTER', 'AFTER');
expectFail(ds('przychodnia'), task('przychodnia', 4), "DELETE FROM wizyty WHERE data_wizyty <= '2026-01-12';", 'za dużo usuniętych', 'dane różnią się');
expectOk(ds('pensjonat'), task('pensjonat', 4), 'UPDATE pokoje SET cena_za_noc = cena_za_noc + cena_za_noc * 10 / 100 WHERE pietro = 2', 'UPDATE z procentem zapisanym inaczej');
expectFail(ds('planszowki'), task('planszowki', 3), 'SELECT gry.nazwa, AVG(oceny.ocena) AS srednia FROM gry JOIN oceny ON oceny.gra_id = gry.id GROUP BY gry.nazwa ORDER BY srednia DESC LIMIT 3;', 'bez ROUND', 'wartości są inne');
const T = Object.fromEntries(TOPICS.map((t) => [t.id, t]));
expectOk(DATASETS.sklep, T.users.items[5], "ALTER USER 'kasjer'@'localhost' IDENTIFIED BY 'NoweHaslo1';", 'ALTER USER zamiast SET PASSWORD');
expectOk(DATASETS.sklep, T.users.items[3], "REVOKE DELETE ON sklep.* FROM szef@localhost", 'REVOKE bez apostrofów');
expectFail(DATASETS.sklep, T.ddl.items[4], 'ALTER TABLE produkty RENAME COLUMN ilosc TO stan;', 'RENAME COLUMN w 10.4', '#1064');
expectOk(DATASETS.sklep, T.join.items[4], 'SELECT imie, nazwisko FROM klienci WHERE id NOT IN (SELECT klient_id FROM zamowienia);', 'NOT IN zamiast LEFT JOIN');
expectOk(DATASETS.sklep, T.sub.items[1], "SELECT DISTINCT klienci.imie FROM klienci JOIN zamowienia ON zamowienia.klient_id = klienci.id JOIN produkty ON produkty.id = zamowienia.produkt_id WHERE produkty.nazwa = 'Ser żółty';", 'JOIN zamiast podzapytania');

// ---------------------------------------------------------------- kwerendy.txt
console.log('• Plik kwerendy.txt');
const eq = (a, b, label) => { if (JSON.stringify(a) === JSON.stringify(b)) good(); else bad(`${label}: ${JSON.stringify(a)} ≠ ${JSON.stringify(b)}`); };
const two = [{ sql: 'SELECT 1;' }, { sql: "CREATE USER 'a'@'localhost'; GRANT SELECT ON x.* TO 'a'@'localhost';" }, { sql: 'SELECT 3;' }];
eq(assignAnswers(two, 'zapytanie 1: SELECT a FROM t;\nzapytanie 2: CREATE USER x;\nGRANT SELECT ON d.* TO x;\nzapytanie 3: SELECT c FROM t;'),
  ['SELECT a FROM t', 'CREATE USER x;\nGRANT SELECT ON d.* TO x', 'SELECT c FROM t'], 'etykiety „zapytanie N:”');
eq(assignAnswers(two, 'SELECT a FROM t;\nCREATE USER x;\nGRANT SELECT ON d.* TO x;\nSELECT c FROM t;'), ['SELECT a FROM t', 'CREATE USER x;\nGRANT SELECT ON d.* TO x', 'SELECT c FROM t'], 'bez etykiet');
eq(assignAnswers(two, '1. SELECT a FROM t;\n3) SELECT c\nFROM t;'), ['SELECT a FROM t', '', 'SELECT c\nFROM t'], 'numeracja 1. 3)');
eq(assignAnswers(two, '-- zapytanie 1\nSELECT a FROM t;\n# Kwerenda 3 –\nSELECT c FROM t WHERE x = 1.5;'), ['SELECT a FROM t', '', 'SELECT c FROM t WHERE x = 1.5'], 'etykiety w komentarzach');
eq(assignAnswers(two, 'zapytanie 1: \nzapytanie 2: \nzapytanie 3: SELECT c FROM t;'), ['', '', 'SELECT c FROM t'], 'pusty szablon');
eq(assignAnswers(two, "Zapytanie 1: SELECT 'zapytanie 2: x' FROM t;"), ["SELECT 'zapytanie 2: x' FROM t", '', ''], 'etykieta w tekście');
eq(parseKwerendy('').list, [], 'pusty plik');
eq(statementCount('SELECT 1; -- komentarz\n;'), 1, 'liczenie instrukcji');

// ---------------------------------------------------------------- sprawdzanie importu
console.log('• Import bazy');
{
  const dsx = DATASETS.schronisko;
  const live = Server.createXampp();
  const s = live.createSession({ internal: true });
  let r = checkImport(live, dsx);
  if (r.ok || !r.msgs[0].includes('Nie ma bazy')) bad('import: brak bazy nie wykryty'); else good();
  s.execute('USE test');
  s.execute(makeDump(dsx));
  r = checkImport(live, dsx);
  if (r.ok || !r.msgs.join(' ').includes('niewłaściwej bazy')) bad('import: import do złej bazy nie wykryty: ' + r.msgs.join(' | ')); else good();
  s.execute('CREATE DATABASE schronisko; USE schronisko;');
  r = checkImport(live, dsx);
  if (r.ok || !r.msgs.join(' ').includes('brak tabeli')) bad('import: pusta baza nie wykryta'); else good();
  const res = s.execute(makeDump(dsx), { stopOnError: true });
  if (res.some((x) => x.kind === 'error')) bad('import: plik baza.sql zgłasza błąd: ' + res.find((x) => x.kind === 'error').error.message);
  r = checkImport(live, dsx);
  if (!r.ok) bad('import: poprawny import niezaliczony: ' + r.msgs.join(' | ')); else good();
  if (!/^-- phpMyAdmin SQL Dump/.test(makeDump(dsx)) || /CREATE DATABASE|USE `/.test(makeDump(dsx))) bad('baza.sql: zły nagłówek albo zawiera CREATE DATABASE/USE'); else good();
}

console.log(`\nZadania: ${pass}/${pass + fail} sprawdzeń poprawnych`);
process.exit(fail ? 1 : 0);
