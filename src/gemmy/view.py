"""`gemmy view`: write a scene as one self-contained HTML page (three.js from a pinned CDN, no Blender), several scenes
as a static site of such pages. The hosted site (gemmy.site) renders its pages with the functions below.

Stdlib only. The page is `viewer/page.html`; its stylesheet and script are the other built files in `viewer/`
(`viewer.js` is the TypeScript viewer in `web/`, built by `npm --prefix web run build`; never edit the built files). It
reads the embedded scene JSON with the same meaning the Blender backend gives it (bond styles, arrow proportions,
see-through polyhedra).
"""

from __future__ import annotations

import base64
import html
import json
import re
from collections.abc import Mapping, Sequence
from pathlib import Path
from typing import Any
from urllib.parse import quote

from .render import looks
from .scene import SCENE_SCHEMA_VERSION, SceneDocument, check_references, check_version, from_dict
from .settings import Axes

VIEWER = Path(__file__).with_name("viewer")
# The binary trajectory reader (chemfiles.js's browser module). A worker imports it from beside its own script, so a
# hosted site and the live server serve it under this name next to the scripts.
CHEMFILES_FILE = "chemfiles.mjs"
# The placeholders of page.html and viewer.js (`__NAME__`), filled by render_page and shared_script. The constants are
# the ones both fill, so they are listed once and both patterns are built from that list.
_CONSTANT_PLACEHOLDERS = ("CONSTANTS_JSON", "AXIS_FONTS_JSON")
_PAGE_PLACEHOLDERS = (
    "TITLE",
    "HEAD",
    "SUBTITLE",
    "SCENE_JSON",
    "SCENE_FILE",
    "MODE",
    "COMPILER",
    "MOTION",
    "OPEN",
    "TABS",
)


def _placeholder_pattern(names: tuple[str, ...]) -> re.Pattern[str]:
    return re.compile(rf"__({'|'.join(names)})__")


_CONSTANT_PLACEHOLDER = _placeholder_pattern(_CONSTANT_PLACEHOLDERS)
_PAGE_PLACEHOLDER = _placeholder_pattern(_CONSTANT_PLACEHOLDERS + _PAGE_PLACEHOLDERS)
# The marks in page.html that a linked page replaces with references to the site's shared files. Each mark is the
# text the page carries; _template finds it by the same text.
_STYLE_MARK = "/*__STYLE__*/"
_SCRIPT_MARK = "//__SCRIPT__"
_INLINE_STYLE = f"<style>\n{_STYLE_MARK}</style>"
_INLINE_SCRIPT = f'<script type="module">\n{_SCRIPT_MARK}</script>'


def scene_json_for_html(data: Mapping[str, Any]) -> str:
    """JSON text that is safe inside a <script> element: `</script>` and `<!--` cannot occur in it."""
    text = json.dumps(data, separators=(",", ":"), ensure_ascii=False)
    return text.replace("<", "\\u003c").replace("\u2028", "\\u2028").replace("\u2029", "\\u2029")


def render_constants() -> dict[str, Any]:
    """The numbers the page shares with the Blender render (camera framing, lens, axis triad), from one place."""
    axes = Axes()
    return {
        "sceneSchemaVersion": SCENE_SCHEMA_VERSION,
        "distanceFactor": looks.DISTANCE_FACTOR,
        "distanceMin": looks.DISTANCE_MIN,
        "orthoFactor": looks.ORTHO_FACTOR,
        "orthoMin": looks.ORTHO_MIN,
        "sensorWidth": looks.SENSOR_WIDTH,
        "lenses": list(looks.LENS_CHOICES),
        "defaultLens": looks.DEFAULT_LENS,
        "triad": {
            "size": axes.size,
            "margin": axes.margin,
            "arrowRadius": looks.AXES_ARROW_RADIUS,
            "labelPad": looks.AXES_LABEL_PAD,
            "labelSize": looks.AXES_LABEL_SIZE,
            "labelReach": looks.AXES_LABEL_REACH,
            "headRadiusRatio": looks.AXES_HEAD_RADIUS_RATIO,
            "headLengthRatio": looks.AXES_HEAD_LENGTH_RATIO,
            "dotRadius": looks.AXES_DOT_RADIUS,
            "depthFadeMax": looks.DEPTH_FADE_MAX,
        },
    }


def _axis_fonts() -> dict[str, str]:
    """The axis label faces Blender uses, base64 by CSS weight: 700 for the triad (bold is the default), 400 for
    the page's a/b/c buttons."""
    faces = {"700": looks.BOLD_LABEL_FONT_CANDIDATES[0], "400": looks.LABEL_FONT_CANDIDATES[0]}
    return {weight: base64.b64encode(Path(path).read_bytes()).decode("ascii") for weight, path in faces.items()}


def _constant_values() -> dict[str, str]:
    """The two placeholders of viewer.js (and of the page): the same values for every page of a build."""
    return {"CONSTANTS_JSON": json.dumps(render_constants()), "AXIS_FONTS_JSON": json.dumps(_axis_fonts())}


def _tabs(tabs: Sequence[tuple[str, str]], current: int) -> str:
    """Links between sibling pages, one (label, folder) each: `gemmy serve` previews or a `gemmy view` site.

    Relative (`../folder/`), so a site still works under a sub-path such as https://user.github.io/gemmy/.
    Nothing for a single page."""
    if len(tabs) < 2:
        return ""
    current_attr = ' aria-current="page"'
    links = "".join(
        f'<a href="../{html.escape(quote(folder))}/"{current_attr if k == current else ""}>{html.escape(label)}</a>'
        for k, (label, folder) in enumerate(tabs)
    )
    return f'<nav class="tabs" aria-label="Structures">{links}</nav>'


def _template(assets: tuple[str, str] | None) -> str:
    """The built page with its stylesheet and script inserted, or (with `assets`, the hrefs of the site's shared
    style and viewer) referenced. This runs before the placeholders are filled, so scene text that contains a
    placeholder name is never mistaken for a marker."""
    page = (VIEWER / "page.html").read_text(encoding="utf-8")
    if assets is None:
        style = (VIEWER / "style.css").read_text(encoding="utf-8")
        script = (VIEWER / "viewer.js").read_text(encoding="utf-8")
        return page.replace(_STYLE_MARK, style).replace(_SCRIPT_MARK, script)
    style_href, script_href = (html.escape(href) for href in assets)
    return page.replace(_INLINE_STYLE, f'<link rel="stylesheet" href="{style_href}">').replace(
        _INLINE_SCRIPT, f'<script type="module" src="{script_href}"></script>'
    )


def _script_meta(name: str, href: str | None) -> str:
    """The meta that tells the viewer where a script of the page is, or nothing when the page has no such script."""
    return "" if href is None else f'<meta name="{name}" content="{html.escape(href)}">'


def render_page(
    scene_text: str,
    title: str,
    subtitle: str,
    scene_file: str = "scene.json",
    tabs: Sequence[tuple[str, str]] = (),
    tab: int = 0,
    mode: str = "scene",
    assets: tuple[str, str] | None = None,
    compiler: str | None = None,
    motion: str | None = None,
    open_files: bool = False,
    head: str | None = None,
) -> str:
    """The page with its placeholders filled. `mode` tells the viewer what to do when no scene is embedded: "live"
    (follow gemmy serve) or "load" (the loader). An embedded scene is always shown. `assets` (the hrefs of the
    shared style and viewer) makes the page use the site's shared files instead of carrying its own (see _template).
    `compiler` is the href of compile.js, when the page can compile structures (its meta; none otherwise), and `motion`
    the href of motion.js, the trajectory worker, under the same rule. `open_files` turns on the viewer's
    open-other-files behavior by default (web/src/ui/open-files.ts): the hosted site's pages do. `head` is the page's
    head metadata (its <title>, description and social tags, see gemmy.site); without it the title is
    "gemmy preview (title)"."""
    compiler_meta = _script_meta("gemmy-compiler", compiler)
    motion_meta = _script_meta("gemmy-motion", motion)
    open_meta = '<meta name="gemmy-open" content="1">' if open_files else ""
    values = {
        **_constant_values(),
        "TITLE": html.escape(title),
        "HEAD": head if head is not None else f"<title>gemmy preview ({html.escape(title)})</title>",
        "SUBTITLE": html.escape(subtitle),
        "SCENE_JSON": scene_text,
        "SCENE_FILE": html.escape(scene_file),
        "MODE": mode,
        "COMPILER": compiler_meta,
        "MOTION": motion_meta,
        "OPEN": open_meta,
        "TABS": _tabs(tabs, tab),
    }
    # One pass, so text inside the scene or the title is never mistaken for a placeholder.
    return _PAGE_PLACEHOLDER.sub(lambda m: values[m.group(1)], _template(assets))


def validate_scene_dict(scene: Mapping[str, Any]) -> None:
    """Raise ValueError (or TypeError for unknown keys) if `scene` is not a valid scene document."""
    check_version(scene.get("schema_version", SCENE_SCHEMA_VERSION))
    check_references(from_dict(SceneDocument, scene))


def render_viewer(
    scene: Mapping[str, Any],
    title: str,
    subtitle: str = "",
    scene_file: str = "scene.json",
    tabs: Sequence[tuple[str, str]] = (),
    tab: int = 0,
) -> str:
    """The page text for a scene dict; raises ValueError (or TypeError for unknown keys) if it is not valid.

    `scene_file` is how the copied `gemmy render` command names the scene; `tabs` link to sibling pages."""
    validate_scene_dict(scene)
    return render_page(scene_json_for_html(scene), title, subtitle, scene_file, tabs, tab, "scene")


def render_live_page(
    title: str,
    subtitle: str = "",
    scene_file: str = "scene.json",
    tabs: Sequence[tuple[str, str]] = (),
    tab: int = 0,
    compiler: str | None = None,
    motion: str | None = None,
) -> str:
    """A page with no scene embedded: it fetches scene.json and follows events, relative to its own URL (see
    `gemmy.serve`). With several `tabs` it links to the others. `compiler` is compile.js's href and `motion` is
    motion.js's, if served."""
    return render_page("", title, subtitle, scene_file, tabs, tab, "live", compiler=compiler, motion=motion)


def render_loader_page(
    title: str = "Scene viewer",
    assets: tuple[str, str] | None = None,
    compiler: str | None = None,
    motion: str | None = None,
    open_files: bool = False,
    head: str | None = None,
) -> str:
    """A page with no scene: it opens one from the address (?scene=, ?gist=), a URL typed in, or a dropped file (see
    web/src/ui/loader.ts). With no `assets` it needs no server and no other file than the viewer's own. With `compiler`
    (compile.js's href) it also opens a dropped structure file, and with `motion` (motion.js's href) a trajectory."""
    return render_page(
        "",
        title,
        "",
        mode="load",
        assets=assets,
        compiler=compiler,
        motion=motion,
        open_files=open_files,
        head=head,
    )


def read_scene(path: str | Path) -> dict[str, Any]:
    """The scene file's JSON (not validated: see validate_scene_dict)."""
    return json.loads(Path(path).read_text(encoding="utf-8"))


def write_viewer(
    scene: str | Path | Mapping[str, Any], out: str | Path, title: str | None = None, subtitle: str = ""
) -> Path:
    """Write the viewer page. `scene` is a scene.json path or an already loaded dict."""
    if isinstance(scene, (str, Path)):
        path = Path(scene)
        data = read_scene(path)
        title = title or path.stem
        scene_file = path.name
    else:
        data = scene
        title = title or "Structure"
        scene_file = "scene.json"
    out = Path(out)
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(render_viewer(data, title, subtitle, scene_file), encoding="utf-8")
    return out


def scene_names(paths: Sequence[Path]) -> list[str]:
    """The page names of scene files: their names without the extension, all different."""
    names = [path.stem for path in paths]
    if len(set(names)) < len(names):
        raise ValueError(f"scene file names must differ, they name the pages: {', '.join(names)}")
    return names


def write_site(scenes: Sequence[str | Path], out: str | Path, subtitle: str = "") -> Path:
    """A static site: `out/<name>/index.html` per scene file (name: the file name without extension), tabs between
    them, and `out/index.html` that opens the first. Links are relative, so `out` can be served under any path.
    Every scene is checked before anything is written. Returns `out/index.html`."""
    paths = [Path(scene) for scene in scenes]
    names = scene_names(paths)
    tabs = [(name, name) for name in names]
    pages = [
        render_viewer(read_scene(path), name, subtitle, path.name, tabs, k)
        for k, (path, name) in enumerate(zip(paths, names, strict=True))
    ]
    out = Path(out)
    for name, page in zip(names, pages, strict=True):
        (out / name).mkdir(parents=True, exist_ok=True)
        (out / name / "index.html").write_text(page, encoding="utf-8")
    first = html.escape(quote(names[0]))
    index = out / "index.html"
    index.write_text(
        f'<!doctype html>\n<meta charset="utf-8">\n<title>gemmy</title>\n'
        f'<meta http-equiv="refresh" content="0; url={first}/">\n<a href="{first}/">{html.escape(names[0])}</a>\n',
        encoding="utf-8",
    )
    return index


def shared_script() -> str:
    """viewer.js for a hosted site: the text every page of the build would inline, its two placeholders filled."""
    script = (VIEWER / "viewer.js").read_text(encoding="utf-8")
    values = _constant_values()
    return _CONSTANT_PLACEHOLDER.sub(lambda m: values[m.group(1)], script)


def shared_compiler() -> str:
    """compile.js: the structure compiler, a script of its own (no placeholders). Only pages with a compiler meta load
    it."""
    return (VIEWER / "compile.js").read_text(encoding="utf-8")


def shared_motion() -> str:
    """motion.js: the trajectory worker, a script of its own (no placeholders). Only pages with a motion meta load
    it."""
    return (VIEWER / "motion.js").read_text(encoding="utf-8")
