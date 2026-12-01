"""The type list box of the type map card (web/src/ui/type-list.ts): the text forms it reads, the problems it
reports, and the text it writes. Run in node through tests/viewer_bundle.py."""

from __future__ import annotations

import json

import pytest

from viewer_bundle import available, node_json

pytestmark = pytest.mark.skipif(not available(), reason="node or web/node_modules is missing (cd web && npm ci)")

THREE = "[1, 2, 3]"
FE_O_H = {"1": "Fe", "2": "O", "3": "H"}


def parse(text: str, unresolved: str = THREE) -> str:
    return f"const result = parseTypeList({json.dumps(text)}, {unresolved});"


def test_every_positional_form_reads_the_same_map() -> None:
    forms = [
        "Fe, O, H",
        "Fe O H",
        "Fe\nO\nH",
        "Fe;O;H",
        "['Fe', 'O', 'H']",
        '("Fe", "O", "H")',
    ]
    for text in forms:
        assert node_json(parse(text)) == {"map": FE_O_H, "problems": []}, text


def test_numbered_forms_read_the_same_map() -> None:
    forms = [
        "1: Fe, 2: O, 3: H",
        "1=Fe 2=O 3=H",
        "{1: 'Fe', 2: 'O', 3: 'H'}",
        "1:Fe,2:O,3:H",
        "3: H, 1: Fe, 2: O",
    ]
    for text in forms:
        assert node_json(parse(text)) == {"map": FE_O_H, "problems": []}, text


def test_numbers_and_names_mix_and_the_names_fill_the_rest_in_order() -> None:
    assert node_json(parse("2: O, Fe, H")) == {"map": FE_O_H, "problems": []}
    assert node_json(parse("3=H Fe O")) == {"map": FE_O_H, "problems": []}


def test_brackets_braces_and_quotes_are_ignored() -> None:
    assert node_json(parse("[ 'Fe' , \"O\" , 'H' ]")) == {"map": FE_O_H, "problems": []}


def test_a_name_that_is_not_an_element_is_a_problem_and_stays_in_the_map() -> None:
    result = node_json(parse("Fe, Qq, H"))
    assert result["map"] == {"1": "Fe", "2": "Qq", "3": "H"}
    assert {"kind": "name", "type": 2, "name": "Qq"} in result["problems"]
    assert len(result["problems"]) == 1


def test_a_type_number_the_file_does_not_leave_open_is_a_problem() -> None:
    result = node_json(parse("1: Fe, 2: O, 5: H", "[1, 2]"))
    assert result["map"] == {"1": "Fe", "2": "O"}
    assert result["problems"] == [{"kind": "type", "type": 5}, {"kind": "count", "types": 2, "named": 3}]


def test_naming_a_type_twice_is_a_problem() -> None:
    result = node_json(parse("1=Fe 1=O 2=H", "[1, 2]"))
    assert result["map"] == {"1": "Fe", "2": "H"}
    assert result["problems"] == [{"kind": "repeat", "type": 1}, {"kind": "count", "types": 2, "named": 3}]


def test_too_few_and_too_many_names_are_a_count_problem() -> None:
    few = node_json(parse("Fe, O"))
    assert few["problems"] == [{"kind": "count", "types": 3, "named": 2}]
    assert few["map"] == {"1": "Fe", "2": "O"}
    many = node_json(parse("Fe, O, H, C", "[1, 2]"))
    assert many["map"] == {"1": "Fe", "2": "O"}
    assert many["problems"] == [{"kind": "count", "types": 2, "named": 4}]


def test_a_token_with_an_equals_sign_that_is_no_number_and_name_is_a_problem() -> None:
    result = node_json(parse("Fe=O, H", "[1, 2]"))
    assert result["problems"] == [{"kind": "syntax", "text": "Fe=O"}]


def test_a_complete_valid_text_has_no_problems_and_names_every_type() -> None:
    result = node_json(parse("Fe O H"))
    assert result["problems"] == []
    assert sorted(int(k) for k in result["map"]) == [1, 2, 3]


def test_the_list_text_is_the_names_in_type_order_and_reads_back() -> None:
    assert node_json(f"const result = listText({json.dumps(FE_O_H)}, {THREE});") == "Fe, O, H"
    partial = {"1": "Na", "3": "H"}
    text = node_json(f"const result = listText({json.dumps(partial)}, {THREE});")
    assert text == "1: Na, 3: H"
    assert node_json(parse(text)) == {
        "map": {"1": "Na", "3": "H"},
        "problems": [{"kind": "count", "types": 3, "named": 2}],
    }


def test_the_config_text_is_the_types_table_of_a_gemmy_config() -> None:
    body = f"const result = configText({json.dumps(FE_O_H)}, {THREE});"
    assert node_json(body) == '[types]\n1 = "Fe"\n2 = "O"\n3 = "H"'
