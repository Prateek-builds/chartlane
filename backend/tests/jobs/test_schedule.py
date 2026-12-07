# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Pure schedule maths."""
import datetime as dt

import pytest

from chartlane.jobs.schedule import deadline_for, next_run, validate_schedule

D = dt.datetime


def nr(freq, after, **kw):
    return next_run(freq, after, **kw)


def test_daily_utc_and_strictly_after():
    assert nr("daily", D(2026, 11, 22, 4, 0), time_of_day="05:15") == D(2026, 11, 22, 5, 15)
    assert nr("daily", D(2026, 11, 22, 5, 15), time_of_day="05:15") == D(2026, 11, 23, 5, 15)
    assert nr("daily", D(2026, 11, 22, 23, 59, 59), time_of_day="00:00") == D(2026, 11, 23, 0, 0)


def test_daily_in_a_time_zone():
    # 06:00 in Asia/Kolkata (UTC+5:30, no DST) is 00:30 UTC
    assert nr("daily", D(2026, 11, 22, 0, 0), tz="Asia/Kolkata", time_of_day="06:00") == D(2026, 11, 22, 0, 30)
    assert nr("daily", D(2026, 11, 22, 0, 30), tz="Asia/Kolkata", time_of_day="06:00") == D(2026, 11, 23, 0, 30)


def test_daily_follows_daylight_saving_time():
    # Europe/London: UTC+0 in winter, UTC+1 in summer (clocks go forward 29 Mar 2026, back 25 Oct 2026)
    assert nr("daily", D(2026, 3, 27, 12, 0), tz="Europe/London", time_of_day="06:00") == D(2026, 3, 28, 6, 0)
    assert nr("daily", D(2026, 3, 28, 12, 0), tz="Europe/London", time_of_day="06:00") == D(2026, 3, 29, 5, 0)      # the clocks went forward at 01:00 UTC: 06:00 BST = 05:00 UTC
    assert nr("daily", D(2026, 3, 29, 6, 0), tz="Europe/London", time_of_day="06:00") == D(2026, 3, 30, 5, 0)
    assert nr("daily", D(2026, 10, 24, 12, 0), tz="Europe/London", time_of_day="06:00") == D(2026, 10, 25, 6, 0)


def test_spring_forward_gap_and_fall_back_overlap():
    # America/New_York: 08 Mar 2026 02:30 does not exist; 01 Nov 2026 01:30 happens twice
    got = nr("daily", D(2026, 3, 8, 0, 0), tz="America/New_York", time_of_day="02:30")
    assert got >= D(2026, 3, 8, 7, 0) and got <= D(2026, 3, 8, 8, 0)
    assert nr("daily", D(2026, 10, 31, 12, 0), tz="America/New_York", time_of_day="01:30") == D(2026, 11, 1, 5, 30)   # first occurrence (EDT)


def test_hourly():
    assert nr("hourly", D(2026, 11, 22, 10, 7), minute=15) == D(2026, 11, 22, 10, 15)
    assert nr("hourly", D(2026, 11, 22, 10, 15), minute=15) == D(2026, 11, 22, 11, 15)
    assert nr("hourly", D(2026, 11, 22, 10, 15), minute=0, interval_hours=6) == D(2026, 11, 22, 12, 0)
    assert nr("hourly", D(2026, 11, 22, 18, 0), minute=0, interval_hours=6) == D(2026, 11, 23, 0, 0)
    assert nr("hourly", D(2026, 11, 22, 0, 0), tz="Asia/Kolkata", minute=0, interval_hours=6) == D(2026, 11, 22, 0, 30)   # local 06:00


def test_weekly():
    # 22 Nov 2026 is a Sunday (weekday 6)
    assert nr("weekly", D(2026, 11, 22, 10, 0), weekdays=[0, 2], time_of_day="07:30") == D(2026, 11, 23, 7, 30)     # Monday
    assert nr("weekly", D(2026, 11, 23, 7, 30), weekdays=[0, 2], time_of_day="07:30") == D(2026, 11, 25, 7, 30)     # Wednesday
    assert nr("weekly", D(2026, 11, 25, 7, 30), weekdays=[0, 2], time_of_day="07:30") == D(2026, 11, 30, 7, 30)     # next Monday
    assert nr("weekly", D(2026, 11, 22, 6, 0), weekdays=[6], time_of_day="07:30") == D(2026, 11, 22, 7, 30)


def test_monthly_with_clamping():
    assert nr("monthly", D(2026, 11, 22, 0, 0), day_of_month=1, time_of_day="06:00") == D(2026, 12, 1, 6, 0)
    assert nr("monthly", D(2026, 11, 22, 0, 0), day_of_month=31, time_of_day="06:00") == D(2026, 11, 30, 6, 0)      # November has 30 days
    assert nr("monthly", D(2026, 11, 30, 6, 0), day_of_month=31, time_of_day="06:00") == D(2026, 12, 31, 6, 0)
    assert nr("monthly", D(2027, 1, 31, 6, 0), day_of_month=31, time_of_day="06:00") == D(2027, 2, 28, 6, 0)
    assert nr("monthly", D(2028, 1, 31, 6, 0), day_of_month=30, time_of_day="06:00") == D(2028, 2, 29, 6, 0)       # leap year
    assert nr("monthly", D(2026, 12, 31, 6, 0), day_of_month=15, time_of_day="06:00") == D(2027, 1, 15, 6, 0)      # year rollover


@pytest.mark.parametrize("kw", [
    dict(frequency="yearly"), dict(frequency="daily", timezone="Mars/Olympus"), dict(frequency="daily", time_of_day="25:00"),
    dict(frequency="daily", time_of_day="6am"), dict(frequency="hourly", minute=60), dict(frequency="hourly", interval_hours=0),
    dict(frequency="hourly", interval_hours=25), dict(frequency="weekly"), dict(frequency="weekly", weekdays=[7]),
    dict(frequency="weekly", weekdays=[]), dict(frequency="monthly", day_of_month=0), dict(frequency="monthly", day_of_month=32),
    dict(frequency="daily", deadline_utc="24:61"),
])
def test_validation_rejects(kw):
    with pytest.raises(ValueError):
        validate_schedule(**kw)


def test_validation_accepts_good_input():
    validate_schedule(frequency="daily", timezone="Europe/Paris", time_of_day="05:15", deadline_utc="06:50")
    validate_schedule(frequency="weekly", weekdays=[0, 4], time_of_day="08:00")
    validate_schedule(frequency="hourly", minute=30, interval_hours=2)
    validate_schedule(frequency="monthly", day_of_month=31)


def test_deadline_for():
    assert deadline_for(D(2026, 11, 22, 5, 15), "06:50") == D(2026, 11, 22, 6, 50)
    assert deadline_for(D(2026, 11, 22, 7, 0), "06:50") == D(2026, 11, 23, 6, 50)
    assert deadline_for(D(2026, 11, 22, 6, 50), "06:50") == D(2026, 11, 22, 6, 50)
    assert deadline_for(D(2026, 11, 22, 5, 15), None) is None


def test_deterministic_and_monotonic():
    t = D(2026, 1, 1)
    seen = []
    for _ in range(40):
        t = nr("daily", t, tz="America/New_York", time_of_day="02:30")
        seen.append(t)
    assert seen == sorted(seen) and len(set(seen)) == 40
