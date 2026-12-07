# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""A small, thread-safe Prometheus text-format metrics registry."""

import math
import threading
from typing import Any, Callable, Dict, List, Optional, Tuple


_BUCKET_BOUNDS = (0.05, 0.1, 0.25, 0.5, 1.0, 2.5, 5.0, 10.0)
_BUCKET_LABELS = ("0.05", "0.1", "0.25", "0.5", "1", "2.5", "5", "10")

_LOCK = threading.RLock()


class _Histogram:
    """Mutable histogram state; callers synchronize access with ``_LOCK``."""

    __slots__ = ("buckets", "count", "total")

    def __init__(self) -> None:
        # Counts are cumulative, as required by Prometheus histogram output.
        self.buckets = [0 for _ in _BUCKET_BOUNDS]
        self.count = 0
        self.total = 0.0

    def observe(self, value: float) -> None:
        self.count += 1
        self.total += value
        for index, upper_bound in enumerate(_BUCKET_BOUNDS):
            if value <= upper_bound:
                self.buckets[index] += 1

    def snapshot(self) -> Tuple[List[int], int, float]:
        return list(self.buckets), self.count, self.total


_request_counters: Dict[Tuple[str, str, str], int] = {}
_request_histograms: Dict[Tuple[str, str], _Histogram] = {}
_query_counters: Dict[Tuple[str, str], int] = {}
_query_histograms: Dict[str, _Histogram] = {}
_query_cache_counters: Dict[str, int] = {}
_queue_depth_provider: Optional[Callable[[], Any]] = None


def _escape_label(value: Any) -> str:
    """Escape a label value according to the Prometheus text format."""
    text = str(value)
    return text.replace("\\", "\\\\").replace('"', '\\"').replace("\n", "\\n")


def _labels(pairs: List[Tuple[str, Any]]) -> str:
    return "{" + ",".join(
        '%s="%s"' % (name, _escape_label(value)) for name, value in pairs
    ) + "}"


def _format_number(value: Any) -> str:
    """Return a valid Prometheus numeric representation."""
    if isinstance(value, bool):
        return "1" if value else "0"
    if isinstance(value, int):
        return str(value)

    try:
        number = float(value)
    except (TypeError, ValueError, OverflowError):
        return "0"

    if math.isnan(number):
        return "NaN"
    if math.isinf(number):
        return "+Inf" if number > 0 else "-Inf"
    return repr(number)


def observe_request(method: str, route: str, status: Any, seconds: float) -> None:
    """Record one HTTP request counter and duration observation."""
    method_text = str(method)
    route_text = str(route)
    status_text = str(status)
    duration = float(seconds)

    with _LOCK:
        counter_key = (method_text, route_text, status_text)
        _request_counters[counter_key] = _request_counters.get(counter_key, 0) + 1

        histogram_key = (method_text, route_text)
        histogram = _request_histograms.get(histogram_key)
        if histogram is None:
            histogram = _Histogram()
            _request_histograms[histogram_key] = histogram
        histogram.observe(duration)


def observe_query(kind: str, seconds: float, ok: bool) -> None:
    """Record a connector query duration and its outcome."""
    connector = str(kind)
    outcome = "ok" if ok else "error"
    duration = float(seconds)

    with _LOCK:
        counter_key = (connector, outcome)
        _query_counters[counter_key] = _query_counters.get(counter_key, 0) + 1

        histogram = _query_histograms.get(connector)
        if histogram is None:
            histogram = _Histogram()
            _query_histograms[connector] = histogram
        histogram.observe(duration)


def observe_query_cache(hit: bool) -> None:
    """Record one query-cache lookup outcome."""
    result = "hit" if hit else "miss"
    with _LOCK:
        _query_cache_counters[result] = _query_cache_counters.get(result, 0) + 1


def set_queue_depth_provider(fn: Optional[Callable[[], Any]]) -> None:
    """Set the callback used to obtain the current job queue depth."""
    global _queue_depth_provider
    with _LOCK:
        _queue_depth_provider = fn


def queue_depth() -> Any:
    """Return the current queue depth, or zero when it cannot be obtained."""
    with _LOCK:
        provider = _queue_depth_provider

    if provider is None:
        return 0
    try:
        return provider()
    except Exception:
        return 0


def reset() -> None:
    """Clear all observations and the queue provider (primarily for tests)."""
    global _queue_depth_provider
    with _LOCK:
        _request_counters.clear()
        _request_histograms.clear()
        _query_counters.clear()
        _query_histograms.clear()
        _query_cache_counters.clear()
        _queue_depth_provider = None


def render() -> str:
    """Render all registered metrics in Prometheus exposition format 0.0.4."""
    with _LOCK:
        request_counters = sorted(_request_counters.items())
        request_histograms = [
            (key, _request_histograms[key].snapshot())
            for key in sorted(_request_histograms)
        ]
        query_counters = sorted(_query_counters.items())
        query_histograms = [
            (key, _query_histograms[key].snapshot())
            for key in sorted(_query_histograms)
        ]
        query_cache_counters = sorted(_query_cache_counters.items())

    lines = [
        "# TYPE chartlane_http_requests_total counter",
    ]
    for (method, route, status), count in request_counters:
        lines.append(
            "chartlane_http_requests_total%s %d"
            % (
                _labels(
                    [("method", method), ("route", route), ("status", status)]
                ),
                count,
            )
        )

    lines.append("# TYPE chartlane_http_request_seconds histogram")
    for (method, route), (buckets, count, total) in request_histograms:
        base_labels = [("method", method), ("route", route)]
        for bucket_label, bucket_count in zip(_BUCKET_LABELS, buckets):
            lines.append(
                "chartlane_http_request_seconds_bucket%s %d"
                % (
                    _labels(base_labels + [("le", bucket_label)]),
                    bucket_count,
                )
            )
        lines.append(
            "chartlane_http_request_seconds_bucket%s %d"
            % (_labels(base_labels + [("le", "+Inf")]), count)
        )
        lines.append(
            "chartlane_http_request_seconds_sum%s %s"
            % (_labels(base_labels), _format_number(total))
        )
        lines.append(
            "chartlane_http_request_seconds_count%s %d"
            % (_labels(base_labels), count)
        )

    lines.append("# TYPE chartlane_queries_total counter")
    for (connector, outcome), count in query_counters:
        lines.append(
            "chartlane_queries_total%s %d"
            % (
                _labels([("connector", connector), ("outcome", outcome)]),
                count,
            )
        )

    lines.append("# TYPE chartlane_query_seconds histogram")
    for connector, (buckets, count, total) in query_histograms:
        base_labels = [("connector", connector)]
        for bucket_label, bucket_count in zip(_BUCKET_LABELS, buckets):
            lines.append(
                "chartlane_query_seconds_bucket%s %d"
                % (
                    _labels(base_labels + [("le", bucket_label)]),
                    bucket_count,
                )
            )
        lines.append(
            "chartlane_query_seconds_bucket%s %d"
            % (_labels(base_labels + [("le", "+Inf")]), count)
        )
        lines.append(
            "chartlane_query_seconds_sum%s %s"
            % (_labels(base_labels), _format_number(total))
        )
        lines.append(
            "chartlane_query_seconds_count%s %d" % (_labels(base_labels), count)
        )

    lines.append("# TYPE chartlane_query_cache_total counter")
    for result, count in query_cache_counters:
        lines.append(
            "chartlane_query_cache_total%s %d"
            % (_labels([("result", result)]), count)
        )

    lines.append("# TYPE chartlane_job_queue_depth gauge")
    lines.append("chartlane_job_queue_depth %s" % _format_number(queue_depth()))
    return "\n".join(lines) + "\n"
