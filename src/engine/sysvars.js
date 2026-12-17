// Zmienne systemowe MariaDB 10.4 (wartości jak w XAMPP 8.2.12 na Windows) i polecenie SET.

import { err } from './errors.js';
import { warn } from './types.js';

export const XAMPP_SQL_MODE = 'NO_ZERO_IN_DATE,NO_ZERO_DATE,NO_ENGINE_SUBSTITUTION';

// kolejność flag jak w MariaDB (tak są wypisywane)
export const SQL_MODE_FLAGS = ['REAL_AS_FLOAT', 'PIPES_AS_CONCAT', 'ANSI_QUOTES', 'IGNORE_SPACE', 'IGNORE_BAD_TABLE_OPTIONS',
  'ONLY_FULL_GROUP_BY', 'NO_UNSIGNED_SUBTRACTION', 'NO_DIR_IN_CREATE', 'POSTGRESQL', 'ORACLE', 'MSSQL', 'DB2', 'MAXDB',
  'NO_KEY_OPTIONS', 'NO_TABLE_OPTIONS', 'NO_FIELD_OPTIONS', 'MYSQL323', 'MYSQL40', 'ANSI', 'NO_AUTO_VALUE_ON_ZERO',
  'NO_BACKSLASH_ESCAPES', 'STRICT_TRANS_TABLES', 'STRICT_ALL_TABLES', 'NO_ZERO_IN_DATE', 'NO_ZERO_DATE', 'ALLOW_INVALID_DATES',
  'ERROR_FOR_DIVISION_BY_ZERO', 'TRADITIONAL', 'NO_AUTO_CREATE_USER', 'HIGH_NOT_PRECEDENCE', 'NO_ENGINE_SUBSTITUTION',
  'PAD_CHAR_TO_FULL_LENGTH', 'EMPTY_STRING_IS_NULL', 'SIMULTANEOUS_ASSIGNMENT', 'TIME_ROUND_FRACTIONAL'];

const COMBO = {
  TRADITIONAL: ['STRICT_TRANS_TABLES', 'STRICT_ALL_TABLES', 'NO_ZERO_IN_DATE', 'NO_ZERO_DATE', 'ERROR_FOR_DIVISION_BY_ZERO', 'NO_AUTO_CREATE_USER', 'NO_ENGINE_SUBSTITUTION'],
  ANSI: ['REAL_AS_FLOAT', 'PIPES_AS_CONCAT', 'ANSI_QUOTES', 'IGNORE_SPACE'],
  ORACLE: ['PIPES_AS_CONCAT', 'ANSI_QUOTES', 'IGNORE_SPACE', 'NO_KEY_OPTIONS', 'NO_TABLE_OPTIONS', 'NO_FIELD_OPTIONS', 'NO_AUTO_CREATE_USER', 'SIMULTANEOUS_ASSIGNMENT'],
  POSTGRESQL: ['PIPES_AS_CONCAT', 'ANSI_QUOTES', 'IGNORE_SPACE', 'NO_KEY_OPTIONS', 'NO_TABLE_OPTIONS', 'NO_FIELD_OPTIONS'],
  MSSQL: ['PIPES_AS_CONCAT', 'ANSI_QUOTES', 'IGNORE_SPACE', 'NO_KEY_OPTIONS', 'NO_TABLE_OPTIONS', 'NO_FIELD_OPTIONS'],
  DB2: ['PIPES_AS_CONCAT', 'ANSI_QUOTES', 'IGNORE_SPACE', 'NO_KEY_OPTIONS', 'NO_TABLE_OPTIONS', 'NO_FIELD_OPTIONS'],
  MAXDB: ['PIPES_AS_CONCAT', 'ANSI_QUOTES', 'IGNORE_SPACE', 'NO_KEY_OPTIONS', 'NO_TABLE_OPTIONS', 'NO_FIELD_OPTIONS', 'NO_AUTO_CREATE_USER'],
  MYSQL323: ['HIGH_NOT_PRECEDENCE'],
  MYSQL40: ['HIGH_NOT_PRECEDENCE'],
};

// tryby, których parser symulatora nie potrafi naśladować – ostrzegamy
const UNSUPPORTED_MODES = new Set(['PIPES_AS_CONCAT', 'ANSI_QUOTES', 'NO_BACKSLASH_ESCAPES', 'HIGH_NOT_PRECEDENCE', 'EMPTY_STRING_IS_NULL', 'PAD_CHAR_TO_FULL_LENGTH', 'ORACLE']);

export function normalizeSqlMode(value) {
  let flags;
  if (typeof value === 'number' || (typeof value === 'string' && /^\d+$/.test(value.trim()) && value.trim() !== '')) {
    const n = BigInt(String(value).trim());
    flags = new Set();
    SQL_MODE_FLAGS.forEach((f, i) => { if (n & (1n << BigInt(i))) flags.add(f); });
    if (n >> BigInt(SQL_MODE_FLAGS.length)) return null;
  } else {
    const parts = String(value).split(',').map((s) => s.trim().toUpperCase()).filter((s) => s !== '');
    flags = new Set();
    for (const p of parts) {
      if (!SQL_MODE_FLAGS.includes(p)) return null;
      flags.add(p);
    }
  }
  for (const [k, v] of Object.entries(COMBO)) if (flags.has(k)) v.forEach((x) => flags.add(x));
  return SQL_MODE_FLAGS.filter((f) => flags.has(f)).join(',');
}
export function unsupportedModes(mode) {
  return mode.split(',').filter((m) => UNSUPPORTED_MODES.has(m));
}

// definicje: d – domyślna, k – typ (int|bool|str|enum|float|mode), s – zasięg (both|global|session), ro – tylko do odczytu
const V = {};
function def(names, o) { for (const n of names.split(' ')) V[n] = { s: 'both', ...o }; }

def('version', { d: '10.4.32-MariaDB', k: 'str', s: 'global', ro: true });
def('version_comment', { d: 'mariadb.org binary distribution', k: 'str', s: 'global', ro: true });
def('version_compile_os', { d: 'Win64', k: 'str', s: 'global', ro: true });
def('version_compile_machine', { d: 'AMD64', k: 'str', s: 'global', ro: true });
def('version_ssl_library', { d: 'WolfSSL 5.6.0', k: 'str', s: 'global', ro: true });
def('innodb_version', { d: '10.4.32', k: 'str', s: 'global', ro: true });
def('protocol_version', { d: 10, k: 'int', s: 'global', ro: true });
def('hostname', { d: 'DESKTOP-INF03', k: 'str', s: 'global', ro: true });
def('port', { d: 3306, k: 'int', s: 'global', ro: true });
def('socket', { d: 'C:/xampp/mysql/mysql.sock', k: 'str', s: 'global', ro: true });
def('basedir', { d: 'C:\\xampp\\mysql\\', k: 'str', s: 'global', ro: true });
def('datadir', { d: 'C:\\xampp\\mysql\\data\\', k: 'str', s: 'global', ro: true });
def('tmpdir', { d: 'C:/xampp/tmp', k: 'str', s: 'global', ro: true });
def('plugin_dir', { d: 'C:/xampp/mysql/lib/plugin/', k: 'str', s: 'global', ro: true });
def('log_error', { d: 'C:\\xampp\\mysql\\data\\mysql_error.log', k: 'str', s: 'global', ro: true });
def('general_log_file', { d: 'DESKTOP-INF03.log', k: 'str', s: 'global' });
def('slow_query_log_file', { d: 'DESKTOP-INF03-slow.log', k: 'str', s: 'global' });
def('pid_file', { d: 'C:\\xampp\\mysql\\data\\DESKTOP-INF03.pid', k: 'str', s: 'global', ro: true });
def('license', { d: 'GPL', k: 'str', s: 'global', ro: true });
def('have_ssl', { d: 'DISABLED', k: 'str', s: 'global', ro: true });
def('have_openssl', { d: 'NO', k: 'str', s: 'global', ro: true });
def('have_query_cache', { d: 'YES', k: 'str', s: 'global', ro: true });
def('have_symlink', { d: 'YES', k: 'str', s: 'global', ro: true });
def('lower_case_table_names', { d: 1, k: 'int', s: 'global', ro: true });
def('lower_case_file_system', { d: 1, k: 'bool', s: 'global', ro: true });
def('character_set_system', { d: 'utf8', k: 'str', s: 'global', ro: true });
def('character_set_filesystem', { d: 'binary', k: 'str' });
def('character_set_server', { d: 'utf8mb4', k: 'charset' });
def('collation_server', { d: 'utf8mb4_general_ci', k: 'collation' });
def('character_set_client', { d: 'utf8mb4', k: 'charset' });
def('character_set_connection', { d: 'utf8mb4', k: 'charset' });
def('character_set_results', { d: 'utf8mb4', k: 'charset', nullable: true });
def('collation_connection', { d: 'utf8mb4_general_ci', k: 'collation' });
def('character_set_database', { d: 'utf8mb4', k: 'charset', computed: true });
def('collation_database', { d: 'utf8mb4_general_ci', k: 'collation', computed: true });
def('sql_mode', { d: XAMPP_SQL_MODE, k: 'mode' });
def('autocommit', { d: 1, k: 'bool' });
def('foreign_key_checks', { d: 1, k: 'bool' });
def('unique_checks', { d: 1, k: 'bool' });
def('sql_safe_updates', { d: 0, k: 'bool' });
def('sql_auto_is_null', { d: 0, k: 'bool' });
def('sql_big_selects', { d: 1, k: 'bool' });
def('sql_notes', { d: 1, k: 'bool' });
def('sql_warnings', { d: 0, k: 'bool' });
def('sql_quote_show_create', { d: 1, k: 'bool' });
def('sql_log_bin', { d: 1, k: 'bool', s: 'session' });
def('sql_log_off', { d: 0, k: 'bool' });
def('sql_select_limit', { d: '18446744073709551615', k: 'int' });
def('max_join_size', { d: '18446744073709551615', k: 'int' });
def('big_tables', { d: 0, k: 'bool' });
def('time_zone', { d: 'SYSTEM', k: 'tz' });
def('system_time_zone', { d: 'CET', k: 'str', s: 'global', ro: true });
def('div_precision_increment', { d: 4, k: 'int', min: 0, max: 30 });
def('group_concat_max_len', { d: 1048576, k: 'int', min: 4, max: 4294967295 });
def('max_allowed_packet', { d: 1048576, k: 'int', min: 1024, max: 1073741824 });
def('net_buffer_length', { d: 8192, k: 'int', min: 1024, max: 1048576 });
def('max_connections', { d: 151, k: 'int', s: 'global', min: 10, max: 100000 });
def('max_user_connections', { d: 0, k: 'int' });
def('max_error_count', { d: 64, k: 'int', min: 0, max: 65535 });
def('wait_timeout', { d: 28800, k: 'int', min: 1, max: 31536000 });
def('interactive_timeout', { d: 28800, k: 'int', min: 1, max: 31536000 });
def('connect_timeout', { d: 10, k: 'int', s: 'global', min: 2, max: 31536000 });
def('lock_wait_timeout', { d: 86400, k: 'int', min: 1, max: 31536000 });
def('innodb_lock_wait_timeout', { d: 50, k: 'int', min: 0, max: 1073741824 });
def('default_storage_engine', { d: 'InnoDB', k: 'engine' });
def('storage_engine', { d: 'InnoDB', k: 'engine' });
def('default_tmp_storage_engine', { d: null, k: 'engine', nullable: true });
def('auto_increment_increment', { d: 1, k: 'int', min: 1, max: 1 });
def('auto_increment_offset', { d: 1, k: 'int', min: 1, max: 1 });
def('tx_isolation', { d: 'REPEATABLE-READ', k: 'enum', values: ['READ-UNCOMMITTED', 'READ-COMMITTED', 'REPEATABLE-READ', 'SERIALIZABLE'] });
def('tx_read_only', { d: 0, k: 'bool' });
def('completion_type', { d: 'NO_CHAIN', k: 'enum', values: ['NO_CHAIN', 'CHAIN', 'RELEASE'] });
def('explicit_defaults_for_timestamp', { d: 0, k: 'bool', ro: true });
def('innodb_buffer_pool_size', { d: 16777216, k: 'int', s: 'global', ro: true });
def('innodb_log_file_size', { d: 5242880, k: 'int', s: 'global', ro: true });
def('innodb_file_per_table', { d: 1, k: 'bool', s: 'global' });
def('innodb_strict_mode', { d: 1, k: 'bool' });
def('innodb_autoinc_lock_mode', { d: 1, k: 'int', s: 'global', ro: true });
def('innodb_default_row_format', { d: 'dynamic', k: 'enum', s: 'global', values: ['redundant', 'compact', 'dynamic'] });
def('key_buffer_size', { d: 16777216, k: 'int', s: 'global' });
def('sort_buffer_size', { d: 524288, k: 'int' });
def('read_buffer_size', { d: 262144, k: 'int' });
def('read_rnd_buffer_size', { d: 524288, k: 'int' });
def('myisam_sort_buffer_size', { d: 8388608, k: 'int' });
def('table_open_cache', { d: 2000, k: 'int', s: 'global' });
def('thread_cache_size', { d: 151, k: 'int', s: 'global' });
def('query_cache_type', { d: 'OFF', k: 'enum', values: ['OFF', 'ON', 'DEMAND'] });
def('query_cache_size', { d: 1048576, k: 'int', s: 'global' });
def('log_bin_trust_function_creators', { d: 1, k: 'bool', s: 'global' });
def('log_bin', { d: 0, k: 'bool', s: 'global', ro: true });
def('general_log', { d: 0, k: 'bool', s: 'global' });
def('slow_query_log', { d: 0, k: 'bool', s: 'global' });
def('long_query_time', { d: '10.000000', k: 'str' });
def('event_scheduler', { d: 'OFF', k: 'enum', s: 'global', values: ['OFF', 'ON', 'DISABLED'] });
def('skip_networking', { d: 0, k: 'bool', s: 'global', ro: true });
def('skip_name_resolve', { d: 0, k: 'bool', s: 'global', ro: true });
def('local_infile', { d: 1, k: 'bool', s: 'global' });
def('performance_schema', { d: 0, k: 'bool', s: 'global', ro: true });
def('old_passwords', { d: 0, k: 'bool' });
def('old_mode', { d: '', k: 'str' });
def('default_week_format', { d: 0, k: 'int', min: 0, max: 7 });
def('lc_time_names', { d: 'en_US', k: 'locale' });
def('lc_messages', { d: 'en_US', k: 'str' });
def('max_statement_time', { d: '0.000000', k: 'str' });
def('profiling', { d: 0, k: 'bool', s: 'session' });
def('timestamp', { d: null, k: 'timestamp', s: 'session' });
def('last_insert_id', { d: 0, k: 'int', s: 'session', computed: true });
def('identity', { d: 0, k: 'int', s: 'session', computed: true });
def('insert_id', { d: 0, k: 'int', s: 'session' });
def('warning_count', { d: 0, k: 'int', s: 'session', ro: true, computed: true });
def('error_count', { d: 0, k: 'int', s: 'session', ro: true, computed: true });
def('pseudo_thread_id', { d: 0, k: 'int', s: 'session', computed: true });
def('in_transaction', { d: 0, k: 'int', s: 'session', ro: true, computed: true });
def('server_id', { d: 1, k: 'int', s: 'global' });
def('thread_handling', { d: 'one-thread-per-connection', k: 'str', s: 'global', ro: true });
def('init_connect', { d: '', k: 'str', s: 'global' });
def('secure_file_priv', { d: null, k: 'str', s: 'global', ro: true });
def('bind_address', { d: null, k: 'str', s: 'global', ro: true });
def('ft_min_word_len', { d: 4, k: 'int', s: 'global', ro: true });
def('open_files_limit', { d: 3000, k: 'int', s: 'global', ro: true });
def('back_log', { d: 80, k: 'int', s: 'global', ro: true });
def('thread_stack', { d: 299008, k: 'int', s: 'global', ro: true });
def('tmp_table_size', { d: 16777216, k: 'int' });
def('max_heap_table_size', { d: 16777216, k: 'int' });
def('optimizer_switch', { d: 'index_merge=on,index_merge_union=on,index_merge_sort_union=on,index_merge_intersection=on,index_merge_sort_intersection=off,engine_condition_pushdown=off,index_condition_pushdown=on,derived_merge=on,derived_with_keys=on,firstmatch=on,loosescan=on,materialization=on,in_to_exists=on,semijoin=on,partial_match_rowid_merge=on,partial_match_table_scan=on,subquery_cache=on,mrr=off,mrr_cost_based=off,mrr_sort_keys=off,outer_join_with_cache=on,semijoin_with_cache=on,join_cache_incremental=on,join_cache_hashed=on,join_cache_bka=on,optimize_join_buffer_size=on,table_elimination=on,extended_keys=on,exists_to_in=on,orderby_uses_equalities=on,condition_pushdown_for_derived=on,split_materialized=on,condition_pushdown_for_subquery=on,rowid_filter=on,condition_pushdown_from_having=on', k: 'str' });

export const SYSVARS = V;

const CHARSETS_OK = new Set(['utf8mb4', 'utf8', 'utf8mb3', 'latin1', 'latin2', 'cp1250', 'ascii', 'binary', 'ucs2', 'utf16', 'utf32', 'cp852']);
const LOCALES = new Set(['en_US', 'pl_PL', 'en_GB', 'de_DE', 'fr_FR', 'es_ES', 'it_IT', 'cs_CZ', 'uk_UA', 'ru_RU']);

export function sysVarDef(name) { return V[String(name).toLowerCase()] || null; }

// zamiana wartości wyrażenia na wartość zmiennej (z walidacją jak w MariaDB)
export function coerceSysVar(name, d, value, { isKeyword = false, getCollationInfo } = {}) {
  const shown = (v) => (v === null ? 'NULL' : String(v));
  switch (d.k) {
    case 'bool': {
      if (value === null) throw err(1231, name, 'NULL');
      if (typeof value === 'number' || (value && value.constructor && value.constructor.name === 'Dec')) {
        const n = Number(String(value));
        if (!Number.isInteger(n)) throw err(1232, name);
        if (n === 0 || n === 1) return n;
        throw err(1231, name, String(n));
      }
      const s = String(value).toUpperCase();
      if (s === 'ON' || s === 'TRUE' || s === '1') return 1;
      if (s === 'OFF' || s === 'FALSE' || s === '0') return 0;
      throw err(1231, name, String(value));
    }
    case 'int': {
      if (value === null) throw err(1232, name);
      if (isKeyword || (typeof value === 'string' && !/^\s*-?\d+(\.\d*)?\s*$/.test(value))) throw err(1232, name);
      let n = Math.trunc(Number(String(value)));
      if (d.min !== undefined && n < d.min) { warn(1292, `Truncated incorrect ${name} value: '${String(value)}'`); n = d.min; }
      if (d.max !== undefined && n > d.max) { warn(1292, `Truncated incorrect ${name} value: '${String(value)}'`); n = d.max; }
      return n;
    }
    case 'enum': {
      if (value === null) throw err(1231, name, 'NULL');
      if (typeof value === 'number') { if (value >= 0 && value < d.values.length) return d.values[value]; throw err(1231, name, String(value)); }
      const s = String(value);
      const hit = d.values.find((x) => x.toUpperCase() === s.toUpperCase());
      if (!hit) throw err(1231, name, s);
      return hit;
    }
    case 'mode': {
      if (value === null) throw err(1231, name, 'NULL');
      const m = normalizeSqlMode(value);
      if (m === null) {
        const bad = String(value).split(',').map((x) => x.trim()).find((x) => x && !SQL_MODE_FLAGS.includes(x.toUpperCase()));
        throw err(1231, name, bad === undefined ? String(value) : bad);
      }
      return m;
    }
    case 'charset': {
      if (value === null) { if (d.nullable) return null; throw err(1231, name, 'NULL'); }
      const s = String(value).toLowerCase();
      const cs = s === 'utf8mb3' ? 'utf8' : s;
      if (!CHARSETS_OK.has(cs)) throw err(1115, String(value));
      return cs;
    }
    case 'collation': {
      if (value === null) throw err(1231, name, 'NULL');
      const s = String(value).toLowerCase();
      if (getCollationInfo && !getCollationInfo(s)) throw err(1273, String(value));
      return s;
    }
    case 'engine': {
      if (value === null) { if (d.nullable) return null; throw err(1231, name, 'NULL'); }
      const s = String(value).toLowerCase();
      const map = { innodb: 'InnoDB', myisam: 'MyISAM', memory: 'MEMORY', aria: 'Aria', csv: 'CSV' };
      if (!map[s]) throw err(1286, String(value));
      return map[s];
    }
    case 'tz': {
      if (value === null) throw err(1298, 'NULL');
      const s = String(value);
      if (/^system$/i.test(s)) return 'SYSTEM';
      const m = /^([+-])(\d{1,2}):(\d{2})$/.exec(s.trim());
      if (!m) throw err(1298, s);
      const h = +m[2], mi = +m[3];
      if (h > 14 || mi > 59 || (h === 14 && mi > 0) || (m[1] === '-' && (h > 12 || (h === 12 && mi > 59)))) throw err(1298, s);
      return `${m[1]}${String(h).padStart(2, '0')}:${String(mi).padStart(2, '0')}`;
    }
    case 'locale': {
      if (value === null) throw err(1231, name, 'NULL');
      const s = String(value);
      const hit = [...LOCALES].find((x) => x.toLowerCase() === s.toLowerCase());
      if (!hit) throw err(1105, `Unknown locale: '${s}'`);
      return hit;
    }
    case 'timestamp': {
      if (value === null) return null;
      const n = Number(String(value));
      if (!Number.isFinite(n)) throw err(1232, name);
      return n;
    }
    default:
      return value === null ? (d.nullable ? null : '') : String(value);
  }
  // nieosiągalne
  void shown;
}

// wartość pokazywana w SHOW VARIABLES (ON/OFF dla bool)
export function showSysVar(d, v) {
  if (v === null || v === undefined) return d.k === 'bool' ? 'OFF' : '';
  if (d.k === 'bool') return v ? 'ON' : 'OFF';
  return String(v);
}
