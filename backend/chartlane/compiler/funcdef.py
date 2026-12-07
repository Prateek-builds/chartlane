# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Function definition plumbing shared by every fn_*.py module."""
import datetime
from dataclasses import dataclass, field
from typing import Any, Callable, Dict, List, Optional, Tuple

import sqlglot
from sqlglot import exp

SCALAR, AGGREGATE, TABLECALC = "scalar", "aggregate", "tablecalc"


@dataclass
class WindowSpec:
    """Result-layer addressing for table calcs. partition_by: column exps; order_by: (column exp, desc) pairs."""
    partition_by: List[exp.Expression] = field(default_factory=list)
    order_by: List[Tuple[exp.Expression, bool]] = field(default_factory=list)
    peers: bool = False        # atLevel: rows that tie on the (truncated) ordering share one result (RANGE instead of ROWS frames)


@dataclass
class Ctx:
    fields: Dict[str, str] = field(default_factory=dict)            # field name -> type
    calcs: Dict[str, str] = field(default_factory=dict)             # calc name -> formula
    params: Dict[str, Tuple[str, Any]] = field(default_factory=dict)  # param name -> (type, value)
    dialect: str = "duckdb"
    column: Optional[Callable[[str], exp.Expression]] = None        # field name -> sql exp (default: quoted column)
    lod_hook: Optional[Callable] = None     # (kind, dims: List[Typed], inner: Typed) -> exp.Expression
    agg_hook: Optional[Callable] = None     # result mode (table calcs): (Typed agg) -> exp.Expression column ref
    window: Optional[WindowSpec] = None     # set while building table-calc functions
    arg_types: List[str] = field(default_factory=list)   # type names of the arguments of the function being built (set by the translator)
    arg_nodes: List[Any] = field(default_factory=list)   # AST nodes of the arguments (table-calc builds read e.g. the aggregate name inside TOTAL(AVG(x)))
    start_of_week: str = "sunday"                         # data source default first day of the week (explicit DATETRUNC/DATEPART/DATEDIFF arguments win)
    set_fields: Any = field(default_factory=set)         # names of data source sets: boolean in calcs, shown as In/Out on a shelf
    fiscal_year_start: int = 1                            # month (1-12) the fiscal year starts; shifts year/quarter parts and truncation
    field_meta: Any = field(default_factory=dict)        # datasources[].fields: per-field type / role / defaultAgg / aliases
    target_dialect: str = ""                # the database the compiled DuckDB-flavoured SQL is rendered for (RenderingEngine.target); "" = run as is
    row_level: bool = False                 # Aggregate Measures off (sheet.aggregateMeasures == false): measure pills are row-level values, no GROUP BY
    viewer: Any = None                      # chartlane.identity.ViewerContext of the signed-in user (USERNAME(), ISMEMBEROF() ...)


@dataclass
class FuncDef:
    name: str
    category: str       # String|Number|Date|Logical|Type Conversion|Aggregate|Table Calculation|User|Regex
    syntax: str         # e.g. "LEFT(string, num_chars)"
    description: str
    min_args: int
    max_args: Optional[int]     # None = unbounded
    ret: str            # string|integer|real|date|datetime|boolean|unknown, or "arg0" (type of first arg)
    build: Callable[[List[exp.Expression], "Ctx"], exp.Expression]
    kind: str = SCALAR
    ret_fn: Optional[Callable[[List[str]], str]] = None   # arg types -> result type, when `ret` alone is not enough


def reg(table: Dict[str, FuncDef], name, category, syntax, description, min_args, max_args, ret, build, kind=SCALAR,
        ret_fn=None):
    """Register a function. `ret` is the static result type ("arg0" = type of the first argument); `ret_fn`, when given,
    computes the result type from the argument types (e.g. DATEADD: date in, date out)."""
    table[name.upper()] = FuncDef(name.upper(), category, syntax, description, min_args, max_args, ret, build, kind, ret_fn)


def lit(value) -> exp.Expression:
    """Python value -> sqlglot literal."""
    if value is None:
        return exp.Null()
    if isinstance(value, bool):
        return exp.Boolean(this=value)
    if isinstance(value, datetime.datetime):
        return exp.Cast(this=exp.Literal.string(value.isoformat(sep=" ")), to=exp.DataType.build("TIMESTAMP"))
    if isinstance(value, datetime.date):
        return exp.Cast(this=exp.Literal.string(value.isoformat()), to=exp.DataType.build("DATE"))
    if isinstance(value, (int, float)):
        return exp.Literal.number(value) if value >= 0 else exp.Neg(this=exp.Literal.number(-value))
    return exp.Literal.string(str(value))


def sql_template(template: str, *args: exp.Expression) -> exp.Expression:
    """Parse a DuckDB-dialect SQL expression template where {0}, {1}... are replaced by the given expressions."""
    marks = {"__a%d__" % i: a for i, a in enumerate(args)}
    t = template
    for i in range(len(args)):
        t = t.replace("{%d}" % i, "__a%d__" % i)
    tree = sqlglot.parse_one(t, read="duckdb")

    def sub(node):
        if isinstance(node, exp.Column) and not node.table and node.name in marks:
            return exp.Paren(this=marks[node.name].copy())
        return node

    return tree.transform(sub)
