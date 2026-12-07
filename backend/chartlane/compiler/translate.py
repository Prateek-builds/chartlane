# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Translate calculated-field AST nodes into typed sqlglot expressions."""

from dataclasses import replace
from typing import List, Optional, Sequence, Set

from sqlglot import exp

from .ast import (
    BinOp,
    Bool,
    Call,
    Case,
    Field,
    If,
    In,
    LOD,
    Node,
    Null,
    Num,
    Param,
    Str,
    Unary,
)
from .errors import FormulaError
from .funcdef import AGGREGATE, TABLECALC, Ctx, FuncDef, WindowSpec, lit
from .parser import parse
from .registry import get
from .translate_ops import OperatorMixin
from .translate_types import (
    Typed,
    _arithmetic_operand,
    _find_key,
    _merge_types,
    _quoted_column,
    _strict_merge,
)


class _Translator(OperatorMixin):
    def __init__(self, ctx: Ctx):
        self.ctx = ctx
        self._calc_stack: List[str] = []
        self._attr_depth = 0

    def run(self, node: Node) -> Typed:
        # A context with an aggregate hook is compiling the result layer. LOD
        # contents explicitly switch back to normal mode below.
        return self._translate(node, self.ctx.agg_hook is not None)

    @staticmethod
    def _combine(
        sql: exp.Expression,
        type_name: str,
        parts: Sequence[Typed],
        is_agg: Optional[bool] = None,
        has_tablecalc: Optional[bool] = None,
    ) -> Typed:
        deps: Set[str] = set()
        for part in parts:
            deps.update(part.deps)
        return Typed(
            sql=sql,
            type=type_name,
            is_agg=(
                any(part.is_agg for part in parts)
                if is_agg is None
                else is_agg
            ),
            has_tablecalc=(
                any(part.has_tablecalc for part in parts)
                if has_tablecalc is None
                else has_tablecalc
            ),
            deps=deps,
        )

    def _check_mix(
        self, parts: Sequence[Typed], result_mode: bool, pos: int
    ) -> None:
        if result_mode or self._attr_depth:
            return
        if not any(part.is_agg for part in parts):
            return
        # Literals, parameters, and other field-free expressions are safe to
        # combine with aggregates. A non-aggregate expression depending on a
        # base field is not.
        if any(not part.is_agg and part.deps for part in parts):
            raise FormulaError(
                "Cannot mix aggregate and non-aggregate arguments", pos
            )

    def _translate(self, node: Node, result_mode: bool) -> Typed:
        if isinstance(node, Num):
            return Typed(
                exp.Literal.number(node.value),
                "integer" if isinstance(node.value, int) else "real",
            )
        if isinstance(node, Str):
            return Typed(exp.Literal.string(node.value), "string")
        if isinstance(node, Bool):
            return Typed(exp.Boolean(this=node.value), "boolean")
        if isinstance(node, Null):
            return Typed(exp.Null(), "null")
        if isinstance(node, Field):
            return self._translate_field(node, result_mode)
        if isinstance(node, Param):
            return self._translate_param(node)
        if isinstance(node, Call):
            return self._translate_call(node, result_mode)
        if isinstance(node, BinOp):
            return self._translate_binop(node, result_mode)
        if isinstance(node, Unary):
            return self._translate_unary(node, result_mode)
        if isinstance(node, In):
            return self._translate_in(node, result_mode)
        if isinstance(node, If):
            return self._translate_if(node, result_mode)
        if isinstance(node, Case):
            return self._translate_case(node, result_mode)
        if isinstance(node, LOD):
            return self._translate_lod(node)
        raise FormulaError(
            "Unsupported formula node {}".format(type(node).__name__),
            getattr(node, "pos", 0),
        )

    def _translate_field(self, node: Field, result_mode: bool) -> Typed:
        field_name = _find_key(self.ctx.fields, node.name)
        if field_name is not None:
            sql = (
                self.ctx.column(field_name)
                if self.ctx.column is not None
                else _quoted_column(field_name)
            )
            return Typed(
                sql=sql,
                type=self.ctx.fields[field_name],
                deps={field_name},
            )

        calc_name = _find_key(self.ctx.calcs, node.name)
        if calc_name is not None:
            marker = calc_name.casefold()
            if marker in self._calc_stack:
                raise FormulaError(
                    "Circular calculated field reference for [{}]".format(
                        calc_name
                    ),
                    node.pos,
                )
            self._calc_stack.append(marker)
            try:
                calc_node = parse(self.ctx.calcs[calc_name])
                return self._translate(calc_node, result_mode)
            finally:
                self._calc_stack.pop()

        if _find_key(self.ctx.params, node.name) is not None:  # a bare [Name] may be a parameter
            return self._translate_param(Param(node.name, pos=node.pos))

        raise FormulaError("Unknown field [{}]".format(node.name), node.pos)

    def _translate_param(self, node: Param) -> Typed:
        param_name = _find_key(self.ctx.params, node.name)
        if param_name is None:
            raise FormulaError(
                "Unknown parameter [{}]".format(node.name), node.pos
            )

        type_name, value = self.ctx.params[param_name]
        sql = lit(value)
        if isinstance(value, str) and type_name in ("date", "datetime"):
            target = "DATE" if type_name == "date" else "TIMESTAMP"
            sql = exp.Cast(this=sql, to=exp.DataType.build(target))
        return Typed(sql=sql, type=type_name)

    @staticmethod
    def _return_type(fd: FuncDef, args: Sequence[Typed]) -> str:
        if fd.ret_fn is not None:
            return fd.ret_fn([arg.type for arg in args])
        if fd.ret.startswith("arg") and fd.ret[3:].isdigit():
            index = int(fd.ret[3:])
            return args[index].type if index < len(args) else "unknown"
        return fd.ret

    def _translate_call(self, node: Call, result_mode: bool) -> Typed:
        fd = get(node.name)
        if fd is None:
            raise FormulaError("Unknown function {}".format(node.name), node.pos)

        count = len(node.args)
        if count < fd.min_args or (
            fd.max_args is not None and count > fd.max_args
        ):
            if fd.max_args is None:
                expected = "at least {}".format(fd.min_args)
            elif fd.min_args == fd.max_args:
                expected = str(fd.min_args)
            else:
                expected = "{} to {}".format(fd.min_args, fd.max_args)
            raise FormulaError(
                "{} expects {} argument(s)".format(node.name, expected),
                node.pos,
            )

        if fd.kind == TABLECALC:
            if self.ctx.window is None:
                raise FormulaError(
                    "Table calculation functions need a view", node.pos
                )
            if (
                fd.name == "TOTAL"
                and len(node.args) == 1
                and isinstance(node.args[0], Call)
                and node.args[0].name.upper() == "AVG"
                and len(node.args[0].args) == 1
            ):
                # TOTAL(AVG(x)) is the average over the underlying rows of the partition:
                # total of the hidden SUM(x) divided by the total of the hidden COUNT(x)
                inner = node.args[0].args
                total_sum = self._translate(Call("SUM", inner, pos=node.pos), True)
                total_count = self._translate(Call("COUNT", inner, pos=node.pos), True)
                self.ctx.arg_nodes = [node.args[0]]
                top = fd.build([total_sum.sql], self.ctx)
                bottom = fd.build([total_count.sql], self.ctx)
                return self._combine(
                    exp.Div(
                        this=exp.Cast(this=top, to=exp.DataType.build("DOUBLE")),
                        expression=exp.Nullif(this=bottom, expression=exp.Literal.number(0)),
                    ),
                    "real",
                    [total_sum, total_count],
                    is_agg=True,
                    has_tablecalc=True,
                )
            args = [self._translate(arg, True) for arg in node.args]
            self.ctx.arg_types = [arg.type for arg in args]
            self.ctx.arg_nodes = list(node.args)
            sql = fd.build([arg.sql for arg in args], self.ctx)
            return self._combine(
                sql,
                self._return_type(fd, args),
                args,
                is_agg=True,
                has_tablecalc=True,
            )

        if (
            fd.kind == AGGREGATE
            and len(node.args) == 1
            and isinstance(node.args[0], LOD)
            and node.args[0].kind.upper() in ("INCLUDE", "EXCLUDE")
            and fd.name in ("AVG", "SUM", "MIN", "MAX", "COUNT", "MEDIAN")
        ):
            return self._translate_lod(node.args[0], outer_agg=fd.name)

        is_attr = fd.name.upper() == "ATTR"
        if is_attr:
            self._attr_depth += 1
        try:
            args = [self._translate(arg, result_mode) for arg in node.args]
        finally:
            if is_attr:
                self._attr_depth -= 1

        if fd.kind == AGGREGATE and fd.name != "CHARTLANE_MEMBER_RANK" and any(arg.is_agg for arg in args):   # the rank of an aggregate is the one allowed nesting
            raise FormulaError("Cannot nest aggregate functions", node.pos)
        if fd.kind != AGGREGATE:
            self._check_mix(args, result_mode, node.pos)

        if fd.name == "IFNULL":
            _strict_merge([args[0].type, args[1].type], node.pos, "IFNULL arguments")
        elif fd.name == "IIF":
            _strict_merge([args[1].type, args[2].type], node.pos, "IIF branches")
        self.ctx.arg_types = [arg.type for arg in args]
        build_ctx = self.ctx
        if fd.category == "Date":
            # a date function over a field uses that field's own fiscal year start / week start (Default Properties)
            from .date_meta import field_date_ctx

            for argument in node.args:
                if isinstance(argument, Field):
                    build_ctx = field_date_ctx(self.ctx, argument.name)
                    break
        sql = fd.build([arg.sql for arg in args], build_ctx)
        typed = self._combine(
            sql,
            self._return_type(fd, args),
            args,
            is_agg=(fd.kind == AGGREGATE or any(arg.is_agg for arg in args)),
        )

        if (
            fd.kind == AGGREGATE
            and result_mode
            and self.ctx.agg_hook is not None
        ):
            replacement = self.ctx.agg_hook(typed)
            # Keep the object passed to the hook unchanged: sheet compilation
            # and recording hooks use its original aggregate SQL.
            return Typed(
                sql=replacement,
                type=typed.type,
                is_agg=True,
                has_tablecalc=typed.has_tablecalc,
                deps=set(typed.deps),
            )
        return typed

    def _translate_lod(self, node: LOD, outer_agg: Optional[str] = None) -> Typed:
        if self.ctx.lod_hook is None:
            raise FormulaError("LOD expressions need a view", node.pos)

        # LOD dimensions and their inner expression always belong to the
        # source/query layer, never to the table-calculation result layer.
        dims = [self._translate(dim, False) for dim in node.dims]
        inner = self._translate(node.expr, False)
        kind = node.kind.upper()
        # AGG({INCLUDE/EXCLUDE ...}): the enclosing aggregate runs over the finer-level result
        sql = self.ctx.lod_hook(kind, dims, inner, outer_agg) if outer_agg else self.ctx.lod_hook(kind, dims, inner)
        return self._combine(
            sql,
            inner.type,
            dims + [inner],
            is_agg=kind in ("INCLUDE", "EXCLUDE"),
        )


def translate(node: Node, ctx: Ctx) -> Typed:
    """Translate an AST node using the supplied field/view context."""
    return _Translator(ctx).run(node)


def translate_formula(formula: str, ctx: Ctx) -> Typed:
    """Parse and translate a calculated-field formula."""
    return translate(parse(formula), ctx)


def validate(formula: str, ctx: Ctx) -> dict:
    """Validate a formula without requiring a sheet or result-layer view."""
    try:
        def dummy_lod(kind, dims, inner, outer_agg=None):
            return exp.column("__lod")

        def dummy_agg(typed):
            return exp.column("__agg")

        validation_ctx = replace(
            ctx,
            lod_hook=dummy_lod,
            agg_hook=dummy_agg,
            window=WindowSpec(),
        )
        typed = translate_formula(formula, validation_ctx)
        return {
            "ok": True,
            "type": typed.type,
            "role": (
                "measure"
                if typed.type in ("integer", "real")
                else "dimension"
            ),
            "isAggregate": bool(typed.is_agg),
            "error": None,
        }
    except FormulaError as error:
        return {
            "ok": False,
            "type": None,
            "role": "dimension",
            "isAggregate": False,
            "error": {"message": error.message, "pos": error.pos},
        }
    except Exception as error:
        # Validation is used by editors and must report, rather than propagate,
        # malformed input or a function-definition construction failure.
        return {
            "ok": False,
            "type": None,
            "role": "dimension",
            "isAggregate": False,
            "error": {"message": str(error), "pos": 0},
        }


__all__ = ["Typed", "translate", "translate_formula", "validate"]
