# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Date functions (Tableau 'Date Functions' reference). Python's datetime acts as the independent oracle.
Week rules: the week starts on Sunday unless start_of_week is given; week 1 is the week that contains January 1
(DATEPART 'week'); DATEDIFF counts boundaries crossed, not elapsed time; weekday 1 = Sunday; iso-* parts follow ISO 8601."""
import datetime as dt
import calendar

from .case import E, R

D, T, TD = dt.date, dt.datetime, dt.timedelta
DATES = [D(2004, 4, 15), D(2004, 1, 1), D(2004, 12, 31), D(2005, 1, 1), D(2024, 2, 29), D(2023, 3, 15), D(2021, 1, 3),
         D(2020, 12, 31), None, D(2024, 12, 30), D(2000, 2, 29), D(1999, 12, 31)]
TSS = [T(2004, 4, 15, 14, 52, 40), T(2004, 1, 1, 0, 0, 0), T(2004, 12, 31, 23, 59, 59), T(2005, 1, 1, 0, 0, 1),
       T(2024, 2, 29, 12, 30, 45), T(2023, 3, 15, 9, 5, 7), None, T(2020, 12, 31, 23, 0, 0), T(2024, 12, 30, 6, 30, 0),
       None, T(2000, 2, 29, 18, 45, 30), T(1999, 12, 31, 12, 0, 0)]
START = {"sunday": 6, "monday": 0, "tuesday": 1, "wednesday": 2, "thursday": 3, "friday": 4, "saturday": 5}


def week_start(d, start="sunday"):
    return d - TD(days=(d.weekday() - START[start]) % 7)


def week_no(d, start="sunday"):
    """Tableau week number: week 1 is the week containing 1 January."""
    first = week_start(D(d.year, 1, 1), start)
    return (week_start(d, start) - first).days // 7 + 1


def weekday_no(d, start="sunday"):
    return (d.weekday() - START[start]) % 7 + 1


def per(values, fn):
    return [None if v is None else fn(v) for v in values]


def add_months(d, n):
    m = d.month - 1 + n
    y, m = d.year + m // 12, m % 12 + 1
    return d.replace(year=y, month=m, day=min(d.day, calendar.monthrange(y, m)[1]))


def lit_date(d):
    return "#%s#" % d.isoformat()


def lit_ts(t):
    return "#%s#" % t.strftime("%Y-%m-%d %H:%M:%S")


A = D(2004, 4, 15)                 # a Thursday
AT = T(2004, 4, 15, 14, 52, 40)

CASES = [
    # --- literals and arithmetic
    R("date.literal.date", "#2004-04-15#", A, "date"),
    R("date.literal.datetime", "#2004-04-15 14:52:40#", AT, "datetime"),
    R("date.op.add_days", "#2004-04-15# + 1", D(2004, 4, 16), "date", confirm=True),
    R("date.op.sub_days", "#2004-04-15# - 15", D(2004, 3, 31), "date", confirm=True),
    R("date.op.date_minus_date", "#2004-04-16# - #2004-04-15#", 1, confirm=True),
    R("date.op.lt", "#2004-04-15# < #2005-01-01#", True, "boolean"),
    R("date.op.eq", "#2004-04-15# = #2004-04-15#", True),
    R("date.op.field_ge", "[D] >= #2004-04-15#", per(DATES, lambda d: d >= A)),
    R("date.op.null_cmp", "[D] = #2004-04-15#", per(DATES, lambda d: d == A)),
    R("date.max2", "MAX(#2004-01-01#, #2005-01-01#)", D(2005, 1, 1), "date"),
    R("date.min2", "MIN(#2004-01-01#, #2005-01-01#)", D(2004, 1, 1), "date"),
    E("date.err.add_string", "#2004-04-15# + 'a'"),

    # --- YEAR MONTH DAY
    R("date.year.basic", "YEAR(#2004-04-15#)", 2004, "integer"),
    R("date.month.basic", "MONTH(#2004-04-15#)", 4, "integer"),
    R("date.day.basic", "DAY(#2004-04-15#)", 15, "integer"),
    R("date.year.null", "YEAR(NULL)", None),
    R("date.year.field", "YEAR([D])", per(DATES, lambda d: d.year)),
    R("date.month.field", "MONTH([D])", per(DATES, lambda d: d.month)),
    R("date.day.field", "DAY([D])", per(DATES, lambda d: d.day)),
    R("date.year.datetime", "YEAR([TS])", per(TSS, lambda t: t.year)),

    # --- DATEPART
    R("date.datepart.year", "DATEPART('year', #2004-04-15#)", 2004, "integer"),
    R("date.datepart.quarter", "DATEPART('quarter', #2004-04-15#)", 2),
    R("date.datepart.month", "DATEPART('month', #2004-04-15#)", 4),
    R("date.datepart.dayofyear", "DATEPART('dayofyear', #2004-04-15#)", 106),
    R("date.datepart.dayofyear_leap_end", "DATEPART('dayofyear', #2004-12-31#)", 366),
    R("date.datepart.day", "DATEPART('day', #2004-04-15#)", 15),
    R("date.datepart.weekday_thursday", "DATEPART('weekday', #2004-04-15#)", 5),
    R("date.datepart.weekday_sunday_is_1", "DATEPART('weekday', #2021-01-03#)", 1),
    R("date.datepart.weekday_monday_start", "DATEPART('weekday', #2004-04-15#, 'monday')", 4, confirm=True),
    R("date.datepart.week", "DATEPART('week', #2004-04-15#)", week_no(A)),
    R("date.datepart.week_jan1", "DATEPART('week', #2004-01-01#)", 1),
    R("date.datepart.week_sunday_jan3", "DATEPART('week', #2021-01-03#)", week_no(D(2021, 1, 3))),
    R("date.datepart.week_monday_start", "DATEPART('week', #2004-04-15#, 'monday')", week_no(A, "monday")),
    R("date.datepart.week_late_december", "DATEPART('week', #2024-12-30#)", week_no(D(2024, 12, 30)), confirm=True),
    R("date.datepart.hour", "DATEPART('hour', #2004-04-15 14:52:40#)", 14),
    R("date.datepart.minute", "DATEPART('minute', #2004-04-15 14:52:40#)", 52),
    R("date.datepart.second", "DATEPART('second', #2004-04-15 14:52:40#)", 40),
    R("date.datepart.iso_year_boundary", "DATEPART('iso-year', #2021-01-03#)", 2020),
    R("date.datepart.iso_week_53", "DATEPART('iso-week', #2021-01-03#)", 53),
    R("date.datepart.iso_week_1_next_year", "DATEPART('iso-week', #2024-12-30#)", 1),
    R("date.datepart.iso_year_next", "DATEPART('iso-year', #2024-12-30#)", 2025),
    R("date.datepart.iso_quarter", "DATEPART('iso-quarter', #2024-12-30#)", 1),
    R("date.datepart.iso_weekday_sunday", "DATEPART('iso-weekday', #2021-01-03#)", 7),
    R("date.datepart.iso_weekday_monday", "DATEPART('iso-weekday', #2024-12-30#)", 1),
    R("date.datepart.upper_case_part", "DATEPART('YEAR', #2004-04-15#)", 2004, confirm=True),
    R("date.datepart.abbrev_yyyy", "DATEPART('yyyy', #2004-04-15#)", 2004),
    R("date.datepart.abbrev_qq", "DATEPART('qq', #2004-04-15#)", 2),
    R("date.datepart.abbrev_mm", "DATEPART('mm', #2004-04-15#)", 4),
    R("date.datepart.abbrev_dd", "DATEPART('dd', #2004-04-15#)", 15),
    R("date.datepart.abbrev_dy", "DATEPART('dy', #2004-04-15#)", 106),
    R("date.datepart.abbrev_dw", "DATEPART('dw', #2004-04-15#)", 5),
    R("date.datepart.abbrev_wk", "DATEPART('wk', #2004-04-15#)", week_no(A)),
    R("date.datepart.abbrev_hh", "DATEPART('hh', #2004-04-15 14:52:40#)", 14),
    R("date.datepart.abbrev_mi", "DATEPART('mi', #2004-04-15 14:52:40#)", 52),
    R("date.datepart.abbrev_ss", "DATEPART('ss', #2004-04-15 14:52:40#)", 40),
    R("date.datepart.null", "DATEPART('year', NULL)", None),
    R("date.datepart.weekday_field", "DATEPART('weekday', [D])", per(DATES, weekday_no)),
    R("date.datepart.week_field", "DATEPART('week', [D])", per(DATES, week_no)),
    R("date.datepart.iso_week_field", "DATEPART('iso-week', [D])", per(DATES, lambda d: d.isocalendar()[1])),
    R("date.datepart.iso_year_field", "DATEPART('iso-year', [D])", per(DATES, lambda d: d.isocalendar()[0])),
    R("date.datepart.dayofyear_field", "DATEPART('dayofyear', [D])", per(DATES, lambda d: d.timetuple().tm_yday)),
    R("date.datepart.quarter_field", "DATEPART('quarter', [D])", per(DATES, lambda d: (d.month - 1) // 3 + 1)),
    R("date.datepart.hour_field", "DATEPART('hour', [TS])", per(TSS, lambda t: t.hour)),
    E("date.err.datepart_bad_part", "DATEPART('fortnight', #2004-04-15#)"),

    # --- DATENAME (a string)
    R("date.datename.month", "DATENAME('month', #2004-04-15#)", "April", "string"),
    R("date.datename.weekday", "DATENAME('weekday', #2004-04-15#)", "Thursday"),
    R("date.datename.year", "DATENAME('year', #2004-04-15#)", "2004"),
    R("date.datename.quarter", "DATENAME('quarter', #2004-04-15#)", "2"),
    R("date.datename.day", "DATENAME('day', #2004-04-15#)", "15"),
    R("date.datename.dayofyear", "DATENAME('dayofyear', #2004-04-15#)", "106"),
    R("date.datename.week", "DATENAME('week', #2004-04-15#)", str(week_no(A))),
    R("date.datename.hour", "DATENAME('hour', #2004-04-15 14:52:40#)", "14", confirm=True),
    R("date.datename.minute", "DATENAME('minute', #2004-04-15 14:52:40#)", "52", confirm=True),
    R("date.datename.second", "DATENAME('second', #2004-04-15 14:52:40#)", "40", confirm=True),
    R("date.datename.month_field", "DATENAME('month', [D])", per(DATES, lambda d: calendar.month_name[d.month])),
    R("date.datename.weekday_field", "DATENAME('weekday', [D])", per(DATES, lambda d: calendar.day_name[d.weekday()])),
    R("date.datename.null", "DATENAME('month', NULL)", None),

    # --- DATETRUNC
    R("date.datetrunc.year", "DATETRUNC('year', #2004-04-15#)", D(2004, 1, 1), "date"),
    R("date.datetrunc.quarter", "DATETRUNC('quarter', #2004-08-15#)", D(2004, 7, 1)),
    R("date.datetrunc.month", "DATETRUNC('month', #2004-04-15#)", D(2004, 4, 1)),
    R("date.datetrunc.week_sunday", "DATETRUNC('week', #2004-04-15#)", D(2004, 4, 11)),
    R("date.datetrunc.week_monday", "DATETRUNC('week', #2004-04-15#, 'monday')", D(2004, 4, 12)),
    R("date.datetrunc.week_on_sunday", "DATETRUNC('week', #2021-01-03#)", D(2021, 1, 3)),
    R("date.datetrunc.week_cross_year", "DATETRUNC('week', #2005-01-01#)", D(2004, 12, 26)),
    R("date.datetrunc.day_date", "DATETRUNC('day', #2004-04-15#)", A),
    R("date.datetrunc.day_datetime", "DATETRUNC('day', #2004-04-15 14:52:40#)", T(2004, 4, 15), "datetime"),
    R("date.datetrunc.hour", "DATETRUNC('hour', #2004-04-15 14:52:40#)", T(2004, 4, 15, 14), "datetime"),
    R("date.datetrunc.minute", "DATETRUNC('minute', #2004-04-15 14:52:40#)", T(2004, 4, 15, 14, 52), "datetime"),
    R("date.datetrunc.second", "DATETRUNC('second', #2004-04-15 14:52:40#)", AT),
    R("date.datetrunc.month_datetime", "DATETRUNC('month', #2004-04-15 14:52:40#)", T(2004, 4, 1), "datetime", confirm=True),
    R("date.datetrunc.null", "DATETRUNC('month', NULL)", None),
    R("date.datetrunc.month_field", "DATETRUNC('month', [D])", per(DATES, lambda d: d.replace(day=1))),
    R("date.datetrunc.year_field", "DATETRUNC('year', [D])", per(DATES, lambda d: d.replace(month=1, day=1))),
    R("date.datetrunc.quarter_field", "DATETRUNC('quarter', [D])",
      per(DATES, lambda d: d.replace(month=3 * ((d.month - 1) // 3) + 1, day=1))),
    R("date.datetrunc.week_field", "DATETRUNC('week', [D])", per(DATES, week_start)),
    R("date.datetrunc.week_monday_field", "DATETRUNC('week', [D], 'monday')", per(DATES, lambda d: week_start(d, "monday"))),

    # --- DATEADD (month-end clamps to the last valid day)
    R("date.dateadd.month", "DATEADD('month', 3, #2004-04-15#)", D(2004, 7, 15), "date"),
    R("date.dateadd.month_negative", "DATEADD('month', -1, #2004-04-15#)", D(2004, 3, 15)),
    R("date.dateadd.month_end_clamp", "DATEADD('month', 1, #2004-01-31#)", D(2004, 2, 29)),
    R("date.dateadd.month_end_clamp_nonleap", "DATEADD('month', 1, #2005-01-31#)", D(2005, 2, 28)),
    R("date.dateadd.year_leap_day", "DATEADD('year', 1, #2004-02-29#)", D(2005, 2, 28)),
    R("date.dateadd.quarter", "DATEADD('quarter', 1, #2004-11-30#)", D(2005, 2, 28)),
    R("date.dateadd.week", "DATEADD('week', 2, #2004-04-15#)", D(2004, 4, 29)),
    R("date.dateadd.day", "DATEADD('day', 10, #2004-04-15#)", D(2004, 4, 25)),
    R("date.dateadd.day_cross_month", "DATEADD('day', 20, #2004-04-15#)", D(2004, 5, 5)),
    R("date.dateadd.dayofyear", "DATEADD('dayofyear', 1, #2004-04-15#)", D(2004, 4, 16), confirm=True),
    R("date.dateadd.weekday", "DATEADD('weekday', 1, #2004-04-15#)", D(2004, 4, 16), confirm=True),
    R("date.dateadd.hour_datetime", "DATEADD('hour', 36, #2004-04-15 14:52:40#)", T(2004, 4, 17, 2, 52, 40), "datetime"),
    R("date.dateadd.minute", "DATEADD('minute', 10, #2004-04-15 14:52:40#)", T(2004, 4, 15, 15, 2, 40)),
    R("date.dateadd.second", "DATEADD('second', 30, #2004-04-15 14:52:40#)", T(2004, 4, 15, 14, 53, 10)),
    R("date.dateadd.hour_on_date_gives_datetime", "DATEADD('hour', 1, #2004-04-15#)", T(2004, 4, 15, 1), "datetime", confirm=True),
    R("date.dateadd.null_date", "DATEADD('day', 1, NULL)", None),
    R("date.dateadd.null_count", "DATEADD('day', NULL, #2004-04-15#)", None),
    R("date.dateadd.month_field", "DATEADD('month', 1, [D])", per(DATES, lambda d: add_months(d, 1))),
    R("date.dateadd.day_field", "DATEADD('day', [N], [D])",
      [None if d is None else d + TD(days=n) for d, n in zip(DATES, [10, 20, 30, 40, 5, 15, 0, -5, 7, 7, 7, 100])]),

    # --- DATEDIFF counts boundaries crossed
    R("date.datediff.day", "DATEDIFF('day', #2004-04-15#, #2004-04-20#)", 5, "integer"),
    R("date.datediff.day_negative", "DATEDIFF('day', #2004-04-20#, #2004-04-15#)", -5),
    R("date.datediff.day_same", "DATEDIFF('day', #2004-04-15#, #2004-04-15#)", 0),
    R("date.datediff.day_midnight_crossing", "DATEDIFF('day', #2004-04-15 23:59:00#, #2004-04-16 00:01:00#)", 1),
    R("date.datediff.month_boundary", "DATEDIFF('month', #2004-01-31#, #2004-02-01#)", 1),
    R("date.datediff.month_within", "DATEDIFF('month', #2004-01-01#, #2004-01-31#)", 0),
    R("date.datediff.month_years", "DATEDIFF('month', #2004-11-15#, #2005-02-15#)", 3),
    R("date.datediff.year_boundary", "DATEDIFF('year', #2004-12-31#, #2005-01-01#)", 1),
    R("date.datediff.year_within", "DATEDIFF('year', #2004-01-01#, #2004-12-31#)", 0),
    R("date.datediff.quarter_boundary", "DATEDIFF('quarter', #2004-03-31#, #2004-04-01#)", 1),
    R("date.datediff.week_default_sunday", "DATEDIFF('week', #2013-09-22#, #2013-09-24#)", 0),
    R("date.datediff.week_monday_start", "DATEDIFF('week', #2013-09-22#, #2013-09-24#, 'monday')", 1),
    R("date.datediff.week_across_sunday", "DATEDIFF('week', #2013-09-21#, #2013-09-22#)", 1),
    R("date.datediff.hour_boundary", "DATEDIFF('hour', #2004-04-15 10:59:59#, #2004-04-15 11:00:01#)", 1),
    R("date.datediff.minute", "DATEDIFF('minute', #2004-04-15 10:00:59#, #2004-04-15 10:02:00#)", 2),
    R("date.datediff.second", "DATEDIFF('second', #2004-04-15 10:00:00#, #2004-04-15 10:00:45#)", 45),
    R("date.datediff.null", "DATEDIFF('day', NULL, #2004-04-15#)", None),
    R("date.datediff.field", "DATEDIFF('day', [D], #2005-01-01#)", per(DATES, lambda d: (D(2005, 1, 1) - d).days)),
    R("date.datediff.month_field", "DATEDIFF('month', [D], #2005-01-01#)",
      per(DATES, lambda d: (2005 - d.year) * 12 + 1 - d.month)),

    # --- DATE DATETIME ISDATE
    R("date.date.from_string", "DATE('2004-04-15')", A, "date"),
    R("date.date.from_datetime", "DATE(#2004-04-15 14:52:40#)", A, "date"),
    R("date.date.from_us_string", "DATE('04/15/2004')", A, confirm=True),
    R("date.date.invalid_string", "DATE('hello')", None),
    R("date.date.invalid_day", "DATE('2004-02-30')", None),
    R("date.date.null", "DATE(NULL)", None),
    R("date.date.field_ts", "DATE([TS])", per(TSS, lambda t: t.date())),
    R("date.datetime.from_string", "DATETIME('2004-04-15 14:52:40')", AT, "datetime"),
    R("date.datetime.from_date", "DATETIME(#2004-04-15#)", T(2004, 4, 15), "datetime"),
    R("date.datetime.invalid", "DATETIME('hello')", None),
    R("date.datetime.null", "DATETIME(NULL)", None),
    R("date.isdate.iso", "ISDATE('2004-04-15')", True, "boolean"),
    R("date.isdate.text", "ISDATE('hello')", False),
    R("date.isdate.impossible_day", "ISDATE('2004-02-30')", False),
    R("date.isdate.us_format", "ISDATE('04/15/2004')", True, confirm=True),
    R("date.isdate.null", "ISDATE(NULL)", None, confirm=True),
    R("date.isdate.field", "ISDATE([S])", per(["Hello World", "  padded  ", "", None, "ABC abc", "o'brien", "Café", "a-b-c-d", "2004-04-15",
                                               "Mississippi", "x", "The quick fox"], lambda s: s.strip() == "2004-04-15"), confirm=True),

    # --- DATEPARSE (ICU/Java-style pattern letters)
    R("date.dateparse.iso", "DATEPARSE('yyyy-MM-dd', '2004-04-15')", T(2004, 4, 15), "datetime", confirm=True),
    R("date.dateparse.dots", "DATEPARSE('dd.MM.yyyy', '15.04.2004')", T(2004, 4, 15), "datetime", confirm=True),
    R("date.dateparse.slashes_us", "DATEPARSE('MM/dd/yyyy', '04/15/2004')", T(2004, 4, 15), "datetime", confirm=True),
    R("date.dateparse.two_digit_year", "DATEPARSE('MM/dd/yy', '04/15/04')", T(2004, 4, 15), "datetime", confirm=True),
    R("date.dateparse.compact", "DATEPARSE('yyyyMMdd', '20040415')", T(2004, 4, 15), "datetime", confirm=True),
    R("date.dateparse.month_name", "DATEPARSE('MMMM d, yyyy', 'April 15, 2004')", T(2004, 4, 15), "datetime", confirm=True),
    R("date.dateparse.month_abbrev", "DATEPARSE('d MMM yyyy', '5 Apr 2004')", T(2004, 4, 5), "datetime", confirm=True),
    R("date.dateparse.weekday_name", "DATEPARSE('EEEE, MMMM d, yyyy', 'Thursday, April 15, 2004')", T(2004, 4, 15), "datetime", confirm=True),
    R("date.dateparse.datetime", "DATEPARSE('yyyy-MM-dd HH:mm:ss', '2004-04-15 14:52:40')", AT, "datetime"),
    R("date.dateparse.datetime_12h", "DATEPARSE('yyyy-MM-dd hh:mm a', '2004-04-15 02:52 PM')", T(2004, 4, 15, 14, 52), confirm=True),
    R("date.dateparse.datetime_no_seconds", "DATEPARSE('dd/MM/yyyy HH:mm', '15/04/2004 14:52')", T(2004, 4, 15, 14, 52), confirm=True),
    R("date.dateparse.invalid_text", "DATEPARSE('yyyy-MM-dd', 'hello')", None),
    R("date.dateparse.invalid_month", "DATEPARSE('yyyy-MM-dd', '2004-13-01')", None),
    R("date.dateparse.null", "DATEPARSE('yyyy-MM-dd', NULL)", None),
    R("date.dateparse.field", "DATEPARSE('yyyy-MM-dd', [S])", per(["Hello World", "  padded  ", "", None, "ABC abc", "o'brien", "Café", "a-b-c-d", "2004-04-15", "Mississippi", "x", "The quick fox"],
                                                              lambda s: T(2004, 4, 15) if s == "2004-04-15" else None), confirm=True),

    # --- MAKEDATE MAKETIME MAKEDATETIME
    R("date.makedate.basic", "MAKEDATE(2004, 4, 15)", A, "date"),
    R("date.makedate.leap_day", "MAKEDATE(2004, 2, 29)", D(2004, 2, 29)),
    R("date.makedate.invalid_day", "MAKEDATE(2005, 2, 29)", None),
    R("date.makedate.invalid_month", "MAKEDATE(2004, 13, 1)", None),
    R("date.makedate.null", "MAKEDATE(2004, NULL, 1)", None),
    R("date.makedate.fields", "MAKEDATE(2000 + [N], 1, 1)",
      [D(2010, 1, 1), D(2020, 1, 1), D(2030, 1, 1), D(2040, 1, 1), D(2005, 1, 1), D(2015, 1, 1), D(2000, 1, 1), D(1995, 1, 1),
       D(2007, 1, 1), D(2007, 1, 1), D(2007, 1, 1), D(2100, 1, 1)]),
    R("date.maketime.hour", "DATEPART('hour', MAKETIME(14, 52, 40))", 14),
    R("date.maketime.minute", "DATEPART('minute', MAKETIME(14, 52, 40))", 52),
    R("date.maketime.second", "DATEPART('second', MAKETIME(14, 52, 40))", 40),
    R("date.maketime.invalid_hour", "MAKETIME(25, 0, 0)", None),
    R("date.makedatetime.basic", "MAKEDATETIME(#2004-04-15#, MAKETIME(14, 52, 40))", AT, "datetime"),
    R("date.makedatetime.uses_date_part_of_datetime", "MAKEDATETIME(#2004-04-15 01:02:03#, MAKETIME(14, 52, 40))", AT, confirm=True),
    R("date.makedatetime.null_date", "MAKEDATETIME(NULL, MAKETIME(1, 2, 3))", None),

    # --- fiscal year start (data source setting; the fiscal year is labelled by the calendar year it starts in)
    R("date.fiscal.year_oct_first_day", "DATEPART('year', #2023-10-01#)", 2023, ds={"fiscalYearStart": 10}, confirm=True),
    R("date.fiscal.year_oct_last_day", "DATEPART('year', #2024-09-30#)", 2023, ds={"fiscalYearStart": 10}, confirm=True),
    R("date.fiscal.year_before_start", "DATEPART('year', #2023-09-30#)", 2022, ds={"fiscalYearStart": 10}, confirm=True),
    R("date.fiscal.quarter_first", "DATEPART('quarter', #2023-10-01#)", 1, ds={"fiscalYearStart": 10}, confirm=True),
    R("date.fiscal.quarter_second", "DATEPART('quarter', #2024-01-15#)", 2, ds={"fiscalYearStart": 10}, confirm=True),
    R("date.fiscal.quarter_fourth", "DATEPART('quarter', #2024-09-30#)", 4, ds={"fiscalYearStart": 10}, confirm=True),
    R("date.fiscal.month_unchanged", "DATEPART('month', #2024-03-15#)", 3, ds={"fiscalYearStart": 10}),
    R("date.fiscal.trunc_year", "DATETRUNC('year', #2024-03-15#)", D(2023, 10, 1), ds={"fiscalYearStart": 10}, confirm=True),
    R("date.fiscal.trunc_quarter", "DATETRUNC('quarter', #2024-03-15#)", D(2024, 1, 1), ds={"fiscalYearStart": 10}, confirm=True),
    R("date.fiscal.trunc_quarter_first_month", "DATETRUNC('quarter', #2023-11-20#)", D(2023, 10, 1), ds={"fiscalYearStart": 10}, confirm=True),
    R("date.fiscal.trunc_month_unchanged", "DATETRUNC('month', #2024-03-15#)", D(2024, 3, 1), ds={"fiscalYearStart": 10}),
    R("date.fiscal.diff_year", "DATEDIFF('year', #2023-09-30#, #2023-10-01#)", 1, ds={"fiscalYearStart": 10}, confirm=True),
    R("date.fiscal.diff_year_calendar_boundary_not_crossed", "DATEDIFF('year', #2023-12-31#, #2024-01-01#)", 0, ds={"fiscalYearStart": 10}, confirm=True),
    R("date.fiscal.diff_quarter", "DATEDIFF('quarter', #2023-12-31#, #2024-01-01#)", 1, ds={"fiscalYearStart": 10}, confirm=True),
    R("date.fiscal.feb_start_year", "DATEPART('year', #2024-01-31#)", 2023, ds={"fiscalYearStart": 2}, confirm=True),
    R("date.fiscal.default_is_calendar", "DATEPART('year', #2024-01-31#)", 2024, ds={"fiscalYearStart": 1}),
    R("date.fiscal.field", "DATEPART('year', [D])", per(DATES, lambda d: d.year if d.month >= 10 else d.year - 1), ds={"fiscalYearStart": 10}, confirm=True),

    # --- NOW TODAY (non-deterministic: check relations and types)
    R("date.today.type", "TODAY() = DATE(NOW())", True, tableau=False),
    R("date.today.is_date", "ISDATE(STR(TODAY()))", True, tableau=False),
    R("date.now.after_today", "NOW() >= TODAY()", True, tableau=False),
    R("date.now.same_day", "DATEDIFF('day', TODAY(), NOW())", 0, tableau=False),
    R("date.now.year_plausible", "YEAR(TODAY()) >= 2024", True, tableau=False),
]
