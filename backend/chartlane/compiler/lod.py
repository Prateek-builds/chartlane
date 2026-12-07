# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
import re
from dataclasses import dataclass
from typing import List, Tuple

from sqlglot import exp


_LOD_VALUE_COLUMN = re.compile(r"^__lod([0-9]+)_v$")


@dataclass
class _LODSpec:
    index: int
    kind: str
    dims: List[exp.Expression]
    inner: exp.Expression
    viz_dims: List[exp.Expression]
    outer_agg: str

    @property
    def cte_name(self) -> str:
        return "__lod{}".format(self.index)

    @property
    def value_name(self) -> str:
        return "__lod{}_v".format(self.index)

    def dim_name(self, position: int) -> str:
        return "__lod{}_d{}".format(self.index, position)


class LODManager:
    """Registers LOD expressions and builds their CTEs and join keys."""

    _KINDS = ("FIXED", "INCLUDE", "EXCLUDE")
    _OUTER_AGGS = ("AVG", "SUM", "MIN", "MAX", "COUNT", "MEDIAN")

    def __init__(self, dialect: str = "duckdb"):
        self.dialect = dialect
        self._lods: List[_LODSpec] = []

    def register(self, kind, dims, inner, viz_dims=(), outer_agg="AVG") -> exp.Expression:
        kind = str(kind).upper()
        if kind not in self._KINDS:
            raise ValueError("Unknown LOD kind: {}".format(kind))

        outer_agg = str(outer_agg).upper()
        if outer_agg not in self._OUTER_AGGS:
            raise ValueError(
                "outer_agg must be one of {}".format(", ".join(self._OUTER_AGGS))
            )

        dims = dims if dims is not None else ()
        viz_dims = viz_dims if viz_dims is not None else ()
        spec = _LODSpec(
            index=len(self._lods),
            kind=kind,
            dims=[dim.copy() for dim in dims],
            inner=inner.copy(),
            viz_dims=[dim.copy() for dim in viz_dims],
            outer_agg=outer_agg,
        )
        self._lods.append(spec)
        return exp.column(spec.value_name)

    def fixed_ctes(self, src: str) -> List[Tuple[str, exp.Select]]:
        ctes: List[Tuple[str, exp.Select]] = []
        for spec in self._lods:
            if spec.kind != "FIXED":
                continue

            projections = [
                exp.alias_(dim.copy(), spec.dim_name(position))
                for position, dim in enumerate(spec.dims)
            ]
            projections.append(exp.alias_(spec.inner.copy(), spec.value_name))

            statement = exp.select(*projections).from_(src)
            statement = self._join_nested_lods(statement, spec)
            if spec.dims:
                statement = statement.group_by(
                    *[dim.copy() for dim in spec.dims]
                )
            ctes.append((spec.cte_name, statement))
        return ctes

    def fixed_joins(self) -> List[Tuple[str, List[Tuple[exp.Expression, str]]]]:
        joins: List[Tuple[str, List[Tuple[exp.Expression, str]]]] = []
        for spec in self._lods:
            if spec.kind != "FIXED":
                continue
            joins.append((spec.cte_name, self._join_keys(spec)))
        return joins

    def inex_ctes(self, src) -> List[Tuple[str, exp.Select]]:
        ctes: List[Tuple[str, exp.Select]] = []
        for spec in self._lods:
            if spec.kind == "FIXED":
                continue

            group_dims = self._group_dims(spec)
            output_dims = self._output_dims(spec, group_dims)
            dim_aliases = [
                spec.dim_name(position) for position in range(len(group_dims))
            ]

            inner_projections = [
                exp.alias_(dim.copy(), alias)
                for dim, alias in zip(group_dims, dim_aliases)
            ]
            inner_projections.append(exp.alias_(spec.inner.copy(), "v"))
            inner = exp.select(*inner_projections).from_(src)
            inner = self._join_nested_lods(inner, spec)
            if group_dims:
                inner = inner.group_by(*[dim.copy() for dim in group_dims])

            output_aliases = dim_aliases[: len(output_dims)]
            outer_projections = [
                exp.alias_(exp.column(alias), alias) for alias in output_aliases
            ]
            outer_projections.append(
                exp.alias_(self._outer_aggregate(spec.outer_agg), spec.value_name)
            )

            outer = exp.select(*outer_projections).from_(
                inner.subquery("__lod{}_inner".format(spec.index))
            )
            if output_aliases:
                outer = outer.group_by(
                    *[exp.column(alias) for alias in output_aliases]
                )
            ctes.append((spec.cte_name, outer))
        return ctes

    def inex_joins(self) -> List[Tuple[str, List[Tuple[exp.Expression, str]]]]:
        joins: List[Tuple[str, List[Tuple[exp.Expression, str]]]] = []
        for spec in self._lods:
            if spec.kind == "FIXED":
                continue
            joins.append((spec.cte_name, self._join_keys(spec)))
        return joins

    def _join_keys(
        self, spec: _LODSpec
    ) -> List[Tuple[exp.Expression, str]]:
        """Return the source expressions and CTE columns used to join a LOD."""
        if spec.kind == "FIXED":
            output_dims = list(spec.dims)
        else:
            group_dims = self._group_dims(spec)
            output_dims = self._output_dims(spec, group_dims)

        return [
            (dim.copy(), spec.dim_name(position))
            for position, dim in enumerate(output_dims)
        ]

    @staticmethod
    def _nested_lod_indices(spec: _LODSpec) -> List[int]:
        """Find earlier LOD value columns used by a LOD's dimensions or body."""
        indices = set()
        for expression in list(spec.dims) + [spec.inner]:
            for column in expression.find_all(exp.Column):
                match = _LOD_VALUE_COLUMN.fullmatch(column.name or "")
                if match is None:
                    continue
                index = int(match.group(1))
                if index < spec.index:
                    indices.add(index)
        return sorted(indices)

    def _join_nested_lods(
        self, statement: exp.Select, spec: _LODSpec
    ) -> exp.Select:
        """Make earlier LOD values available to a nested LOD's source relation."""
        for index in self._nested_lod_indices(spec):
            nested = self._lods[index]
            predicates: List[exp.Expression] = []
            for source_expression, cte_column in self._join_keys(nested):
                predicates.append(
                    exp.NullSafeEQ(
                        this=source_expression.copy(),
                        expression=exp.Column(
                            this=exp.Identifier(this=cte_column, quoted=False),
                            table=exp.Identifier(
                                this=nested.cte_name, quoted=False
                            ),
                        ),
                    )
                )

            if predicates:
                on = predicates[0]
                for predicate in predicates[1:]:
                    on = exp.And(this=on, expression=predicate)
            else:
                on = exp.Boolean(this=True)

            table = exp.Table(
                this=exp.Identifier(this=nested.cte_name, quoted=False)
            )
            statement = statement.join(table, on=on, join_type="left")
        return statement

    @staticmethod
    def _group_dims(spec: _LODSpec) -> List[exp.Expression]:
        if spec.kind == "INCLUDE":
            return list(spec.viz_dims) + list(spec.dims)

        excluded = {dim.sql() for dim in spec.dims}
        return [
            dim for dim in spec.viz_dims if dim.sql() not in excluded
        ]

    @staticmethod
    def _output_dims(
        spec: _LODSpec, group_dims: List[exp.Expression]
    ) -> List[exp.Expression]:
        if spec.kind == "INCLUDE":
            return list(spec.viz_dims)
        return list(group_dims)

    @staticmethod
    def _outer_aggregate(name: str) -> exp.Expression:
        value = exp.column("v")
        if name == "MEDIAN":
            return exp.Anonymous(this="MEDIAN", expressions=[value])

        aggregate_type = {
            "AVG": exp.Avg,
            "SUM": exp.Sum,
            "MIN": exp.Min,
            "MAX": exp.Max,
            "COUNT": exp.Count,
        }[name]
        return aggregate_type(this=value)
