# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Abstract syntax tree nodes for calculated-field formulas."""

from dataclasses import dataclass, fields
from typing import Any, Iterator, List, Optional, Tuple, Union


class Node:
    """Base class for all formula AST nodes."""

    pos: int


@dataclass
class Num(Node):
    value: Union[int, float]
    pos: int = 0


@dataclass
class Str(Node):
    value: str
    pos: int = 0


@dataclass
class Bool(Node):
    value: bool
    pos: int = 0


@dataclass
class Null(Node):
    pos: int = 0


@dataclass
class Field(Node):
    name: str
    source: Optional[str] = None
    pos: int = 0


@dataclass
class Param(Node):
    name: str
    pos: int = 0


@dataclass
class Call(Node):
    name: str
    args: List[Node]
    pos: int = 0


@dataclass
class BinOp(Node):
    op: str
    left: Node
    right: Node
    pos: int = 0


@dataclass
class Unary(Node):
    op: str
    operand: Node
    pos: int = 0


@dataclass
class In(Node):
    expr: Node
    items: List[Node]
    negate: bool = False
    pos: int = 0


@dataclass
class If(Node):
    branches: List[Tuple[Node, Node]]
    else_: Optional[Node]
    pos: int = 0


@dataclass
class Case(Node):
    expr: Optional[Node]
    whens: List[Tuple[Node, Node]]
    else_: Optional[Node]
    pos: int = 0


@dataclass
class LOD(Node):
    kind: str
    dims: List[Node]
    expr: Node
    pos: int = 0


def _walk_value(value: Any) -> Iterator[Node]:
    if isinstance(value, Node):
        yield from walk(value)
    elif isinstance(value, (list, tuple)):
        for item in value:
            yield from _walk_value(item)


def walk(node: Node) -> Iterator[Node]:
    """Yield *node* and all descendants in depth-first, pre-order order."""

    yield node
    for field in fields(node):
        if field.name == "pos":
            continue
        yield from _walk_value(getattr(node, field.name))


__all__ = [
    "Node",
    "Num",
    "Str",
    "Bool",
    "Null",
    "Field",
    "Param",
    "Call",
    "BinOp",
    "Unary",
    "In",
    "If",
    "Case",
    "LOD",
    "walk",
]
