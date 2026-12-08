"""Keep the viewer's production code count on the path to R59's 40,000 lines."""

import re
from pathlib import Path

PAGE = Path(__file__).resolve().parents[2] / "web" / "src"
CEILING = Path(__file__).with_name("page_lines.txt")
TOKEN = re.compile(r"""//|/\*|\*/|['"`]|\\.""")


def code_lines(source: str) -> int:
    """Count nonblank lines containing code, skipping line and block comments outside literals."""
    block = False
    quote = None
    count = 0
    for line in source.splitlines():
        if not line.strip():
            continue
        code = quote is not None
        end = 0
        for token in TOKEN.finditer(line):
            if not block and line[end : token.start()].strip():
                code = True
            end = token.end()
            word = token[0]
            if block:
                if word == "*/":
                    block = False
            elif quote is not None:
                if word == quote:
                    quote = None
            elif word == "//":
                break
            elif word == "/*":
                block = True
            else:
                code = True
                if word in ("'", '"', "`"):
                    quote = word
        else:
            code |= not block and bool(line[end:].strip())
        count += code
        if quote != "`" and not line.endswith("\\"):
            quote = None
    return count


def page_code_lines() -> int:
    return sum(
        code_lines(path.read_text(encoding="utf-8"))
        for path in PAGE.rglob("*")
        if path.suffix in {".ts", ".tsx"} and "vendor" not in path.relative_to(PAGE).parts and path.is_file()
    )


def test_page_lines_stay_within_ceiling() -> None:
    total = page_code_lines()
    ceiling = int(CEILING.read_text(encoding="utf-8"))
    assert total <= ceiling, f"web/src has {total:,} production code lines. The R59 ceiling is {ceiling:,}."


def test_code_lines_ignore_comments_and_keep_literals() -> None:
    source = """
// a line comment
/** documentation
 * continues here
 */
/* inline comment */ const url = "https://example.com"; // trailing comment
const marker = "/*"; /* opening comment
still a comment */ const escaped = '\\'//';

const template = `
// part of the template
`;
"""
    assert code_lines(source) == 6
