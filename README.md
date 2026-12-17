# Symulator XAMPP + MySQL do nauki INF.03

Nieoficjalny symulator komputera egzaminacyjnego do części „bazy danych” egzaminu **INF.03**. Masz w nim panel XAMPP, phpMyAdmin po polsku, konsolę `mysql`, Notatnik i zadania w stylu egzaminu, które sprawdzają się automatycznie.

Wszystko działa w przeglądarce. To jeden plik **`index.html`**: nie trzeba niczego instalować, nie potrzeba serwera ani internetu.

![phpMyAdmin i panel XAMPP w symulatorze](docs/zrzut-phpmyadmin.jpg)

## Jak uruchomić

1. Pobierz plik [`index.html`](index.html) (na GitHubie: otwórz plik i kliknij **Download raw file**), a potem otwórz go dwuklikiem w przeglądarce (Chrome, Edge lub Firefox). Działa też na telefonie.
2. W oknie **XAMPP Control Panel** kliknij **Start** przy Apache i MySQL, a potem **Admin** przy MySQL. Otworzy się phpMyAdmin.
3. Otwórz **Zadania INF.03** z pulpitu i wybierz arkusz.

Bazy, pliki i postępy zapisują się w pamięci przeglądarki (localStorage). W menu Start są jeszcze trzy przydatne polecenia:

- **Zapisz stan do pliku…** i **Wczytaj stan z pliku…** przenoszą wszystko na inny komputer.
- **Zresetuj symulator…** przywraca stan jak po świeżej instalacji XAMPP.

## Co jest w środku

| Program | Co można robić |
|---|---|
| **XAMPP Control Panel** | Uruchamiać i zatrzymywać Apache i MySQL (porty, PID, logi), otwierać phpMyAdmin (**Admin**) i konsolę (**Shell**). |
| **Przeglądarka z phpMyAdmin 5.2.1** | Tworzyć bazy i tabele, zmieniać strukturę, przeglądać, wstawiać i edytować wiersze. Do tego zakładka SQL, wyszukiwanie, import i eksport plików `.sql`, konta użytkowników i uprawnienia, operacje na tabelach. Jak w prawdziwym XAMPP, phpMyAdmin wymaga uruchomionego Apache i MySQL. |
| **Wiersz polecenia** | Klient `mysql` (monitor MariaDB): `mysql -u root`, `-p`, `-e "…"`, `SOURCE plik.sql`, `mysql < plik.sql`, `mysqldump baza > plik.sql`. Działają też polecenia `cd`, `dir`, `type`, `notepad`, `start`. |
| **Notatnik i Eksplorator** | Wirtualny dysk `C:\` z plikami do importu, plikami `kwerendy.txt` i pobranymi eksportami. |
| **Zadania INF.03** | 94 zadania z automatycznym sprawdzaniem (opis niżej). |
| **Ściąga SQL** | 12 działów z wyszukiwarką: XAMPP i phpMyAdmin, konsola, SELECT, GROUP BY, JOIN, INSERT/UPDATE/DELETE, CREATE/ALTER, użytkownicy i GRANT, funkcje, PHP `mysqli`, kody błędów i wskazówki egzaminacyjne. |

## Zadania

- **8 arkuszy w stylu egzaminu**, od łatwych do trudnych: schronisko, kino, biblioteka, przychodnia, pensjonat, sklep z grami, stacja pogodowa i liga piłkarska. Każdy arkusz zakłada folder na pulpicie (np. `INF03_schronisko`) z plikiem `baza.sql` do zaimportowania i plikiem `kwerendy.txt` na odpowiedzi. Potem trzeba napisać 5 zapytań: SELECT, złączenia, grupowanie, zmiany danych i struktury, konta użytkowników.
- **9 działów ćwiczeń** na bazie `sklep`: SELECT i WHERE, sortowanie, funkcje agregujące, JOIN, podzapytania, funkcje, INSERT/UPDATE/DELETE, tworzenie tabel, użytkownicy i uprawnienia.

![Okno zadań: dobra odpowiedź i podpowiedź przy błędzie](docs/zrzut-zadania.jpg)

### Jak działa sprawdzarka

- Każda odpowiedź jest wykonywana na **świeżej kopii bazy**, zaimportowanej z pliku `baza.sql`. Eksperymenty na Twoim serwerze nie psują więc wyniku.
- W zapytaniach **SELECT** sprawdzany jest **wynik**, a nie tekst zapytania. Liczą się kolumny, wiersze i kolejność, jeśli zadanie każe sortować, oraz aliasy, jeśli zadanie ich wymaga. Przechodzi każde poprawne rozwiązanie, nie tylko wzorcowe.
- Przy poleceniach **zmieniających bazę** (INSERT, UPDATE, DELETE, CREATE, ALTER, GRANT…) sprawdzany jest **stan bazy po wykonaniu**: struktura tabel, dane, konta i uprawnienia.
- Przy błędzie sprawdzarka mówi konkretnie, co jest nie tak. Na przykład:
  - której kolumny brakuje;
  - które wiersze są nadmiarowe;
  - czy warunek jest za ostry albo za luźny;
  - czy w zapytaniu jest typowa pułapka, jak `= NULL` zamiast `IS NULL` albo UPDATE bez WHERE.
- Przycisk **„Sprawdź plik kwerendy.txt”** sprawdza naraz wszystkie zapytania z pliku zapisanego w Notatniku.
- **Tryb egzaminu** ukrywa podpowiedzi, oczekiwane wyniki i rozwiązania oraz mierzy czas.

## Silnik SQL

Symulator ma własny silnik SQL w JavaScripcie, odwzorowujący **MariaDB 10.4.32**, czyli wersję z XAMPP 8.2.12. Ustawienia są takie jak w XAMPP:

- `sql_mode` bez trybu ścisłego;
- kodowanie `utf8mb4`;
- konto `root` bez hasła.

Błędy mają te same kody i treść co na prawdziwym serwerze (`#1064`, `#1054`, `#1146`…), a pod nimi pojawia się podpowiedź po polsku.

![Konsola mysql z wynikiem zapytania i podpowiedzią przy literówce](docs/zrzut-konsola.jpg)

**Obsługiwane:**

- SELECT z JOIN (INNER/LEFT/RIGHT), GROUP BY, HAVING, podzapytaniami, UNION i WITH;
- funkcje tekstowe, liczbowe, daty, IF/CASE;
- INSERT, REPLACE, UPDATE, DELETE, TRUNCATE;
- CREATE/ALTER/DROP/RENAME dla baz, tabel, widoków i indeksów;
- klucze obce z ON DELETE/ON UPDATE, AUTO_INCREMENT;
- transakcje;
- CREATE USER, GRANT, REVOKE, SHOW GRANTS, SET PASSWORD, RENAME USER, DROP USER;
- SHOW, DESCRIBE, `information_schema`.

**Nieobsługiwane**, bo wykracza poza INF.03:

- procedury składowane i funkcje użytkownika, wyzwalacze, zdarzenia;
- funkcje okna (`OVER`), `WITH RECURSIVE`, partycje, `MATCH … AGAINST`;
- `LOAD DATA`, `SELECT … INTO OUTFILE`.

Przy próbie ich użycia symulator wyświetla jasny komunikat.

## Dla programistów

```
npm install
npm run build   # buduje index.html (JS i CSS w jednym pliku)
npm test        # testy silnika i zadań
```

`npm test` uruchamia dwa zestawy testów:

- **`tests/diff`**: wyniki 220 poleceń SQL (6 zestawów) porównywane z prawdziwym serwerem MariaDB. Wyniki nagrano skryptem `tests/diff/capture.mjs` z MariaDB 10.11 i poprawiono w nich różnice w komunikatach względem 10.4.
- **`tests/tasks.mjs`**: 236 sprawdzeń zadań. Każde rozwiązanie wzorcowe musi przejść, a typowe błędne odpowiedzi muszą zostać odrzucone z właściwym komunikatem.

Struktura projektu:

| Katalog | Zawartość |
|---|---|
| `src/engine/` | silnik SQL (lekser, parser, wykonanie, typy, funkcje, uprawnienia, zrzuty `.sql`) |
| `src/ui/` | pulpit i okna: panel XAMPP, przeglądarka, konsola, Notatnik, zadania, ściąga |
| `src/ui/pma/` | strony phpMyAdmina |
| `src/tasks/` | zestawy zadań (`data.js`) i sprawdzarka (`checker.js`) |
| `src/styles/` | style |
| `tests/` | testy |

## Zastrzeżenia

To nieoficjalny projekt do nauki. Nie jest produktem Apache Friends (XAMPP), projektu phpMyAdmin, MariaDB Foundation, Microsoftu ani CKE i nie jest z nimi powiązany. Nazwy programów opisują tylko, co jest symulowane. Symulator nie używa ich logo.

Zadania i dane w bazach są własne i fikcyjne. Nie są kopiami arkuszy egzaminacyjnych CKE.
