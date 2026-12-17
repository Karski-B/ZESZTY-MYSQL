// Zestawy zadań w stylu części praktycznej egzaminu INF.03 (bazy danych) i ćwiczenia tematyczne.
// Wszystkie dane są fikcyjne. Każde zadanie ma rozwiązanie wzorcowe (sql) i sposób sprawdzania (check):
//   select – porównanie wyniku zapytania (ordered: kolejność ma znaczenie, orderCols: kolumny sortowania przy remisach,
//            aliases: wymagane nazwy kolumn),
//   state  – porównanie stanu bazy po wykonaniu (struktura, dane, użytkownicy i uprawnienia).

const T = 'ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_polish_ci';

export const DATASETS = {
  schronisko: {
    id: 'schronisko', db: 'schronisko', collation: 'utf8mb4_polish_ci',
    schema: `
CREATE TABLE zwierzeta (id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY, imie VARCHAR(30) NOT NULL, gatunek VARCHAR(20) NOT NULL, rasa VARCHAR(40), wiek INT, data_przyjecia DATE NOT NULL, adoptowany TINYINT(1) NOT NULL DEFAULT 0) ${T};
CREATE TABLE opiekunowie (id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY, imie VARCHAR(30) NOT NULL, nazwisko VARCHAR(40) NOT NULL, miasto VARCHAR(30), telefon VARCHAR(15)) ${T};
CREATE TABLE adopcje (id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY, zwierze_id INT UNSIGNED NOT NULL, opiekun_id INT UNSIGNED NOT NULL, data_adopcji DATE NOT NULL, FOREIGN KEY (zwierze_id) REFERENCES zwierzeta(id), FOREIGN KEY (opiekun_id) REFERENCES opiekunowie(id)) ${T};
INSERT INTO zwierzeta (imie, gatunek, rasa, wiek, data_przyjecia, adoptowany) VALUES
('Burek','pies','kundel',5,'2025-03-14',1), ('Mruczek','kot','europejski',3,'2025-05-02',1), ('Reksio','pies','terier',2,'2025-06-20',0),
('Luna','kot','syjamski',1,'2025-07-11',0), ('Azor','pies','owczarek niemiecki',7,'2025-01-28',1), ('Kropka','pies','dalmatyńczyk',4,'2025-08-03',0),
('Puszek','królik','miniaturka',2,'2025-09-15',0), ('Filemon','kot','brytyjski',6,'2025-02-19',1), ('Saba','pies','labrador',9,'2025-10-01',0),
('Tofik','pies','kundel',1,'2025-11-12',0), ('Kicia','kot',NULL,8,'2025-04-07',0), ('Bąbel','chomik','syryjski',1,'2025-12-01',0),
('Pirat','pies','jamnik',11,'2025-06-05',1), ('Śnieżka','kot','perski',5,'2025-09-30',0);
INSERT INTO opiekunowie (imie, nazwisko, miasto, telefon) VALUES
('Anna','Kowalczyk','Poznań','600100200'), ('Marek','Wójcik','Gniezno','601222333'), ('Ewelina','Krawczyk','Poznań','602333444'),
('Tomasz','Zieliński','Swarzędz','603444555'), ('Julia','Mazur','Poznań',NULL), ('Krzysztof','Lewandowski','Luboń','605666777');
INSERT INTO adopcje (zwierze_id, opiekun_id, data_adopcji) VALUES (1,2,'2025-04-10'), (2,1,'2025-06-01'), (5,4,'2025-03-03'), (8,3,'2025-05-21'), (13,1,'2025-08-18');`,
  },
  kino: {
    id: 'kino', db: 'kino', collation: 'utf8mb4_polish_ci',
    schema: `
CREATE TABLE filmy (id INT NOT NULL AUTO_INCREMENT PRIMARY KEY, tytul VARCHAR(60) NOT NULL, rezyser VARCHAR(50), rok_produkcji INT, czas_trwania INT, gatunek VARCHAR(20)) ${T};
CREATE TABLE sale (id INT NOT NULL AUTO_INCREMENT PRIMARY KEY, nazwa VARCHAR(30) NOT NULL, liczba_miejsc INT) ${T};
CREATE TABLE seanse (id INT NOT NULL AUTO_INCREMENT PRIMARY KEY, film_id INT NOT NULL, sala_id INT NOT NULL, data_seansu DATE NOT NULL, godzina TIME NOT NULL, cena DECIMAL(5,2) NOT NULL) ${T};
INSERT INTO filmy (tytul, rezyser, rok_produkcji, czas_trwania, gatunek) VALUES
('Ostatni pociąg','Marta Lis',2019,104,'dramat'), ('Wielka ucieczka z biura','Piotr Kram',2022,96,'komedia'), ('Gwiezdny kurier','Anna Bór',2021,128,'sci-fi'),
('Cisza nad jeziorem','Jan Wiklina',2018,112,'dramat'), ('Babcia na wakacjach','Ewa Sowa',2023,89,'komedia'), ('Kod czerwony','Tomasz Grot',2020,118,'thriller'),
('Smoki z Mazur','Anna Bór',2024,101,'animacja'), ('Sąsiedzi z piekła','Piotr Kram',2025,92,'komedia'), ('Echo planety','Anna Bór',2025,135,'sci-fi'),
('Nocny dyżur','Marta Lis',2023,110,'thriller');
INSERT INTO sale (nazwa, liczba_miejsc) VALUES ('Sala Złota',120), ('Sala Srebrna',80), ('Sala Kameralna',40);
INSERT INTO seanse (film_id, sala_id, data_seansu, godzina, cena) VALUES
(5,1,'2026-02-06','16:00:00',22.00), (3,1,'2026-02-06','19:00:00',28.00), (1,3,'2026-02-06','18:30:00',20.00), (7,2,'2026-02-07','12:00:00',18.00),
(8,1,'2026-02-07','17:15:00',24.00), (9,2,'2026-02-07','20:00:00',30.00), (6,3,'2026-02-07','21:30:00',22.00), (2,2,'2026-02-08','15:00:00',22.00),
(10,1,'2026-02-08','20:30:00',26.00), (7,2,'2026-02-08','10:00:00',16.00);`,
  },
  biblioteka: {
    id: 'biblioteka', db: 'biblioteka', collation: 'utf8mb4_polish_ci',
    schema: `
CREATE TABLE ksiazki (id INT NOT NULL AUTO_INCREMENT PRIMARY KEY, tytul VARCHAR(80) NOT NULL, autor VARCHAR(50) NOT NULL, rok_wydania INT, gatunek VARCHAR(20), liczba_egz INT NOT NULL DEFAULT 1) ${T};
CREATE TABLE czytelnicy (id INT NOT NULL AUTO_INCREMENT PRIMARY KEY, imie VARCHAR(30) NOT NULL, nazwisko VARCHAR(40) NOT NULL, klasa CHAR(2)) ${T};
CREATE TABLE wypozyczenia (id INT NOT NULL AUTO_INCREMENT PRIMARY KEY, ksiazka_id INT NOT NULL, czytelnik_id INT NOT NULL, data_wypozyczenia DATE NOT NULL, data_zwrotu DATE) ${T};
INSERT INTO ksiazki (tytul, autor, rok_wydania, gatunek, liczba_egz) VALUES
('Pan Tadeusz','Adam Mickiewicz',1834,'epopeja',6), ('Lalka','Bolesław Prus',1890,'powieść',4), ('Quo vadis','Henryk Sienkiewicz',1896,'powieść',3),
('Ferdydurke','Witold Gombrowicz',1937,'powieść',2), ('Sklepy cynamonowe','Bruno Schulz',1934,'opowiadania',2), ('Solaris','Stanisław Lem',1961,'fantastyka',5),
('Wiedźmin. Ostatnie życzenie','Andrzej Sapkowski',1993,'fantastyka',7), ('Zbrodnia i kara','Fiodor Dostojewski',1866,'powieść',3),
('Mały Książę','Antoine de Saint-Exupéry',1943,'baśń',4), ('Dziady cz. III','Adam Mickiewicz',1832,'dramat',5), ('Cyberiada','Stanisław Lem',1965,'fantastyka',2),
('Tango','Sławomir Mrożek',1964,'dramat',3);
INSERT INTO czytelnicy (imie, nazwisko, klasa) VALUES ('Kacper','Nowicki','2A'), ('Zofia','Michalska','2A'), ('Igor','Pawlak','3B'), ('Natalia','Dudek','1C'),
('Oliwier','Sikora','3B'), ('Maja','Baran','1C'), ('Szymon','Kubiak','2A'), ('Lena','Wróbel','4D');
INSERT INTO wypozyczenia (ksiazka_id, czytelnik_id, data_wypozyczenia, data_zwrotu) VALUES
(2,1,'2025-10-02','2025-10-20'), (6,3,'2025-10-05',NULL), (9,4,'2025-10-07','2025-10-14'), (1,2,'2025-10-09',NULL), (7,5,'2025-10-15','2025-11-02'),
(3,7,'2025-10-21',NULL), (11,3,'2025-11-03','2025-11-20'), (4,8,'2025-11-05',NULL), (10,6,'2025-11-12','2025-11-26'), (7,1,'2025-11-18',NULL);`,
  },
  przychodnia: {
    id: 'przychodnia', db: 'przychodnia', collation: 'utf8mb4_polish_ci',
    schema: `
CREATE TABLE lekarze (id INT NOT NULL AUTO_INCREMENT PRIMARY KEY, imie VARCHAR(30) NOT NULL, nazwisko VARCHAR(40) NOT NULL, specjalizacja VARCHAR(30) NOT NULL, gabinet INT) ${T};
CREATE TABLE pacjenci (id INT NOT NULL AUTO_INCREMENT PRIMARY KEY, imie VARCHAR(30) NOT NULL, nazwisko VARCHAR(40) NOT NULL, pesel CHAR(11) NOT NULL, data_urodzenia DATE, miasto VARCHAR(30)) ${T};
CREATE TABLE wizyty (id INT NOT NULL AUTO_INCREMENT PRIMARY KEY, lekarz_id INT NOT NULL, pacjent_id INT NOT NULL, data_wizyty DATE NOT NULL, godzina TIME NOT NULL, oplata DECIMAL(6,2) NOT NULL DEFAULT 0.00) ${T};
INSERT INTO lekarze (imie, nazwisko, specjalizacja, gabinet) VALUES ('Barbara','Jasińska','pediatra',12), ('Grzegorz','Malinowski','kardiolog',7),
('Agnieszka','Wieczorek','dermatolog',3), ('Paweł','Stępień','kardiolog',8), ('Monika','Górecka','internista',1), ('Rafał','Kaczmarek','okulista',5);
INSERT INTO pacjenci (imie, nazwisko, pesel, data_urodzenia, miasto) VALUES
('Jakub','Adamczyk','02210512345','2002-01-05','Lublin'), ('Alicja','Bielecka','95062398765','1995-06-23','Świdnik'), ('Stefan','Czarnecki','58111254321','1958-11-12','Lublin'),
('Hanna','Domańska','10282011223','2010-08-20','Lublin'), ('Wiktor','Ewiak','87030344556','1987-03-03','Puławy'), ('Karolina','Fijałkowska','01250866778','2001-05-08','Lublin'),
('Ryszard','Gajewski','49120199887','1949-12-01','Chełm'), ('Oliwia','Igielska','15301155667','2015-10-11','Świdnik');
INSERT INTO wizyty (lekarz_id, pacjent_id, data_wizyty, godzina, oplata) VALUES
(1,4,'2026-01-12','08:30:00',0.00), (2,3,'2026-01-12','10:00:00',150.00), (3,2,'2026-01-13','12:15:00',180.00), (5,1,'2026-01-13','09:00:00',0.00),
(2,7,'2026-01-14','11:30:00',150.00), (6,5,'2026-01-14','14:00:00',200.00), (4,3,'2026-01-15','13:00:00',160.00), (1,8,'2026-01-15','08:00:00',0.00),
(3,6,'2026-01-16','15:45:00',180.00), (5,7,'2026-01-16','10:30:00',0.00), (2,5,'2026-01-19','09:15:00',150.00), (6,2,'2025-12-29','16:00:00',200.00);`,
  },
  pensjonat: {
    id: 'pensjonat', db: 'pensjonat', collation: 'utf8mb4_polish_ci',
    schema: `
CREATE TABLE pokoje (id INT NOT NULL AUTO_INCREMENT PRIMARY KEY, numer INT NOT NULL, pietro INT NOT NULL, liczba_osob INT NOT NULL, cena_za_noc DECIMAL(6,2) NOT NULL, widok_na_morze TINYINT(1) NOT NULL DEFAULT 0) ${T};
CREATE TABLE goscie (id INT NOT NULL AUTO_INCREMENT PRIMARY KEY, imie VARCHAR(30) NOT NULL, nazwisko VARCHAR(40) NOT NULL, miasto VARCHAR(30), email VARCHAR(50)) ${T};
CREATE TABLE rezerwacje (id INT NOT NULL AUTO_INCREMENT PRIMARY KEY, pokoj_id INT NOT NULL, gosc_id INT NOT NULL, przyjazd DATE NOT NULL, wyjazd DATE NOT NULL, zaplacono TINYINT(1) NOT NULL DEFAULT 0) ${T};
INSERT INTO pokoje (numer, pietro, liczba_osob, cena_za_noc, widok_na_morze) VALUES (101,1,2,180.00,0), (102,1,3,220.00,0), (103,1,2,190.00,1), (201,2,4,320.00,1),
(202,2,2,210.00,1), (203,2,3,260.00,0), (301,3,5,400.00,1), (302,3,2,230.00,1);
INSERT INTO goscie (imie, nazwisko, miasto, email) VALUES ('Łukasz','Kamiński','Warszawa','lukasz.k@poczta.pl'), ('Magdalena','Szymańska','Łódź','magda.sz@poczta.pl'),
('Bartłomiej','Wiśniewski','Warszawa',NULL), ('Joanna','Kołodziej','Kraków','asia.k@poczta.pl'), ('Damian','Pietrzak','Poznań','damianp@poczta.pl'),
('Weronika','Nowakowska','Warszawa','wero.n@poczta.pl'), ('Adrian','Sobczak','Łódź',NULL);
INSERT INTO rezerwacje (pokoj_id, gosc_id, przyjazd, wyjazd, zaplacono) VALUES (3,1,'2026-06-26','2026-07-03',1), (7,4,'2026-07-04','2026-07-11',1),
(2,2,'2026-07-01','2026-07-05',0), (5,6,'2026-07-10','2026-07-14',1), (4,5,'2026-08-01','2026-08-08',0), (1,3,'2026-07-18','2026-07-20',1),
(8,7,'2026-08-14','2026-08-16',0), (6,1,'2026-08-20','2026-08-27',0);`,
  },
  planszowki: {
    id: 'planszowki', db: 'planszowki', collation: 'utf8mb4_polish_ci',
    schema: `
CREATE TABLE wydawcy (id INT NOT NULL AUTO_INCREMENT PRIMARY KEY, nazwa VARCHAR(40) NOT NULL, kraj VARCHAR(30)) ${T};
CREATE TABLE gry (id INT NOT NULL AUTO_INCREMENT PRIMARY KEY, nazwa VARCHAR(50) NOT NULL, wydawca_id INT, min_graczy INT, max_graczy INT, wiek_od INT, czas_gry INT, cena DECIMAL(6,2)) ${T};
CREATE TABLE oceny (id INT NOT NULL AUTO_INCREMENT PRIMARY KEY, gra_id INT NOT NULL, ocena TINYINT NOT NULL, komentarz VARCHAR(100)) ${T};
INSERT INTO wydawcy (nazwa, kraj) VALUES ('Planszomania','Polska'), ('Kostka i Pionek','Polska'), ('Meeple Polska','Polska'), ('Spielwerk','Niemcy'), ('Boardhaus','USA'), ('Żetonik','Polska');
INSERT INTO gry (nazwa, wydawca_id, min_graczy, max_graczy, wiek_od, czas_gry, cena) VALUES
('Wyprawa na Mazury',1,2,5,10,60,149.90), ('Pociągi Europy',4,2,4,8,45,169.00), ('Smocze jajo',2,1,4,12,90,229.90), ('Kosmiczna kolonia',5,2,6,14,120,289.00),
('Kotki i kłębki',3,2,6,6,20,59.90), ('Zamek pod Tatrami',1,2,4,10,75,139.90), ('Detektyw z Łodzi',2,1,6,16,150,199.00), ('Ogród babci',6,1,2,8,30,89.90),
('Wikingowie na fali',4,3,5,12,100,249.00), ('Bitwa pod Grunwaldem',3,2,2,12,40,119.00);
INSERT INTO oceny (gra_id, ocena, komentarz) VALUES (1,8,'Świetna dla rodzin'), (1,7,NULL), (2,9,'Klasyka'), (2,8,NULL), (3,6,'Za długa rozgrywka'), (3,8,'Piękne wykonanie'),
(5,9,'Dzieci uwielbiają'), (5,10,NULL), (7,7,'Trudne zagadki'), (9,8,NULL), (9,6,'Za dużo zasad'), (10,7,NULL), (4,9,'Epicka'), (6,5,NULL);`,
  },
  pogoda: {
    id: 'pogoda', db: 'pogoda', collation: 'utf8mb4_polish_ci',
    schema: `
CREATE TABLE miasta (id INT NOT NULL AUTO_INCREMENT PRIMARY KEY, nazwa VARCHAR(30) NOT NULL, wojewodztwo VARCHAR(30) NOT NULL, wysokosc_npm INT) ${T};
CREATE TABLE pomiary (id INT NOT NULL AUTO_INCREMENT PRIMARY KEY, miasto_id INT NOT NULL, data_pomiaru DATE NOT NULL, temperatura DECIMAL(4,1), opady DECIMAL(4,1), wiatr INT) ${T};
INSERT INTO miasta (nazwa, wojewodztwo, wysokosc_npm) VALUES ('Zakopane','małopolskie',838), ('Gdańsk','pomorskie',15), ('Wrocław','dolnośląskie',120),
('Suwałki','podlaskie',170), ('Rzeszów','podkarpackie',200), ('Kraków','małopolskie',219);
INSERT INTO pomiary (miasto_id, data_pomiaru, temperatura, opady, wiatr) VALUES
(1,'2026-01-20',-8.5,2.0,15), (1,'2026-01-21',-11.0,0.0,10), (1,'2026-01-22',-6.0,5.5,25),
(2,'2026-01-20',1.5,3.2,35), (2,'2026-01-21',0.5,0.0,28), (2,'2026-01-22',2.0,1.0,40),
(3,'2026-01-20',0.0,0.0,12), (3,'2026-01-21',-2.5,0.5,8), (3,'2026-01-22',1.0,0.0,14),
(4,'2026-01-20',-12.5,0.0,6), (4,'2026-01-21',-15.0,1.2,9), (4,'2026-01-22',-10.5,0.0,11),
(5,'2026-01-20',-3.0,0.0,7), (5,'2026-01-21',-4.5,2.4,10), (5,'2026-01-22',-1.5,6.1,13),
(6,'2026-01-20',-4.0,0.0,9), (6,'2026-01-21',-5.5,0.0,6), (6,'2026-01-22',-2.0,3.0,12);`,
  },
  liga: {
    id: 'liga', db: 'liga', collation: 'utf8mb4_polish_ci',
    schema: `
CREATE TABLE druzyny (id INT NOT NULL AUTO_INCREMENT PRIMARY KEY, nazwa VARCHAR(40) NOT NULL, miasto VARCHAR(30) NOT NULL, rok_zalozenia INT) ${T};
CREATE TABLE zawodnicy (id INT NOT NULL AUTO_INCREMENT PRIMARY KEY, imie VARCHAR(30) NOT NULL, nazwisko VARCHAR(40) NOT NULL, pozycja VARCHAR(20), numer INT, druzyna_id INT, data_urodzenia DATE, FOREIGN KEY (druzyna_id) REFERENCES druzyny(id)) ${T};
CREATE TABLE mecze (id INT NOT NULL AUTO_INCREMENT PRIMARY KEY, gospodarz_id INT NOT NULL, gosc_id INT NOT NULL, data_meczu DATE NOT NULL, bramki_gospodarza INT, bramki_goscia INT) ${T};
INSERT INTO druzyny (nazwa, miasto, rok_zalozenia) VALUES ('Orły Wrocław','Wrocław',1946), ('Lwy Opole','Opole',1952), ('Iskra Legnica','Legnica',1961),
('Błyskawica Wrocław','Wrocław',1998), ('Kometa Świdnica','Świdnica',1975), ('Huragan Oława','Oława',2005);
INSERT INTO zawodnicy (imie, nazwisko, pozycja, numer, druzyna_id, data_urodzenia) VALUES
('Kamil','Bednarek','bramkarz',1,1,'1996-02-11'), ('Patryk','Cieślak','obrońca',4,1,'1999-07-23'), ('Mateusz','Dąbrowski','napastnik',9,1,'2001-03-30'),
('Sebastian','Ostrowski','bramkarz',12,2,'1994-11-05'), ('Hubert','Pawłowski','pomocnik',8,2,'2003-01-17'), ('Daniel','Rutkowski','napastnik',11,2,'1998-09-09'),
('Filip','Sadowski','obrońca',5,3,'2002-06-14'), ('Konrad','Tomaszewski','bramkarz',1,3,'1990-04-25'), ('Michał','Urban','pomocnik',10,4,'2000-12-02'),
('Jakub','Walczak','napastnik',7,4,'2004-08-08'), ('Oskar','Zawadzki','obrońca',3,5,'1997-05-19'), ('Igor','Zieliński','pomocnik',6,5,'2005-10-10');
INSERT INTO mecze (gospodarz_id, gosc_id, data_meczu, bramki_gospodarza, bramki_goscia) VALUES (1,2,'2025-08-02',2,1), (3,4,'2025-08-02',0,0), (5,6,'2025-08-03',3,2),
(2,3,'2025-08-09',1,4), (4,5,'2025-08-09',2,2), (6,1,'2025-08-10',0,3), (1,3,'2025-08-16',5,1), (2,4,'2025-08-17',1,0);`,
  },
  sklep: {
    id: 'sklep', db: 'sklep', collation: 'utf8mb4_polish_ci',
    schema: `
CREATE TABLE kategorie (id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY, nazwa VARCHAR(40) NOT NULL) ${T};
CREATE TABLE produkty (id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY, nazwa VARCHAR(60) NOT NULL, cena DECIMAL(7,2) NOT NULL, ilosc INT DEFAULT 0, kategoria_id INT UNSIGNED, data_dodania DATE, FOREIGN KEY (kategoria_id) REFERENCES kategorie(id) ON DELETE SET NULL) ${T};
CREATE TABLE klienci (id INT NOT NULL AUTO_INCREMENT PRIMARY KEY, imie VARCHAR(30), nazwisko VARCHAR(40), miasto VARCHAR(30), data_urodzenia DATE) ${T};
CREATE TABLE zamowienia (id INT NOT NULL AUTO_INCREMENT PRIMARY KEY, klient_id INT NOT NULL, produkt_id INT UNSIGNED NOT NULL, ilosc INT NOT NULL DEFAULT 1, data_zam DATETIME, FOREIGN KEY (klient_id) REFERENCES klienci(id) ON DELETE CASCADE, FOREIGN KEY (produkt_id) REFERENCES produkty(id)) ${T};
INSERT INTO kategorie (nazwa) VALUES ('Owoce'), ('Warzywa'), ('Nabiał'), ('Pieczywo'), ('Napoje');
INSERT INTO produkty (nazwa, cena, ilosc, kategoria_id, data_dodania) VALUES
('Jabłko',2.50,100,1,'2024-01-10'), ('Gruszka',3.20,40,1,'2024-02-01'), ('Marchew',1.99,0,2,'2023-12-24'), ('Ser żółty',24.90,12,3,'2024-03-05'),
('Mleko',3.49,60,3,'2024-03-05'), ('Chleb',5.00,25,4,NULL), ('Śliwka',6.75,8,1,'2023-09-15'), ('Ziemniaki',1.20,300,2,'2023-10-01'),
('Jogurt naturalny',2.29,35,3,'2024-02-20'), ('Bułka kajzerka',0.89,150,4,'2024-03-06'), ('Pomidor',8.99,20,2,'2024-03-01'), ('Masło',7.49,30,3,'2024-01-25');
INSERT INTO klienci (imie, nazwisko, miasto, data_urodzenia) VALUES ('Anna','Łącka','Kraków','1990-05-12'), ('Bartosz','Zając','Łódź','1985-11-30'),
('Celina','Adamska','Kraków','2001-01-01'), ('Dawid','Śliwiński',NULL,'1999-07-07'), ('Ewa','Adamczyk','Gdańsk','1978-03-03'), ('Filip','Kowal','Gdańsk','2003-09-14'),
('Grażyna','Nowak','Łódź','1969-12-24');
INSERT INTO zamowienia (klient_id, produkt_id, ilosc, data_zam) VALUES (1,1,5,'2024-03-01 10:00:00'), (1,4,1,'2024-03-02 12:30:00'), (2,2,3,'2024-03-02 09:15:00'),
(3,1,2,'2024-03-03 18:45:00'), (3,5,4,'2024-03-04 08:00:00'), (5,8,10,'2024-03-05 14:20:00'), (2,4,2,'2024-03-06 11:11:11'), (6,10,6,'2024-03-07 07:45:00'),
(4,11,1,'2024-03-07 16:30:00'), (1,12,2,'2024-03-08 09:00:00');`,
  },
};

const sel = (o = {}) => ({ type: 'select', ...o });
const state = (o = {}) => ({ type: 'state', ...o });

// ---------------------------------------------------------------- arkusze egzaminacyjne
export const ARKUSZE = [
  {
    id: 'schronisko', title: 'Schronisko dla zwierząt', dataset: 'schronisko', level: 'łatwy',
    story: 'Schronisko „Przyjazna Łapa” prowadzi ewidencję zwierząt, opiekunów i adopcji. Pole adoptowany ma wartość 1, gdy zwierzę znalazło już dom, a 0 – gdy wciąż czeka w schronisku.',
    tasks: [
      { text: 'wybierające jedynie pola imie, rasa i wiek dla psów (gatunek pies), które nie zostały jeszcze adoptowane. Wyniki posortuj rosnąco według wieku.',
        sql: "SELECT imie, rasa, wiek FROM zwierzeta WHERE gatunek = 'pies' AND adoptowany = 0 ORDER BY wiek;", check: sel({ ordered: true }),
        hint: 'Dwa warunki w WHERE połącz operatorem AND. Sortowanie: ORDER BY wiek (rosnąco to domyślnie ASC).' },
      { text: 'wybierające jedynie imię zwierzęcia, nazwisko jego opiekuna oraz datę adopcji dla wszystkich adopcji. Należy posłużyć się relacją.',
        sql: 'SELECT zwierzeta.imie, opiekunowie.nazwisko, adopcje.data_adopcji FROM adopcje JOIN zwierzeta ON adopcje.zwierze_id = zwierzeta.id JOIN opiekunowie ON adopcje.opiekun_id = opiekunowie.id;',
        check: sel(), hint: 'Połącz trzy tabele: adopcje z zwierzeta (zwierze_id = zwierzeta.id) i z opiekunowie (opiekun_id = opiekunowie.id). Kolumna imie jest w dwóch tabelach – poprzedź ją nazwą tabeli.' },
      { text: 'wybierające gatunek oraz liczbę zwierząt danego gatunku, które wciąż przebywają w schronisku (nie zostały adoptowane). Kolumna z liczbą zwierząt ma mieć nazwę liczba.',
        sql: 'SELECT gatunek, COUNT(*) AS liczba FROM zwierzeta WHERE adoptowany = 0 GROUP BY gatunek;', check: sel({ aliases: [null, 'liczba'] }),
        hint: 'Użyj COUNT(*) z aliasem AS liczba i pogrupuj wyniki: GROUP BY gatunek. Warunek adoptowany = 0 wpisz w WHERE (przed GROUP BY).' },
      { text: 'zmieniające status kotki o imieniu Luna na adoptowaną (pole adoptowany ma przyjąć wartość 1).',
        sql: "UPDATE zwierzeta SET adoptowany = 1 WHERE imie = 'Luna';", check: state(),
        hint: "UPDATE tabela SET kolumna = wartość WHERE warunek; – bez WHERE zmienisz wszystkie wiersze!" },
      { text: 'tworzące użytkownika wolontariusz dla hosta localhost z hasłem Pies2026! oraz nadające mu uprawnienia do przeglądania i aktualizowania danych tylko w tabeli zwierzeta.',
        sql: "CREATE USER 'wolontariusz'@'localhost' IDENTIFIED BY 'Pies2026!'; GRANT SELECT, UPDATE ON schronisko.zwierzeta TO 'wolontariusz'@'localhost';",
        check: state(), hint: "Najpierw CREATE USER 'nazwa'@'localhost' IDENTIFIED BY 'hasło'; potem GRANT SELECT, UPDATE ON baza.tabela TO 'nazwa'@'localhost';" },
    ],
  },
  {
    id: 'kino', title: 'Kino studyjne', dataset: 'kino', level: 'łatwy',
    story: 'Kino „Kinomaniak” przechowuje w bazie repertuar: filmy, sale i seanse z cenami biletów.',
    tasks: [
      { text: 'wybierające jedynie tytuł i rok produkcji filmów z gatunku komedia. Wyniki posortuj malejąco według roku produkcji.',
        sql: "SELECT tytul, rok_produkcji FROM filmy WHERE gatunek = 'komedia' ORDER BY rok_produkcji DESC;", check: sel({ ordered: true }),
        hint: 'Malejąco to ORDER BY kolumna DESC.' },
      { text: 'wybierające tytuł filmu oraz datę i godzinę seansu dla seansów w sali o id 2. Wyniki posortuj rosnąco według daty, a następnie godziny seansu. Należy posłużyć się relacją.',
        sql: 'SELECT filmy.tytul, seanse.data_seansu, seanse.godzina FROM seanse JOIN filmy ON seanse.film_id = filmy.id WHERE seanse.sala_id = 2 ORDER BY seanse.data_seansu, seanse.godzina;',
        check: sel({ ordered: true }), hint: 'Sortowanie po dwóch kolumnach: ORDER BY data_seansu, godzina.' },
      { text: 'wybierające reżysera oraz liczbę jego filmów, wyłącznie dla reżyserów, którzy mają w bazie więcej niż jeden film. Kolumna z liczbą filmów ma mieć nazwę liczba_filmow.',
        sql: 'SELECT rezyser, COUNT(*) AS liczba_filmow FROM filmy GROUP BY rezyser HAVING COUNT(*) > 1;', check: sel({ aliases: [null, 'liczba_filmow'] }),
        hint: 'Warunek dotyczący wyniku funkcji agregującej wpisz w HAVING (po GROUP BY), a nie w WHERE.' },
      { text: 'tworzące tabelę rezerwacje z polami: id – liczba całkowita, klucz główny z autonumeracją; seans_id – liczba całkowita, pole nie może być puste; liczba_biletow – liczba całkowita z wartością domyślną 1; email – napis o długości maksymalnie 60 znaków.',
        sql: 'CREATE TABLE rezerwacje (id INT AUTO_INCREMENT PRIMARY KEY, seans_id INT NOT NULL, liczba_biletow INT DEFAULT 1, email VARCHAR(60));', check: state(),
        hint: 'CREATE TABLE nazwa (kolumna TYP opcje, …); – autonumeracja to AUTO_INCREMENT, pole niepuste to NOT NULL, wartość domyślna to DEFAULT 1.' },
      { text: 'dodające do tabeli seanse nowy seans: film o id 4 w sali o id 3, dnia 2026-02-09 o godzinie 18:00, cena biletu 20 zł.',
        sql: "INSERT INTO seanse (film_id, sala_id, data_seansu, godzina, cena) VALUES (4, 3, '2026-02-09', '18:00:00', 20.00);", check: state({ ignoreCols: { seanse: ['id'] } }),
        hint: "INSERT INTO tabela (kolumny) VALUES (wartości); – daty i godziny w apostrofach, np. '2026-02-09', '18:00'." },
    ],
  },
  {
    id: 'biblioteka', title: 'Biblioteka szkolna', dataset: 'biblioteka', level: 'średni',
    story: 'Biblioteka szkolna rejestruje książki, czytelników (uczniów) i wypożyczenia. Puste pole data_zwrotu oznacza, że książka nie została jeszcze oddana.',
    tasks: [
      { text: 'wybierające jedynie tytuł i autora książek z gatunku fantastyka, posortowane alfabetycznie według tytułu.',
        sql: "SELECT tytul, autor FROM ksiazki WHERE gatunek = 'fantastyka' ORDER BY tytul;", check: sel({ ordered: true }), hint: 'Alfabetycznie = rosnąco: ORDER BY tytul.' },
      { text: 'wybierające imię i nazwisko czytelnika oraz tytuł książki dla wypożyczeń, które nie zostały jeszcze zwrócone (pole data_zwrotu jest puste). Należy posłużyć się relacją.',
        sql: 'SELECT czytelnicy.imie, czytelnicy.nazwisko, ksiazki.tytul FROM wypozyczenia JOIN czytelnicy ON wypozyczenia.czytelnik_id = czytelnicy.id JOIN ksiazki ON wypozyczenia.ksiazka_id = ksiazki.id WHERE wypozyczenia.data_zwrotu IS NULL;',
        check: sel(), hint: 'Puste pole sprawdzamy warunkiem IS NULL (nie = NULL).' },
      { text: 'wybierające klasę oraz liczbę czytelników z danej klasy. Kolumna z liczbą ma mieć nazwę liczba_uczniow.',
        sql: 'SELECT klasa, COUNT(*) AS liczba_uczniow FROM czytelnicy GROUP BY klasa;', check: sel({ aliases: [null, 'liczba_uczniow'] }), hint: 'COUNT(*) … GROUP BY klasa.' },
      { text: 'rejestrujące zwrot książki: dla wypożyczenia o id 6 ustaw datę zwrotu 2026-01-15.',
        sql: "UPDATE wypozyczenia SET data_zwrotu = '2026-01-15' WHERE id = 6;", check: state(), hint: "UPDATE wypozyczenia SET data_zwrotu = '…' WHERE id = 6;" },
      { text: 'tworzące użytkownika bibliotekarz dla hosta localhost z hasłem Ksiazka#1 oraz nadające mu prawa do wybierania, dodawania i modyfikowania danych we wszystkich tabelach bazy biblioteka.',
        sql: "CREATE USER 'bibliotekarz'@'localhost' IDENTIFIED BY 'Ksiazka#1'; GRANT SELECT, INSERT, UPDATE ON biblioteka.* TO 'bibliotekarz'@'localhost';",
        check: state(), hint: 'Wszystkie tabele bazy to zapis baza.* w GRANT … ON biblioteka.* TO …' },
    ],
  },
  {
    id: 'przychodnia', title: 'Przychodnia rodzinna', dataset: 'przychodnia', level: 'średni',
    story: 'Przychodnia przechowuje dane lekarzy, pacjentów i umówionych wizyt (z opłatą – wizyty na NFZ mają opłatę 0).',
    tasks: [
      { text: 'wybierające jedynie imię, nazwisko i numer gabinetu lekarzy o specjalizacji kardiolog.',
        sql: "SELECT imie, nazwisko, gabinet FROM lekarze WHERE specjalizacja = 'kardiolog';", check: sel(), hint: "Tekst w warunku ujmij w apostrofy: WHERE specjalizacja = 'kardiolog'." },
      { text: 'wybierające datę i godzinę wizyty oraz nazwisko pacjenta dla wszystkich wizyt u lekarza o nazwisku Malinowski. Wyniki posortuj rosnąco według daty wizyty. Należy posłużyć się relacją.',
        sql: "SELECT wizyty.data_wizyty, wizyty.godzina, pacjenci.nazwisko FROM wizyty JOIN pacjenci ON wizyty.pacjent_id = pacjenci.id JOIN lekarze ON wizyty.lekarz_id = lekarze.id WHERE lekarze.nazwisko = 'Malinowski' ORDER BY wizyty.data_wizyty;",
        check: sel({ ordered: true }), hint: 'Potrzebne są trzy tabele: wizyty, pacjenci i lekarze (warunek dotyczy nazwiska lekarza).',
        pitfalls: [['\\bWHERE\\b[^;]*\\bnazwisko\\s*=', 'Kolumna nazwisko jest w tabeli lekarze i pacjenci – w warunku napisz lekarze.nazwisko.']] },
      { text: 'wybierające specjalizację oraz łączną kwotę opłat za wizyty u lekarzy danej specjalizacji. Kolumna z sumą ma mieć nazwę suma_oplat.',
        sql: 'SELECT lekarze.specjalizacja, SUM(wizyty.oplata) AS suma_oplat FROM lekarze JOIN wizyty ON wizyty.lekarz_id = lekarze.id GROUP BY lekarze.specjalizacja;',
        check: sel({ aliases: [null, 'suma_oplat'] }), hint: 'SUM(wizyty.oplata) … GROUP BY lekarze.specjalizacja.' },
      { text: 'usuwające z tabeli wizyty wszystkie wizyty, które odbyły się przed 1 stycznia 2026 roku.',
        sql: "DELETE FROM wizyty WHERE data_wizyty < '2026-01-01';", check: state(), hint: "DELETE FROM tabela WHERE warunek; – daty porównujemy jak tekst w formacie 'RRRR-MM-DD'." },
      { text: 'dodające do tabeli pacjenci pole telefon typu napisowego o długości 12 znaków, umieszczone bezpośrednio po polu nazwisko.',
        sql: 'ALTER TABLE pacjenci ADD telefon VARCHAR(12) AFTER nazwisko;', check: state({ columnOrder: true }), hint: 'ALTER TABLE tabela ADD kolumna TYP AFTER inna_kolumna;' },
    ],
  },
  {
    id: 'pensjonat', title: 'Pensjonat nad morzem', dataset: 'pensjonat', level: 'średni',
    story: 'Pensjonat „Mewa” prowadzi bazę pokoi, gości i rezerwacji. Pole widok_na_morze przyjmuje 1 dla pokoi z widokiem na morze.',
    tasks: [
      { text: 'wybierające jedynie numer pokoju, piętro i cenę za noc dla pokoi z widokiem na morze. Wyniki posortuj rosnąco według ceny za noc.',
        sql: 'SELECT numer, pietro, cena_za_noc FROM pokoje WHERE widok_na_morze = 1 ORDER BY cena_za_noc;', check: sel({ ordered: true }), hint: 'WHERE widok_na_morze = 1 ORDER BY cena_za_noc' },
      { text: 'wybierające imię i nazwisko gościa oraz numer pokoju dla rezerwacji z przyjazdem w lipcu 2026 roku. Należy posłużyć się relacją.',
        sql: "SELECT goscie.imie, goscie.nazwisko, pokoje.numer FROM rezerwacje JOIN goscie ON rezerwacje.gosc_id = goscie.id JOIN pokoje ON rezerwacje.pokoj_id = pokoje.id WHERE rezerwacje.przyjazd BETWEEN '2026-07-01' AND '2026-07-31';",
        check: sel(), hint: "Zakres dat: BETWEEN '2026-07-01' AND '2026-07-31' (albo MONTH(przyjazd) = 7 AND YEAR(przyjazd) = 2026)." },
      { text: 'wybierające nazwisko gościa oraz liczbę nocy każdej rezerwacji obliczoną funkcją DATEDIFF. Kolumna z liczbą nocy ma mieć nazwę liczba_nocy.',
        sql: 'SELECT goscie.nazwisko, DATEDIFF(rezerwacje.wyjazd, rezerwacje.przyjazd) AS liczba_nocy FROM rezerwacje JOIN goscie ON rezerwacje.gosc_id = goscie.id;',
        check: sel({ aliases: [null, 'liczba_nocy'] }), hint: 'DATEDIFF(późniejsza_data, wcześniejsza_data) zwraca liczbę dni między datami.' },
      { text: 'podnoszące o 10% cenę za noc wszystkich pokoi na drugim piętrze.',
        sql: 'UPDATE pokoje SET cena_za_noc = cena_za_noc * 1.1 WHERE pietro = 2;', check: state(), hint: 'SET cena_za_noc = cena_za_noc * 1.1' },
      { text: 'wybierające miasto oraz liczbę gości z tego miasta, wyłącznie dla miast, z których przyjechała więcej niż jedna osoba. Kolumna z liczbą ma mieć nazwę liczba_gosci.',
        sql: 'SELECT miasto, COUNT(*) AS liczba_gosci FROM goscie GROUP BY miasto HAVING COUNT(*) > 1;', check: sel({ aliases: [null, 'liczba_gosci'] }), hint: 'GROUP BY miasto HAVING COUNT(*) > 1' },
    ],
  },
  {
    id: 'planszowki', title: 'Sklep z grami planszowymi', dataset: 'planszowki', level: 'trudny',
    story: 'Internetowy sklep z grami planszowymi przechowuje gry, wydawców i oceny wystawione przez klientów (w skali 1–10).',
    tasks: [
      { text: 'wybierające jedynie nazwę i cenę gier, w które może grać co najmniej 5 osób (pole max_graczy).',
        sql: 'SELECT nazwa, cena FROM gry WHERE max_graczy >= 5;', check: sel(), hint: '„Co najmniej 5” to >= 5.' },
      { text: 'wybierające nazwę gry oraz nazwę wydawcy dla gier polskich wydawców (pole kraj ma wartość Polska). Wyniki posortuj alfabetycznie według nazwy gry. Należy posłużyć się relacją.',
        sql: "SELECT gry.nazwa, wydawcy.nazwa FROM gry JOIN wydawcy ON gry.wydawca_id = wydawcy.id WHERE wydawcy.kraj = 'Polska' ORDER BY gry.nazwa;",
        check: sel({ ordered: true }), hint: 'Obie tabele mają kolumnę nazwa – pisz gry.nazwa i wydawcy.nazwa.' },
      { text: 'wybierające nazwy trzech gier z najwyższą średnią ocen oraz tę średnią zaokrągloną do jednego miejsca po przecinku (kolumna srednia). Wyniki posortuj malejąco według średniej.',
        sql: 'SELECT gry.nazwa, ROUND(AVG(oceny.ocena), 1) AS srednia FROM gry JOIN oceny ON oceny.gra_id = gry.id GROUP BY gry.id, gry.nazwa ORDER BY srednia DESC LIMIT 3;',
        check: sel({ ordered: true, aliases: [null, 'srednia'] }), hint: 'ROUND(AVG(oceny.ocena), 1) AS srednia … GROUP BY gry.nazwa ORDER BY srednia DESC LIMIT 3' },
      { text: 'dodające do tabeli oceny ocenę 9 z komentarzem „Idealna na imprezy” dla gry o id 8.',
        sql: "INSERT INTO oceny (gra_id, ocena, komentarz) VALUES (8, 9, 'Idealna na imprezy');", check: state({ ignoreCols: { oceny: ['id'] } }),
        hint: "INSERT INTO oceny (gra_id, ocena, komentarz) VALUES (…);" },
      { text: 'tworzące użytkownika sprzedawca dla hosta localhost z hasłem Plansza2026 i nadające mu prawo odczytu wszystkich tabel bazy planszowki oraz prawo modyfikowania danych wyłącznie w tabeli gry.',
        sql: "CREATE USER 'sprzedawca'@'localhost' IDENTIFIED BY 'Plansza2026'; GRANT SELECT ON planszowki.* TO 'sprzedawca'@'localhost'; GRANT UPDATE ON planszowki.gry TO 'sprzedawca'@'localhost';",
        check: state(), hint: 'Potrzebne są dwa polecenia GRANT: jedno ON planszowki.*, drugie ON planszowki.gry.' },
    ],
  },
  {
    id: 'pogoda', title: 'Stacja pogodowa', dataset: 'pogoda', level: 'średni',
    story: 'Sieć stacji meteorologicznych zapisuje codzienne pomiary temperatury (°C), opadów (mm) i prędkości wiatru (km/h) w kilku miastach.',
    tasks: [
      { text: 'wybierające jedynie nazwę i wysokość nad poziomem morza miast z województwa małopolskiego. Wyniki posortuj malejąco według wysokości.',
        sql: "SELECT nazwa, wysokosc_npm FROM miasta WHERE wojewodztwo = 'małopolskie' ORDER BY wysokosc_npm DESC;", check: sel({ ordered: true }), hint: 'ORDER BY wysokosc_npm DESC' },
      { text: 'wybierające nazwę miasta oraz najniższą temperaturę zmierzoną w tym mieście. Kolumna z temperaturą ma mieć nazwę min_temp. Należy posłużyć się relacją.',
        sql: 'SELECT miasta.nazwa, MIN(pomiary.temperatura) AS min_temp FROM miasta JOIN pomiary ON pomiary.miasto_id = miasta.id GROUP BY miasta.nazwa;',
        check: sel({ aliases: [null, 'min_temp'] }), hint: 'MIN(pomiary.temperatura) … GROUP BY miasta.nazwa' },
      { text: 'wybierające nazwę miasta, datę pomiaru i wysokość opadów dla pomiarów, w których opady były większe niż 2 mm. Wyniki posortuj malejąco według opadów.',
        sql: 'SELECT miasta.nazwa, pomiary.data_pomiaru, pomiary.opady FROM pomiary JOIN miasta ON pomiary.miasto_id = miasta.id WHERE pomiary.opady > 2 ORDER BY pomiary.opady DESC;',
        check: sel({ ordered: true }), hint: '„Większe niż 2” to > 2 (wartość 2.0 nie spełnia warunku).' },
      { text: 'dodające do tabeli pomiary kolumnę cisnienie typu całkowitego.',
        sql: 'ALTER TABLE pomiary ADD cisnienie INT;', check: state(), hint: 'ALTER TABLE pomiary ADD cisnienie INT;' },
      { text: 'zliczające pomiary, w których temperatura była niższa od zera. Kolumna z wynikiem ma mieć nazwę mrozne.',
        sql: 'SELECT COUNT(*) AS mrozne FROM pomiary WHERE temperatura < 0;', check: sel({ aliases: ['mrozne'] }), hint: 'SELECT COUNT(*) AS mrozne FROM … WHERE temperatura < 0' },
    ],
  },
  {
    id: 'liga', title: 'Liga piłkarska', dataset: 'liga', level: 'trudny',
    story: 'Regionalna liga piłkarska prowadzi bazę drużyn, zawodników i rozegranych meczów.',
    tasks: [
      { text: 'wybierające jedynie imię, nazwisko i numer na koszulce wszystkich bramkarzy (pozycja bramkarz).',
        sql: "SELECT imie, nazwisko, numer FROM zawodnicy WHERE pozycja = 'bramkarz';", check: sel(), hint: "WHERE pozycja = 'bramkarz'" },
      { text: 'wybierające nazwisko zawodnika oraz nazwę jego drużyny dla zawodników drużyn z Wrocławia. Wyniki posortuj alfabetycznie według nazwiska. Należy posłużyć się relacją.',
        sql: "SELECT zawodnicy.nazwisko, druzyny.nazwa FROM zawodnicy JOIN druzyny ON zawodnicy.druzyna_id = druzyny.id WHERE druzyny.miasto = 'Wrocław' ORDER BY zawodnicy.nazwisko;",
        check: sel({ ordered: true }), hint: "JOIN druzyny ON zawodnicy.druzyna_id = druzyny.id WHERE druzyny.miasto = 'Wrocław'" },
      { text: 'wybierające nazwę drużyny oraz liczbę jej zawodników (kolumna liczba_zawodnikow). W wyniku mają się znaleźć także drużyny, które nie mają jeszcze zawodników.',
        sql: 'SELECT druzyny.nazwa, COUNT(zawodnicy.id) AS liczba_zawodnikow FROM druzyny LEFT JOIN zawodnicy ON zawodnicy.druzyna_id = druzyny.id GROUP BY druzyny.id, druzyny.nazwa;',
        check: sel({ aliases: [null, 'liczba_zawodnikow'] }), hint: 'LEFT JOIN zachowa drużyny bez zawodników. Licz COUNT(zawodnicy.id), a nie COUNT(*) – wtedy drużyna bez zawodników dostanie 0.',
        pitfalls: [['count\\s*\\(\\s*\\*\\s*\\)', 'Przy LEFT JOIN COUNT(*) liczy także „pusty” wiersz drużyny bez zawodników (wynik 1). Użyj COUNT(zawodnicy.id).'],
          ['^(?![\\s\\S]*left\\s+join)', 'Zwykły JOIN pomija drużyny bez zawodników – użyj LEFT JOIN.']] },
      { text: 'wybierające datę meczu oraz łączną liczbę bramek (kolumna suma_bramek) dla meczu, w którym padło najwięcej bramek.',
        sql: 'SELECT data_meczu, bramki_gospodarza + bramki_goscia AS suma_bramek FROM mecze ORDER BY suma_bramek DESC LIMIT 1;',
        check: sel({ ordered: true, aliases: [null, 'suma_bramek'] }), hint: 'Policz sumę w SELECT, posortuj malejąco i weź pierwszy wiersz: ORDER BY suma_bramek DESC LIMIT 1.' },
      { text: 'tworzące tabelę trenerzy z polami: id – klucz główny, liczba całkowita z autonumeracją; imie oraz nazwisko – napisy o długości 40 znaków, pola nie mogą być puste; druzyna_id – liczba całkowita, klucz obcy do pola id tabeli druzyny.',
        sql: 'CREATE TABLE trenerzy (id INT AUTO_INCREMENT PRIMARY KEY, imie VARCHAR(40) NOT NULL, nazwisko VARCHAR(40) NOT NULL, druzyna_id INT, FOREIGN KEY (druzyna_id) REFERENCES druzyny(id));',
        check: state(), hint: 'Klucz obcy: FOREIGN KEY (druzyna_id) REFERENCES druzyny(id) – typ kolumny musi być taki sam jak druzyny.id (INT).' },
    ],
  },
];

// ---------------------------------------------------------------- ćwiczenia tematyczne (baza sklep)
export const TOPICS = [
  { id: 'select', title: 'SELECT i WHERE', items: [
    { text: 'Wyświetl nazwy i ceny wszystkich produktów.', sql: 'SELECT nazwa, cena FROM produkty;', check: sel(), hint: 'SELECT kolumna1, kolumna2 FROM tabela;' },
    { text: 'Wyświetl nazwy i ceny produktów droższych niż 5 zł.', sql: 'SELECT nazwa, cena FROM produkty WHERE cena > 5;', check: sel(), hint: 'WHERE cena > 5 (produkt za dokładnie 5 zł nie jest droższy niż 5 zł).' },
    { text: 'Wyświetl imiona i nazwiska klientów z Krakowa.', sql: "SELECT imie, nazwisko FROM klienci WHERE miasto = 'Kraków';", check: sel(), hint: "WHERE miasto = 'Kraków'" },
    { text: 'Wyświetl nazwy produktów zaczynające się na literę M.', sql: "SELECT nazwa FROM produkty WHERE nazwa LIKE 'M%';", check: sel(), hint: "LIKE 'M%' – znak % zastępuje dowolny ciąg znaków." },
    { text: 'Wyświetl nazwy i ceny produktów w cenie od 2 do 4 zł (włącznie).', sql: 'SELECT nazwa, cena FROM produkty WHERE cena BETWEEN 2 AND 4;', check: sel(), hint: 'BETWEEN 2 AND 4 obejmuje oba końce przedziału.' },
    { text: 'Wyświetl imiona i nazwiska klientów, którzy nie podali miasta.', sql: 'SELECT imie, nazwisko FROM klienci WHERE miasto IS NULL;', check: sel(), hint: 'Brak wartości sprawdzamy przez IS NULL.' },
    { text: 'Wyświetl nazwy produktów z kategorii o id 1 albo 3 – użyj operatora IN.', sql: 'SELECT nazwa FROM produkty WHERE kategoria_id IN (1, 3);', check: sel(), hint: 'WHERE kategoria_id IN (1, 3)' },
    { text: 'Wyświetl bez powtórzeń nazwy miast klientów, pomijając klientów bez miasta.', sql: 'SELECT DISTINCT miasto FROM klienci WHERE miasto IS NOT NULL;', check: sel(), hint: 'SELECT DISTINCT miasto … WHERE miasto IS NOT NULL' },
  ] },
  { id: 'sort', title: 'Sortowanie i LIMIT', items: [
    { text: 'Wyświetl nazwy i ceny produktów od najdroższego do najtańszego.', sql: 'SELECT nazwa, cena FROM produkty ORDER BY cena DESC;', check: sel({ ordered: true }), hint: 'ORDER BY cena DESC' },
    { text: 'Wyświetl nazwy i ceny trzech najtańszych produktów.', sql: 'SELECT nazwa, cena FROM produkty ORDER BY cena LIMIT 3;', check: sel({ ordered: true }), hint: 'ORDER BY cena LIMIT 3' },
    { text: 'Wyświetl nazwiska i imiona klientów posortowane alfabetycznie według nazwiska.', sql: 'SELECT nazwisko, imie FROM klienci ORDER BY nazwisko;', check: sel({ ordered: true }), hint: 'ORDER BY nazwisko' },
    { text: 'Wyświetl nazwę i cenę najdroższego produktu – użyj ORDER BY i LIMIT.', sql: 'SELECT nazwa, cena FROM produkty ORDER BY cena DESC LIMIT 1;', check: sel({ ordered: true }), hint: 'ORDER BY cena DESC LIMIT 1' },
    { text: 'Wyświetl nazwę produktu i datę dodania od najnowszego do najstarszego, pomijając produkty bez daty.', sql: 'SELECT nazwa, data_dodania FROM produkty WHERE data_dodania IS NOT NULL ORDER BY data_dodania DESC;', check: sel({ ordered: true, orderCols: [1] }), hint: 'WHERE data_dodania IS NOT NULL ORDER BY data_dodania DESC' },
  ] },
  { id: 'agg', title: 'Funkcje agregujące i GROUP BY', items: [
    { text: 'Policz wszystkie produkty. Kolumna ma się nazywać liczba.', sql: 'SELECT COUNT(*) AS liczba FROM produkty;', check: sel({ aliases: ['liczba'] }), hint: 'SELECT COUNT(*) AS liczba FROM produkty;' },
    { text: 'Oblicz średnią cenę produktów zaokrągloną do 2 miejsc po przecinku (kolumna srednia).', sql: 'SELECT ROUND(AVG(cena), 2) AS srednia FROM produkty;', check: sel({ aliases: ['srednia'] }), hint: 'ROUND(AVG(cena), 2)' },
    { text: 'Dla każdej kategorii (kategoria_id) policz produkty (kolumna liczba).', sql: 'SELECT kategoria_id, COUNT(*) AS liczba FROM produkty GROUP BY kategoria_id;', check: sel({ aliases: [null, 'liczba'] }), hint: 'GROUP BY kategoria_id' },
    { text: 'Wyświetl kategorie (kategoria_id) i łączną liczbę sztuk produktów (kolumna sztuk), tylko gdy sztuk jest więcej niż 150.', sql: 'SELECT kategoria_id, SUM(ilosc) AS sztuk FROM produkty GROUP BY kategoria_id HAVING SUM(ilosc) > 150;', check: sel({ aliases: [null, 'sztuk'] }), hint: 'SUM(ilosc) … GROUP BY kategoria_id HAVING SUM(ilosc) > 150' },
    { text: 'Podaj datę urodzenia najstarszego klienta (kolumna najstarszy).', sql: 'SELECT MIN(data_urodzenia) AS najstarszy FROM klienci;', check: sel({ aliases: ['najstarszy'] }), hint: 'Najstarszy = najwcześniejsza data: MIN(data_urodzenia).' },
    { text: 'Dla każdego klienta (klient_id) policz jego zamówienia (kolumna zamowien).', sql: 'SELECT klient_id, COUNT(*) AS zamowien FROM zamowienia GROUP BY klient_id;', check: sel({ aliases: [null, 'zamowien'] }), hint: 'COUNT(*) … GROUP BY klient_id' },
  ] },
  { id: 'join', title: 'Złączenia JOIN', items: [
    { text: 'Wyświetl nazwę produktu i nazwę jego kategorii.', sql: 'SELECT produkty.nazwa, kategorie.nazwa FROM produkty JOIN kategorie ON produkty.kategoria_id = kategorie.id;', check: sel(), hint: 'JOIN kategorie ON produkty.kategoria_id = kategorie.id' },
    { text: 'Wyświetl imię i nazwisko klienta oraz datę każdego jego zamówienia.', sql: 'SELECT klienci.imie, klienci.nazwisko, zamowienia.data_zam FROM zamowienia JOIN klienci ON zamowienia.klient_id = klienci.id;', check: sel(), hint: 'JOIN klienci ON zamowienia.klient_id = klienci.id' },
    { text: 'Wyświetl nazwisko klienta, nazwę produktu i zamówioną ilość dla wszystkich zamówień.', sql: 'SELECT klienci.nazwisko, produkty.nazwa, zamowienia.ilosc FROM zamowienia JOIN klienci ON zamowienia.klient_id = klienci.id JOIN produkty ON zamowienia.produkt_id = produkty.id;', check: sel(), hint: 'Dwa złączenia: z klienci i z produkty.' },
    { text: 'Wyświetl nazwę każdej kategorii i liczbę jej produktów (kolumna liczba) – także kategorie bez produktów.', sql: 'SELECT kategorie.nazwa, COUNT(produkty.id) AS liczba FROM kategorie LEFT JOIN produkty ON produkty.kategoria_id = kategorie.id GROUP BY kategorie.id, kategorie.nazwa;', check: sel({ aliases: [null, 'liczba'] }), hint: 'LEFT JOIN i COUNT(produkty.id).',
      pitfalls: [['count\\s*\\(\\s*\\*\\s*\\)', 'Przy LEFT JOIN użyj COUNT(produkty.id) – COUNT(*) dla kategorii bez produktów da 1 zamiast 0.']] },
    { text: 'Wyświetl imiona i nazwiska klientów, którzy nie złożyli żadnego zamówienia.', sql: 'SELECT klienci.imie, klienci.nazwisko FROM klienci LEFT JOIN zamowienia ON zamowienia.klient_id = klienci.id WHERE zamowienia.id IS NULL;', check: sel(), hint: 'LEFT JOIN … WHERE zamowienia.id IS NULL (albo WHERE id NOT IN (SELECT klient_id FROM zamowienia)).' },
    { text: 'Wyświetl nazwiska klientów i łączną wartość ich zamówień – suma ilość × cena (kolumna wartosc).', sql: 'SELECT klienci.nazwisko, SUM(zamowienia.ilosc * produkty.cena) AS wartosc FROM zamowienia JOIN klienci ON zamowienia.klient_id = klienci.id JOIN produkty ON zamowienia.produkt_id = produkty.id GROUP BY klienci.id, klienci.nazwisko;', check: sel({ aliases: [null, 'wartosc'] }), hint: 'SUM(zamowienia.ilosc * produkty.cena) … GROUP BY klienci.nazwisko' },
  ] },
  { id: 'sub', title: 'Podzapytania', items: [
    { text: 'Wyświetl nazwy i ceny produktów droższych od średniej ceny wszystkich produktów.', sql: 'SELECT nazwa, cena FROM produkty WHERE cena > (SELECT AVG(cena) FROM produkty);', check: sel(), hint: 'WHERE cena > (SELECT AVG(cena) FROM produkty)' },
    { text: 'Wyświetl imiona klientów, którzy zamówili produkt o nazwie Ser żółty.', sql: "SELECT imie FROM klienci WHERE id IN (SELECT klient_id FROM zamowienia WHERE produkt_id = (SELECT id FROM produkty WHERE nazwa = 'Ser żółty'));", check: sel(), hint: 'WHERE id IN (SELECT klient_id FROM zamowienia WHERE …) – albo złączenie trzech tabel.' },
    { text: 'Wyświetl nazwę i cenę najtańszego produktu – użyj podzapytania z funkcją MIN.', sql: 'SELECT nazwa, cena FROM produkty WHERE cena = (SELECT MIN(cena) FROM produkty);', check: sel(), hint: 'WHERE cena = (SELECT MIN(cena) FROM produkty)' },
  ] },
  { id: 'func', title: 'Funkcje tekstowe, liczbowe i daty', items: [
    { text: "Wyświetl imię i nazwisko klienta jako jedną kolumnę osoba (np. 'Anna Łącka').", sql: "SELECT CONCAT(imie, ' ', nazwisko) AS osoba FROM klienci;", check: sel({ aliases: ['osoba'] }), hint: "CONCAT(imie, ' ', nazwisko) AS osoba" },
    { text: 'Wyświetl nazwiska klientów zapisane wielkimi literami (kolumna nazwisko).', sql: 'SELECT UPPER(nazwisko) AS nazwisko FROM klienci;', check: sel({ aliases: ['nazwisko'] }), hint: 'UPPER(nazwisko) AS nazwisko' },
    { text: 'Wyświetl imię i rok urodzenia (kolumna rok) klientów urodzonych przed 1990 rokiem.', sql: 'SELECT imie, YEAR(data_urodzenia) AS rok FROM klienci WHERE YEAR(data_urodzenia) < 1990;', check: sel({ aliases: [null, 'rok'] }), hint: 'YEAR(data_urodzenia)' },
    { text: 'Wyświetl nazwę produktu i cenę brutto (cena × 1.23) zaokrągloną do 2 miejsc (kolumna brutto).', sql: 'SELECT nazwa, ROUND(cena * 1.23, 2) AS brutto FROM produkty;', check: sel({ aliases: [null, 'brutto'] }), hint: 'ROUND(cena * 1.23, 2) AS brutto' },
    { text: 'Wyświetl dzień (sama data, bez godziny) i liczbę zamówień złożonych tego dnia (kolumna zamowien).', sql: 'SELECT DATE(data_zam) AS dzien, COUNT(*) AS zamowien FROM zamowienia GROUP BY DATE(data_zam);', check: sel({ aliases: [null, 'zamowien'] }), hint: 'DATE(data_zam) … GROUP BY DATE(data_zam)' },
    { text: "Wyświetl nazwę produktu i napis 'dostępny' albo 'brak' (kolumna stan) – zależnie od tego, czy ilość jest większa od 0.", sql: "SELECT nazwa, IF(ilosc > 0, 'dostępny', 'brak') AS stan FROM produkty;", check: sel({ aliases: [null, 'stan'] }), hint: "IF(ilosc > 0, 'dostępny', 'brak')" },
  ] },
  { id: 'dml', title: 'INSERT, UPDATE, DELETE', items: [
    { text: 'Dodaj do tabeli kategorie kategorię o nazwie Słodycze.', sql: "INSERT INTO kategorie (nazwa) VALUES ('Słodycze');", check: state({ ignoreCols: { kategorie: ['id'] } }), hint: "INSERT INTO kategorie (nazwa) VALUES ('Słodycze');" },
    { text: 'Dodaj produkt: Sok jabłkowy, cena 4.99, ilość 20, kategoria o id 5, data dodania 2024-04-01.', sql: "INSERT INTO produkty (nazwa, cena, ilosc, kategoria_id, data_dodania) VALUES ('Sok jabłkowy', 4.99, 20, 5, '2024-04-01');", check: state({ ignoreCols: { produkty: ['id'] } }), hint: 'Wypisz kolumny w nawiasie po nazwie tabeli – id nada AUTO_INCREMENT.' },
    { text: 'Podnieś o 10% ceny produktów z kategorii o id 2.', sql: 'UPDATE produkty SET cena = cena * 1.1 WHERE kategoria_id = 2;', check: state(), hint: 'UPDATE produkty SET cena = cena * 1.1 WHERE kategoria_id = 2;' },
    { text: 'Zmień miasto klientki o id 3 na Warszawa.', sql: "UPDATE klienci SET miasto = 'Warszawa' WHERE id = 3;", check: state(), hint: "UPDATE klienci SET miasto = 'Warszawa' WHERE id = 3;" },
    { text: 'Usuń z tabeli produkty te produkty, których ilość wynosi 0.', sql: 'DELETE FROM produkty WHERE ilosc = 0;', check: state(), hint: 'DELETE FROM produkty WHERE ilosc = 0;' },
    { text: 'Ustaw ilość 0 dla produktów dodanych przed 2024 rokiem.', sql: "UPDATE produkty SET ilosc = 0 WHERE data_dodania < '2024-01-01';", check: state(), hint: "WHERE data_dodania < '2024-01-01'" },
  ] },
  { id: 'ddl', title: 'Tworzenie i zmiana tabel', items: [
    { text: 'Utwórz tabelę dostawcy z polami: id (INT, klucz główny, AUTO_INCREMENT), nazwa (VARCHAR(50), pole wymagane), telefon (VARCHAR(15)).', sql: 'CREATE TABLE dostawcy (id INT AUTO_INCREMENT PRIMARY KEY, nazwa VARCHAR(50) NOT NULL, telefon VARCHAR(15));', check: state(), hint: 'Pole wymagane = NOT NULL.' },
    { text: 'Dodaj do tabeli klienci kolumnę email typu VARCHAR(100).', sql: 'ALTER TABLE klienci ADD email VARCHAR(100);', check: state(), hint: 'ALTER TABLE klienci ADD email VARCHAR(100);' },
    { text: 'Zmień typ kolumny miasto w tabeli klienci na VARCHAR(50).', sql: 'ALTER TABLE klienci MODIFY miasto VARCHAR(50);', check: state(), hint: 'ALTER TABLE … MODIFY kolumna NOWY_TYP;' },
    { text: 'Usuń z tabeli produkty kolumnę data_dodania.', sql: 'ALTER TABLE produkty DROP COLUMN data_dodania;', check: state(), hint: 'ALTER TABLE produkty DROP COLUMN data_dodania;' },
    { text: 'Zmień nazwę kolumny ilosc w tabeli produkty na stan (typ INT, wartość domyślna 0).', sql: 'ALTER TABLE produkty CHANGE ilosc stan INT DEFAULT 0;', check: state(), hint: 'W MariaDB 10.4 (XAMPP) nazwę kolumny zmienia CHANGE stara_nazwa nowa_nazwa TYP … (RENAME COLUMN jest dopiero od wersji 10.5).' },
    { text: 'Utwórz tabelę opinie: id (INT, klucz główny, AUTO_INCREMENT), produkt_id (INT UNSIGNED, wymagane, klucz obcy do produkty.id), ocena (TINYINT), tresc (TEXT).', sql: 'CREATE TABLE opinie (id INT AUTO_INCREMENT PRIMARY KEY, produkt_id INT UNSIGNED NOT NULL, ocena TINYINT, tresc TEXT, FOREIGN KEY (produkt_id) REFERENCES produkty(id));', check: state(), hint: 'FOREIGN KEY (produkt_id) REFERENCES produkty(id) – typ musi pasować do produkty.id (INT UNSIGNED).' },
    { text: 'Usuń tabelę zamowienia.', sql: 'DROP TABLE zamowienia;', check: state(), hint: 'DROP TABLE zamowienia;' },
  ] },
  { id: 'users', title: 'Użytkownicy i uprawnienia', items: [
    { text: 'Utwórz użytkownika kasjer dla hosta localhost z hasłem Kasa123.', sql: "CREATE USER 'kasjer'@'localhost' IDENTIFIED BY 'Kasa123';", check: state(), hint: "CREATE USER 'kasjer'@'localhost' IDENTIFIED BY 'Kasa123';" },
    { text: 'Utwórz użytkownika magazynier@localhost z hasłem Mag2024 i nadaj mu prawo przeglądania wszystkich tabel bazy sklep.', sql: "CREATE USER 'magazynier'@'localhost' IDENTIFIED BY 'Mag2024'; GRANT SELECT ON sklep.* TO 'magazynier'@'localhost';", check: state(), hint: 'GRANT SELECT ON sklep.* TO …' },
    { text: 'Nadaj istniejącemu użytkownikowi kasjer@localhost uprawnienia SELECT i INSERT do tabeli zamowienia.', setup: "CREATE USER 'kasjer'@'localhost' IDENTIFIED BY 'Kasa123';", sql: "GRANT SELECT, INSERT ON sklep.zamowienia TO 'kasjer'@'localhost';", check: state(), hint: 'GRANT SELECT, INSERT ON sklep.zamowienia TO …' },
    { text: 'Użytkownik szef@localhost ma wszystkie prawa do bazy sklep. Odbierz mu prawo usuwania danych (DELETE).', setup: "CREATE USER 'szef'@'localhost' IDENTIFIED BY 'Szef1'; GRANT ALL PRIVILEGES ON sklep.* TO 'szef'@'localhost';", sql: "REVOKE DELETE ON sklep.* FROM 'szef'@'localhost';", check: state(), hint: 'REVOKE DELETE ON sklep.* FROM …' },
    { text: 'Usuń użytkownika kasjer@localhost.', setup: "CREATE USER 'kasjer'@'localhost' IDENTIFIED BY 'Kasa123';", sql: "DROP USER 'kasjer'@'localhost';", check: state(), hint: "DROP USER 'kasjer'@'localhost';" },
    { text: 'Zmień hasło użytkownika kasjer@localhost na NoweHaslo1.', setup: "CREATE USER 'kasjer'@'localhost' IDENTIFIED BY 'Kasa123';", sql: "SET PASSWORD FOR 'kasjer'@'localhost' = PASSWORD('NoweHaslo1');", check: state(), hint: "SET PASSWORD FOR 'kasjer'@'localhost' = PASSWORD('…'); albo ALTER USER … IDENTIFIED BY '…';" },
    { text: 'Nadaj użytkownikowi kasjer@localhost wszystkie uprawnienia do bazy sklep wraz z prawem przekazywania ich innym.', setup: "CREATE USER 'kasjer'@'localhost' IDENTIFIED BY 'Kasa123';", sql: "GRANT ALL PRIVILEGES ON sklep.* TO 'kasjer'@'localhost' WITH GRANT OPTION;", check: state(), hint: '… WITH GRANT OPTION' },
  ] },
];

// identyfikatory i powiązania
for (const a of ARKUSZE) a.tasks.forEach((t, i) => { t.key = `${a.id}:${i + 1}`; t.n = i + 1; });
for (const tp of TOPICS) tp.items.forEach((t, i) => { t.key = `cw:${tp.id}:${i + 1}`; t.n = i + 1; t.dataset = 'sklep'; });
