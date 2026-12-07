# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Deterministic, self-contained SVG previews for ChartLane workbooks."""

import math
import zlib
from typing import Any, List, Sequence, Tuple
from xml.sax.saxutils import escape


_PALETTE = (
    "#3b6fd4",
    "#e08a3c",
    "#d65f6e",
    "#4da88f",
    "#7b61b5",
    "#c5a43a",
    "#4d9bc2",
    "#9a7b5f",
)
_MARK_TYPES = {
    "bar",
    "line",
    "area",
    "circle",
    "square",
    "pie",
    "text",
    "gantt",
    "automatic",
    "map",
    "shape",
}
_MASK = 0xFFFFFFFF


def _fmt(value: float) -> str:
    """Format coordinates consistently without insignificant zeroes."""
    if abs(value) < 0.0005:
        value = 0.0
    return f"{value:.2f}".rstrip("0").rstrip(".")


def _dimension(value: Any, default: int) -> int:
    try:
        result = int(value)
    except Exception:
        result = default
    return max(1, min(10000, result))


def _clean_xml_text(value: str) -> str:
    """Remove characters which cannot occur in an XML 1.0 document."""
    result: List[str] = []
    for char in value:
        code = ord(char)
        if code in (9, 10, 13):
            result.append(" ")
        elif (
            0x20 <= code <= 0xD7FF
            or 0xE000 <= code <= 0xFFFD
            or 0x10000 <= code <= 0x10FFFF
        ):
            result.append(char)
    return "".join(result)


def _content_parts(content: Any) -> Tuple[str, Any, Any]:
    if not isinstance(content, dict):
        return "Workbook", None, None

    raw_name = content.get("name", "Workbook")
    if isinstance(raw_name, str):
        name = raw_name
    elif raw_name is None:
        name = "Workbook"
    else:
        try:
            name = str(raw_name)
        except Exception:
            name = "Workbook"

    name = _clean_xml_text(name) or "Workbook"
    return name, content.get("sheets"), content.get("dashboards")


def _seed_for(name: str) -> int:
    return zlib.crc32(name.encode("utf-8", "surrogatepass")) & _MASK


def _mix(seed: int, index: int) -> int:
    """A small integer mixer used instead of stateful or random generation."""
    value = (seed + (index + 1) * 0x9E3779B9) & _MASK
    value = ((value ^ (value >> 16)) * 0x7FEB352D) & _MASK
    value = ((value ^ (value >> 15)) * 0x846CA68B) & _MASK
    return (value ^ (value >> 16)) & _MASK


def _unit(seed: int, index: int) -> float:
    return _mix(seed, index) / 4294967296.0


def _colour(seed: int, offset: int = 0) -> str:
    return _PALETTE[(seed + offset) % len(_PALETTE)]


def _points_attribute(points: Sequence[Tuple[float, float]]) -> str:
    return " ".join(f"{_fmt(x)},{_fmt(y)}" for x, y in points)


def _mark_type(sheets: Any) -> str:
    if isinstance(sheets, dict) and sheets:
        spec = next(iter(sheets.values()))
        marks = spec.get("marks") if isinstance(spec, dict) else None
        raw_type = marks.get("type") if isinstance(marks, dict) else None
        if isinstance(raw_type, str):
            candidate = raw_type.strip().lower()
            if candidate in _MARK_TYPES:
                return candidate
    return "bar"


def _baseline(parts: List[str], x: float, y: float, w: float, h: float) -> None:
    parts.append(
        f'<line x1="{_fmt(x)}" y1="{_fmt(y + h)}" '
        f'x2="{_fmt(x + w)}" y2="{_fmt(y + h)}" '
        'stroke="#cbd5e1" stroke-width="1"/>'
    )


def _bars(seed: int, x: float, y: float, w: float, h: float) -> List[str]:
    parts: List[str] = []
    count = 5
    slot = w / count
    bar_width = slot * 0.58

    for index in range(count):
        # The levels form disjoint ranges, guaranteeing five distinct heights.
        level = (seed + index * 2) % count
        fraction = 0.16 + level * 0.14 + 0.06 * _unit(seed, index)
        bar_height = h * fraction
        bar_x = x + index * slot + (slot - bar_width) / 2
        bar_y = y + h - bar_height
        radius = min(2.0, bar_width * 0.12)
        parts.append(
            f'<rect x="{_fmt(bar_x)}" y="{_fmt(bar_y)}" '
            f'width="{_fmt(bar_width)}" height="{_fmt(bar_height)}" '
            f'rx="{_fmt(radius)}" fill="{_colour(seed, index)}"/>'
        )

    _baseline(parts, x, y, w, h)
    return parts


def _chart_points(
    seed: int,
    x: float,
    y: float,
    w: float,
    h: float,
    count: int,
    variant: int,
) -> List[Tuple[float, float]]:
    points: List[Tuple[float, float]] = []
    for index in range(count):
        point_x = x + (w * index / (count - 1) if count > 1 else w / 2)
        point_y = y + h * (0.12 + 0.76 * _unit(seed, variant + index))
        points.append((point_x, point_y))
    return points


def _line_chart(
    seed: int,
    x: float,
    y: float,
    w: float,
    h: float,
    variant: int = 20,
    include_baseline: bool = True,
) -> List[str]:
    parts: List[str] = []
    points = _chart_points(seed, x, y, w, h, 6, variant)
    colour = _colour(seed, 1)
    stroke_width = max(1.2, min(w, h) * 0.018)
    radius = max(1.0, min(w, h) * 0.016)

    parts.append(
        f'<polyline points="{_points_attribute(points)}" fill="none" '
        f'stroke="{colour}" stroke-width="{_fmt(stroke_width)}" '
        'stroke-linecap="round" stroke-linejoin="round"/>'
    )
    for point_x, point_y in points:
        parts.append(
            f'<circle cx="{_fmt(point_x)}" cy="{_fmt(point_y)}" '
            f'r="{_fmt(radius)}" fill="{colour}"/>'
        )

    if include_baseline:
        _baseline(parts, x, y, w, h)
    return parts


def _area_chart(seed: int, x: float, y: float, w: float, h: float) -> List[str]:
    points = _chart_points(seed, x, y, w, h, 6, 40)
    polygon = [(x, y + h)] + points + [(x + w, y + h)]
    colour = _colour(seed)
    stroke_width = max(1.2, min(w, h) * 0.016)
    return [
        f'<polygon points="{_points_attribute(polygon)}" fill="{colour}" '
        'fill-opacity="0.55"/>',
        f'<polyline points="{_points_attribute(points)}" fill="none" '
        f'stroke="{colour}" stroke-width="{_fmt(stroke_width)}" '
        'stroke-linecap="round" stroke-linejoin="round"/>',
        f'<line x1="{_fmt(x)}" y1="{_fmt(y + h)}" '
        f'x2="{_fmt(x + w)}" y2="{_fmt(y + h)}" '
        'stroke="#cbd5e1" stroke-width="1"/>',
    ]


def _circle_chart(seed: int, x: float, y: float, w: float, h: float) -> List[str]:
    parts: List[str] = []
    for index in range(8):
        radius = min(w, h) * (0.035 + 0.025 * _unit(seed, 60 + index))
        available_w = max(0.0, w - 2 * radius)
        available_h = max(0.0, h - 2 * radius)
        centre_x = x + radius + available_w * _unit(seed, 80 + index)
        centre_y = y + radius + available_h * _unit(seed, 100 + index)
        parts.append(
            f'<circle cx="{_fmt(centre_x)}" cy="{_fmt(centre_y)}" '
            f'r="{_fmt(radius)}" fill="{_colour(seed, index)}" '
            'fill-opacity="0.85"/>'
        )
    return parts


def _square_chart(seed: int, x: float, y: float, w: float, h: float) -> List[str]:
    parts: List[str] = []
    cell_w = w / 3
    cell_h = h / 2

    for index in range(6):
        column = index % 3
        row = index // 3
        side = min(cell_w, cell_h) * (
            0.38 + 0.32 * _unit(seed, 120 + index)
        )
        centre_x = (
            x
            + (column + 0.5) * cell_w
            + (_unit(seed, 130 + index) - 0.5) * cell_w * 0.18
        )
        centre_y = (
            y
            + (row + 0.5) * cell_h
            + (_unit(seed, 140 + index) - 0.5) * cell_h * 0.18
        )
        parts.append(
            f'<rect x="{_fmt(centre_x - side / 2)}" '
            f'y="{_fmt(centre_y - side / 2)}" width="{_fmt(side)}" '
            f'height="{_fmt(side)}" fill="{_colour(seed, index)}"/>'
        )
    return parts


def _pie_chart(seed: int, x: float, y: float, w: float, h: float) -> List[str]:
    parts: List[str] = []
    centre_x = x + w / 2
    centre_y = y + h / 2
    radius = min(w, h) * 0.4
    values = [0.5 + _unit(seed, 160 + index) for index in range(5)]
    total = sum(values)
    angle = -math.pi / 2 + 2 * math.pi * _unit(seed, 159)

    for index, value in enumerate(values):
        next_angle = angle + 2 * math.pi * value / total
        start_x = centre_x + radius * math.cos(angle)
        start_y = centre_y + radius * math.sin(angle)
        end_x = centre_x + radius * math.cos(next_angle)
        end_y = centre_y + radius * math.sin(next_angle)
        large_arc = 1 if next_angle - angle > math.pi else 0
        path = (
            f"M {_fmt(centre_x)} {_fmt(centre_y)} "
            f"L {_fmt(start_x)} {_fmt(start_y)} "
            f"A {_fmt(radius)} {_fmt(radius)} 0 {large_arc} 1 "
            f"{_fmt(end_x)} {_fmt(end_y)} Z"
        )
        parts.append(
            f'<path d="{path}" fill="{_colour(seed, index)}" '
            'stroke="#f7f9fc" stroke-width="0.6"/>'
        )
        angle = next_angle

    return parts


def _text_chart(seed: int, x: float, y: float, w: float, h: float) -> List[str]:
    parts: List[str] = []
    row_h = h / 5
    thickness = max(1.0, min(5.0, row_h * 0.2))

    for index in range(5):
        centre_y = y + (index + 0.5) * row_h
        start_x = x + w * 0.1
        line_width = w * (0.35 + 0.5 * _unit(seed, 180 + index))
        colour = _colour(seed, index)
        parts.append(
            f'<rect x="{_fmt(x)}" y="{_fmt(centre_y - thickness / 2)}" '
            f'width="{_fmt(thickness)}" height="{_fmt(thickness)}" '
            f'fill="{colour}"/>'
        )
        parts.append(
            f'<line x1="{_fmt(start_x)}" y1="{_fmt(centre_y)}" '
            f'x2="{_fmt(start_x + line_width)}" y2="{_fmt(centre_y)}" '
            f'stroke="{colour}" stroke-width="{_fmt(thickness)}" '
            'stroke-linecap="round"/>'
        )
    return parts


def _gantt_chart(seed: int, x: float, y: float, w: float, h: float) -> List[str]:
    parts: List[str] = []
    rows = 4
    row_h = h / rows
    label_w = w * 0.18
    track_x = x + label_w
    track_w = w - label_w

    for index in range(rows):
        if index:
            separator_y = y + index * row_h
            parts.append(
                f'<line x1="{_fmt(x)}" y1="{_fmt(separator_y)}" '
                f'x2="{_fmt(x + w)}" y2="{_fmt(separator_y)}" '
                'stroke="#e2e8f0" stroke-width="0.8"/>'
            )

        centre_y = y + (index + 0.5) * row_h
        label_height = max(1.0, row_h * 0.14)
        label_width = label_w * (0.45 + 0.35 * _unit(seed, 200 + index))
        parts.append(
            f'<rect x="{_fmt(x)}" y="{_fmt(centre_y - label_height / 2)}" '
            f'width="{_fmt(label_width)}" height="{_fmt(label_height)}" '
            f'rx="{_fmt(label_height / 2)}" fill="#94a3b8"/>'
        )

        start = 0.38 * _unit(seed, 220 + index)
        duration = min(
            0.28 + 0.35 * _unit(seed, 240 + index),
            0.96 - start,
        )
        bar_height = max(2.0, row_h * 0.34)
        bar_x = track_x + start * track_w
        parts.append(
            f'<rect x="{_fmt(bar_x)}" y="{_fmt(centre_y - bar_height / 2)}" '
            f'width="{_fmt(duration * track_w)}" height="{_fmt(bar_height)}" '
            f'rx="{_fmt(bar_height / 2)}" fill="{_colour(seed, index)}"/>'
        )

    return parts


def _grid_chart(
    seed: int,
    x: float,
    y: float,
    w: float,
    h: float,
    kind: str,
) -> List[str]:
    parts: List[str] = []
    columns = 4
    rows = 3
    cell_w = w / columns
    cell_h = h / rows
    variant = 260 if kind == "map" else 300

    for row in range(rows):
        for column in range(columns):
            index = row * columns + column
            opacity = 0.2 + 0.5 * _unit(seed, variant + index)
            parts.append(
                f'<rect x="{_fmt(x + column * cell_w)}" '
                f'y="{_fmt(y + row * cell_h)}" width="{_fmt(cell_w)}" '
                f'height="{_fmt(cell_h)}" fill="{_colour(seed, index)}" '
                f'fill-opacity="{_fmt(opacity)}" stroke="#ffffff" '
                'stroke-width="0.8"/>'
            )

    for column in range(1, columns):
        line_x = x + column * cell_w
        parts.append(
            f'<line x1="{_fmt(line_x)}" y1="{_fmt(y)}" '
            f'x2="{_fmt(line_x)}" y2="{_fmt(y + h)}" '
            'stroke="#ffffff" stroke-width="0.8"/>'
        )
    for row in range(1, rows):
        line_y = y + row * cell_h
        parts.append(
            f'<line x1="{_fmt(x)}" y1="{_fmt(line_y)}" '
            f'x2="{_fmt(x + w)}" y2="{_fmt(line_y)}" '
            'stroke="#ffffff" stroke-width="0.8"/>'
        )

    if kind == "map":
        radius = min(cell_w, cell_h) * 0.16
        for index in range(3):
            centre_x = (
                x + radius + (w - 2 * radius) * _unit(seed, 340 + index)
            )
            centre_y = (
                y + radius + (h - 2 * radius) * _unit(seed, 350 + index)
            )
            parts.append(
                f'<circle cx="{_fmt(centre_x)}" cy="{_fmt(centre_y)}" '
                f'r="{_fmt(radius)}" fill="{_colour(seed, index + 4)}" '
                'stroke="#ffffff" stroke-width="0.8"/>'
            )

    return parts


def _dashboard(seed: int, x: float, y: float, w: float, h: float) -> List[str]:
    """Draw a dashboard without sheets as four miniature tiles."""
    parts: List[str] = []
    gap = min(w, h) * 0.06
    tile_w = (w - gap) / 2
    tile_h = (h - gap) / 2

    for index in range(4):
        tile_x = x + (index % 2) * (tile_w + gap)
        tile_y = y + (index // 2) * (tile_h + gap)
        colour = _colour(seed, index)
        radius = min(4.0, min(tile_w, tile_h) * 0.08)
        padding = min(tile_w, tile_h) * 0.12

        parts.append(
            f'<rect x="{_fmt(tile_x)}" y="{_fmt(tile_y)}" '
            f'width="{_fmt(tile_w)}" height="{_fmt(tile_h)}" '
            f'rx="{_fmt(radius)}" fill="{colour}" fill-opacity="0.14" '
            f'stroke="{colour}" stroke-opacity="0.65" stroke-width="0.8"/>'
        )
        header_h = max(1.0, tile_h * 0.07)
        parts.append(
            f'<rect x="{_fmt(tile_x + padding)}" '
            f'y="{_fmt(tile_y + padding)}" width="{_fmt(tile_w * 0.38)}" '
            f'height="{_fmt(header_h)}" rx="{_fmt(header_h / 2)}" '
            f'fill="{colour}"/>'
        )

        body_x = tile_x + padding
        body_y = tile_y + tile_h * 0.32
        body_w = tile_w - 2 * padding
        body_h = tile_h * 0.48

        if index % 2 == 0:
            slot = body_w / 3
            for bar in range(3):
                fraction = 0.3 + 0.6 * _unit(seed, 370 + index * 3 + bar)
                bar_h = body_h * fraction
                bar_w = slot * 0.55
                bar_x = body_x + bar * slot + (slot - bar_w) / 2
                parts.append(
                    f'<rect x="{_fmt(bar_x)}" '
                    f'y="{_fmt(body_y + body_h - bar_h)}" '
                    f'width="{_fmt(bar_w)}" height="{_fmt(bar_h)}" '
                    f'fill="{colour}"/>'
                )
        else:
            points: List[Tuple[float, float]] = []
            for point in range(4):
                point_x = body_x + body_w * point / 3
                point_y = body_y + body_h * (
                    0.15 + 0.7 * _unit(seed, 390 + index * 4 + point)
                )
                points.append((point_x, point_y))
            parts.append(
                f'<polyline points="{_points_attribute(points)}" fill="none" '
                f'stroke="{colour}" stroke-width="1.2" '
                'stroke-linecap="round" stroke-linejoin="round"/>'
            )

    return parts


def _root(width: int, height: int) -> str:
    return (
        f'<svg xmlns="http://www.w3.org/2000/svg" width="{width}" '
        f'height="{height}" viewBox="0 0 {width} {height}">'
    )


def _render(content: Any, width: int, height: int) -> str:
    name, sheets, dashboards = _content_parts(content)
    seed = _seed_for(name)
    mark = _mark_type(sheets)
    has_sheets = isinstance(sheets, dict) and bool(sheets)
    has_dashboards = isinstance(dashboards, dict) and bool(dashboards)

    w = float(width)
    h = float(height)
    panel_x = w * 0.025
    panel_y = h * 0.025
    panel_w = w * 0.95
    panel_h = h * 0.95
    panel_radius = min(w, h) * 0.035

    parts = [
        _root(width, height),
        f'<rect x="0" y="0" width="{width}" height="{height}" fill="#ffffff"/>',
        f'<rect x="{_fmt(panel_x)}" y="{_fmt(panel_y)}" '
        f'width="{_fmt(panel_w)}" height="{_fmt(panel_h)}" '
        f'rx="{_fmt(panel_radius)}" fill="#f7f9fc" stroke="#d8e0ea" '
        'stroke-width="1"/>',
    ]

    chart_x = w * 0.09
    chart_y = h * 0.11
    chart_w = w * 0.82
    chart_h = h * 0.65

    if has_dashboards and not has_sheets:
        parts.extend(_dashboard(seed, chart_x, chart_y, chart_w, chart_h))
    elif mark == "line":
        parts.extend(_line_chart(seed, chart_x, chart_y, chart_w, chart_h))
    elif mark == "area":
        parts.extend(_area_chart(seed, chart_x, chart_y, chart_w, chart_h))
    elif mark == "circle":
        parts.extend(_circle_chart(seed, chart_x, chart_y, chart_w, chart_h))
    elif mark == "square":
        parts.extend(_square_chart(seed, chart_x, chart_y, chart_w, chart_h))
    elif mark == "pie":
        parts.extend(_pie_chart(seed, chart_x, chart_y, chart_w, chart_h))
    elif mark == "text":
        parts.extend(_text_chart(seed, chart_x, chart_y, chart_w, chart_h))
    elif mark == "gantt":
        parts.extend(_gantt_chart(seed, chart_x, chart_y, chart_w, chart_h))
    elif mark == "automatic":
        parts.extend(_bars(seed, chart_x, chart_y, chart_w, chart_h))
        parts.extend(
            _line_chart(
                seed,
                chart_x,
                chart_y,
                chart_w,
                chart_h,
                variant=20,
                include_baseline=False,
            )
        )
    elif mark in ("map", "shape"):
        parts.extend(
            _grid_chart(seed, chart_x, chart_y, chart_w, chart_h, mark)
        )
    else:
        parts.extend(_bars(seed, chart_x, chart_y, chart_w, chart_h))

    label = name if len(name) <= 28 else name[:27] + "…"
    font_size = max(6.0, min(10.0, h * 0.05))
    parts.append(
        f'<text x="{_fmt(w / 2)}" y="{_fmt(h * 0.91)}" '
        f'text-anchor="middle" font-family="sans-serif" '
        f'font-size="{_fmt(font_size)}" fill="#5c6675">{escape(label)}</text>'
    )
    parts.append("</svg>")
    return "".join(parts)


def _fallback(width: int, height: int) -> str:
    """A static safe preview used if malformed input defeats normal extraction."""
    w = float(width)
    h = float(height)
    seed = _seed_for("Workbook")
    parts = [
        _root(width, height),
        f'<rect x="0" y="0" width="{width}" height="{height}" fill="#ffffff"/>',
        f'<rect x="{_fmt(w * 0.025)}" y="{_fmt(h * 0.025)}" '
        f'width="{_fmt(w * 0.95)}" height="{_fmt(h * 0.95)}" '
        f'rx="{_fmt(min(w, h) * 0.035)}" fill="#f7f9fc" '
        'stroke="#d8e0ea" stroke-width="1"/>',
    ]
    for index, fraction in enumerate((0.35, 0.62, 0.48)):
        bar_h = h * 0.45 * fraction
        parts.append(
            f'<rect x="{_fmt(w * (0.25 + index * 0.18))}" '
            f'y="{_fmt(h * 0.68 - bar_h)}" width="{_fmt(w * 0.12)}" '
            f'height="{_fmt(bar_h)}" fill="{_colour(seed, index)}"/>'
        )
    parts.append(
        f'<text x="{_fmt(w / 2)}" y="{_fmt(h * 0.91)}" '
        'text-anchor="middle" font-family="sans-serif" font-size="8" '
        f'fill="#5c6675">{escape("Workbook")}</text></svg>'
    )
    return "".join(parts)


def svg_thumbnail(content: Any, width: int = 320, height: int = 200) -> str:
    """Return a deterministic SVG thumbnail without raising on bad content."""
    safe_width = _dimension(width, 320)
    safe_height = _dimension(height, 200)
    try:
        return _render(content, safe_width, safe_height)
    except Exception:
        return _fallback(safe_width, safe_height)
