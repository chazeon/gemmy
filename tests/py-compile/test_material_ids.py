"""Material ids and the number text they use (compile/material_ids.py, phase-4 contract R13.1): each number is
written as JavaScript's String(n) writes it over binary64.
"""

from __future__ import annotations

import pytest

from gemmy.compile.material_ids import js_number, material_id

# JS String(n) over binary64 (R13.1): integers without ".0", fixed notation from 1e-6 up to below 1e21, an exponent
# outside that range, -0 as "0".
JS_NUMBER_CASES = [
    (0, "0"),
    (-0.0, "0"),
    (1, "1"),
    (-1, "-1"),
    (0.1, "0.1"),
    (0.5, "0.5"),
    (1e-7, "1e-7"),
    (1.5e-7, "1.5e-7"),
    (123456789012345680000, "123456789012345680000"),
    (1e20, "100000000000000000000"),
    (1e21, "1e+21"),
    (1.5e21, "1.5e+21"),
    (0.000001, "0.000001"),
]


@pytest.mark.parametrize(("value", "text"), JS_NUMBER_CASES)
def test_js_number_writes_what_js_string_writes(value: float, text: str) -> None:
    assert js_number(value) == text


def test_material_id_is_the_base_and_the_definition_values() -> None:
    definition = {"type": "principled", "base_color": [0.5, 0, 0, 1], "roughness": 0.4, "metallic": 0, "alpha": 1}
    assert material_id("bond", definition) == "bond|principled,0.5,0,0,1,0.4,0,1"
