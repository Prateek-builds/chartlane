# Cases to confirm first (reference workbook run)

`confirm=True` cases are a reading of Tableau's documentation, not Tableau's own answer. When the reference workbook results come back, check these groups in this order (most commonly used functions first).

96 cases in total.

## date (29): date functions: check these first

- `date.op.add_days`: `#2004-04-15# + 1` -> datetime.date(2004, 4, 16)
- `date.op.sub_days`: `#2004-04-15# - 15` -> datetime.date(2004, 3, 31)
- `date.op.date_minus_date`: `#2004-04-16# - #2004-04-15#` -> 1
- `date.datepart.weekday_monday_start`: `DATEPART('weekday', #2004-04-15#, 'monday')` -> 4
- `date.datepart.week_late_december`: `DATEPART('week', #2024-12-30#)` -> 53
- `date.datepart.upper_case_part`: `DATEPART('YEAR', #2004-04-15#)` -> 2004
- `date.datename.hour`: `DATENAME('hour', #2004-04-15 14:52:40#)` -> '14'
- `date.datename.minute`: `DATENAME('minute', #2004-04-15 14:52:40#)` -> '52'
- `date.datename.second`: `DATENAME('second', #2004-04-15 14:52:40#)` -> '40'
- `date.datetrunc.month_datetime`: `DATETRUNC('month', #2004-04-15 14:52:40#)` -> datetime.datetime(2004, 4, 1, 0, 0)
- `date.dateadd.dayofyear`: `DATEADD('dayofyear', 1, #2004-04-15#)` -> datetime.date(2004, 4, 16)
- `date.dateadd.weekday`: `DATEADD('weekday', 1, #2004-04-15#)` -> datetime.date(2004, 4, 16)
- `date.dateadd.hour_on_date_gives_datetime`: `DATEADD('hour', 1, #2004-04-15#)` -> datetime.datetime(2004, 4, 15, 1, 0)
- `date.date.from_us_string`: `DATE('04/15/2004')` -> datetime.date(2004, 4, 15)
- `date.isdate.us_format`: `ISDATE('04/15/2004')` -> True
- `date.isdate.null`: `ISDATE(NULL)` -> None
- `date.isdate.field`: `ISDATE([S])` -> 'per-row values'
- `date.dateparse.iso`: `DATEPARSE('yyyy-MM-dd', '2004-04-15')` -> datetime.date(2004, 4, 15)
- `date.dateparse.dots`: `DATEPARSE('dd.MM.yyyy', '15.04.2004')` -> datetime.date(2004, 4, 15)
- `date.dateparse.slashes_us`: `DATEPARSE('MM/dd/yyyy', '04/15/2004')` -> datetime.date(2004, 4, 15)
- `date.dateparse.two_digit_year`: `DATEPARSE('MM/dd/yy', '04/15/04')` -> datetime.date(2004, 4, 15)
- `date.dateparse.compact`: `DATEPARSE('yyyyMMdd', '20040415')` -> datetime.date(2004, 4, 15)
- `date.dateparse.month_name`: `DATEPARSE('MMMM d, yyyy', 'April 15, 2004')` -> datetime.date(2004, 4, 15)
- `date.dateparse.month_abbrev`: `DATEPARSE('d MMM yyyy', '5 Apr 2004')` -> datetime.date(2004, 4, 5)
- `date.dateparse.weekday_name`: `DATEPARSE('EEEE, MMMM d, yyyy', 'Thursday, April 15, 2004')` -> datetime.date(2004, 4, 15)
- `date.dateparse.datetime_12h`: `DATEPARSE('yyyy-MM-dd hh:mm a', '2004-04-15 02:52 PM')` -> datetime.datetime(2004, 4, 15, 14, 52)
- `date.dateparse.datetime_no_seconds`: `DATEPARSE('dd/MM/yyyy HH:mm', '15/04/2004 14:52')` -> datetime.datetime(2004, 4, 15, 14, 52)
- `date.dateparse.field`: `DATEPARSE('yyyy-MM-dd', [S])` -> 'per-row values'
- `date.makedatetime.uses_date_part_of_datetime`: `MAKEDATETIME(#2004-04-15 01:02:03#, MAKETIME(14, 52, 40))` -> datetime.datetime(2004, 4, 15, 14, 52, 40)

## str (21): string functions and the operators on strings

- `str.cmp.upper_before_lower`: `'Z' < 'a'` -> True
- `str.cmp.eq_case_sensitive`: `'a' = 'A'` -> False
- `str.ascii.accent`: `ASCII('é')` -> 233
- `str.ascii.empty`: `ASCII('')` -> None
- `str.char.accent`: `CHAR(233)` -> 'é'
- `str.contains.case_sensitive`: `CONTAINS('Calculation', 'ALC')` -> False
- `str.contains.empty_needle`: `CONTAINS('abc', '')` -> True
- `str.startswith.ignores_leading_space`: `STARTSWITH('  abc', 'ab')` -> True
- `str.endswith.case_sensitive`: `ENDSWITH('Calculation', 'ION')` -> False
- `str.endswith.ignores_trailing_space`: `ENDSWITH('abc  ', 'bc')` -> True
- `str.find.case_sensitive`: `FIND('Calculation', 'A')` -> 0
- `str.proper.apostrophe`: `PROPER("o'brien")` -> "O'Brien"
- `str.proper.hyphen`: `PROPER('hello-world')` -> 'Hello-World'
- `str.proper.digit_is_not_separator`: `PROPER('123abc')` -> '123abc'
- `str.proper.digit_inside_word`: `PROPER('a1b c')` -> 'A1b C'
- `str.replace.case_sensitive`: `REPLACE('ABC', 'b', 'x')` -> 'ABC'
- `str.split.beyond`: `SPLIT('a-b-c-d', '-', 5)` -> ''
- `str.split.negative`: `SPLIT('a-long-and-winding-road', '-', -2)` -> 'winding'
- `str.split.negative_last`: `SPLIT('a-b-c-d', '-', -1)` -> 'd'
- `str.split.empty_token`: `SPLIT('a--b', '-', 2)` -> ''
- `str.split.field`: `SPLIT([S], '-', 2)` -> 'per-row values'

## regex (4): REGEXP_*

- `regex.match.inline_flag`: `REGEXP_MATCH('Hello', '(?i)h')` -> True
- `regex.extract.no_match`: `REGEXP_EXTRACT('abc', '[0-9]+')` -> None
- `regex.extract_nth.no_match`: `REGEXP_EXTRACT_NTH('abc', '([0-9]+)', 1)` -> None
- `regex.replace.backref`: `REGEXP_REPLACE('John Smith', '(\w+) (\w+)', '\2, \1')` -> 'Smith, John'

## num (10): number functions and operators

- `num.op.mod_real`: `5.5 % 2` -> 1.5
- `num.op.pow_neg_base_frac`: `(-8) ^ (1/3)` -> None
- `num.power.neg_base_frac`: `POWER(-8, 1/3)` -> None
- `num.power.zero_neg_exp`: `POWER(0, -1)` -> None
- `num.log.base_one`: `LOG(10, 1)` -> None
- `num.cot.zero`: `COT(0)` -> None
- `num.div.negative`: `DIV(-11, 2)` -> -5
- `num.div.field`: `DIV([N], 3)` -> 'per-row values'
- `num.max2.null`: `MAX(3, NULL)` -> None
- `num.min2.null`: `MIN(NULL, 5)` -> None

## type (7): STR/INT/FLOAT

- `type.str.whole_real`: `STR(3.0)` -> '3'
- `type.str.bool`: `STR(TRUE)` -> 'true'
- `type.str.date`: `STR(#2004-04-15#)` -> '2004-04-15'
- `type.str.datetime`: `STR(#2004-04-15 14:52:40#)` -> '2004-04-15 14:52:40'
- `type.int.from_decimal_string`: `INT('3.7')` -> 3
- `type.int.from_bad_string`: `INT('abc')` -> None
- `type.float.from_bad_string`: `FLOAT('abc')` -> None

## logic (1): IF/IIF/IFNULL/ZN

- `logic.case.expression_subject`: `CASE [N] % 2 WHEN 0 THEN 'even' ELSE 'odd' END` -> 'per-row values'

## agg (9): aggregates (ATTR, MEDIAN, PERCENTILE)

- `agg.attr.number_mixed_is_null`: `ATTR([N])` -> {'A': None, 'B': None, 'C': None}
- `agg.attr.number_single`: `ATTR([N])` -> {'x': None, 'y': None, None: 100}
- `agg.attr.ignores_null`: `ATTR([Cat])` -> {'A': '*', 'B': '*', 'C': '*'}
- `agg.median.even_count`: `MEDIAN([N])` -> 8.5
- `agg.median.by_group`: `MEDIAN([N])` -> {'A': 25.0, 'B': 2.5, 'C': 7.0}
- `agg.percentile.median`: `PERCENTILE([N], 0.5)` -> 8.5
- `agg.percentile.quartile`: `PERCENTILE([N], 0.25)` -> 6.5
- `agg.percentile.p90`: `PERCENTILE([N], 0.9)` -> 39.0
- `agg.covar.sample`: `COVAR([N], [X])` -> -25.854166666666664

## tc (8): table calcs: rank ties, TOTAL, addressing

- `tc.previous_value.first_row_is_expression`: `PREVIOUS_VALUE(SUM([N]))` -> 'per-row values'
- `tc.running_sum.nulls_skipped`: `RUNNING_SUM(SUM([X]))` -> 'per-row values'
- `tc.running_count.basic`: `RUNNING_COUNT(SUM([X]))` -> 'per-row values'
- `tc.window_median.centered`: `WINDOW_MEDIAN(SUM([N]), -2, 2)` -> 'per-row values'
- `tc.window_percentile.whole`: `WINDOW_PERCENTILE(SUM([N]), 0.5)` -> 'per-row values'
- `tc.rank.nulls_are_null`: `RANK(SUM([X]))` -> 'per-row values'
- `tc.rank_percentile.default_asc`: `RANK_PERCENTILE(SUM([N]))` -> 'per-row values'
- `tc.rank_percentile.desc`: `RANK_PERCENTILE(SUM([N]), 'desc')` -> 'per-row values'

## lod (1): LOD

- `lod.fixed.shorthand_table_scope`: `MIN({SUM([N])})` -> 'per-row values'

## syntax (6): formula syntax

- `syntax.literal.trailing_dot`: `5. + 1` -> 6.0
- `syntax.literal.exponent`: `1e3` -> 1000.0
- `syntax.string.backslash_quote`: `'it\'s'` -> "it's"
- `syntax.string.doubled_quote`: `'it''s'` -> "it's"
- `syntax.string.backslash_kept_for_regex`: `LEN('a\d')` -> 3
- `syntax.field.qualified_by_source`: `[ref_facts].[N] + 1` -> 'per-row values'

