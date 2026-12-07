# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""JSON and conventional logging configuration for ChartLane."""

import json
import logging
import os
from contextvars import ContextVar
from datetime import datetime, timezone
from typing import Any


request_id_var: ContextVar[str] = ContextVar("request_id", default="")


# Attributes supplied by logging itself are not user-supplied ``extra`` fields.
_RESERVED_RECORD_ATTRIBUTES = frozenset(
    {
        "name",
        "msg",
        "args",
        "levelname",
        "levelno",
        "pathname",
        "filename",
        "module",
        "exc_info",
        "exc_text",
        "stack_info",
        "lineno",
        "funcName",
        "created",
        "msecs",
        "relativeCreated",
        "thread",
        "threadName",
        "processName",
        "process",
        "taskName",
        "message",
        "asctime",
        "request_id",
    }
)


class JsonFormatter(logging.Formatter):
    """Format each log record as one JSON object."""

    def format(self, record: logging.LogRecord) -> str:
        payload = {}

        # Preserve fields supplied through logging's ``extra`` mapping while
        # excluding the implementation details of LogRecord.
        for key, value in record.__dict__.items():
            if key not in _RESERVED_RECORD_ATTRIBUTES:
                payload[key] = value

        payload.update(
            {
                "ts": datetime.fromtimestamp(
                    record.created, timezone.utc
                ).isoformat(),
                "level": record.levelname,
                "logger": record.name,
                "message": record.getMessage(),
            }
        )

        request_id = getattr(record, "request_id", None)
        if request_id is None:
            request_id = request_id_var.get("")
        payload["request_id"] = request_id

        if record.exc_info:
            payload["exception"] = self.formatException(record.exc_info)
        elif record.exc_text:
            payload["exception"] = record.exc_text

        if record.stack_info:
            payload["stack"] = self.formatStack(record.stack_info)

        return json.dumps(
            payload,
            ensure_ascii=False,
            default=str,
            separators=(",", ":"),
        )


def _parse_bool(value: str, default: bool) -> bool:
    normalized = value.strip().lower()
    if normalized in {"1", "true", "yes", "on"}:
        return True
    if normalized in {"0", "false", "no", "off"}:
        return False
    return default


def _coerce_level(level: Any) -> int:
    if isinstance(level, int):
        return level

    text = str(level).strip().upper()
    if text.lstrip("-").isdigit():
        return int(text)

    resolved = logging.getLevelName(text)
    if isinstance(resolved, int):
        return resolved
    return logging.INFO


def configure_logging(level: Any = "INFO", json_logs: bool = True) -> None:
    """Configure the root logger with exactly one handler.

    Environment variables provide deployment-time overrides. Repeated calls
    replace the existing root handlers rather than accumulating duplicates.
    """
    environment_level = os.environ.get("CHARTLANE_LOG_LEVEL")
    if environment_level:
        level = environment_level

    environment_json = os.environ.get("CHARTLANE_LOG_JSON")
    if environment_json is not None:
        json_logs = _parse_bool(environment_json, json_logs)

    root = logging.getLogger()
    for handler in list(root.handlers):
        root.removeHandler(handler)

    handler = logging.StreamHandler()
    if json_logs:
        handler.setFormatter(JsonFormatter())
    else:
        handler.setFormatter(
            logging.Formatter("%(asctime)s %(levelname)s %(name)s %(message)s")
        )

    root.setLevel(_coerce_level(level))
    root.addHandler(handler)
