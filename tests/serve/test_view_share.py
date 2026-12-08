"""The viewer's page HTML written by gemmy.view: the loader page carries no scene and says load, and the other pages say
scene or live. The scene-side behavior (addresses, documents, views, tabs) is tested in
web/test/scene/scene-share.test.ts."""

from __future__ import annotations

import re

from gemmy.view import PageSpec, render_page, render_viewer
from tiny_scene import tiny_scene

# ---- the pages that carry the mode (the loader needs no scene in the page) ----


def _mode(page: str) -> str:
    match = re.search(r'<meta name="gemmy-mode" content="(\w+)"', page)
    assert match
    return match.group(1)


def test_the_loader_page_embeds_no_scene_and_says_load() -> None:
    page = render_page("", PageSpec("Scene viewer", mode="load"))
    assert _mode(page) == "load"
    match = re.search(r'<script type="application/json" id="scene-data">(.*?)</script>', page, re.S)
    assert match and match.group(1).strip() == ""


def test_the_other_pages_say_scene_or_live() -> None:
    assert _mode(render_viewer(_scene_for_page(), PageSpec("t"))) == "scene"
    assert _mode(render_page("", PageSpec("t", mode="live"))) == "live"


def _scene_for_page() -> dict:
    return tiny_scene()
