# Regular-expression dialects

ChartLane uses DuckDB as the result oracle in its dialect-parity tests. `adapt(tree, dialect)` leaves DuckDB expressions unchanged; for other dialects it rewrites extraction and replacement calls and raises `UnsupportedForDialect` when it cannot compile a call exactly.

“Exact” below describes the supported call rewriting. It does **not** mean that every pattern accepted by two engines has identical matching semantics.

## 1. Support by function and dialect

The relevant engines and native primitives are:

| Dialect | Regex engine | Relevant native primitives |
|---|---|---|
| DuckDB | RE2 | Native DuckDB match, extract, and replace functions |
| Postgres | POSIX Advanced Regular Expressions (ARE) | `~` operator family, `REGEXP_MATCH`, `REGEXP_SUBSTR`, `REGEXP_REPLACE` |
| Trino | Java regular expressions | `REGEXP_LIKE`, `REGEXP_EXTRACT`, `REGEXP_REPLACE` |
| MySQL 8 | ICU | `REGEXP_LIKE`, `REGEXP_SUBSTR`, `REGEXP_REPLACE` |
| Exasol | Perl-compatible engine | `REGEXP_INSTR`, `REGEXP_SUBSTR`, `REGEXP_REPLACE` |

### Function-by-dialect support

| Function or compiled form | DuckDB | Postgres | Trino | MySQL 8 | Exasol |
|---|---|---|---|---|---|
| `REGEXP_MATCH` | Native RE2 match; no adaptation | Native boolean match through the normal renderer | Native boolean match through the normal renderer | Native boolean match through the normal renderer | Native boolean match through the normal renderer |
| `REGEXP_EXTRACT(s, p)`, or explicit group `0` | Native | Rewritten to `REGEXP_SUBSTR(s, p)` | Two-argument `REGEXP_EXTRACT` is retained | Rewritten to `REGEXP_SUBSTR(s, p)` | Rewritten to `REGEXP_SUBSTR(s, p)` |
| `REGEXP_EXTRACT(s, p, n)`, `n > 0`; also the capture-group form used for `REGEXP_EXTRACT_NTH` | Native | Supported only for a literal `n`; implemented with `REGEXP_MATCH` and an array element | Three-argument `REGEXP_EXTRACT` is retained | `UnsupportedForDialect`: exact capture-group extraction is unavailable | `UnsupportedForDialect`: exact capture-group extraction is unavailable |
| `REGEXP_REPLACE` with at most three arguments | Native | No additional rewrite in this module | No additional rewrite in this module | No additional rewrite in this module | No additional rewrite in this module |
| `REGEXP_REPLACE(..., flags)` | Left to DuckDB | Flags are forwarded to native `REGEXP_REPLACE` | Only a literal lowercase `'g'` is accepted; it is removed because replacement is already global | Same as Trino | Same as Trino |

There is no separate `REGEXP_EXTRACT_NTH` branch in `parity_regex.py`; diagnose it from the compiled `REGEXP_EXTRACT` representation. `REGEXP_MATCH` likewise has no special branch or flag normalization in this module.

### Extraction rules and failures

- On every non-DuckDB dialect, extraction must have exactly two or three arguments. Any other arity raises `UnsupportedForDialect` with the options-not-supported message.
- On Postgres, MySQL, and Exasol, an explicit group index must be a literal integer. Parentheses and casts around an otherwise literal integer are unwrapped; a column, parameter, or other computed index is rejected.
- An omitted group and literal group `0` both mean the whole match.
- A negative literal group index is rejected on Postgres, MySQL, and Exasol.
- For a positive Postgres group `n`, the adapter uses the one-based `REGEXP_MATCH` result-array element corresponding to that group. Its AST accounts for sqlglot's zero-based bracket representation. Subscripting the `NULL` no-match result also produces `NULL`.
- MySQL's `REGEXP_SUBSTR` has no capture-group argument. Older Exasol versions likewise have no group argument for `REGEXP_SUBSTR`; the adapter deliberately does not depend on a newer Exasol extension.
- Trino returns before the literal/negative-index checks: two- and three-argument calls, including their group argument, are forwarded. Native validation and behavior still apply; verify unusual group expressions on the target database.

### Replacement flags

- Postgres receives the native flags argument. This module does not validate its contents; Postgres determines whether the flags and arity are valid.
- On Trino, MySQL, and Exasol, the four-argument form is accepted only when the fourth argument is the string literal `'g'`. The adapter emits the three-argument function because those targets replace every match by default.
- `'i'`, `'gi'`, uppercase `'G'`, computed flag expressions, and argument lists with additional modifiers are not silently rewritten on those three dialects.
- A three-argument call receiving no rewrite is not a promise that first-match/global replacement or empty-match behavior is identical across engines.

The adapter's explicit failure reasons are:

