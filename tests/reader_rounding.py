"""Rounding for the reader parity tests: a read's numbers are rounded the way the expected files hold them, so a read
and the expected value compare equal (tests/readers/test_reader_contract.py and
tests/structure/test_reader_edge_parity.py)."""

ROUND_DIGITS = 6


def rounded(values) -> list:
    """Each number rounded to ROUND_DIGITS, with -0.0 made 0.0, so a read and the expected file compare equal."""
    return [[round(x, ROUND_DIGITS) + 0.0 for x in row] for row in values]
