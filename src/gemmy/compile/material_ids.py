"""Material ids of a document (phase-4 contract §6.1, R13.1): a material's id is its base name and its
definition's values, with each number written as JavaScript's String(n) writes it. Twin of the id in
web/src/build/engine/assemble.ts.
"""

from __future__ import annotations

import math
from collections.abc import Mapping
from decimal import Decimal
from typing import Any


def js_number(x: float) -> str:
    """A number as JavaScript's String(n) writes it: the shortest round-trip digits, laid out as ECMAScript's
    Number::toString does (1 not 1.0, 1e-7 not 1e-07, 1e+21, 0.000001)."""
    if math.isnan(x):
        return "NaN"
    if math.isinf(x):
        return "Infinity" if x > 0 else "-Infinity"
    if x == 0:
        return "0"
    sign = "-" if x < 0 else ""
    digits, point = _shortest_digits(abs(x))
    k = len(digits)  # the value is 0.<digits> times 10 to the power n
    n = point
    if k <= n <= 21:
        body = digits + "0" * (n - k)
    elif 0 < n <= 21:
        body = f"{digits[:n]}.{digits[n:]}"
    elif -6 < n <= 0:
        body = f"0.{'0' * -n}{digits}"
    else:
        e = n - 1
        mantissa = digits if k == 1 else f"{digits[0]}.{digits[1:]}"
        body = f"{mantissa}e{'+' if e >= 0 else '-'}{abs(e)}"
    return sign + body


# The shortest round-trip digits of a positive number, and n: the decimal point's place (value = 0.<digits> * 10^n).
# Decimal(repr(x)) is exact for the shortest repr Python gives a float (and for an int), so no rounding enters here.
def _shortest_digits(x: float) -> tuple[str, int]:
    _, digit_tuple, exponent = Decimal(repr(x)).as_tuple()
    digits = list(digit_tuple)
    while len(digits) > 1 and digits[-1] == 0:
        digits.pop()
        exponent += 1
    return "".join(str(d) for d in digits), len(digits) + exponent


def _js_string(value: Any) -> str:
    return value if isinstance(value, str) else js_number(value)


# A material's id is its base name and its definition's values, in a fixed order (R13.1): two ids are equal exactly when
# the definitions are, so no table state enters an id.
def material_id(name: str, material: Mapping[str, Any]) -> str:
    values = [material["type"], *material["base_color"], material["roughness"], material["metallic"], material["alpha"]]
    return f"{name}|{','.join(_js_string(value) for value in values)}"
