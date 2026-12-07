# Function coverage matrix (Tableau public function reference → ChartLane)

Written from Tableau's public documentation (original wording; no text copied from it). Status:
- **exists** — already in ChartLane v0 and every parity case for it passes
- **fixed** — in v0 but its semantics were wrong or incomplete; fixed by M5 (cases in `backend/tests/parity/`)
- **new** — added by M5
- **not needed** — out of scope for now (maps, Analytics Extensions, embedding); the compiler reports "Unknown function" or "not supported"

`backend/tests/parity/test_coverage_matrix.py` checks this file: every function marked exists/fixed/new must be
registered in `chartlane.compiler.registry` (or be an operator/LOD handled by the parser) and have at least one parity case.
Semantics notes use the case ids from `backend/tests/parity/cases_*.py`; a case flagged `confirm` is a reading of
Tableau's docs and is settled by the real Tableau results (see `tools/reference_workbook/README.md`).

## Number
| Function | Status | Notes |
|---|---|---|
| ABS, SIGN, SQUARE, SQRT, POWER, EXP, LN, LOG | exists | `SQRT(-1)`, `LN(0)`, `LOG(<=0)`, `POWER(0,-1)`, `POWER(-8,1/3)` give NULL; `LOG(x)` is base 10 |
| CEILING, FLOOR | exists | return integer |
| ROUND | exists | half away from zero; negative `decimals` rounds left of the point |
| ACOS, ASIN, ATAN, ATAN2, COS, COT, SIN, TAN, DEGREES, RADIANS, PI | exists | `ATAN2(y, x)`; out-of-range ACOS/ASIN give NULL; `COT(0)` NULL |
| DIV | exists | integer part of the division, truncating toward zero; `DIV(x,0)` NULL |
| MAX(a, b), MIN(a, b) (scalar, 2 args) | fixed | NULL if either argument is NULL; numbers, strings and dates |
| HEXBIN, HEXBINX, HEXBINY | not needed | maps are not used |
| ZN | exists | see Logical |
| Operators `+ - * / % ^` | fixed | `/` is real division, x/0 and x%0 are NULL, `%` keeps the dividend's sign, `^` is real; any NULL operand gives NULL; date + number adds days; date − date gives days |

## String
| Function | Status | Notes |
|---|---|---|
| ASCII, CHAR | exists | `ASCII('')` NULL (to confirm) |
| CONTAINS, FIND, FINDNTH, REPLACE | exists | case-sensitive, 1-based, FIND returns 0 when absent |
| STARTSWITH, ENDSWITH | fixed | leading (STARTSWITH) / trailing (ENDSWITH) spaces are ignored, as Tableau documents |
| LEFT, RIGHT, MID, LEN, SPACE | exists | NULL in, NULL out; `LEN('')` is 0 |
| LOWER, UPPER, LTRIM, RTRIM, TRIM | exists | |
| PROPER | exists | spaces and non-alphanumeric characters (punctuation) separate words; digits do not (`PROPER('123abc')` = `123abc`, to confirm) |
| SPLIT | exists | negative token numbers count from the right |
| MAX(a, b), MIN(a, b) (strings) | fixed | binary comparison |
| Operator `+` on strings | fixed | NULL if either side is NULL (v0 raised an error for `'a' + NULL`) |
| String comparison `= <> < >` | exists | binary (case-sensitive) |
| REVERSE | extension | not in Tableau's reference; kept, harmless |

## Date
| Function | Status | Notes |
|---|---|---|
| YEAR, MONTH, DAY | exists | |
| DATEPART | fixed | parts year, quarter, month, dayofyear, day, weekday, week, hour, minute, second, iso-year, iso-quarter, iso-week, iso-weekday, plus the abbreviations yy/yyyy, qq/q, mm/m, dy/y, dd/d, dw/w, wk/ww, hh, mi/n, ss/s; optional `start_of_week`; week 1 contains 1 January |
| DATENAME | fixed | English month and weekday names; hour/minute/second were wrong in v0 |
| DATETRUNC | fixed | date in → date out, datetime in → datetime out; `week` honours `start_of_week` |
| DATEADD | fixed | month-end clamp; date stays date for day and above; hour/minute/second on a date or datetime keep the time part |
| DATEDIFF | fixed | counts boundaries crossed; `week` honours `start_of_week`; hour/minute/second were wrong in v0 |
| DATEPARSE | new | ICU pattern letters: yyyy yy MM MMM MMMM dd d HH hh mm ss a EEE EEEE; unparsable input gives NULL; always returns a datetime (a date-only pattern gives midnight) |
| DATE, DATETIME | fixed | unparsable strings give NULL instead of raising; US `MM/dd/yyyy` accepted |
| ISDATE | fixed | per-row (v0 raised on non-date text); NULL gives NULL |
| MAKEDATE, MAKETIME, MAKEDATETIME | fixed | invalid parts give NULL; MAKETIME works with DATEPART/MAKEDATETIME |
| NOW, TODAY | exists | |
| Date literals `#2004-04-15#`, `#2004-04-15 14:52:40#` | fixed | the time part was dropped in v0 |
| QUARTER, WEEK, HOUR, MINUTE, SECOND, ISOQUARTER, ISOWEEK, ISOWEEKDAY, ISOYEAR | extension | not in Tableau's reference; kept |

## Type conversion
| Function | Status | Notes |
|---|---|---|
| STR | fixed | whole reals print without `.0`; datetimes keep the time; booleans `true`/`false` (to confirm) |
| INT | fixed | truncates toward zero; unparsable strings give NULL |
| FLOAT | fixed | unparsable strings give NULL |
| DATE, DATETIME | fixed | see Date |

## Logical
| Function | Status | Notes |
|---|---|---|
| IF / ELSEIF / ELSE / END, CASE / WHEN / THEN | fixed | NULL test takes the ELSE branch; mixed branch types are an error |
| IIF | fixed | 4th argument for a NULL test; NULL otherwise |
| IFNULL, ZN, ISNULL | fixed | type checks on IFNULL; ZN on reals stays real |
| AND, OR, NOT | exists | three-valued logic |
| IN, NOT IN | exists | |
| ISDATE | fixed | see Date |

## Aggregate
| Function | Status | Notes |
|---|---|---|
| SUM, AVG, MIN, MAX, COUNT, COUNTD | exists | MIN/MAX of dates and datetimes; SUM of nothing is NULL, COUNT of nothing is 0 |
| ATTR | fixed | `*` when the values differ (v0 returned NULL) |
| MEDIAN, PERCENTILE | exists | linear interpolation (to confirm) |
| STDEV, STDEVP, VAR, VARP | exists | sample vs population; STDEV of one row is NULL |
| CORR, COVAR, COVARP | exists | |
| COLLECT | not needed | spatial |
| Aggregate-inside-LOD, `SUM({FIXED ...})` | fixed | aggregating an LOD result is allowed |
| Mixing aggregate and row-level in one expression | exists | error as in Tableau |

## User
| Function | Status | Notes |
|---|---|---|
| USERNAME, FULLNAME, USERDOMAIN, ISMEMBEROF | fixed | were stubs returning constants; now read `ViewerContext` (`Ctx.viewer`) |
| ISUSERNAME, ISFULLNAME | new | compare with the viewer |
| USER_ATTRIBUTE, USER_ATTRIBUTE_CONTAINS | not needed | embedding |

## Table calculation
| Function | Status | Notes |
|---|---|---|
| INDEX, FIRST, LAST, SIZE | fixed | partition and addressing via `computeUsing` |
| LOOKUP | fixed | offsets, `FIRST()+n`, `LAST()`; out of range gives NULL |
| PREVIOUS_VALUE | fixed | true recurrence (`PREVIOUS_VALUE(0) + SUM(x)`, several references, per partition): evaluated by a recursive query (tc_recursive.py) |
| CHARTLANE_MEMBER_RANK | extension | internal (not a Tableau function): the position of a group by an aggregate, used by Top/Bottom N sets (`{FIXED [dim] : CHARTLANE_MEMBER_RANK(SUM([x]), 'desc', [dim])} <= N`) |
| RUNNING_SUM, RUNNING_AVG, RUNNING_MIN, RUNNING_MAX, RUNNING_COUNT | fixed | NULL values skipped |
| WINDOW_SUM, WINDOW_AVG, WINDOW_MIN, WINDOW_MAX, WINDOW_COUNT, WINDOW_MEDIAN, WINDOW_STDEV, WINDOW_STDEVP, WINDOW_VAR, WINDOW_VARP, WINDOW_PERCENTILE, WINDOW_CORR, WINDOW_COVAR, WINDOW_COVARP | fixed | offset bounds incl. `FIRST()`/`LAST()` |
| RANK, RANK_DENSE, RANK_MODIFIED, RANK_UNIQUE, RANK_PERCENTILE | fixed | ties and NULLs |
| TOTAL | fixed | SUM/COUNT/MIN/MAX re-aggregate correctly; `TOTAL(AVG(x))` is the row-weighted average (hidden SUM and COUNT); COUNTD/MEDIAN/STDEV inside TOTAL still sum the displayed values |
| SCRIPT_BOOL, SCRIPT_INT, SCRIPT_REAL, SCRIPT_STR, MODEL_PERCENTILE, MODEL_QUANTILE, MODEL_EXTENSION_* | not needed | Analytics Extensions |

## Pass-through
| Function | Status | Notes |
|---|---|---|
| RAWSQL_BOOL, RAWSQL_DATE, RAWSQL_DATETIME, RAWSQL_INT, RAWSQL_REAL, RAWSQL_STR | new | `%1…%n` are replaced by the arguments' SQL; the first argument must be a string literal |
| RAWSQLAGG_BOOL, RAWSQLAGG_DATE, RAWSQLAGG_DATETIME, RAWSQLAGG_INT, RAWSQLAGG_REAL, RAWSQLAGG_STR | new | aggregate form |
| RAWSQL_SPATIAL | not needed | maps |

## Regular expressions
| Function | Status | Notes |
|---|---|---|
| REGEXP_MATCH, REGEXP_EXTRACT, REGEXP_EXTRACT_NTH, REGEXP_REPLACE | exists | RE2/PCRE common subset; REGEXP_MATCH finds a match anywhere; no match gives NULL |

## LOD expressions and formula syntax
| Item | Status | Notes |
|---|---|---|
| `{FIXED dims : agg}`, table-scoped `{FIXED : agg}` and `{agg}` | fixed | context filters apply, dimension filters do not; NULL is a group; dimension expressions allowed |
| `{INCLUDE dims : agg}`, `{EXCLUDE dims : agg}` | fixed | evaluated after dimension filters, at the view's level of detail ± dims |
| Nested LODs | fixed | |
| Comments `//`, `/* */`, case-insensitive keywords, `==`, `!=`, `<>`, quoting, parameters `[Parameters].[P]` | fixed | see `cases_syntax.py` |
| Calc referencing calc, cycle detection | exists | |

## Spatial and Analytics Extensions
AREA, BUFFER, DIFFERENCE, DISTANCE, INTERSECTION, INTERSECTS, LENGTH(spatial), MAKELINE, MAKEPOINT, OVERLAPS, SHAPETYPE, SYMDIFFERENCE, UNION, VALIDATE, COLLECT — not needed (D2: maps not used). SCRIPT_* and MODEL_* — not needed.
