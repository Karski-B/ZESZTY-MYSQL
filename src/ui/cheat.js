// Ściąga SQL / MySQL (MariaDB 10.4 z XAMPP) / phpMyAdmin / PHP mysqli – do nauki na egzamin INF.03.
import { h, clear } from './dom.js';
import { highlightSql } from './pma/core.js';

// `kod` -> <code>, **tekst** -> <b>
function txt(s) {
  const out = [];
  const re = /`([^`]+)`|\*\*([^*]+)\*\*/g;
  let last = 0;
  let m;
  while ((m = re.exec(s))) {
    if (m.index > last) out.push(s.slice(last, m.index));
    out.push(m[1] !== undefined ? h('code', m[1]) : h('b', m[2]));
    last = re.lastIndex;
  }
  if (last < s.length) out.push(s.slice(last));
  return out;
}
const p = (s) => h('p', txt(s));
const h3 = (s) => h('h3', s);
const ul = (items) => h('ul', items.map((i) => h('li', txt(i))));
const note = (s) => h('div.ch-note', txt(s));
const tbl = (head, rows) => h('table.ch-tbl', h('thead', h('tr', head.map((x) => h('th', x)))), h('tbody', rows.map((r) => h('tr', r.map((c) => h('td', txt(c)))))));
function code(src, lang = 'sql') {
  const pre = h('pre', lang === 'sql' ? highlightSql(src) : src);
  return h('div.ch-code', pre, h('button.ch-copy', { onclick: (e) => { navigator.clipboard?.writeText(src).catch(() => {}); e.target.textContent = 'Skopiowano'; setTimeout(() => { e.target.textContent = 'Kopiuj'; }, 1200); } }, 'Kopiuj'));
}

const SECTIONS = [
  { id: 'start', title: 'XAMPP i phpMyAdmin', body: () => [
    h3('1. Uruchomienie serwera'),
    ul(['Otwórz **XAMPP Control Panel** i kliknij **Start** przy modułach **Apache** (serwer WWW) i **MySQL** (serwer baz danych MariaDB).',
      'Działający moduł ma zielone tło nazwy i numer portu: Apache 80/443, MySQL 3306.',
      'phpMyAdmin otwierasz przyciskiem **Admin** przy MySQL albo adresem `http://localhost/phpmyadmin/`.',
      'Bez Apache phpMyAdmin się nie otworzy (ERR_CONNECTION_REFUSED), a bez MySQL zobaczysz błąd **#2002**.']),
    h3('2. Nowa baza danych'),
    ul(['Zakładka **Bazy danych** → wpisz nazwę (dokładnie taką jak w treści zadania) → metoda porównywania napisów, np. `utf8mb4_polish_ci` lub `utf8mb4_general_ci` → **Utwórz**.',
      'To samo w SQL: `CREATE DATABASE nazwa;`']),
    h3('3. Import pliku .sql'),
    ul(['Najpierw **kliknij bazę w lewym panelu** (inaczej błąd #1046 „No database selected”).',
      'Zakładka **Import** → **Przeglądaj…** → wybierz plik (np. `baza.sql` z pulpitu) → **Importuj** na dole strony.',
      'Komunikat „Import zakończony sukcesem” oznacza, że tabele są w bazie – sprawdź je w lewym panelu.',
      'Błąd #1050 „Table already exists” – plik był już zaimportowany. Usuń tabele albo zaimportuj do pustej bazy.']),
    h3('4. Wykonywanie zapytań'),
    ul(['Zakładka **SQL** (na poziomie bazy) → wpisz zapytanie → **Wykonaj** (albo Ctrl+Enter).',
      'Wynik zapytania SELECT pojawi się jako tabela – na egzaminie robisz jego zrzut ekranu.',
      'Przycisk **Edytuj** przy wyniku wraca do zapytania, **Utwórz kod PHP** pokazuje zapytanie jako napis PHP.']),
    h3('5. Eksport i użytkownicy'),
    ul(['**Eksport** → Szybki → SQL → **Eksportuj** zapisuje kopię bazy w pliku .sql.',
      '**Konta użytkowników** → **Dodaj konto użytkownika** – formularz tworzy użytkownika i nadaje uprawnienia (poniżej pokazuje się wygenerowany SQL).']),
  ] },
  { id: 'konsola', title: 'Konsola MySQL', body: () => [
    p('W panelu XAMPP przycisk **Shell** otwiera wiersz poleceń z gotową ścieżką. W zwykłym wierszu polecenia (cmd) najpierw przejdź do folderu z programem mysql:'),
    code('cd C:\\xampp\\mysql\\bin\nmysql -u root\nmysql -u uczen -p          (zapyta o hasło)\nmysql -u root -e "SHOW DATABASES;"', 'cmd'),
    p('Polecenia w monitorze MariaDB (każde zakończ średnikiem):'),
    code(`SHOW DATABASES;
CREATE DATABASE sklep;
USE sklep;
SOURCE C:/Users/uczen/Desktop/baza.sql;
SHOW TABLES;
DESCRIBE produkty;
SHOW CREATE TABLE produkty;
SELECT * FROM produkty;
SHOW GRANTS FOR 'kasjer'@'localhost';
exit`),
    ul(['Jeśli zapomnisz średnika, pojawi się znak zachęty `->` – dopisz `;` i naciśnij Enter.',
      'Kopia bazy z konsoli: `mysqldump -u root sklep > C:\\Users\\uczen\\Desktop\\kopia.sql`.',
      'Przy niedomkniętym apostrofie prompt wygląda tak: `\'>` – dopisz brakujący `\'`.']),
  ] },
  { id: 'select', title: 'SELECT i WHERE', body: () => [
    h3('Kolejność klauzul (zapamiętaj!)'),
    code(`SELECT kolumny
FROM tabela
WHERE warunek_dla_wierszy
GROUP BY kolumna
HAVING warunek_dla_grup
ORDER BY kolumna ASC|DESC
LIMIT liczba;`),
    h3('Wybieranie kolumn'),
    code(`SELECT * FROM produkty;                       -- wszystkie kolumny
SELECT nazwa, cena FROM produkty;             -- tylko wybrane („jedynie pola…”)
SELECT nazwa AS produkt, cena * 1.23 AS brutto FROM produkty;   -- aliasy
SELECT DISTINCT miasto FROM klienci;          -- bez powtórzeń`),
    h3('Warunki WHERE'),
    tbl(['Operator', 'Przykład', 'Znaczenie'], [
      ['`=  <>  !=  <  >  <=  >=`', "`cena >= 10`", 'porównania (tekst w apostrofach: `miasto = \'Kraków\'`)'],
      ['`AND  OR  NOT`', "`cena > 2 AND cena < 5`", 'łączenie warunków – każdy warunek pełny'],
      ['`BETWEEN a AND b`', '`cena BETWEEN 2 AND 4`', 'przedział z końcami włącznie'],
      ['`IN (…)`', '`kategoria_id IN (1, 3)`', 'jedna z wartości z listy'],
      ['`LIKE`', "`nazwa LIKE 'M%'`", '`%` – dowolny ciąg znaków, `_` – jeden znak'],
      ['`IS NULL`', '`miasto IS NULL`', 'pole puste (nigdy `= NULL`!)'],
      ['`IS NOT NULL`', '`email IS NOT NULL`', 'pole niepuste'],
    ]),
    code(`SELECT imie, nazwisko FROM klienci WHERE miasto = 'Kraków' AND YEAR(data_urodzenia) > 1995;
SELECT nazwa FROM produkty WHERE nazwa LIKE '%ka';          -- kończy się na „ka”
SELECT nazwa FROM produkty WHERE data_dodania BETWEEN '2024-01-01' AND '2024-03-31';`),
    h3('Sortowanie i ograniczanie'),
    code(`SELECT nazwa, cena FROM produkty ORDER BY cena DESC;            -- malejąco
SELECT nazwisko, imie FROM klienci ORDER BY nazwisko, imie;     -- po dwóch kolumnach
SELECT nazwa, cena FROM produkty ORDER BY cena LIMIT 3;         -- 3 najtańsze
SELECT nazwa FROM produkty ORDER BY nazwa LIMIT 5, 5;           -- pomiń 5, pokaż kolejne 5`),
    note('Tekst i daty zawsze w apostrofach: `\'Kraków\'`, `\'2024-03-01\'`. Nazwy tabel i kolumn bez apostrofów (ewentualnie w grawisach: `` `nazwa` ``).'),
  ] },
  { id: 'agregaty', title: 'Funkcje agregujące, GROUP BY', body: () => [
    tbl(['Funkcja', 'Wynik'], [['`COUNT(*)`', 'liczba wierszy'], ['`COUNT(kolumna)`', 'liczba niepustych wartości'], ['`COUNT(DISTINCT kolumna)`', 'liczba różnych wartości'],
      ['`SUM(kolumna)`', 'suma'], ['`AVG(kolumna)`', 'średnia'], ['`MIN(kolumna)` / `MAX(kolumna)`', 'najmniejsza / największa wartość']]),
    code(`SELECT COUNT(*) AS liczba FROM produkty;
SELECT ROUND(AVG(cena), 2) AS srednia FROM produkty;
SELECT kategoria_id, COUNT(*) AS liczba, SUM(ilosc) AS sztuk
FROM produkty
GROUP BY kategoria_id;`),
    h3('WHERE a HAVING'),
    ul(['`WHERE` filtruje **wiersze przed grupowaniem** – nie można w nim używać COUNT/SUM/AVG (błąd #1111).',
      '`HAVING` filtruje **gotowe grupy** – tu wpisujesz warunki na wynikach funkcji agregujących.']),
    code(`SELECT miasto, COUNT(*) AS ilu
FROM klienci
WHERE miasto IS NOT NULL
GROUP BY miasto
HAVING COUNT(*) > 1
ORDER BY ilu DESC;`),
    note('Kolumny w SELECT obok funkcji agregującej powinny występować w GROUP BY. MariaDB w XAMPP tego nie wymusza, ale wynik dla kolumn spoza GROUP BY jest przypadkowy.'),
  ] },
  { id: 'join', title: 'JOIN i podzapytania', body: () => [
    h3('Złączenie dwóch tabel (relacja)'),
    code(`SELECT produkty.nazwa, kategorie.nazwa
FROM produkty
JOIN kategorie ON produkty.kategoria_id = kategorie.id;`),
    p('`JOIN` = `INNER JOIN` – zwraca tylko pary pasujących wierszy. Gdy ta sama nazwa kolumny jest w obu tabelach, pisz `tabela.kolumna` (inaczej błąd #1052).'),
    h3('Aliasy tabel i trzy tabele'),
    code(`SELECT k.imie, k.nazwisko, p.nazwa, z.ilosc
FROM zamowienia z
JOIN klienci k ON z.klient_id = k.id
JOIN produkty p ON z.produkt_id = p.id
WHERE k.miasto = 'Kraków';`),
    h3('LEFT JOIN – także wiersze bez pary'),
    code(`-- kategorie z liczbą produktów, również te puste (0)
SELECT kategorie.nazwa, COUNT(produkty.id) AS liczba
FROM kategorie
LEFT JOIN produkty ON produkty.kategoria_id = kategorie.id
GROUP BY kategorie.id, kategorie.nazwa;

-- klienci bez zamówień
SELECT klienci.imie, klienci.nazwisko
FROM klienci
LEFT JOIN zamowienia ON zamowienia.klient_id = klienci.id
WHERE zamowienia.id IS NULL;`),
    h3('Złączenie w WHERE (starszy zapis – też poprawny)'),
    code(`SELECT produkty.nazwa, kategorie.nazwa
FROM produkty, kategorie
WHERE produkty.kategoria_id = kategorie.id;`),
    h3('Podzapytania'),
    code(`SELECT nazwa, cena FROM produkty WHERE cena > (SELECT AVG(cena) FROM produkty);
SELECT imie FROM klienci WHERE id IN (SELECT klient_id FROM zamowienia);
SELECT imie FROM klienci WHERE id NOT IN (SELECT klient_id FROM zamowienia);`),
  ] },
  { id: 'dml', title: 'INSERT, UPDATE, DELETE', body: () => [
    h3('Dodawanie wierszy'),
    code(`INSERT INTO produkty (nazwa, cena, ilosc) VALUES ('Banan', 4.10, 50);
INSERT INTO produkty (nazwa, cena) VALUES ('Kiwi', 1.50), ('Mango', 7.99);   -- kilka wierszy
INSERT INTO produkty VALUES (NULL, 'Sok', 4.99, 20, 5, '2024-04-01');       -- wszystkie kolumny po kolei`),
    ul(['Kolumnę z AUTO_INCREMENT (id) pomiń albo wpisz `NULL` – serwer nada kolejny numer.',
      'Liczba wartości musi być równa liczbie kolumn (inaczej #1136).']),
    h3('Zmiana danych'),
    code(`UPDATE produkty SET cena = 3.99 WHERE id = 2;
UPDATE produkty SET cena = cena * 1.1 WHERE kategoria_id = 1;      -- podwyżka o 10%
UPDATE klienci SET miasto = 'Poznań', nazwisko = 'Nowicki' WHERE id = 4;   -- kilka kolumn`),
    h3('Usuwanie'),
    code(`DELETE FROM zamowienia WHERE data_zam < '2024-01-01';
TRUNCATE TABLE zamowienia;     -- usuwa wszystkie wiersze i zeruje AUTO_INCREMENT`),
    note('**UPDATE i DELETE bez WHERE zmieniają/usuwają WSZYSTKIE wiersze tabeli!** Najpierw sprawdź warunek zapytaniem SELECT … WHERE ….'),
  ] },
  { id: 'ddl', title: 'CREATE, ALTER, DROP', body: () => [
    h3('Najważniejsze typy danych'),
    tbl(['Typ', 'Zastosowanie'], [['`INT`', 'liczby całkowite (id, ilość)'], ['`TINYINT` / `BOOLEAN`', 'małe liczby, wartości 0/1'], ['`DECIMAL(7,2)`', 'kwoty – 7 cyfr, w tym 2 po przecinku'],
      ['`FLOAT` / `DOUBLE`', 'liczby zmiennoprzecinkowe (przybliżone)'], ['`VARCHAR(50)`', 'tekst do 50 znaków'], ['`CHAR(11)`', 'tekst o stałej długości (np. PESEL)'], ['`TEXT`', 'długi tekst'],
      ['`DATE`', "data `'2024-03-01'`"], ['`TIME`', "godzina `'18:30:00'`"], ['`DATETIME` / `TIMESTAMP`', "data i godzina `'2024-03-01 18:30:00'`"], ["`ENUM('a','b')`", 'jedna z podanych wartości']]),
    h3('Tworzenie tabeli'),
    code(`CREATE TABLE opinie (
  id INT AUTO_INCREMENT PRIMARY KEY,
  produkt_id INT UNSIGNED NOT NULL,
  ocena TINYINT DEFAULT 5,
  tresc TEXT,
  email VARCHAR(60) UNIQUE,
  dodano DATE,
  FOREIGN KEY (produkt_id) REFERENCES produkty(id) ON DELETE CASCADE
);`),
    ul(['`PRIMARY KEY` – klucz główny, `AUTO_INCREMENT` – autonumeracja, `NOT NULL` – pole wymagane, `DEFAULT` – wartość domyślna, `UNIQUE` – wartości bez powtórzeń.',
      'Klucz obcy wymaga takiego samego typu jak kolumna, na którą wskazuje (również `UNSIGNED`) – inaczej błąd #1005 (errno 150).']),
    h3('Zmiana struktury'),
    code(`ALTER TABLE klienci ADD email VARCHAR(100);                    -- nowa kolumna na końcu
ALTER TABLE klienci ADD telefon VARCHAR(12) AFTER nazwisko;     -- po wskazanej kolumnie
ALTER TABLE klienci ADD pesel CHAR(11) FIRST;                   -- na początku
ALTER TABLE klienci MODIFY miasto VARCHAR(50) NOT NULL;         -- zmiana typu
ALTER TABLE produkty CHANGE ilosc stan INT DEFAULT 0;           -- zmiana nazwy (i typu)
ALTER TABLE produkty DROP COLUMN data_dodania;                  -- usunięcie kolumny
ALTER TABLE produkty RENAME TO towary;                          -- zmiana nazwy tabeli
ALTER TABLE zamowienia ADD FOREIGN KEY (klient_id) REFERENCES klienci(id);
ALTER TABLE kategorie ADD UNIQUE (nazwa);                       -- bez powtórzeń nazw`),
    note('W MariaDB 10.4 (XAMPP 8.2) nie ma `RENAME COLUMN` – nazwę kolumny zmienia `CHANGE stara nowa TYP`. Klucz główny w tabeli, która go nie ma: `ALTER TABLE t ADD PRIMARY KEY (id);`.'),
    h3('Usuwanie i inne obiekty'),
    code(`DROP TABLE opinie;
DROP DATABASE sklep;
CREATE VIEW drogie AS SELECT nazwa, cena FROM produkty WHERE cena > 10;
CREATE INDEX idx_nazwa ON produkty (nazwa);`),
  ] },
  { id: 'uzytkownicy', title: 'Użytkownicy i uprawnienia', body: () => [
    code(`CREATE USER 'jan'@'localhost' IDENTIFIED BY 'Haslo123';
GRANT SELECT, INSERT, UPDATE ON sklep.* TO 'jan'@'localhost';           -- wszystkie tabele bazy
GRANT SELECT ON sklep.produkty TO 'jan'@'localhost';                    -- jedna tabela
GRANT SELECT (nazwa, cena) ON sklep.produkty TO 'jan'@'localhost';      -- wybrane kolumny
GRANT ALL PRIVILEGES ON sklep.* TO 'jan'@'localhost' WITH GRANT OPTION; -- wszystko + przekazywanie
REVOKE DELETE ON sklep.* FROM 'jan'@'localhost';                        -- odebranie prawa
SHOW GRANTS FOR 'jan'@'localhost';
SET PASSWORD FOR 'jan'@'localhost' = PASSWORD('NoweHaslo');             -- albo ALTER USER … IDENTIFIED BY '…'
RENAME USER 'jan'@'localhost' TO 'janek'@'localhost';
DROP USER 'jan'@'localhost';`),
    tbl(['Zapis', 'Poziom'], [['`ON *.*`', 'globalnie – wszystkie bazy'], ['`ON sklep.*`', 'wszystkie tabele bazy sklep'], ['`ON sklep.produkty`', 'jedna tabela'], ['`SELECT (kolumna)`', 'wybrane kolumny']]),
    tbl(['Uprawnienie', 'Pozwala'], [['`SELECT`', 'odczyt (przeglądanie) danych'], ['`INSERT`', 'dodawanie wierszy'], ['`UPDATE`', 'zmianę danych'], ['`DELETE`', 'usuwanie wierszy'],
      ['`CREATE`, `ALTER`, `DROP`', 'tworzenie, zmianę i usuwanie tabel/baz'], ['`ALL PRIVILEGES`', 'wszystkie prawa na danym poziomie']]),
    ul(["Host: `'localhost'` – logowanie tylko z tego komputera, `'%'` – z dowolnego hosta. `'jan'@'localhost'` i `'jan'@'%'` to dwa różne konta!",
      'Hasło zawsze w apostrofach. `FLUSH PRIVILEGES;` nie jest potrzebne po GRANT/CREATE USER, ale nie szkodzi.',
      'W XAMPP GRANT dla nieistniejącego konta utworzy je bez hasła – lepiej zawsze zaczynać od CREATE USER.']),
  ] },
  { id: 'funkcje', title: 'Funkcje', body: () => [
    h3('Tekstowe'),
    tbl(['Funkcja', 'Przykład', 'Wynik'], [["`CONCAT(a, b, …)`", "`CONCAT(imie, ' ', nazwisko)`", "'Anna Łącka'"], ['`UPPER(s)` / `LOWER(s)`', "`UPPER('abc')`", "'ABC'"],
      ['`LENGTH(s)` / `CHAR_LENGTH(s)`', "`CHAR_LENGTH('Łódź')`", '4 (LENGTH liczy bajty: 7)'], ['`SUBSTRING(s, od, ile)`', "`SUBSTRING('Kraków', 1, 3)`", "'Kra'"],
      ['`LEFT(s, n)` / `RIGHT(s, n)`', "`LEFT('Kraków', 2)`", "'Kr'"], ['`TRIM(s)`', "`TRIM('  a  ')`", "'a'"], ['`REPLACE(s, z, na)`', "`REPLACE('a-b', '-', '/')`", "'a/b'"]]),
    h3('Liczbowe'),
    tbl(['Funkcja', 'Przykład', 'Wynik'], [['`ROUND(x, n)`', '`ROUND(5.7249, 2)`', '5.72'], ['`CEIL(x)` / `FLOOR(x)`', '`CEIL(4.1)`', '5'], ['`ABS(x)`', '`ABS(-3)`', '3'], ['`MOD(a, b)`', '`MOD(10, 3)`', '1'], ['`RAND()`', '`ORDER BY RAND() LIMIT 1`', 'losowy wiersz']]),
    h3('Daty'),
    tbl(['Funkcja', 'Przykład', 'Wynik'], [['`NOW()` / `CURDATE()` / `CURTIME()`', '`CURDATE()`', 'dzisiejsza data'], ['`YEAR(d)` / `MONTH(d)` / `DAY(d)`', "`YEAR('2024-03-05')`", '2024'],
      ['`DATEDIFF(d1, d2)`', "`DATEDIFF('2024-03-10', '2024-03-01')`", '9 (dni)'], ['`DATE_ADD(d, INTERVAL n DAY)`', "`DATE_ADD('2024-01-31', INTERVAL 1 MONTH)`", "'2024-02-29'"],
      ['`DATE_FORMAT(d, wzór)`', "`DATE_FORMAT(data_zam, '%d.%m.%Y')`", "'05.03.2024'"], ['`DATE(dt)`', "`DATE('2024-03-05 14:20:00')`", "'2024-03-05'"], ['`TIMESTAMPDIFF(YEAR, d1, d2)`', '`TIMESTAMPDIFF(YEAR, data_urodzenia, CURDATE())`', 'wiek w latach']]),
    h3('Warunkowe'),
    code(`SELECT nazwa, IF(ilosc > 0, 'dostępny', 'brak') AS stan FROM produkty;
SELECT nazwisko, IFNULL(miasto, 'brak danych') AS miasto FROM klienci;
SELECT nazwa,
  CASE WHEN cena < 3 THEN 'tani' WHEN cena < 10 THEN 'średni' ELSE 'drogi' END AS grupa
FROM produkty;`),
  ] },
  { id: 'php', title: 'PHP i MySQL (mysqli)', body: () => [
    p('W drugiej części egzaminu skrypt PHP pobiera dane z bazy. Najczęściej używa się proceduralnego **mysqli**:'),
    code(`<?php
$polaczenie = mysqli_connect('localhost', 'root', '', 'schronisko');
// mysqli_connect(serwer, użytkownik, hasło, baza) – w XAMPP root nie ma hasła

$zapytanie = "SELECT imie, rasa, wiek FROM zwierzeta WHERE gatunek = 'pies'";
$wynik = mysqli_query($polaczenie, $zapytanie);

while ($wiersz = mysqli_fetch_assoc($wynik)) {      // tablica asocjacyjna: $wiersz['imie']
    echo "<p>" . $wiersz['imie'] . " – " . $wiersz['rasa'] . "</p>";
}

mysqli_close($polaczenie);
?>`, 'php'),
    tbl(['Funkcja', 'Działanie'], [['`mysqli_connect(h, u, p, db)`', 'połączenie z serwerem i wybór bazy'], ['`mysqli_query($pol, $sql)`', 'wykonanie zapytania (dla SELECT zwraca wynik, dla INSERT/UPDATE – true/false)'],
      ['`mysqli_fetch_assoc($wynik)`', 'kolejny wiersz jako `$w[\'kolumna\']`'], ['`mysqli_fetch_row($wynik)`', 'kolejny wiersz jako `$w[0]`, `$w[1]`…'], ['`mysqli_fetch_array($wynik)`', 'oba sposoby naraz'],
      ['`mysqli_num_rows($wynik)`', 'liczba wierszy wyniku'], ['`mysqli_error($pol)`', 'treść ostatniego błędu'], ['`mysqli_close($pol)`', 'zamknięcie połączenia']]),
    h3('Dane z formularza'),
    code(`<?php
if (!empty($_POST['imie']) && !empty($_POST['wiek'])) {
    $pol = mysqli_connect('localhost', 'root', '', 'schronisko');
    $imie = mysqli_real_escape_string($pol, $_POST['imie']);
    $wiek = (int)$_POST['wiek'];
    mysqli_query($pol, "INSERT INTO zwierzeta (imie, gatunek, wiek, data_przyjecia) VALUES ('$imie', 'pies', $wiek, CURDATE())");
    mysqli_close($pol);
}
?>`, 'php'),
    note('W napisie PHP zapytanie SQL ma te same apostrofy co w phpMyAdmin – dlatego cały napis bierzemy w cudzysłów "…", a tekst w SQL w apostrofy \'…\'.'),
  ] },
  { id: 'bledy', title: 'Najczęstsze błędy', body: () => [
    tbl(['Kod', 'Komunikat', 'Co zrobić'], [
      ['#1064', 'You have an error in your SQL syntax … near \'…\'', 'Błąd składni tuż przed pokazanym fragmentem: literówka w słowie kluczowym, brak przecinka, nawiasu lub apostrofu, przecinek przed FROM.'],
      ['#1054', "Unknown column 'x' in 'field list'", 'Nie ma takiej kolumny – sprawdź pisownię (Struktura). Tekst w WHERE musi być w apostrofach.'],
      ['#1146', "Table 'baza.x' doesn't exist", 'Zła nazwa tabeli albo wybrana inna baza danych.'],
      ['#1046', 'No database selected', 'Kliknij bazę w lewym panelu albo wykonaj `USE nazwa;`.'],
      ['#1049', "Unknown database 'x'", 'Baza nie istnieje – utwórz ją.'],
      ['#1050 / #1007', 'Table/database already exists', 'Obiekt już istnieje (import wykonany dwa razy?).'],
      ['#1052', "Column 'x' in field list is ambiguous", 'Kolumna jest w kilku tabelach – napisz `tabela.kolumna`.'],
      ['#1062', "Duplicate entry 'x' for key 'PRIMARY'", 'Powtórzona wartość klucza – pomiń id (AUTO_INCREMENT).'],
      ['#1136', "Column count doesn't match value count", 'Liczba wartości ≠ liczba kolumn w INSERT.'],
      ['#1048 / #1364', "Column 'x' cannot be null / doesn't have a default value", 'Pole NOT NULL wymaga wartości.'],
      ['#1452', 'Cannot add or update a child row: a foreign key constraint fails', 'Klucz obcy wskazuje na nieistniejący wiersz.'],
      ['#1451', 'Cannot delete or update a parent row', 'Wiersz jest używany w innej tabeli – najpierw usuń powiązane wiersze.'],
      ['#1005', "Can't create table (errno: 150)", 'Klucz obcy: różne typy kolumn albo brak klucza w tabeli nadrzędnej.'],
      ['#1111', 'Invalid use of group function', 'COUNT/SUM/AVG w WHERE – przenieś warunek do HAVING.'],
      ['#1630 / #1305', 'FUNCTION … does not exist', 'Spacja między nazwą funkcji a nawiasem: `COUNT (*)` → `COUNT(*)`.'],
      ['#1045', "Access denied for user …", 'Zły użytkownik lub hasło.'],
      ['#1142', "… command denied to user …", 'Użytkownik nie ma uprawnienia – sprawdź GRANT.'],
      ['#2002', 'Nie można nawiązać połączenia…', 'Serwer MySQL jest wyłączony – Start w panelu XAMPP.'],
    ]),
    h3('Pułapki, które nie dają błędu, ale zły wynik'),
    ul(['`WHERE pole = NULL` zawsze daje 0 wierszy – używaj `IS NULL`.',
      '`cena > 10 AND < 20` to błąd – pisz `cena > 10 AND cena < 20` albo `BETWEEN`.',
      '`COUNT(*)` przy LEFT JOIN liczy też „puste” dopasowania – licz `COUNT(tabela.id)`.',
      'Brak `ORDER BY` – kolejność wierszy nie jest gwarantowana, a zadanie mówi „posortuj”.',
      '`UPDATE`/`DELETE` bez `WHERE` zmienia wszystkie wiersze.',
      'Napisy porównują się bez rozróżniania wielkości liter (`utf8mb4_…_ci`), ale wynik pokazuje oryginalny zapis.']),
  ] },
  { id: 'egzamin', title: 'Wskazówki egzaminacyjne', body: () => [
    ul(['Czytaj polecenie słowo po słowie: **„jedynie pola …”** – tylko te kolumny i w tej kolejności; **„posortowane”** – ORDER BY; **„nazwa kolumny / alias”** – AS.',
      'Bazę twórz **dokładnie o nazwie z treści** i importuj do niej plik przed pisaniem zapytań.',
      'Każde zapytanie najpierw wykonaj w phpMyAdmin, zrób zrzut ekranu wyniku, a dopiero potem wklej treść do pliku `kwerendy.txt`.',
      'Zapytania zmieniające dane (UPDATE, DELETE, ALTER) wykonuj jako ostatnie, bo zmieniają wyniki zapytań SELECT.',
      'W pliku `kwerendy.txt` opisz zapytania, np. `zapytanie 1: SELECT …;` – każde w nowym wierszu i zakończone średnikiem.',
      'Polskie litery w danych porównuj tak, jak są zapisane w bazie (`\'Łódź\'`) – kodowanie utf8mb4 je obsługuje.',
      'Jeśli coś zepsujesz, usuń tabele (albo całą bazę) i zaimportuj plik jeszcze raz – to szybsze niż ręczne poprawki.']),
    note('W oknie „Zadania INF.03” włącz **Tryb egzaminu**, żeby ćwiczyć bez podpowiedzi i z pomiarem czasu.'),
  ] },
];

// podświetla wystąpienia szukanego tekstu (bez rozróżniania wielkości liter)
function markText(root, q) {
  const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const hits = [];
  let n;
  while ((n = w.nextNode())) if (n.nodeValue.toLowerCase().includes(q)) hits.push(n);
  for (const t of hits) {
    const v = t.nodeValue;
    const low = v.toLowerCase();
    const frag = document.createDocumentFragment();
    let i = 0;
    let j;
    while ((j = low.indexOf(q, i)) !== -1) {
      if (j > i) frag.append(v.slice(i, j));
      frag.append(h('mark.ch-hit', v.slice(j, j + q.length)));
      i = j + q.length;
    }
    if (i < v.length) frag.append(v.slice(i));
    t.replaceWith(frag);
  }
}

export function openCheat(app, section) {
  const existing = app.wm.get('cheat');
  if (existing) { existing.restore(); existing.focus(); if (section && existing.show) existing.show(section); return existing; }
  const nav = h('div.ch-nav');
  const main = h('div.ch-main');
  const root = h('div.ch', nav, main);
  const win = app.wm.open({ id: 'cheat', title: 'Ściąga SQL – INF.03', icon: 'book', width: 940, height: 640, content: root });
  let cur = SECTIONS.find((s) => s.id === section) ? section : SECTIONS[0].id;
  const search = h('input.ch-search', { type: 'search', placeholder: 'Szukaj…', 'aria-label': 'Szukaj w ściądze' });
  const show = (id) => {
    cur = id;
    renderNav();
    const s = SECTIONS.find((x) => x.id === id) || SECTIONS[0];
    clear(main).append(h('h2', s.title), ...s.body());
    main.scrollTop = 0;
  };
  const renderNav = () => {
    clear(nav).append(search, ...SECTIONS.map((s) => h('button' + (s.id === cur ? '.on' : ''), { onclick: () => { search.value = ''; show(s.id); } }, s.title)));
    const on = nav.querySelector('button.on');
    if (on && nav.scrollWidth > nav.clientWidth) nav.scrollLeft = Math.max(0, on.offsetLeft - 8);
  };
  search.addEventListener('input', () => {
    const q = search.value.trim().toLowerCase();
    if (q.length < 2) { show(cur); return; }
    clear(main).append(h('h2', `Wyniki dla „${search.value.trim()}”`));
    let hits = 0;
    for (const s of SECTIONS) {
      // bloki: nagłówek h3 razem z treścią aż do następnego nagłówka
      const blocks = [];
      for (const node of s.body()) {
        if (node.tagName === 'H3' || !blocks.length) blocks.push([]);
        blocks[blocks.length - 1].push(node);
      }
      const found = blocks.filter((b) => b.some((n) => n.textContent.toLowerCase().includes(q)));
      if (!found.length) continue;
      hits += found.length;
      const nodes = found.flat();
      nodes.forEach((n) => markText(n, q));
      main.append(h('div.ch-hit-sec', h('h2.ch-hit-t', h('button.ch-hit-link', { onclick: () => { search.value = ''; show(s.id); } }, s.title, ' ›')), ...nodes));
    }
    if (!hits) main.append(h('p', 'Nic nie znaleziono. Spróbuj krótszego słowa, np. „join”, „#1064”, „grant”.'));
  });
  win.show = show;
  show(cur);
  return win;
}
