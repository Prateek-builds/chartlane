# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
from chartlane.compiler.ast import (
    BinOp,
    Bool,
    Call,
    Case,
    Field,
    If,
    In,
    LOD,
    Null,
    Num,
    Param,
    Str,
    Unary,
)
from chartlane.compiler.errors import FormulaError
from chartlane.compiler.parser import parse


def _assert_error(formula, expected_pos):
    try:
        parse(formula)
    except FormulaError as exc:
        assert exc.pos == expected_pos, (
            "wrong error position for {!r}: expected {}, got {} ({})".format(
                formula, expected_pos, exc.pos, exc.message
            )
        )
        assert exc.message
    else:
        raise AssertionError("expected FormulaError for {!r}".format(formula))


def test_integer_literals():
    for text, expected in [("0", 0), ("42", 42), ("0012", 12)]:
        node = parse(text)
        assert isinstance(node, Num)
        assert node.value == expected
        assert type(node.value) is int
        assert node.pos == 0


def test_float_literals():
    for text, expected in [
        ("3.5", 3.5),
        (".5", 0.5),
        ("5.", 5.0),
        ("1e3", 1000.0),
        ("2.5e-2", 0.025),
    ]:
        node = parse(text)
        assert isinstance(node, Num)
        assert node.value == expected
        assert type(node.value) is float


def test_single_quoted_strings_and_empty_string():
    assert parse("'hello'").value == "hello"
    assert parse("'a''b'").value == "a'b"
    assert parse("''").value == ""


def test_double_quoted_strings_and_escape():
    assert parse('"hello"').value == "hello"
    assert parse('"a""b"').value == 'a"b'


def test_boolean_and_null_literals():
    true_node = parse("TrUe")
    false_node = parse("false")
    null_node = parse("NULL")
    assert isinstance(true_node, Bool) and true_node.value is True
    assert isinstance(false_node, Bool) and false_node.value is False
    assert isinstance(null_node, Null)


def test_simple_field_reference():
    node = parse("[Sales]")
    assert isinstance(node, Field)
    assert node.name == "Sales"
    assert node.source is None
    assert node.pos == 0


def test_qualified_field_reference():
    node = parse("[Orders].[Sales]")
    assert isinstance(node, Field)
    assert node.name == "Sales"
    assert node.source == "Orders"
    assert node.pos == 0


def test_parameter_reference_is_case_insensitive():
    for text in ["[Parameters].[Top N]", "[parameters].[Top N]"]:
        node = parse(text)
        assert isinstance(node, Param)
        assert node.name == "Top N"
        assert node.pos == 0


def test_closing_bracket_escape_in_field_name():
    node = parse("[Odd]]Name]")
    assert isinstance(node, Field)
    assert node.name == "Odd]Name"


def test_function_name_is_uppercased_and_arguments_are_parsed():
    formula = "sum([Sales], 1)"
    node = parse(formula)
    assert isinstance(node, Call)
    assert node.name == "SUM"
    assert len(node.args) == 2
    assert isinstance(node.args[0], Field)
    assert isinstance(node.args[1], Num)
    assert node.args[0].pos == formula.index("[Sales]")
    assert node.args[1].pos == formula.rindex("1")


def test_zero_argument_function():
    node = parse("now()")
    assert isinstance(node, Call)
    assert node.name == "NOW"
    assert node.args == []


def test_iif_is_an_ordinary_function_not_if_syntax():
    node = parse("IIF(TRUE, 1, 2)")
    assert isinstance(node, Call)
    assert node.name == "IIF"
    assert len(node.args) == 3


def test_date_literal_becomes_date_call():
    node = parse("#2024-01-15#")
    assert isinstance(node, Call)
    assert node.name == "DATE"
    assert node.pos == 0
    assert len(node.args) == 1
    assert isinstance(node.args[0], Str)
    assert node.args[0].value == "2024-01-15"
    assert node.args[0].pos == 0


def test_multiplication_binds_more_tightly_than_addition():
    node = parse("1 + 2 * 3")
    assert isinstance(node, BinOp) and node.op == "+"
    assert isinstance(node.left, Num) and node.left.value == 1
    assert isinstance(node.right, BinOp) and node.right.op == "*"
    assert node.right.left.value == 2
    assert node.right.right.value == 3


def test_parentheses_override_precedence():
    node = parse("(1 + 2) * 3")
    assert isinstance(node, BinOp) and node.op == "*"
    assert isinstance(node.left, BinOp) and node.left.op == "+"
    assert isinstance(node.right, Num) and node.right.value == 3


def test_additive_operators_are_left_associative():
    node = parse("10 - 3 - 2")
    assert isinstance(node, BinOp) and node.op == "-"
    assert isinstance(node.left, BinOp) and node.left.op == "-"
    assert node.left.left.value == 10
    assert node.left.right.value == 3
    assert node.right.value == 2


def test_power_is_right_associative():
    node = parse("2 ^ 3 ^ 2")
    assert isinstance(node, BinOp) and node.op == "^"
    assert node.left.value == 2
    assert isinstance(node.right, BinOp) and node.right.op == "^"
    assert node.right.left.value == 3
    assert node.right.right.value == 2


def test_unary_minus_binds_more_tightly_than_power():
    node = parse("-2 ^ 2")
    assert isinstance(node, BinOp) and node.op == "^"
    assert isinstance(node.left, Unary) and node.left.op == "-"
    assert isinstance(node.left.operand, Num)
    assert node.left.operand.value == 2
    assert node.right.value == 2


def test_power_accepts_unary_minus_on_right():
    node = parse("2 ^ -3")
    assert isinstance(node, BinOp) and node.op == "^"
    assert isinstance(node.right, Unary)
    assert node.right.op == "-"
    assert node.right.operand.value == 3


def test_modulo_has_multiplicative_precedence():
    node = parse("1 + 7 % 4")
    assert isinstance(node, BinOp) and node.op == "+"
    assert isinstance(node.right, BinOp) and node.right.op == "%"


def test_comparison_spellings_and_operators():
    cases = [
        ("[a] = 1", "="),
        ("[a] == 1", "="),
        ("[a] != 1", "!="),
        ("[a] <> 1", "!="),
        ("[a] < 1", "<"),
        ("[a] <= 1", "<="),
        ("[a] > 1", ">"),
        ("[a] >= 1", ">="),
    ]
    for formula, expected_op in cases:
        node = parse(formula)
        assert isinstance(node, BinOp)
        assert node.op == expected_op
        assert isinstance(node.left, Field)
        assert isinstance(node.right, Num)


def test_and_binds_more_tightly_than_or():
    node = parse("TRUE OR FALSE AND TRUE")
    assert isinstance(node, BinOp) and node.op == "OR"
    assert isinstance(node.left, Bool)
    assert isinstance(node.right, BinOp) and node.right.op == "AND"


def test_not_binds_more_tightly_than_and_but_less_than_comparison():
    node = parse("NOT [a] = 1 AND [b]")
    assert isinstance(node, BinOp) and node.op == "AND"
    assert isinstance(node.left, Unary) and node.left.op == "NOT"
    assert isinstance(node.left.operand, BinOp)
    assert node.left.operand.op == "="
    assert isinstance(node.right, Field)


def test_prefix_not_applies_to_entire_in_expression():
    node = parse("NOT [a] IN (1)")
    assert isinstance(node, Unary) and node.op == "NOT"
    assert isinstance(node.operand, In)
    assert node.operand.negate is False


def test_in_expression():
    node = parse("[a] IN (1, 2, 3)")
    assert isinstance(node, In)
    assert isinstance(node.expr, Field)
    assert node.negate is False
    assert [item.value for item in node.items] == [1, 2, 3]


def test_not_in_expression():
    node = parse("[a] NOT IN (1, 2)")
    assert isinstance(node, In)
    assert node.negate is True
    assert [item.value for item in node.items] == [1, 2]


def test_in_list_accepts_expressions():
    node = parse("[a] IN (1 + 2, IIF(TRUE, 3, 4))")
    assert isinstance(node, In)
    assert isinstance(node.items[0], BinOp)
    assert isinstance(node.items[1], Call)
    assert node.items[1].name == "IIF"


def test_if_with_elseif_and_else():
    node = parse(
        "IF [a] > 0 THEN 'pos' ELSEIF [a] < 0 THEN 'neg' ELSE 'zero' END"
    )
    assert isinstance(node, If)
    assert len(node.branches) == 2
    assert isinstance(node.branches[0][0], BinOp)
    assert node.branches[0][1].value == "pos"
    assert isinstance(node.branches[1][0], BinOp)
    assert node.branches[1][1].value == "neg"
    assert isinstance(node.else_, Str)
    assert node.else_.value == "zero"


def test_if_without_else():
    node = parse("IF [a] THEN 1 END")
    assert isinstance(node, If)
    assert len(node.branches) == 1
    assert node.else_ is None


def test_nested_if():
    node = parse("IF [a] THEN IF [b] THEN 1 ELSE 2 END ELSE 3 END")
    assert isinstance(node, If)
    inner = node.branches[0][1]
    assert isinstance(inner, If)
    assert inner.branches[0][1].value == 1
    assert inner.else_.value == 2
    assert node.else_.value == 3


def test_simple_case():
    node = parse(
        "CASE [Region] WHEN 'West' THEN 1 WHEN 'East' THEN 2 ELSE 0 END"
    )
    assert isinstance(node, Case)
    assert isinstance(node.expr, Field)
    assert node.expr.name == "Region"
    assert len(node.whens) == 2
    assert node.whens[0][0].value == "West"
    assert node.whens[0][1].value == 1
    assert node.whens[1][0].value == "East"
    assert node.else_.value == 0


def test_searched_case():
    node = parse(
        "CASE WHEN [x] > 10 THEN 'big' WHEN [x] > 0 THEN 'small' "
        "ELSE 'other' END"
    )
    assert isinstance(node, Case)
    assert node.expr is None
    assert len(node.whens) == 2
    assert isinstance(node.whens[0][0], BinOp)
    assert node.whens[0][0].op == ">"
    assert node.else_.value == "other"


def test_nested_case():
    node = parse(
        "CASE [x] WHEN 1 THEN CASE WHEN [y] THEN 'a' ELSE 'b' END "
        "ELSE 'c' END"
    )
    assert isinstance(node, Case)
    inner = node.whens[0][1]
    assert isinstance(inner, Case)
    assert inner.expr is None
    assert inner.else_.value == "b"
    assert node.else_.value == "c"


def test_case_without_else():
    node = parse("CASE [x] WHEN 1 THEN 2 END")
    assert isinstance(node, Case)
    assert node.else_ is None


def test_fixed_lod_with_multiple_dimensions():
    node = parse("{FIXED [Region], [Category] : SUM([Sales])}")
    assert isinstance(node, LOD)
    assert node.kind == "FIXED"
    assert [dim.name for dim in node.dims] == ["Region", "Category"]
    assert isinstance(node.expr, Call)
    assert node.expr.name == "SUM"
    assert node.pos == 0


def test_fixed_lod_with_explicit_empty_dimensions():
    node = parse("{FIXED : SUM([x])}")
    assert isinstance(node, LOD)
    assert node.kind == "FIXED"
    assert node.dims == []
    assert isinstance(node.expr, Call)


def test_lod_shorthand_is_fixed_with_no_dimensions():
    node = parse("{SUM([x])}")
    assert isinstance(node, LOD)
    assert node.kind == "FIXED"
    assert node.dims == []
    assert node.expr.name == "SUM"


def test_include_lod():
    node = parse("{INCLUDE [Region] : AVG([Sales])}")
    assert isinstance(node, LOD)
    assert node.kind == "INCLUDE"
    assert len(node.dims) == 1
    assert node.dims[0].name == "Region"
    assert node.expr.name == "AVG"


def test_exclude_lod():
    node = parse("{EXCLUDE [Category] : SUM([Sales])}")
    assert isinstance(node, LOD)
    assert node.kind == "EXCLUDE"
    assert node.dims[0].name == "Category"


def test_lod_dimensions_can_be_expressions():
    node = parse("{FIXED DATEPART('year', [Order Date]) : SUM([Sales])}")
    assert isinstance(node, LOD)
    assert len(node.dims) == 1
    assert isinstance(node.dims[0], Call)
    assert node.dims[0].name == "DATEPART"
    assert node.dims[0].args[0].value == "year"


def test_lod_kind_is_case_insensitive():
    node = parse("{include [Region] : SUM([Sales])}")
    assert isinstance(node, LOD)
    assert node.kind == "INCLUDE"


def test_line_comment():
    node = parse("1 + // ignored tokens [x] @\n 2")
    assert isinstance(node, BinOp) and node.op == "+"
    assert node.left.value == 1
    assert node.right.value == 2


def test_block_comments_and_trailing_line_comment():
    node = parse("/* before */ 1 /* middle */ + /* another */ 2 // after")
    assert isinstance(node, BinOp) and node.op == "+"
    assert node.left.value == 1
    assert node.right.value == 2


def test_comment_markers_inside_literals_are_not_comments():
    string_node = parse("'/* not a comment */'")
    field_node = parse("[a//b]")
    assert string_node.value == "/* not a comment */"
    assert field_node.name == "a//b"


def test_keywords_are_case_insensitive():
    node = parse("if true then 1 elseif false then 2 else 3 end")
    assert isinstance(node, If)
    assert len(node.branches) == 2
    assert node.else_.value == 3


def test_binary_node_and_child_positions():
    formula = "  [Sales] + 20"
    node = parse(formula)
    assert node.pos == 2
    assert node.left.pos == 2
    assert node.right.pos == formula.index("20")


def test_prefix_and_call_positions():
    formula = "  -round([Sales], 2)"
    node = parse(formula)
    assert isinstance(node, Unary)
    assert node.pos == 2
    call = node.operand
    assert isinstance(call, Call)
    assert call.pos == 3
    assert call.args[0].pos == formula.index("[Sales]")
    assert call.args[1].pos == formula.rindex("2")


def test_control_flow_positions():
    formula = "  IF TRUE THEN 1 ELSE 2 END"
    node = parse(formula)
    assert node.pos == 2
    assert node.branches[0][0].pos == formula.index("TRUE")
    assert node.branches[0][1].pos == formula.index("1")
    assert node.else_.pos == formula.index("2")


def test_lod_and_descendant_positions():
    formula = "\n {FIXED [a] : SUM([x])}"
    node = parse(formula)
    assert node.pos == formula.index("{")
    assert node.dims[0].pos == formula.index("[a]")
    assert node.expr.pos == formula.index("SUM")
    assert node.expr.args[0].pos == formula.index("[x]")


def test_error_positions_for_unexpected_input():
    cases = [
        ("", 0),
        ("   ", 3),
        ("1 +", 3),
        ("1 2", 2),
        ("1 + @", 4),
        ("1 ! 2", 2),
        ("Sales", 0),
        ("1)", 1),
    ]
    for formula, expected_pos in cases:
        _assert_error(formula, expected_pos)


def test_error_positions_for_unterminated_constructs():
    cases = [
        ("[Sales", 0),
        ("'abc", 0),
        ('"abc', 0),
        ("#2024-01-15", 0),
        ("1 /* open", 2),
    ]
    for formula, expected_pos in cases:
        _assert_error(formula, expected_pos)


def test_error_positions_for_missing_syntax():
    missing_end_if = "IF TRUE THEN 1"
    missing_paren = "SUM([x]"
    missing_end_case = "CASE WHEN TRUE THEN 1"
    missing_colon = "{FIXED [a] SUM([x])}"
    cases = [
        (missing_end_if, len(missing_end_if)),
        (missing_paren, len(missing_paren)),
        (missing_end_case, len(missing_end_case)),
        (missing_colon, missing_colon.index("SUM")),
        ("[Orders].Sales", 9),
        ("IF TRUE 1", 8),
        ("[x] IN ()", 8),
        ("1e+", 1),
        ("[]", 0),
        ("{}", 1),
    ]
    for formula, expected_pos in cases:
        _assert_error(formula, expected_pos)
