# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Pure schedule calculations using local wall time and naive UTC datetimes."""
import calendar
import datetime as dt
import re
from typing import Iterable, List, Optional, Tuple
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

_UTC = dt.timezone.utc
_FREQUENCIES = {"hourly", "daily", "weekly", "monthly"}
_TIME_RE = re.compile(r"([01]\d|2[0-3]):([0-5]\d)")
_ONE_MICROSECOND = dt.timedelta(microseconds=1)


def _parse_hhmm(value: str, field: str) -> Tuple[int, int]:
    if not isinstance(value, str):
        raise ValueError("%s must be a string in HH:MM format" % field)
    match = _TIME_RE.fullmatch(value)
    if match is None:
        raise ValueError("%s must be a valid 24-hour time in HH:MM format" % field)
    return int(match.group(1)), int(match.group(2))


def _check_int_range(value: int, minimum: int, maximum: int, field: str) -> None:
    if (
        isinstance(value, bool)
        or not isinstance(value, int)
        or value < minimum
        or value > maximum
    ):
        raise ValueError(
            "%s must be an integer between %d and %d" % (field, minimum, maximum)
        )


def _validate_arguments(
    frequency: str,
    timezone: str,
    time_of_day: str,
    minute: int,
    interval_hours: int,
    weekdays: Optional[Iterable[int]],
    day_of_month: int,
    deadline_utc: Optional[str],
) -> Tuple[ZoneInfo, dt.time, Optional[List[int]]]:
    if not isinstance(frequency, str) or frequency not in _FREQUENCIES:
        raise ValueError(
            "frequency must be one of: hourly, daily, weekly, monthly"
        )

    if not isinstance(timezone, str):
        raise ValueError("timezone must be an IANA time-zone name")
    try:
        zone = ZoneInfo(timezone)
    except (ZoneInfoNotFoundError, TypeError, ValueError) as exc:
        raise ValueError("unknown IANA timezone: %r" % timezone) from exc

    hour, time_minute = _parse_hhmm(time_of_day, "time_of_day")
    _check_int_range(minute, 0, 59, "minute")
    _check_int_range(interval_hours, 1, 24, "interval_hours")
    _check_int_range(day_of_month, 1, 31, "day_of_month")

    days: Optional[List[int]] = None
    if weekdays is not None:
        if isinstance(weekdays, (str, bytes)):
            raise ValueError("weekdays must be an iterable of integers from 0 to 6")
        try:
            days = list(weekdays)
        except TypeError as exc:
            raise ValueError(
                "weekdays must be an iterable of integers from 0 to 6"
            ) from exc
        for weekday in days:
            _check_int_range(weekday, 0, 6, "weekday")

    if frequency == "weekly" and not days:
        raise ValueError("weekly schedules require at least one weekday")

    if deadline_utc is not None:
        _parse_hhmm(deadline_utc, "deadline_utc")

    return zone, dt.time(hour, time_minute), days


def validate_schedule(
    frequency: str,
    timezone: str = "UTC",
    time_of_day: str = "00:00",
    minute: int = 0,
    interval_hours: int = 1,
    weekdays: Optional[Iterable[int]] = None,
    day_of_month: int = 1,
    deadline_utc: Optional[str] = None,
) -> None:
    """Validate schedule fields, raising ValueError with a useful message."""
    _validate_arguments(
        frequency=frequency,
        timezone=timezone,
        time_of_day=time_of_day,
        minute=minute,
        interval_hours=interval_hours,
        weekdays=weekdays,
        day_of_month=day_of_month,
        deadline_utc=deadline_utc,
    )


def _wall_to_utc(wall: dt.datetime, zone: ZoneInfo) -> dt.datetime:
    """Convert naive local wall time to naive UTC, resolving DST edge cases."""
    first = wall.replace(tzinfo=zone, fold=0)
    first_utc = first.astimezone(_UTC)

    # A successful round trip covers ordinary times and ambiguous times. For
    # an overlap, fold=0 selects the first occurrence.
    if first_utc.astimezone(zone).replace(tzinfo=None) == wall:
        return first_utc.replace(tzinfo=None)

    # A failed round trip is a spring-forward-style gap. The two folds map the
    # nonexistent wall time to valid instants on opposite sides of the gap.
    second_utc = wall.replace(tzinfo=zone, fold=1).astimezone(_UTC)
    low, high = sorted((first_utc, second_utc))
    if low == high:
        return high.replace(tzinfo=None)

    # Find the offset transition itself: that instant is the first valid
    # instant after the gap, rather than the wall time shifted by the gap size.
    post_gap_offset = high.astimezone(zone).utcoffset()
    while high - low > _ONE_MICROSECOND:
        middle = low + (high - low) // 2
        if middle.astimezone(zone).utcoffset() == post_gap_offset:
            high = middle
        else:
            low = middle
    return high.replace(tzinfo=None)


def _require_naive_utc(value: dt.datetime, field: str) -> None:
    if not isinstance(value, dt.datetime) or value.tzinfo is not None:
        raise ValueError("%s must be a naive UTC datetime" % field)


def next_run(
    frequency: str,
    after: dt.datetime,
    tz: str = "UTC",
    time_of_day: str = "00:00",
    minute: int = 0,
    interval_hours: int = 1,
    weekdays: Optional[Iterable[int]] = None,
    day_of_month: int = 1,
) -> dt.datetime:
    """Return the first scheduled run strictly after a naive UTC datetime."""
    zone, at, days = _validate_arguments(
        frequency=frequency,
        timezone=tz,
        time_of_day=time_of_day,
        minute=minute,
        interval_hours=interval_hours,
        weekdays=weekdays,
        day_of_month=day_of_month,
        deadline_utc=None,
    )
    _require_naive_utc(after, "after")

    local_after = after.replace(tzinfo=_UTC).astimezone(zone).replace(tzinfo=None)

    if frequency == "hourly":
        cursor = local_after.replace(minute=0, second=0, microsecond=0)
        while True:
            if cursor.hour % interval_hours == 0:
                candidate = cursor.replace(minute=minute)
                run_utc = _wall_to_utc(candidate, zone)
                if run_utc > after:
                    return run_utc
            cursor += dt.timedelta(hours=1)

    if frequency == "monthly":
        year = local_after.year
        month = local_after.month
        while True:
            last_day = calendar.monthrange(year, month)[1]
            candidate = dt.datetime(
                year,
                month,
                min(day_of_month, last_day),
                at.hour,
                at.minute,
            )
            run_utc = _wall_to_utc(candidate, zone)
            if run_utc > after:
                return run_utc
            if month == 12:
                year += 1
                month = 1
            else:
                month += 1

    allowed_weekdays = set(days or [])
    day = local_after.date()
    while True:
        if frequency == "daily" or day.weekday() in allowed_weekdays:
            candidate = dt.datetime.combine(day, at)
            run_utc = _wall_to_utc(candidate, zone)
            if run_utc > after:
                return run_utc
        day += dt.timedelta(days=1)


def deadline_for(
    scheduled_for: dt.datetime, deadline_utc: Optional[str]
) -> Optional[dt.datetime]:
    """Return the first exact UTC HH:MM deadline at or after scheduled_for."""
    _require_naive_utc(scheduled_for, "scheduled_for")
    if deadline_utc is None:
        return None

    hour, minute = _parse_hhmm(deadline_utc, "deadline_utc")
    deadline = dt.datetime.combine(
        scheduled_for.date(), dt.time(hour, minute)
    )
    if deadline < scheduled_for:
        deadline += dt.timedelta(days=1)
    return deadline
