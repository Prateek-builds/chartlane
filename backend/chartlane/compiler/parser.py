# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Hand-written tokenizer and recursive-descent parser for calculated fields."""

from typing import List, Tuple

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
from .parser_tokens import (
    _COMPARISON_OPERATORS,
    _KEYWORDS,
    _LOD_KINDS,
    _Token,
    _scan_bracket,
    _scan_string,
    _tokenize,
)


class _Parser:
    def __init__(self, tokens: List[_Token]):
        self._tokens = tokens
        self._index = 0

    @property
    def _current(self) -> _Token:
        return self._tokens[self._index]

    def _peek(self) -> _Token:
        index = min(self._index + 1, len(self._tokens) - 1)
        return self._tokens[index]

    def _advance(self) -> _Token:
        token = self._current
        if token.kind != "EOF":
            self._index += 1
        return token

    def _check(self, kind: str) -> bool:
        return self._current.kind == kind

    def _match(self, kind: str) -> bool:
        if self._check(kind):
            self._advance()
            return True
        return False

    def _expect(self, kind: str, message: str) -> _Token:
        if not self._check(kind):
            raise FormulaError(message, self._current.pos)
        return self._advance()

    @staticmethod
    def _describe(token: _Token) -> str:
        if token.kind == "EOF":
            return "end of formula"
        if token.value is None:
            return token.kind
        return repr(token.value)

    def parse(self) -> Node:
        node = self._parse_expression()
        if not self._check("EOF"):
            raise FormulaError(
                "Unexpected token {}".format(self._describe(self._current)),
                self._current.pos,
            )
        return node

    def _parse_expression(self) -> Node:
        return self._parse_or()

    def _parse_or(self) -> Node:
        left = self._parse_and()
        while self._match("OR"):
            right = self._parse_and()
            left = BinOp("OR", left, right, pos=left.pos)
        return left

    def _parse_and(self) -> Node:
        left = self._parse_not()
        while self._match("AND"):
            right = self._parse_not()
            left = BinOp("AND", left, right, pos=left.pos)
        return left

    def _parse_not(self) -> Node:
        if self._check("NOT"):
            token = self._advance()
            operand = self._parse_not()
            return Unary("NOT", operand, pos=token.pos)
        return self._parse_comparison()

    def _parse_comparison(self) -> Node:
        left = self._parse_additive()

        while True:
            token = self._current
            if token.kind == "OP" and token.value in _COMPARISON_OPERATORS:
                self._advance()
                right = self._parse_additive()
                left = BinOp(token.value, left, right, pos=left.pos)
                continue

            if self._match("IN"):
                items = self._parse_in_items()
                left = In(left, items, negate=False, pos=left.pos)
                continue

            if self._check("NOT") and self._peek().kind == "IN":
                self._advance()
                self._advance()
                items = self._parse_in_items()
                left = In(left, items, negate=True, pos=left.pos)
                continue

            break

        return left

    def _parse_in_items(self) -> List[Node]:
        self._expect("(", "Expected '(' after IN")
        if self._check(")"):
            raise FormulaError(
                "IN list must contain at least one expression", self._current.pos
            )

        items = [self._parse_expression()]
        while self._match(","):
            items.append(self._parse_expression())
        self._expect(")", "Expected ')' after IN list")
        return items

    def _parse_additive(self) -> Node:
        left = self._parse_multiplicative()
        while self._current.kind == "OP" and self._current.value in {"+", "-"}:
            operator = self._advance().value
            right = self._parse_multiplicative()
            left = BinOp(operator, left, right, pos=left.pos)
        return left

    def _parse_multiplicative(self) -> Node:
        left = self._parse_power()
        while self._current.kind == "OP" and self._current.value in {"*", "/", "%"}:
            operator = self._advance().value
            right = self._parse_power()
            left = BinOp(operator, left, right, pos=left.pos)
        return left

    def _parse_power(self) -> Node:
        left = self._parse_unary_minus()
        if self._current.kind == "OP" and self._current.value == "^":
            self._advance()
            right = self._parse_power()
            return BinOp("^", left, right, pos=left.pos)
        return left

    def _parse_unary_minus(self) -> Node:
        if self._current.kind == "OP" and self._current.value == "-":
            token = self._advance()
            operand = self._parse_unary_minus()
            return Unary("-", operand, pos=token.pos)
        return self._parse_primary()

    def _parse_primary(self) -> Node:
        token = self._current

        if token.kind == "NUMBER":
            self._advance()
            return Num(token.value, pos=token.pos)

        if token.kind == "STRING":
            self._advance()
            return Str(token.value, pos=token.pos)

        if token.kind == "DATE":
            self._advance()
            # #2004-04-15# is a date; a literal with a time part (#2004-04-15 14:52:40#) is a datetime
            name = "DATETIME" if ":" in token.value else "DATE"
            return Call(name, [Str(token.value, pos=token.pos)], pos=token.pos)

        if token.kind in {"TRUE", "FALSE"}:
            self._advance()
            return Bool(token.kind == "TRUE", pos=token.pos)

        if token.kind == "NULL":
            self._advance()
            return Null(pos=token.pos)

        if token.kind == "FIELD":
            return self._parse_field()

        if token.kind == "WORD":
            if self._peek().kind == "(":
                return self._parse_call()
            raise FormulaError(
                "Bare identifiers are not allowed; use [field] or a function call",
                token.pos,
            )

        if token.kind == "IF":
            return self._parse_if()

        if token.kind == "CASE":
            return self._parse_case()

        if token.kind == "{":
            return self._parse_lod()

        if token.kind == "(":
            self._advance()
            node = self._parse_expression()
            self._expect(")", "Expected ')' after parenthesized expression")
            return node

        raise FormulaError(
            "Expected expression, found {}".format(self._describe(token)), token.pos
        )

    def _parse_field(self) -> Node:
        first = self._advance()
        if first.value == "":
            raise FormulaError("Field name cannot be empty", first.pos)

        if not self._match("."):
            return Field(first.value, pos=first.pos)

        second = self._expect("FIELD", "Expected a bracketed field name after '.'")
        if second.value == "":
            raise FormulaError("Field name cannot be empty", second.pos)

        if first.value.lower() == "parameters":
            return Param(second.value, pos=first.pos)
        return Field(second.value, source=first.value, pos=first.pos)

    def _parse_call(self) -> Call:
        name = self._expect("WORD", "Expected function name")
        self._expect("(", "Expected '(' after function name")
        args: List[Node] = []

        if not self._check(")"):
            args.append(self._parse_expression())
            while self._match(","):
                args.append(self._parse_expression())

        self._expect(")", "Expected ')' after function arguments")
        return Call(name.value.upper(), args, pos=name.pos)

    def _parse_if(self) -> If:
        start = self._expect("IF", "Expected IF")
        branches: List[Tuple[Node, Node]] = []

        condition = self._parse_expression()
        self._expect("THEN", "Expected THEN after IF condition")
        value = self._parse_expression()
        branches.append((condition, value))

        while self._match("ELSEIF"):
            condition = self._parse_expression()
            self._expect("THEN", "Expected THEN after ELSEIF condition")
            value = self._parse_expression()
            branches.append((condition, value))

        else_value = None
        if self._match("ELSE"):
            else_value = self._parse_expression()

        self._expect("END", "Expected END to close IF expression")
        return If(branches, else_value, pos=start.pos)

    def _parse_case(self) -> Case:
        start = self._expect("CASE", "Expected CASE")
        expr = None if self._check("WHEN") else self._parse_expression()
        whens: List[Tuple[Node, Node]] = []

        if not self._check("WHEN"):
            raise FormulaError("Expected WHEN in CASE expression", self._current.pos)

        while self._match("WHEN"):
            when_value = self._parse_expression()
            self._expect("THEN", "Expected THEN after CASE WHEN value")
            result = self._parse_expression()
            whens.append((when_value, result))

        else_value = None
        if self._match("ELSE"):
            else_value = self._parse_expression()

        self._expect("END", "Expected END to close CASE expression")
        return Case(expr, whens, else_value, pos=start.pos)

    def _parse_lod(self) -> LOD:
        start = self._expect("{", "Expected '{'")
        kind = "FIXED"
        dims: List[Node] = []

        if self._current.kind == "WORD" and self._current.value in _LOD_KINDS:
            kind = self._advance().value
            if not self._match(":"):
                dims.append(self._parse_expression())
                while self._match(","):
                    dims.append(self._parse_expression())
                self._expect(":", "Expected ':' after LOD dimensions")
            expr = self._parse_expression()
        else:
            expr = self._parse_expression()

        self._expect("}", "Expected '}' after LOD expression")
        return LOD(kind, dims, expr, pos=start.pos)


def parse(formula: str) -> Node:
    """Parse a calculated-field formula into an AST.

    FormulaError.pos is a zero-based character offset into the original formula.
    """
    return _Parser(_tokenize(formula)).parse()


__all__ = ["parse"]
