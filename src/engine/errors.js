// Komunikaty błędów w formacie MariaDB 10.4 (wersja z XAMPP 8.2) + polskie podpowiedzi dla uczących się.

export class SqlError extends Error {
  constructor(code, sqlstate, message, extra = {}) {
    super(message);
    this.code = code;
    this.sqlstate = sqlstate;
    this.extra = extra;
  }
}

const E = {
  1005: ['HY000', "Can't create table %s (errno: %s)"],
  1007: ['HY000', "Can't create database '%s'; database exists"],
  1008: ['HY000', "Can't drop database '%s'; database doesn't exist"],
  1022: ['23000', "Can't write; duplicate key in table '%s'"],
  1036: ['HY000', "Table '%s' is read only"],
  1044: ['42000', "Access denied for user '%s'@'%s' to database '%s'"],
  1045: ['28000', "Access denied for user '%s'@'%s' (using password: %s)"],
  1046: ['3D000', 'No database selected'],
  1048: ['23000', "Column '%s' cannot be null"],
  1049: ['42000', "Unknown database '%s'"],
  1050: ['42S01', "Table '%s' already exists"],
  1051: ['42S02', "Unknown table '%s'"],
  1052: ['23000', "Column '%s' in %s is ambiguous"],
  1054: ['42S22', "Unknown column '%s' in '%s'"],
  1056: ['42000', "Can't group on '%s'"],
  1060: ['42S21', "Duplicate column name '%s'"],
  1061: ['42000', "Duplicate key name '%s'"],
  1062: ['23000', "Duplicate entry '%s' for key '%s'"],
  1063: ['42000', "Incorrect column specifier for column '%s'"],
  1064: ['42000', "You have an error in your SQL syntax; check the manual that corresponds to your MariaDB server version for the right syntax to use near '%s' at line %s"],
  1065: ['42000', 'Query was empty'],
  1066: ['42000', "Not unique table/alias: '%s'"],
  1067: ['42000', "Invalid default value for '%s'"],
  1068: ['42000', 'Multiple primary key defined'],
  1072: ['42000', "Key column '%s' doesn't exist in table"],
  1074: ['42000', "Column length too big for column '%s' (max = %s); use BLOB or TEXT instead"],
  1075: ['42000', 'Incorrect table definition; there can be only one auto column and it must be defined as a key'],
  1090: ['42000', 'You can\'t delete all columns with ALTER TABLE; use DROP TABLE instead'],
  1091: ['42000', "Can't DROP %s `%s`; check that it exists"],
  1093: ['HY000', "Table '%s' is specified twice, both as a target for '%s' and as a separate source for data"],
  1096: ['HY000', 'No tables used'],
  1101: ['42000', "BLOB, TEXT, GEOMETRY or JSON column '%s' can't have a default value"],
  1109: ['42S02', "Unknown table '%s' in %s"],
  1110: ['42000', "Column '%s' specified twice"],
  1111: ['HY000', 'Invalid use of group function'],
  1113: ['42000', 'A table must have at least 1 column'],
  1133: ['28000', "Can't find any matching row in the user table"],
  1136: ['21S01', "Column count doesn't match value count at row %s"],
  1140: ['42000', 'Mixing of GROUP columns (MIN(),MAX(),COUNT(),...) with no GROUP columns is illegal if there is no GROUP BY clause'],
  1141: ['42000', "There is no such grant defined for user '%s' on host '%s'"],
  1142: ['42000', "%s command denied to user '%s'@'%s' for table '%s'"],
  1143: ['42000', "%s command denied to user '%s'@'%s' for column '%s' in table '%s'"],
  1144: ['42000', 'Illegal GRANT/REVOKE command; please consult the manual to see which privileges can be used'],
  1146: ['42S02', "Table '%s.%s' doesn't exist"],
  1147: ['42000', "There is no such grant defined for user '%s' on host '%s' on table '%s'"],
  1149: ['42000', 'You have an error in your SQL syntax; check the manual that corresponds to your MariaDB server version for the right syntax to use'],
  1166: ['42000', "Incorrect column name '%s'"],
  1167: ['42000', "The storage engine %s can't index column `%s`"],
  1170: ['42000', "BLOB/TEXT column '%s' used in key specification without a key length"],
  1171: ['42000', 'All parts of a PRIMARY KEY must be NOT NULL; if you need NULL in a key, use UNIQUE instead'],
  1176: ['42000', "Key '%s' doesn't exist in table '%s'"],
  1193: ['HY000', "Unknown system variable '%s'"],
  1211: ['42000', "'%s'@'%s' is not allowed to create new users"],
  1221: ['HY000', 'Incorrect usage of %s and %s'],
  1222: ['21000', 'The used SELECT statements have a different number of columns'],
  1227: ['42000', 'Access denied; you need (at least one of) the %s privilege(s) for this operation'],
  1231: ['42000', "Variable '%s' can't be set to the value of '%s'"],
  1235: ['42000', "This version of MariaDB doesn't yet support '%s'"],
  1241: ['21000', 'Operand should contain %s column(s)'],
  1242: ['21000', 'Subquery returns more than 1 row'],
  1248: ['42000', 'Every derived table must have its own alias'],
  1250: ['42000', "Table '%s' from one of the SELECTs cannot be used in %s"],
  1264: ['22003', "Out of range value for column '%s' at row %s"],
  1265: ['01000', "Data truncated for column '%s' at row %s"],
  1267: ['HY000', "Illegal mix of collations (%s,%s) and (%s,%s) for operation '%s'"],
  1273: ['HY000', "Unknown collation: '%s'"],
  1288: ['HY000', 'The target table %s of the %s is not updatable'],
  1292: ['22007', "Incorrect %s value: '%s' for column `%s`.`%s`.`%s` at row %s"],
  1305: ['42000', '%s %s does not exist'],
  1348: ['HY000', "Column '%s' is not updatable"],
  1353: ['HY000', "View's SELECT and view's field list have different column counts"],
  1364: ['HY000', "Field '%s' doesn't have a default value"],
  1365: ['22012', 'Division by 0'],
  1366: ['22007', "Incorrect %s value: '%s' for column `%s`.`%s`.`%s` at row %s"],
  1396: ['HY000', "Operation %s failed for %s"],
  1406: ['22001', "Data too long for column '%s' at row %s"],
  1327: ['42000', 'Undeclared variable: %s'],
  1525: ['HY000', "Incorrect %s value: '%s'"],
  1427: ['42000', "For float(M,D), double(M,D) or decimal(M,D), M must be >= D (column '%s')."],
  1139: ['42000', '%s'],
  1260: ['HY000', 'Row %s was cut by GROUP_CONCAT()'],
  1347: ['HY000', "'%s.%s' is not of type '%s'"],
  1356: ['HY000', "View '%s.%s' references invalid table(s) or column(s) or function(s) or definer/invoker of view lack rights to use them"],
  1690: ['22003', "%s value is out of range in '%s'"],
  1830: ['HY000', "Column '%s' cannot be NOT NULL: needed in a foreign key constraint '%s' SET NULL"],
  1059: ['42000', "Identifier name '%s' is too long"],
  1102: ['42000', "Incorrect database name '%s'"],
  1103: ['42000', "Incorrect table name '%s'"],
  1115: ['42000', "Unknown character set: '%s'"],
  1253: ['42000', "COLLATION '%s' is not valid for CHARACTER SET '%s'"],
  1286: ['42000', "Unknown storage engine '%s'"],
  1070: ['42000', 'Too many key parts specified; max 32 parts allowed'],
  1071: ['42000', 'Specified key was too long; max key length is 3072 bytes'],
  1089: ['HY000', "Incorrect prefix key; the used key part isn't a string, the used length is longer than the key part, or the storage engine doesn't support unique prefix keys"],
  1191: ['HY000', "Can't find FULLTEXT index matching the column list"],
  1295: ['HY000', 'This command is not supported in the prepared statement protocol yet'],
  1314: ['0A000', '%s is not allowed in stored procedures'],
  1349: ['HY000', "View's SELECT contains a subquery in the FROM clause"],
  1351: ['HY000', "View's SELECT contains a variable or parameter"],
  1368: ['HY000', 'CHECK OPTION failed `%s`.`%s`'],
  1395: ['HY000', "Can not delete from join view '%s.%s'"],
  1394: ['HY000', "Can not insert into join view '%s.%s' without fields list"],
  1393: ['HY000', "Can not modify more than one base table through a join view '%s.%s'"],
  1471: ['HY000', 'The target table %s of the %s is not insertable-into'],
  1138: ['22004', 'Invalid use of NULL value'],
  1553: ['HY000', "Cannot drop index '%s': needed in a foreign key constraint"],
  1832: ['HY000', "Cannot change column '%s': used in a foreign key constraint '%s'"],
  1829: ['HY000', "Cannot drop column '%s': needed in a foreign key constraint '%s' of table '%s'"],
  1426: ['42000', "Too big precision %s specified for '%s'. Maximum is %s"],
  1246: ['HY000', "Converting column '%s' from %s to %s"],
  1280: ['42000', "Incorrect index name '%s'"],
  1283: ['HY000', "Column '%s' cannot be part of FULLTEXT index"],
  1294: ['HY000', "Invalid ON UPDATE clause for '%s' column"],
  1239: ['42000', "Incorrect foreign key definition for '%s': %s"],
  1831: ['HY000', 'Duplicate index %s. This is deprecated and will be disallowed in a future release'],
  1833: ['HY000', "Cannot change column '%s': used in a foreign key constraint '%s' of table '%s'"],
  1097: ['HY000', 'Too many strings for column %s and SET'],
  1025: ['HY000', "Error on rename of '%s' to '%s' (errno: %s)"],
  1266: ['HY000', "Using storage engine %s for table '%s'"],
  1450: ['HY000', "Changing schema from '%s' to '%s' is not allowed."],
  1425: ['42000', "Too big scale %s specified for '%s'. Maximum is %s"],
  1439: ['42000', "Display width out of range for '%s' (max = %s)"],
  1291: ['HY000', "Column '%s' has duplicated value '%s' in %s"],
  1965: ['42S02', "'%s' is a view"],
  1105: ['HY000', '%s'],
  1210: ['HY000', 'Incorrect arguments to %s'],
  1232: ['42000', "Incorrect argument type to variable '%s'"],
  1238: ['HY000', "Variable '%s' is a %s variable"],
  1229: ['HY000', "Variable '%s' is a GLOBAL variable and should be set with SET GLOBAL"],
  1228: ['HY000', "Variable '%s' is a SESSION variable and can't be used with SET GLOBAL"],
  1179: ['25000', "You are not allowed to execute this command in a transaction"],
  1290: ['HY000', 'The MariaDB server is running with the %s option so it cannot execute this statement'],
  1411: ['HY000', "Incorrect %s value: '%s' for function %s"],
  1451: ['23000', 'Cannot delete or update a parent row: a foreign key constraint fails%s'],
  1452: ['23000', 'Cannot add or update a child row: a foreign key constraint fails (%s)'],
  1582: ['42000', "Incorrect parameter count in the call to native function '%s'"],
  1630: ['42000', "FUNCTION %s does not exist. Check the 'Function Name Parsing and Resolution' section in the Reference Manual"],
  1701: ['42000', 'Cannot truncate a table referenced in a foreign key constraint (%s)'],
  1824: ['HY000', "Failed to open the referenced table '%s'"],
  1826: ['HY000', "Duplicate foreign key constraint name '%s'"],
  1828: ['HY000', "Cannot drop column '%s': needed in a foreign key constraint '%s'"],
  1846: ['0A000', '%s is not supported. Reason: %s. Try %s.'],
  3780: ['HY000', "Referencing column '%s' and referenced column '%s' in foreign key constraint '%s' are incompatible."],
  4025: ['23000', 'CONSTRAINT %s failed for %s'],
  4092: ['42S02', "Unknown VIEW: '%s'"],
  1172: ['42000', 'Result consisted of more than one row'],
  1329: ['02000', 'No data - zero rows fetched, selected, or processed'],
  1973: ['HY000', "Can't create user '%s'@'%s'; it already exists"],
  1974: ['HY000', "Can't drop user '%s'@'%s'; it doesn't exist"],
  1372: ['HY000', 'Password hash should be a 41-digit hexadecimal number'],
  1524: ['HY000', "Plugin '%s' is not loaded"],
  1470: ['HY000', "String '%s' is too long for %s (should be no longer than %s)"],
  1269: ['HY000', "Can't revoke all privileges for one or more of the requested users"],
  1298: ['HY000', "Unknown or incorrect time zone: '%s'"],
  1196: ['HY000', "Some non-transactional changed tables couldn't be rolled back"],
  4151: ['HY000', 'Access denied, this account is locked'],
  9001: ['HY000', '%s'], // błąd symulatora (funkcja nieobsługiwana)
};

export function fmt(tpl, args) {
  let i = 0;
  return tpl.replace(/%s/g, () => {
    const v = args[i++];
    return v === undefined ? '' : String(v);
  });
}

export function err(code, ...args) {
  const def = E[code];
  if (!def) return new SqlError(code, 'HY000', args.join(' '));
  return new SqlError(code, def[0], fmt(def[1], args));
}

export function notSupported(what) {
  return new SqlError(9001, 'HY000', `Symulator: ${what} — ta funkcja SQL nie jest obsługiwana w symulatorze.`);
}

// Wycinek tekstu do komunikatu "near '...'" (MariaDB obcina do 80 znaków).
export function nearText(s) {
  // MariaDB: %.80T – maks. 80 bajtów (UTF-8), przy obcięciu 77 bajtów + '...'
  const enc = new TextEncoder();
  if (enc.encode(s).length <= 80) return s;
  let out = '';
  let bytes = 0;
  for (const ch of s) {
    const b = enc.encode(ch).length;
    if (bytes + b > 77) break;
    out += ch;
    bytes += b;
  }
  return out + '...';
}

// --------------------------------------------------------------------------------------------
// Podpowiedzi po polsku (wyświetlane pod błędem w symulatorze, nie ma ich w prawdziwym phpMyAdmin)
// --------------------------------------------------------------------------------------------
const TYPO_KEYWORDS = ['SELECT', 'FROM', 'WHERE', 'INSERT', 'INTO', 'VALUES', 'UPDATE', 'DELETE', 'CREATE', 'TABLE', 'DATABASE',
  'ALTER', 'DROP', 'GRANT', 'REVOKE', 'ORDER', 'GROUP', 'HAVING', 'LIMIT', 'DISTINCT', 'BETWEEN', 'JOIN', 'INNER', 'LEFT', 'RIGHT',
  'PRIMARY', 'FOREIGN', 'REFERENCES', 'UNIQUE', 'DEFAULT', 'AUTO_INCREMENT', 'VARCHAR', 'INTEGER', 'DECIMAL', 'COLUMN', 'MODIFY',
  'CHANGE', 'RENAME', 'TRUNCATE', 'INDEX', 'PRIVILEGES', 'IDENTIFIED', 'USER', 'COUNT', 'LIKE', 'DESC', 'UNION', 'VIEW', 'NULL'];

// odległość Damerau-Levenshteina (z zamianą sąsiednich liter)
function editDistance(a, b) {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
    }
  }
  return d[a.length][b.length];
}

// pierwsze słowo fragmentu przypominające (ale nie równe) słowu kluczowemu, np. SELEC -> SELECT
function keywordTypo(text) {
  const w = String(text).match(/^\s*([A-Za-z_]{3,})/);
  if (!w) return null;
  const word = w[1].toUpperCase();
  if (TYPO_KEYWORDS.includes(word)) return null;
  let best = null;
  for (const k of TYPO_KEYWORDS) {
    const dist = editDistance(word, k);
    const limit = k.length >= 6 ? 2 : 1;
    if (dist <= limit && (!best || dist < best[1])) best = [k, dist];
  }
  return best ? [w[1], best[0]] : null;
}

export function hintFor(e, sql = '') {
  const m = e.message || '';
  const q = (re) => { const r = m.match(re); return r ? r[1] : ''; };
  switch (e.code) {
    case 1064: {
      const near = q(/near '([\s\S]*)' at line/);
      const tips = [];
      if (near === '') tips.push('Zapytanie urywa się za wcześnie – sprawdź, czy domknięte są nawiasy i apostrofy oraz czy nie brakuje fragmentu na końcu (np. wartości po WHERE).');
      else tips.push(`Serwer „zgubił się” na fragmencie: „${near.slice(0, 40)}${near.length > 40 ? '…' : ''}”. Błąd jest zwykle tuż przed tym miejscem albo na jego początku.`);
      if (/^\s*FORM\b/i.test(near) || /\bFORM\b/i.test(sql)) tips.push('Czy na pewno jest tam FROM (a nie FORM)?');
      else {
        const core = near.replace(/\.\.\.$/, '');
        const at = core ? sql.lastIndexOf(core) : -1;
        const prev = at > 0 ? (sql.slice(0, at).match(/([A-Za-z_]+)\s*$/) || [])[1] : null;
        const typo = keywordTypo(near) || (prev ? keywordTypo(prev) : null) || keywordTypo(sql);
        if (typo) tips.push(`Literówka? Zamiast „${typo[0]}” chodziło chyba o ${typo[1]}.`);
      }
      if (/^'/.test(near) && /\b(FROM|INTO|UPDATE|TABLE)\s*$/i.test(sql.slice(0, Math.max(0, sql.indexOf(near))))) tips.push("Nazw tabel nie bierzemy w apostrofy '…' – użyj grawisów `tabela` albo pisz bez cudzysłowów.");
      if (/^\*\s*FROM/i.test(near) && /DELETE/i.test(sql)) tips.push('W MySQL piszemy DELETE FROM tabela WHERE … (bez gwiazdki).');
      if (/^\*\)/.test(near)) tips.push('Między nazwą funkcji a nawiasem nie może być spacji: COUNT(*), nie COUNT (*).');
      if (/\bWHERE\b[^;]*\bAND\s*(<|>|=|!)/i.test(sql)) tips.push('Każdy warunek po AND/OR musi mieć pełną postać, np. cena > 10 AND cena < 20 (nie: cena > 10 AND < 20).');
      if (/,\s*(FROM|WHERE)\b/i.test(sql)) tips.push('Przed FROM/WHERE nie stawiamy przecinka – usuń przecinek po ostatniej kolumnie.');
      if (/\bIDENTIFIED\s+BY\s+[^'"]/i.test(sql)) tips.push("Hasło w IDENTIFIED BY musi być w apostrofach: IDENTIFIED BY 'haslo'.");
      if (/\bGROUP\s+BY\b[\s\S]*\bWHERE\b/i.test(sql)) tips.push('Kolejność klauzul: SELECT … FROM … WHERE … GROUP BY … HAVING … ORDER BY … LIMIT …');
      if (/\bORDER\s+BY\b[\s\S]*\b(WHERE|GROUP\s+BY)\b/i.test(sql)) tips.push('ORDER BY musi być na końcu zapytania (przed ewentualnym LIMIT).');
      return tips.join(' ');
    }
    case 1054: {
      const col = q(/Unknown column '([^']*)'/);
      const where = q(/in '([^']*)'$/);
      let t = `Kolumna „${col}” nie istnieje w użytych tabelach. Sprawdź pisownię (zakładka Struktura) i czy dołączono właściwą tabelę.`;
      if (where === 'where clause') t += ' Pamiętaj: w WHERE nie można używać aliasów z listy SELECT, a tekst trzeba ująć w apostrofy, np. WHERE imie = \'Jan\'.';
      if (/^[A-ZĄĆĘŁŃÓŚŹŻ]/.test(col) && where === 'where clause') t += ` Jeśli „${col}” to wartość tekstowa, napisz '${col}'.`;
      return t;
    }
    case 1052: return `Kolumna „${q(/Column '([^']*)'/)}” występuje w kilku złączonych tabelach. Poprzedź ją nazwą tabeli lub aliasu, np. tabela.${q(/Column '([^']*)'/)}.`;
    case 1146: return 'Taka tabela nie istnieje w wybranej bazie. Sprawdź nazwę i czy w lewym panelu wybrana jest właściwa baza danych (albo czy import się udał).';
    case 1046: return 'Nie wybrano bazy danych. Kliknij nazwę bazy w lewym panelu phpMyAdmin (albo użyj USE nazwa_bazy;) i dopiero wtedy wykonaj zapytanie lub import.';
    case 1049: return 'Nie ma takiej bazy danych. Najpierw ją utwórz (CREATE DATABASE lub zakładka Bazy danych).';
    case 1007: return 'Baza o tej nazwie już istnieje. Możesz jej użyć albo najpierw ją usunąć (DROP DATABASE).';
    case 1050: return 'Tabela o tej nazwie już istnieje – być może import został już wykonany. Usuń tabelę albo zaimportuj do pustej bazy.';
    case 1062: return 'Wartość klucza głównego lub kolumny UNIQUE musi być niepowtarzalna. Taki wiersz już istnieje – pomiń id (AUTO_INCREMENT nada je sam) albo użyj innej wartości.';
    case 1048: return 'Ta kolumna ma ustawione NOT NULL, więc musi dostać wartość.';
    case 1364: return 'Kolumna jest NOT NULL i nie ma wartości domyślnej – podaj ją w INSERT.';
    case 1136: return 'Liczba wartości w VALUES nie zgadza się z liczbą kolumn. Wypisz kolumny w nawiasie po nazwie tabeli albo podaj wartości dla wszystkich kolumn.';
    case 1366: case 1292: case 1265: return 'Wartość nie pasuje do typu kolumny (np. tekst w kolumnie liczbowej albo zły format daty – poprawny to \'RRRR-MM-DD\').';
    case 1406: return 'Tekst jest dłuższy niż pozwala typ kolumny (np. VARCHAR(20)).';
    case 1264: return 'Liczba jest poza zakresem typu kolumny.';
    case 1452: return 'Klucz obcy wskazuje na wiersz, którego nie ma w tabeli nadrzędnej. Najpierw dodaj rekord do tabeli nadrzędnej albo użyj istniejącego id.';
    case 1451: return 'Ten wiersz jest używany przez klucz obcy w innej tabeli. Najpierw usuń/zmień wiersze podrzędne.';
    case 1630: return 'Między nazwą funkcji a nawiasem nie może być spacji – napisz np. SUM(cena), COUNT(*), NOW().';
    case 1305: return 'Nie ma takiej funkcji. Sprawdź nazwę (np. CONCAT, COUNT, AVG, YEAR) i usuń spację przed nawiasem.';
    case 1111: return 'Funkcji agregujących (COUNT, SUM, AVG, MIN, MAX) nie można używać w WHERE – użyj HAVING po GROUP BY.';
    case 1242: return 'Podzapytanie zwraca kilka wierszy, a oczekiwano jednej wartości. Użyj IN zamiast = albo ogranicz wynik podzapytania.';
    case 1222: return 'Zapytania łączone przez UNION muszą mieć tyle samo kolumn.';
    case 1396: return 'Użytkownik już istnieje (CREATE USER) albo nie istnieje (DROP USER). Sprawdź zakładkę Konta użytkowników.';
    case 1133: return 'Taki użytkownik nie istnieje – najpierw utwórz go poleceniem CREATE USER \'nazwa\'@\'localhost\' IDENTIFIED BY \'haslo\';';
    case 1091: return 'Nie ma takiej kolumny/indeksu do usunięcia. Sprawdź nazwę w zakładce Struktura.';
    case 1060: return 'Tabela ma już kolumnę o tej nazwie.';
    case 1068: return 'Tabela może mieć tylko jeden klucz główny.';
    case 1075: return 'Kolumna AUTO_INCREMENT musi być kluczem (zwykle PRIMARY KEY).';
    case 1142: case 1143: case 1044: case 1227: return 'Zalogowany użytkownik nie ma uprawnień do tej operacji (sprawdź GRANT).';
    case 1045: return 'Zła nazwa użytkownika lub hasło.';
    case 1065: return 'Zapytanie jest puste.';
    case 1066: return 'Ta sama tabela/alias użyty dwa razy – nadaj tabelom różne aliasy.';
    case 1005: return 'Nie da się utworzyć klucza obcego – kolumny muszą mieć zgodny typ (także UNSIGNED), a kolumna wskazywana musi być kluczem (np. PRIMARY KEY).';
    case 1701: return 'Tabeli wskazywanej przez klucz obcy nie można opróżnić TRUNCATE – użyj DELETE albo najpierw usuń dane z tabeli podrzędnej.';
    case 1221: return 'Tego uprawnienia nie da się nadać na poziomie bazy/tabeli – tylko globalnie (ON *.*).';
    case 1144: return 'Tego uprawnienia nie można nadać na poziomie tabeli.';
    default: return '';
  }
}
