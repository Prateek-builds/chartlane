# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Compile one logical table of a physical data model into a SELECT."""

from dataclasses import dataclass
from typing import Any, Callable, Dict, Iterable, List, Mapping, Optional, Tuple

import sqlglot
from sqlglot import expressions as exp

from chartlane.compiler.funcdef import Ctx
from chartlane.compiler.translate import translate_formula
from chartlane.data.model_union import union_columns, union_select


Table = Mapping[str, Any]
ColumnsOf = Callable[[Table], Iterable[Any]]
ColumnMetadata = Tuple[str, str]

__all__ = ["logical_sql"]


_JOIN_TYPES = {
    "inner": "INNER JOIN",
    "left": "LEFT JOIN",
    "right": "RIGHT JOIN",
    "full": "FULL OUTER JOIN",
}

_JOIN_OPERATORS = {
    "=": exp.EQ,
    "<": exp.LT,
    ">": exp.GT,
    "<=": exp.LTE,
    ">=": exp.GTE,
    "!=": exp.NEQ,
}


@dataclass
class _Side:
    """One relation participating in the logical table."""

    relation_id: str
    name: str
    alias: str
    columns: Optional[List[ColumnMetadata]]
    relation: str


def _identifier(name: str) -> exp.Identifier:
    return exp.Identifier(this=name, quoted=True)


def _qualified_column(name: str, alias: str) -> exp.Column:
    # Construct the column directly so dots in a name remain part of the name.
    return exp.Column(this=_identifier(name), table=_identifier(alias))


def _alias(expression: exp.Expression, name: str) -> exp.Alias:
    return exp.Alias(this=expression, alias=_identifier(name))


def _table_relation(table_name: str) -> exp.Table:
    """Quote every component of a table, schema.table, or catalog.schema.table."""
    parts = table_name.split(".")
    if len(parts) > 3:
        raise ValueError("physical table names support at most catalog.schema.table")

    identifiers = [_identifier(part) for part in parts]
    arguments: Dict[str, Any] = {"this": identifiers[-1]}
    if len(identifiers) >= 2:
        arguments["db"] = identifiers[-2]
    if len(identifiers) == 3:
        arguments["catalog"] = identifiers[-3]
    return exp.Table(**arguments)


def _physical_relation(table: Table, dialect: str) -> str:
    if "custom_sql" in table:
        # custom SQL is native to its database (MySQL @variables, hints, Trino-only functions): it is bound untouched, never parsed and re-rendered
        return "(%s)" % str(table["custom_sql"]).strip().rstrip(";")
    return _table_relation(str(table["table"])).sql(dialect=dialect)


def _column_metadata(table: Table, columns_of: ColumnsOf) -> List[ColumnMetadata]:
    """Accept plain names or (name, ChartLane type) metadata tuples."""
    columns: List[ColumnMetadata] = []
    for column in columns_of(table):
        if isinstance(column, str):
            columns.append((column, "string"))
        else:
            columns.append((str(column[0]), str(column[1])))
    return columns


def _union_metadata(
    union: Mapping[str, Any],
    tables_by_id: Mapping[str, Table],
    columns_of: ColumnsOf,
) -> Optional[List[ColumnMetadata]]:
    names = union_columns(union, tables_by_id, columns_of)
    if names is None:
        return None

    types: Dict[str, str] = {}
    for table_id in union.get("tables", []):
        for name, data_type in _column_metadata(tables_by_id[table_id], columns_of):
            types.setdefault(name, data_type)

    return [(name, types.get(name, "string")) for name in names]


def _make_side(
    relation_id: str,
    alias: str,
    tables_by_id: Mapping[str, Table],
    unions_by_id: Mapping[str, Mapping[str, Any]],
    columns_of: ColumnsOf,
    dialect: str,
) -> _Side:
    if relation_id in tables_by_id:
        table = tables_by_id[relation_id]
        relation = _physical_relation(table, dialect)
        columns = _column_metadata(table, columns_of)
        name = str(table.get("name") or relation_id)
    elif relation_id in unions_by_id:
        union = unions_by_id[relation_id]
        # Build the union even when its columns are unknown. In particular, this
        # gives wildcard unions on non-DuckDB targets their clear dialect error.
        union_sql = union_select(union, tables_by_id, columns_of, dialect)
        # union_select has already rendered the set operation for this dialect.
        # Keeping it as text also avoids sqlglot 30 losing branch FROM clauses
        # when a parsed Union is placed directly inside a new Subquery node.
        relation = f"({union_sql})"
        columns = _union_metadata(union, tables_by_id, columns_of)
        name = str(union.get("name") or relation_id)
    else:
        raise ValueError(f"unknown table or union {relation_id}")

    return _Side(
        relation_id=relation_id,
        name=name,
        alias=alias,
        columns=columns,
        relation=relation,
    )


def _relation_sql(side: _Side, dialect: str) -> str:
    alias = _identifier(side.alias).sql(dialect=dialect)
    return f"{side.relation} AS {alias}"


def _projections(sides: Iterable[_Side]) -> List[exp.Expression]:
    """Project every known column, renaming later case-insensitive duplicates."""
    projections: List[exp.Expression] = []
    seen = set()

    for side in sides:
        if side.columns is None:
            # Wildcard file unions do not expose their schema to the model.
            projections.append(
                exp.Column(this=exp.Star(), table=_identifier(side.alias))
            )
            continue

        for name, _ in side.columns:
            key = name.casefold()
            output_name = name if key not in seen else f"{name} ({side.name})"
            seen.add(key)
            projections.append(
                _alias(_qualified_column(name, side.alias), output_name)
            )

    return projections


def _ordered_left_sides(join: Mapping[str, Any], sides: List[_Side]) -> List[_Side]:
    preferred = next(
        (side for side in sides if side.relation_id == join.get("left")), None
    )
    if preferred is None:
        return list(sides)
    return [preferred] + [side for side in sides if side is not preferred]


def _is_formula(value: Any) -> bool:
    return isinstance(value, Mapping) and "formula" in value


def _translated_expression(value: Any) -> exp.Expression:
    """Unwrap the expression when a compiler version also returns its type."""
    if isinstance(value, exp.Expression):
        return value

    for attribute in ("expression", "expr", "e", "ast", "node", "sql"):
        candidate = getattr(value, attribute, None)
        if isinstance(candidate, exp.Expression):
            return candidate

    if isinstance(value, (tuple, list)):
        for candidate in value:
            if isinstance(candidate, exp.Expression):
                return candidate

    raise TypeError("translate_formula did not return a sqlglot expression")


def _formula_expression(
    formula: str, side: _Side, dialect: str
) -> exp.Expression:
    fields = (
        {name: data_type for name, data_type in side.columns}
        if side.columns is not None
        else {}
    )
    translated = translate_formula(formula, Ctx(fields=fields, dialect=dialect))
    expression = _translated_expression(translated).copy()

    def qualify(node: exp.Expression) -> exp.Expression:
        if isinstance(node, exp.Column) and not node.table:
            node.set("table", _identifier(side.alias))
            if isinstance(node.this, exp.Identifier):
                node.this.set("quoted", True)
        return node

    return expression.transform(qualify)


def _left_expression(
    specification: Any, sides: List[_Side], dialect: str
) -> exp.Expression:
    if _is_formula(specification):
        if not sides:
            raise ValueError("a left join calculation needs a left table")
        return _formula_expression(str(specification["formula"]), sides[0], dialect)

    field = str(specification)
    for index, side in enumerate(sides):
        if side.columns is None:
            # A preferred wildcard side has no schema to validate against.
            if index == 0:
                return _qualified_column(field, side.alias)
            continue
        if any(name == field for name, _ in side.columns):
            return _qualified_column(field, side.alias)

    raise ValueError(f"unknown left join column {field}")


def _right_expression(
    specification: Any, joining: _Side, dialect: str
) -> exp.Expression:
    if _is_formula(specification):
        return _formula_expression(str(specification["formula"]), joining, dialect)

    field = str(specification)
    if joining.columns is not None and not any(
        name == field for name, _ in joining.columns
    ):
        raise ValueError(f"unknown right join column {field}")
    return _qualified_column(field, joining.alias)


def _join_condition(
    join: Mapping[str, Any],
    previous_sides: List[_Side],
    joining: _Side,
    dialect: str,
) -> Optional[exp.Expression]:
    left_sides = _ordered_left_sides(join, previous_sides)
    condition: Optional[exp.Expression] = None

    for clause in join.get("on", []):
        operator = clause.get("op")
        if operator not in _JOIN_OPERATORS:
            raise ValueError(f"unsupported join operator {operator}")

        left = _left_expression(clause.get("left"), left_sides, dialect)
        right = _right_expression(clause.get("right"), joining, dialect)
        comparison = _JOIN_OPERATORS[operator](this=left, expression=right)
        condition = (
            comparison
            if condition is None
            else exp.And(this=condition, expression=comparison)
        )

    return condition


def _numeric_type(data_type: str) -> bool:
    text = str(data_type).lower()
    return any(word in text for word in ("int", "real", "float", "double", "decimal", "numeric", "number", "long"))


def _pivot_side(side: _Side, pivots: Iterable[Mapping[str, Any]], dialect: str) -> _Side:
    """Turn columns into rows: one row per pivoted column holding its name and its value (Tableau's Pivot).

    Written as UNION ALL, which every dialect runs (DuckDB, PostgreSQL, Trino, ...) with the same result as UNPIVOT. Values of
    different types are cast to text so the branches line up."""
    for pivot in pivots:
        if side.columns is None:
            raise ValueError("a pivot needs the table's columns, which are unknown here")
        known = {name: data_type for name, data_type in side.columns}
        picked = [str(column) for column in pivot.get("columns") or []]
        if not picked:
            raise ValueError("a pivot needs at least one column")
        missing = [column for column in picked if column not in known]
        if missing:
            raise ValueError("unknown pivot column %s" % missing[0])
        names_field = str(pivot.get("names") or "Pivot Field Names")
        values_field = str(pivot.get("values") or "Pivot Field Values")
        keep = [name for name, _ in side.columns if name not in picked]
        if names_field in keep or values_field in keep or names_field == values_field:
            raise ValueError("pivot field names clash with existing columns")
        kinds = {_numeric_type(known[column]) for column in picked}
        uniform = len({str(known[column]) for column in picked}) == 1 or kinds == {True}
        value_type = known[picked[0]] if uniform else "string"
        selects = []
        for column in picked:
            value = _qualified_column(column, "p")
            if not uniform:
                value = exp.Cast(this=value, to=exp.DataType.build("VARCHAR"))
            projections = [_alias(_qualified_column(name, "p"), name) for name in keep]
            projections.append(_alias(exp.Literal.string(column), names_field))
            projections.append(_alias(value, values_field))
            selects.append(
                "SELECT %s FROM %s AS p"
                % (", ".join(item.sql(dialect=dialect) for item in projections), side.relation)
            )
        side = _Side(
            relation_id=side.relation_id,
            name=side.name,
            alias=side.alias,
            columns=[(name, known[name]) for name in keep] + [(names_field, "string"), (values_field, value_type)],
            relation="(" + " UNION ALL ".join(selects) + ")",
        )
    return side


def _root_with_loose_unions(
    physical: Mapping[str, Any],
    tables_by_id: Mapping[str, Table],
    unions_by_id: Dict[str, Mapping[str, Any]],
) -> str:
    """The id the logical table is built on.

    A union the editor created but no join (or the root) references stacks its tables UNDER the root table, like Tableau's
    "New Union" on the canvas: the root becomes a synthetic union of the root table and the loose unions' tables."""
    root_id = physical["root"]
    used = {root_id}
    for join in physical.get("joins", []):
        used.add(join.get("left"))
        used.add(join.get("right"))
    loose = [
        union
        for union in physical.get("unions", [])
        if union["id"] not in used and "wildcard" not in union and union.get("tables")
    ]
    if not loose or root_id not in tables_by_id:
        return root_id
    members = [root_id]
    for union in loose:
        members.extend(table_id for table_id in union["tables"] if table_id not in members)
    if len(members) == 1:
        return root_id
    synthetic_id = "__root_union__"
    unions_by_id[synthetic_id] = {
        "id": synthetic_id,
        "name": str(tables_by_id[root_id].get("name") or root_id),
        "tables": members,
        "addSourceColumn": any(bool(union.get("addSourceColumn")) for union in loose),
    }
    return synthetic_id


def logical_sql(
    model: Mapping[str, Any],
    logical_id: str,
    columns_of: ColumnsOf,
    dialect: str = "duckdb",
) -> str:
    """Return the SELECT for one logical table, including joins and unions."""
    logical = next(
        (
            item
            for item in model.get("logical", [])
            if item.get("id") == logical_id
        ),
        None,
    )
    if logical is None:
        raise ValueError(f"unknown logical table {logical_id}")

    physical = logical["physical"]
    tables_by_id = {table["id"]: table for table in model.get("tables", [])}
    unions_by_id = {
        union["id"]: union for union in physical.get("unions", [])
    }
    root_id = _root_with_loose_unions(physical, tables_by_id, unions_by_id)

    root = _make_side(
        root_id,
        "t0",
        tables_by_id,
        unions_by_id,
        columns_of,
        dialect,
    )
    pivots = physical.get("pivots") or []
    if pivots:
        root = _pivot_side(root, pivots, dialect)
    sides = [root]
    compiled_joins: List[str] = []

    for index, join in enumerate(physical.get("joins", []), start=1):
        join_type = str(join.get("type")).lower()
        if join_type not in _JOIN_TYPES:
            raise ValueError(f"unsupported join type {join.get('type')}")

        joining = _make_side(
            join["right"],
            f"t{index}",
            tables_by_id,
            unions_by_id,
            columns_of,
            dialect,
        )
        condition = _join_condition(join, sides, joining, dialect)

        join_sql = f"{_JOIN_TYPES[join_type]} {_relation_sql(joining, dialect)}"
        if condition is not None:
            join_sql += f" ON {condition.sql(dialect=dialect)}"
        compiled_joins.append(join_sql)
        sides.append(joining)

    if len(sides) == 1 and root.columns is None:
        projections: List[exp.Expression] = [exp.Star()]
    else:
        projections = _projections(sides)

    projection_sql = ", ".join(
        projection.sql(dialect=dialect) for projection in projections
    )
    query = f"SELECT {projection_sql} FROM {_relation_sql(root, dialect)}"
    if compiled_joins:
        query += " " + " ".join(compiled_joins)
    return query
