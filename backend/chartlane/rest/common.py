# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Shared request handling, filtering, and pagination for the REST API."""
import json
import re
from dataclasses import dataclass
from datetime import date, datetime, timezone
from decimal import Decimal, InvalidOperation
from typing import Any, Dict, List, Mapping, Optional, Sequence, Tuple, Union

from fastapi import APIRouter, Depends, Path, Request
from fastapi.responses import JSONResponse
from fastapi.routing import APIRoute
from sqlalchemy.exc import OperationalError, TimeoutError as PoolTimeoutError
from sqlalchemy.orm import Session

from chartlane.api.server_deps import Current, get_db
from chartlane.server import access, models, security
from chartlane.server.config import get_settings
from chartlane.server.errors import ServerError, ServiceUnavailable


_HANDLED_ERROR_KEY = "chartlane.handled_server_error"
_VERSION_RE = re.compile(r"^\d+\.\d+$")


class RestError(Exception):
    """An error that must be returned using the REST error envelope."""

    def __init__(self, status: int, code: str, summary: str, detail: str) -> None:
        self.status = status
        self.code = code
        self.summary = summary
        self.detail = detail
        super().__init__(detail)


def error_body(status: int, code: str, summary: str, detail: str) -> Dict[str, Dict[str, str]]:
    """Build the JSON error body; the HTTP status is carried by the response."""
    return {
        "error": {
            "summary": summary,
            "detail": detail,
            "code": code,
        }
    }


def _bad_request(detail: str) -> RestError:
    return RestError(400, "400000", "Bad Request", detail)


def as_list(x: Any) -> List[Any]:
    """Normalise an optional XML value to a list without copying lists."""
    if x is None:
        return []
    if isinstance(x, list):
        return x
    return [x]


def as_bool(x: Any, default: bool = False) -> bool:
    """Coerce the boolean representations used by JSON and XML requests."""
    if x is None:
        return default
    if isinstance(x, bool):
        return x
    if isinstance(x, (int, float)) and x in (0, 1):
        return bool(x)
    if isinstance(x, str):
        normalised = x.strip().lower()
        if normalised in ("true", "1"):
            return True
        if normalised in ("false", "0"):
            return False
    return default


def _paging_integer(value: Optional[Union[str, int]], default: int, name: str) -> int:
    if value is None:
        return default
    if isinstance(value, bool):
        raise _bad_request("%s must be a positive integer" % name)

    text = str(value).strip()
    if not re.fullmatch(r"[0-9]+", text):
        raise _bad_request("%s must be a positive integer" % name)
    return int(text)


def parse_paging(
    page_size: Optional[Union[str, int]],
    page_number: Optional[Union[str, int]],
) -> Tuple[int, int]:
    """Validate pageSize/pageNumber and return them as integers."""
    size = _paging_integer(page_size, 100, "pageSize")
    number = _paging_integer(page_number, 1, "pageNumber")

    if size < 1 or size > 1000:
        raise _bad_request("pageSize must be between 1 and 1000")
    if number < 1:
        raise _bad_request("pageNumber must be greater than or equal to 1")
    return size, number


@dataclass(frozen=True)
class Filter:
    """One parsed filter expression."""

    field: str
    op: str
    value: Any
    kind: str = "str"

    @property
    def operator(self) -> str:
        return self.op

    @property
    def type(self) -> str:
        return self.kind


_OPERATORS_BY_KIND = {
    "str": frozenset(("eq", "cieq", "neq", "in")),
    "num": frozenset(("eq", "neq", "in", "gt", "gte", "lt", "lte")),
    "date": frozenset(("eq", "neq", "in", "gt", "gte", "lt", "lte")),
    "list": frozenset(("has",)),
}
_ALL_OPERATORS = frozenset(
    ("eq", "cieq", "neq", "in", "gt", "gte", "lt", "lte", "has")
)


def _split_filter_expressions(text: str) -> List[str]:
    expressions: List[str] = []
    start = 0
    bracket_depth = 0

    for index, char in enumerate(text):
        if char == "[":
            bracket_depth += 1
            if bracket_depth > 1:
                raise _bad_request("Invalid nested brackets in filter")
        elif char == "]":
            if bracket_depth == 0:
                raise _bad_request("Unmatched closing bracket in filter")
            bracket_depth -= 1
        elif char == "," and bracket_depth == 0:
            expressions.append(text[start:index])
            start = index + 1

    if bracket_depth:
        raise _bad_request("Unclosed bracket in filter")
    expressions.append(text[start:])
    return expressions


def _coerce_number(value: Any) -> Decimal:
    if isinstance(value, bool):
        raise ValueError("boolean is not numeric")
    number = Decimal(str(value).strip())
    if not number.is_finite():
        raise ValueError("number must be finite")
    return number


def _coerce_date(value: Any) -> datetime:
    if isinstance(value, datetime):
        parsed = value
    elif isinstance(value, date):
        parsed = datetime.combine(value, datetime.min.time())
    else:
        text = str(value).strip()
        if not text:
            raise ValueError("empty date")
        if text.endswith("Z") or text.endswith("z"):
            text = text[:-1] + "+00:00"
        parsed = datetime.fromisoformat(text)

    if parsed.tzinfo is None or parsed.utcoffset() is None:
        return parsed.replace(tzinfo=timezone.utc)
    return parsed.astimezone(timezone.utc)


def _parse_scalar(raw: str, kind: str, field: str) -> Any:
    if kind == "str":
        return raw
    if kind == "num":
        try:
            return _coerce_number(raw)
        except (InvalidOperation, ValueError, TypeError):
            raise _bad_request("Invalid numeric value for filter field '%s'" % field) from None
    if kind == "date":
        try:
            return _coerce_date(raw)
        except (ValueError, TypeError, OverflowError):
            raise _bad_request("Invalid date value for filter field '%s'" % field) from None
    raise _bad_request("Unsupported filter type for field '%s'" % field)


def _parse_in_values(raw: str, kind: str, field: str) -> List[Any]:
    if len(raw) < 2 or not raw.startswith("[") or not raw.endswith("]"):
        raise _bad_request("The 'in' operator requires a value in square brackets")

    inner = raw[1:-1]
    if not inner.strip():
        return []

    values = inner.split(",")
    if any(not value.strip() for value in values):
        raise _bad_request("Empty value in 'in' filter for field '%s'" % field)
    return [_parse_scalar(value.strip(), kind, field) for value in values]


def parse_filter(text: Optional[str], allowed: Mapping[str, str]) -> List[Filter]:
    """Parse comma-separated filters, keeping commas inside ``in`` lists intact."""
    if text is None or (isinstance(text, str) and not text.strip()):
        return []
    if not isinstance(text, str):
        raise _bad_request("filter must be a string")

    parsed: List[Filter] = []
    for expression in _split_filter_expressions(text):
        expression = expression.strip()
        if not expression:
            raise _bad_request("Empty filter expression")

        parts = expression.split(":", 2)
        if len(parts) != 3:
            raise _bad_request("Invalid filter expression '%s'" % expression)

        field, op, raw_value = parts
        field = field.strip()
        op = op.strip()
        raw_value = raw_value.strip()

        if not field or not op:
            raise _bad_request("Invalid filter expression '%s'" % expression)
        if field not in allowed:
            raise _bad_request("Unknown filter field '%s'" % field)
        if op not in _ALL_OPERATORS:
            raise _bad_request("Unknown filter operator '%s'" % op)

        kind = allowed[field]
        if kind not in _OPERATORS_BY_KIND:
            raise _bad_request("Unsupported filter type for field '%s'" % field)
        if op not in _OPERATORS_BY_KIND[kind]:
            raise _bad_request(
                "Operator '%s' is not valid for filter field '%s'" % (op, field)
            )

        if op == "in":
            value: Any = _parse_in_values(raw_value, kind, field)
        else:
            if not raw_value:
                raise _bad_request("Missing value for filter field '%s'" % field)
            if op == "has":
                value = raw_value
            else:
                value = _parse_scalar(raw_value, kind, field)

        parsed.append(Filter(field=field, op=op, value=value, kind=kind))

    return parsed


def parse_sort(text: Optional[str], allowed: Mapping[str, str]) -> List[Tuple[str, bool]]:
    """Parse sort expressions into ``(field, descending)`` pairs."""
    if text is None or (isinstance(text, str) and not text.strip()):
        return [("name", False)] if "name" in allowed else []
    if not isinstance(text, str):
        raise _bad_request("sort must be a string")

    sorts: List[Tuple[str, bool]] = []
    for expression in text.split(","):
        expression = expression.strip()
        parts = expression.split(":")
        if len(parts) != 2:
            raise _bad_request("Invalid sort expression '%s'" % expression)

        field, direction = parts[0].strip(), parts[1].strip()
        if field not in allowed:
            raise _bad_request("Unknown sort field '%s'" % field)
        if direction not in ("asc", "desc"):
            raise _bad_request("Sort direction must be 'asc' or 'desc'")
        sorts.append((field, direction == "desc"))

    return sorts


def _matches(row: dict, criterion: Filter) -> bool:
    actual = row.get(criterion.field)

    if criterion.kind == "list":
        if actual is None:
            return False
        try:
            return criterion.value in actual
        except (TypeError, AttributeError):
            return False

    if actual is None:
        return False

    try:
        if criterion.kind == "num":
            left: Any = _coerce_number(actual)
        elif criterion.kind == "date":
            left = _coerce_date(actual)
        else:
            left = actual if isinstance(actual, str) else str(actual)
    except (InvalidOperation, ValueError, TypeError, OverflowError):
        return False

    right = criterion.value
    op = criterion.op

    try:
        if op == "eq":
            return left == right
        if op == "cieq":
            return left.casefold() == str(right).casefold()
        if op == "neq":
            return left != right
        if op == "in":
            return left in right
        if op == "gt":
            return left > right
        if op == "gte":
            return left >= right
        if op == "lt":
            return left < right
        if op == "lte":
            return left <= right
    except (InvalidOperation, TypeError, ValueError):
        return False
    return False


def _sort_key(value: Any) -> Tuple[Any, Any, Any, Any]:
    if value is None:
        return (1, 0, 0, "")

    if isinstance(value, (bool, int, float, Decimal)):
        try:
            return (0, 0, _coerce_number(value), "")
        except (InvalidOperation, ValueError, TypeError):
            pass

    if isinstance(value, (datetime, date)):
        try:
            return (0, 1, _coerce_date(value).timestamp(), "")
        except (ValueError, TypeError, OverflowError, OSError):
            pass

    return (0, 2, 0, str(value).casefold())


def apply_query(
    rows: List[dict],
    filters: Sequence[Filter],
    sorts: Sequence[Tuple[str, bool]],
    size: int,
    number: int,
) -> Tuple[List[dict], int]:
    """Filter, stably sort, and paginate plain dictionary rows."""
    filtered = [
        row
        for row in rows
        if all(_matches(row, criterion) for criterion in (filters or []))
    ]

    # Stable sorts applied from the least significant key to the most
    # significant key support independent ascending/descending directions.
    for field, descending in reversed(list(sorts or [])):
        filtered.sort(
            key=lambda row, field_name=field: _sort_key(row.get(field_name)),
            reverse=descending,
        )

    total = len(filtered)
    start = (number - 1) * size
    return filtered[start:start + size], total


def paged(
    plural: str,
    singular: str,
    page_rows: List[dict],
    total: int,
    size: int,
    number: int,
) -> dict:
    """Build a list response with string-valued pagination attributes."""
    return {
        "pagination": {
            "pageNumber": str(number),
            "pageSize": str(size),
            "totalAvailable": str(total),
        },
        plural: {singular: list(page_rows)},
    }


def _server_error_shape(exc: ServerError) -> Tuple[int, str, str]:
    status = getattr(exc, "status", 500)
    if status in (400, 413, 422):
        return 400, "400000", "Bad Request"
    if status == 401:
        return 401, "401002", "Unauthorized"
    if status == 403:
        return 403, "403002", "Forbidden"
    if status == 404:
        return 404, "404000", "Not Found"
    if status == 409:
        return 409, "409000", "Conflict"
    if status == 503:
        return 503, "503000", "Service Unavailable"
    return 500, "500000", "Internal Server Error"


def _error_response(request: Request, exc: RestError) -> JSONResponse:
    # get_db uses this same marker to roll back work flushed before an error.
    request.scope[_HANDLED_ERROR_KEY] = True
    return JSONResponse(
        status_code=exc.status,
        content=error_body(exc.status, exc.code, exc.summary, exc.detail),
    )


class RestRoute(APIRoute):
    """Negotiate XML/JSON and convert service failures to the error envelope."""

    def get_route_handler(self):
        original_handler = super().get_route_handler()

        async def handler(request: Request):
            # These imports are deliberately lazy: errors.py imports RestError
            # from this module, and importing it here avoids a module cycle.
            from chartlane.rest.errors import hint_from_path, not_found
            from chartlane.rest.xml import from_tsrequest, to_tsresponse

            def with_path_hint(exc: RestError) -> RestError:
                if exc.status == 404 and exc.code == "404000":
                    hint = hint_from_path(request.url.path)
                    if hint is not None:
                        return not_found(hint[0], hint[1])
                return exc

            try:
                content_type = request.headers.get("content-type", "").lower()
                if "xml" in content_type and "multipart" not in content_type:
                    try:
                        raw_body = await request.body()
                        # TSC sends e.g. sign-out with an empty body and an XML content type: that is "no body"
                        converted = from_tsrequest(raw_body.decode("utf-8")) if raw_body.strip() else {}
                        json_body = json.dumps(converted).encode("utf-8")
                    except Exception:
                        # lxml reports malformed XML, forbidden DTDs, and
                        # unresolved entities through several exception types.
                        raise _bad_request("Malformed XML request body") from None

                    # FastAPI reads the cached Starlette body. Replace it and
                    # make the scope look like the equivalent JSON request so
                    # endpoint handlers only ever receive JSON-shaped dicts.
                    request._body = json_body
                    request.__dict__.pop("_json", None)
                    headers = [
                        (name, value)
                        for name, value in request.scope.get("headers", [])
                        if name.lower() not in (b"content-type", b"content-length")
                    ]
                    headers.append((b"content-type", b"application/json"))
                    headers.append(
                        (b"content-length", str(len(json_body)).encode("ascii"))
                    )
                    request.scope["headers"] = headers

                    # Reading content-type above may have cached a Headers
                    # object backed by the old scope list. Discard that cache
                    # so FastAPI also sees the replacement JSON content type;
                    # otherwise it treats the converted body as raw XML bytes
                    # and body validation fails with a 422 response.
                    request.__dict__.pop("_headers", None)

                response = await original_handler(request)
            except RestError as exc:
                response = _error_response(request, with_path_hint(exc))
            except ServerError as exc:
                status, code, summary = _server_error_shape(exc)
                mapped = RestError(status, code, summary, exc.detail)
                response = _error_response(request, with_path_hint(mapped))

            fields = request.query_params.get("fields")
            if (
                fields
                and isinstance(response, JSONResponse)
                and response.status_code == 200
                and response.body
            ):
                from chartlane.rest.projection import project_fields

                projected = json.dumps(
                    project_fields(json.loads(response.body.decode("utf-8")), fields)
                ).encode("utf-8")
                response.body = projected
                response.headers["content-length"] = str(len(projected))

            accept = request.headers.get("accept", "").lower()
            if (
                "application/json" not in accept
                and isinstance(response, JSONResponse)
                and response.status_code not in (204, 304)
                and response.body
            ):
                payload = json.loads(response.body.decode("utf-8"))
                xml_body = to_tsresponse(payload).encode("utf-8")
                response.body = xml_body
                response.media_type = "application/xml; charset=UTF-8"
                response.headers["content-type"] = "application/xml; charset=UTF-8"
                response.headers["content-length"] = str(len(xml_body))

            return response

        return handler


class _RestRouter(APIRouter):
    """Ensure routes included from plain sub-routers also use RestRoute."""

    def add_api_route(self, *args: Any, **kwargs: Any) -> Any:
        kwargs["route_class_override"] = RestRoute
        return super().add_api_route(*args, **kwargs)


def _validate_version(version: str = Path(...)) -> None:
    if not _VERSION_RE.fullmatch(version):
        raise _bad_request("Invalid API version; expected a value such as '3.22'")


def make_rest_router() -> APIRouter:
    """Create the versioned REST router with consistent error handling."""
    return _RestRouter(
        prefix="/api/{version}",
        route_class=RestRoute,
        dependencies=[Depends(_validate_version)],
    )


def _credentials_error() -> RestError:
    return RestError(
        401,
        "401002",
        "Unauthorized",
        "Invalid or missing credentials",
    )


def rest_current(request: Request, db: Session = Depends(get_db)) -> Current:
    """Resolve the signed-in user exclusively from the X-Tableau-Auth header."""
    try:
        token = request.headers.get("X-Tableau-Auth")
        if not token or not token.strip():
            raise ValueError("missing token")
        token = token.strip()

        verified = security.verify_token(db, token, get_settings())
        if verified is None:
            raise ValueError("invalid token")
        user, site_id, auth_session = verified

        site = db.get(models.Site, site_id)
        if site is None:
            raise ValueError("unknown site")
        principal = access.principal_for(db, user, site_id)
        if principal is None:
            raise ValueError("no principal")
    except ServiceUnavailable:
        raise
    except (OperationalError, PoolTimeoutError) as exc:
        raise ServiceUnavailable(security.DB_BUSY_MESSAGE) from exc
    except Exception:
        raise _credentials_error() from None

    return Current(
        user=user,
        site=site,
        principal=principal,
        session=auth_session,
    )


def site_guard(cur: Current, site_id: str) -> None:
    """Reject a path site that differs from the site bound to the token."""
    try:
        matches = int(site_id) == int(cur.site.id)
    except (TypeError, ValueError, AttributeError):
        matches = False

    if not matches:
        raise RestError(
            403,
            "403002",
            "Forbidden",
            "The site in the path does not match the token's site",
        )


def iso(value: Optional[datetime]) -> Optional[str]:
    """Format a datetime as second-precision UTC ISO-8601."""
    if value is None:
        return None
    if value.tzinfo is not None and value.utcoffset() is not None:
        value = value.astimezone(timezone.utc)
    return value.strftime("%Y-%m-%dT%H:%M:%SZ")
