# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Dependency-cycle detection for calculated fields."""

from typing import Dict, Iterable, List, Mapping, Optional, Set, Tuple

__all__ = ["find_cycles"]


def _read_ref(text: str, start: int) -> Optional[Tuple[int, str]]:
    """Read a bracketed reference, returning its end and unescaped name."""
    chars: List[str] = []
    i = start + 1
    while i < len(text):
        if text[i] == "]":
            if i + 1 < len(text) and text[i + 1] == "]":
                chars.append("]")
                i += 2
                continue
            return i + 1, "".join(chars)
        chars.append(text[i])
        i += 1
    return None


def _skip_string(text: str, start: int) -> int:
    quote = text[start]
    i = start + 1
    while i < len(text):
        if text[i] == "\\":
            i = min(i + 2, len(text))
        elif text[i] == quote:
            if i + 1 < len(text) and text[i + 1] == quote:
                i += 2
            else:
                return i + 1
        else:
            i += 1
    return len(text)


def _references(formula: str) -> List[str]:
    """Extract bare bracketed references outside strings and comments."""
    refs: List[str] = []
    i = 0
    size = len(formula)

    while i < size:
        char = formula[i]

        if char in ("'", '"'):
            i = _skip_string(formula, i)
            continue

        if char == "/" and i + 1 < size and formula[i + 1] == "/":
            i += 2
            while i < size and formula[i] not in "\r\n":
                i += 1
            continue

        if char == "/" and i + 1 < size and formula[i + 1] == "*":
            close = formula.find("*/", i + 2)
            i = size if close < 0 else close + 2
            continue

        if char == "[":
            parsed = _read_ref(formula, i)
            if parsed is None:
                i += 1
                continue

            end, name = parsed
            cursor = end
            qualified = False

            # Qualified references, including [Parameters].[X], are not bare
            # calculated-field references. Consume the whole qualification so
            # its later parts are not mistaken for bare references either.
            while (
                cursor + 1 < size
                and formula[cursor] == "."
                and formula[cursor + 1] == "["
            ):
                following = _read_ref(formula, cursor + 1)
                if following is None:
                    break
                qualified = True
                cursor = following[0]

            if not qualified:
                refs.append(name)
            i = cursor
            continue

        i += 1

    return refs


def _strong_components(
    graph: Dict[str, Set[str]], ordered: Dict[str, List[str]]
) -> List[List[str]]:
    """Kosaraju's algorithm, iterative to avoid recursion-depth limits."""
    seen: Set[str] = set()
    finish: List[str] = []

    for root in sorted(graph):
        if root in seen:
            continue
        seen.add(root)
        stack = [(root, iter(ordered[root]))]
        while stack:
            node, neighbours = stack[-1]
            try:
                following = next(neighbours)
            except StopIteration:
                finish.append(node)
                stack.pop()
                continue
            if following not in seen:
                seen.add(following)
                stack.append((following, iter(ordered[following])))

    reverse: Dict[str, List[str]] = {name: [] for name in graph}
    for name, targets in graph.items():
        for target in targets:
            reverse[target].append(name)

    seen.clear()
    components: List[List[str]] = []
    for root in reversed(finish):
        if root in seen:
            continue
        seen.add(root)
        component: List[str] = []
        stack = [root]
        while stack:
            node = stack.pop()
            component.append(node)
            for following in reverse[node]:
                if following not in seen:
                    seen.add(following)
                    stack.append(following)
        components.append(component)

    return components


def _component_cycles(
    component: List[str], ordered: Dict[str, List[str]]
) -> List[List[str]]:
    """Enumerate simple directed cycles, starting each at its least name."""
    members = set(component)
    cycles: List[List[str]] = []

    for start in sorted(members):
        # Restricting the search to names >= start makes start the unique
        # canonical rotation of every cycle found in this search.
        allowed = {name for name in members if name >= start}
        path = [start]
        on_path = {start}
        stack = [
            (start, (name for name in ordered[start] if name in allowed))
        ]

        while stack:
            node, neighbours = stack[-1]
            try:
                following = next(neighbours)
            except StopIteration:
                stack.pop()
                on_path.remove(path.pop())
                continue

            if following == start:
                cycles.append(list(path))
            elif following not in on_path:
                path.append(following)
                on_path.add(following)
                stack.append(
                    (
                        following,
                        (name for name in ordered[following] if name in allowed),
                    )
                )

    return cycles


def find_cycles(calcs: Iterable[Mapping[str, str]]) -> List[List[str]]:
    """Return every simple reference cycle once, in deterministic order."""
    items = list(calcs)
    names = {calc["name"] for calc in items}
    graph: Dict[str, Set[str]] = {name: set() for name in names}

    for calc in items:
        name = calc["name"]
        graph[name].update(
            ref for ref in _references(calc["formula"]) if ref in names
        )

    ordered = {name: sorted(targets) for name, targets in graph.items()}
    cycles: List[List[str]] = []

    for component in _strong_components(graph, ordered):
        if len(component) == 1:
            only = component[0]
            if only not in graph[only]:
                continue
        cycles.extend(_component_cycles(component, ordered))

    cycles.sort()
    return cycles
