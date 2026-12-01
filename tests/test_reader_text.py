"""The reader text rules (src/gemmy/readers/text.py): one decoder and one line splitter, as the page reads text. The
splitter breaks at CR LF, a lone CR and a lone LF only, so a form feed, U+2028, U+2029, U+001C or U+0085 in a comment
stays inside its line, and a final line break starts no new line."""

from __future__ import annotations

from gemmy.readers.text import decode, split_lines


def test_a_lone_cr_a_crlf_and_a_lone_lf_each_end_a_line() -> None:
    assert split_lines("a\rb\r\nc\nd") == ["a", "b", "c", "d"]


def test_lf_crlf_and_lone_cr_in_one_text_split_alike() -> None:
    assert split_lines("a\nb\r\nc\rd\n") == ["a", "b", "c", "d"]


def test_form_feed_unicode_separators_and_next_line_do_not_split() -> None:
    text = "a\x0cb\u2028c\u2029d\x1ce\x85f"
    assert split_lines(text) == [text]


def test_a_final_line_break_ends_its_line_and_starts_no_other() -> None:
    assert split_lines("a\n") == ["a"]
    assert split_lines("a\r\n") == ["a"]


def test_a_blank_line_before_the_final_break_is_a_line() -> None:
    assert split_lines("a\n\n") == ["a", ""]


def test_an_empty_text_has_no_lines() -> None:
    assert split_lines("") == []


def test_a_leading_byte_order_mark_is_dropped_by_the_decoder() -> None:
    assert decode(b"\xef\xbb\xbfFe O\r\n") == "Fe O\r\n"
