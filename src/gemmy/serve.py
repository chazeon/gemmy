"""`gemmy serve`: a local live previewer. Edit the config, save, the browser (and optionally a Blender image) updates.

Stdlib only; compile code is imported lazily inside `compile_build`. One `Preview` owns the state: it polls the
watched files, recompiles on change, keeps the last good scene, and wakes the server's event streams. A compile
error never replaces the last good scene; it is reported in the status until the next good compile. An optional
render step (a callable taking a scene.json path) runs in its own thread, never twice at once, and coalesces: a
compile that lands during a render triggers exactly one more render, with the latest scene.
"""

from __future__ import annotations

import dataclasses
import json
import re
import subprocess
import sys
import tempfile
import threading
import time
import webbrowser
from collections.abc import Callable, Sequence
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any

from .datafile import DataFileError, read_data
from .view import CHEMFILES_FILE, GZINDEX_FILE, VIEWER, PageSpec, read_scene, render_page, validate_scene_dict

Stamp = tuple[tuple[str, int | None, int | None], ...]
# The structure compiler and the motion worker, served beside the page: relative hrefs, so the /k/ previews reach them
# as /k/compile.js and /k/motion.js.
COMPILER_FILE = "compile.js"
MOTION_FILE = "motion.js"

_file_cache: dict[Path, tuple[int, bytes]] = {}


def _cached_bytes(path: Path) -> bytes:
    """The file's bytes, read again when its mtime changes: a rebuilt compile.js or motion.js reaches the next page, no
    restart."""
    mtime = path.stat().st_mtime_ns  # before the read: a write in between is read again on the next call
    hit = _file_cache.get(path)
    if hit is None or hit[0] != mtime:
        hit = (mtime, path.read_bytes())
        _file_cache[path] = hit
    return hit[1]


# The static files the server sends, by URL path: the file in the viewer folder and its content type. The page's own
# routes (/, /scene.json, /status, /events) are answered in do_GET.
ASSETS: dict[str, tuple[str, str]] = {
    f"/{COMPILER_FILE}": (COMPILER_FILE, "text/javascript; charset=utf-8"),
    f"/{MOTION_FILE}": (MOTION_FILE, "text/javascript; charset=utf-8"),
    f"/{CHEMFILES_FILE}": (CHEMFILES_FILE, "text/javascript; charset=utf-8"),
    f"/{GZINDEX_FILE}": (GZINDEX_FILE, "text/javascript; charset=utf-8"),
}


def _stamp(paths: list[Path]) -> Stamp:
    """Each file's (path, mtime, size): a file that appears or goes changes the stamp, since its values become None."""
    out = []
    for path in paths:
        try:
            st = path.stat()
            out.append((str(path), st.st_mtime_ns, st.st_size))
        except OSError:
            out.append((str(path), None, None))
    return tuple(out)


def _message(exc: BaseException) -> str:
    """The error as the page shows it: its type and its text."""
    text = str(exc).strip()
    return f"{type(exc).__name__}: {text}" if text else type(exc).__name__


# ---- what to build and what to watch ----


def scene_file_build(path: Path) -> tuple[Callable[[], dict[str, Any]], Callable[[], list[Path]]]:
    """Serve a fixed scene.json: re-read and validate it when it changes."""

    def build() -> dict[str, Any]:
        data = read_scene(path)
        validate_scene_dict(data)
        return data

    return build, lambda: [path]


def compile_build(
    config: Path, poscar: Path | None = None
) -> tuple[Callable[[], dict[str, Any]], Callable[[], list[Path]]]:
    """Compile the config (its structure, or `poscar` if given); watch the config, the structure and the files the
    config points to (relative to the config folder)."""

    def build() -> dict[str, Any]:
        from .compile.pipeline import compile_scene_from_files
        from .model.scene_file import scene_to_dict

        return scene_to_dict(compile_scene_from_files(config, poscar))

    def watch() -> list[Path]:
        from .config import referenced_files  # pydantic: imported here, not with the server

        paths = [config] + ([poscar] if poscar is not None else [])
        try:
            raw = read_data(config)
        except DataFileError:  # build() reports an unreadable config; until it reads, watch the config alone
            return paths
        names = referenced_files(raw, structure=poscar is None)
        return paths + [config.resolve().parent / name for name in names]

    return build, watch


class BlenderRender:
    """The render step for `gemmy render`'s settings: resolve a plan for the scene, run Blender in the background.

    `use_view` swaps in the camera of a view exported from the page and its two box toggles; the boxes' colors and
    widths stay as the command line set them."""

    def __init__(self, blender: str, settings: Any, output: Path) -> None:
        self.blender = blender
        self.settings = dataclasses.replace(settings, out=str(Path(output).resolve()))

    def use_view(self, raw: dict[str, Any]) -> None:
        """Take the camera and the two boxes from page-exported render settings; ValueError names a bad key."""
        from .config import validate_settings

        view = validate_settings(raw)
        cell_box = dataclasses.replace(self.settings.cell_box, show=view.cell_box.show)
        display_box = dataclasses.replace(self.settings.display_box, show=view.display_box.show)
        self.settings = dataclasses.replace(
            self.settings, camera=view.camera, cell_box=cell_box, display_box=display_box
        )

    def __call__(self, scene_path: Path) -> None:
        from .render.launch import build_command

        plan = json.dumps(dataclasses.asdict(self.settings.resolve(str(scene_path))), indent=2)
        with tempfile.TemporaryDirectory(prefix="gemmy-serve-") as tmp:
            plan_path = Path(tmp) / "plan.json"
            plan_path.write_text(plan, encoding="utf-8")
            result = subprocess.run(build_command(self.blender, str(plan_path)), capture_output=True, text=True)
        if result.returncode != 0:
            tail = "\n".join((result.stderr or result.stdout).strip().splitlines()[-12:])
            raise RuntimeError(f"Blender exited with {result.returncode}\n{tail}")


# ---- the live state ----


IDLE, RENDERING = "idle", "rendering"


@dataclasses.dataclass(frozen=True)
class RenderState:
    """The render step as the status event reports it; the page reads these keys (web/src/app/shell/live.ts)."""

    enabled: bool  # a Blender render is set up for this server
    state: str = IDLE  # RENDERING while Blender works
    output: str = "image"  # the image's path, as the page names it
    time: str | None = None  # the clock time of the last good render
    error: str | None = None  # the last render's failure, if it failed


class Preview:
    def __init__(
        self,
        build: Callable[[], dict[str, Any]],
        watch: Callable[[], list[Path]],
        *,
        page: PageSpec,
        render: Callable[[Path], None] | None = None,
        render_output: str = "image",
        apply_view: Callable[[dict[str, Any]], None] | None = None,
        poll: float = 0.5,
    ) -> None:
        """`page` gives the title and the tabs: its tabs are (name, "k") for every preview the server holds (the k-th is
        served at /k/), and its `tab` is this one. The page is live: it follows this preview's events."""
        self._build, self._watch, self._render, self.poll = build, watch, render, poll
        self._apply_view = apply_view
        live = dataclasses.replace(page, mode="live", compiler=COMPILER_FILE, motion=MOTION_FILE)
        self.page = render_page("", live).encode("utf-8")
        self.cond = threading.Condition()
        self.closed = False
        self.seq = 0
        self._token = time.time_ns()
        self._scene: bytes | None = None
        self._version: str | None = None
        self._error: str | None = None
        self._render_state = RenderState(enabled=render is not None, output=render_output)
        self._render_pending = False
        self._tmp = tempfile.TemporaryDirectory(prefix="gemmy-serve-")
        self._threads: list[threading.Thread] = []
        self._stamp: Stamp = ()

    # -- reading
    def scene_bytes(self) -> bytes | None:
        with self.cond:
            return self._scene

    def status(self) -> dict[str, Any]:
        with self.cond:
            return self._status_locked()

    def _status_locked(self) -> dict[str, Any]:
        return {"version": self._version, "error": self._error, "render": dataclasses.asdict(self._render_state)}

    def wait_for_change(self, last: int, timeout: float) -> tuple[int, dict[str, Any]]:
        """Wait until the state moves past sequence number `last`, or `timeout` seconds pass. Returns the current
        sequence number and status; the caller sends a status event when the number is not `last`."""
        with self.cond:
            if self.seq == last:
                self.cond.wait(timeout)
            return self.seq, self._status_locked()

    def _changed(self) -> None:  # call with the lock held
        self.seq += 1
        self.cond.notify_all()

    # -- compiling
    def recompile(self) -> bool:
        """Build the scene now. A failure keeps the last good scene and records the error. True if it built."""
        self._stamp = _stamp(self._watch())
        try:
            scene = self._build()
            body = json.dumps(scene).encode("utf-8")
        except Exception as exc:  # noqa: BLE001  # whatever the user typed must not kill the server
            message = _message(exc)
            print(f"error: {message}", file=sys.stderr, flush=True)
            with self.cond:
                self._error = message
                self._changed()
            return False
        with self.cond:
            self._scene = body
            self._error = None
            self._version = f"{self._token}-{self.seq + 1}"
            self._render_pending = self._render is not None
            self._changed()
        return True

    def _watch_loop(self) -> None:
        while not self.closed:
            time.sleep(self.poll)
            if self.closed:
                return
            if _stamp(self._watch()) != self._stamp:
                self.recompile()

    # -- rendering
    def render_view(self, raw: Any) -> None:
        """Use the camera and cell box of `raw` (render settings JSON) and render again, coalesced like a compile.

        Raises LookupError when serve was not started with --render or there is no scene yet, ValueError for settings
        that do not validate."""
        if self._render is None or self._apply_view is None:
            raise LookupError("gemmy serve was started without --render")
        if not isinstance(raw, dict):
            raise ValueError("expected a JSON object with render settings")
        with self.cond:
            if self._scene is None:
                raise LookupError("there is no good scene to render yet")
        self._apply_view(raw)
        with self.cond:
            self._render_pending = True
            self._changed()

    def _render_loop(self) -> None:
        assert self._render is not None
        path = Path(self._tmp.name) / "scene.json"
        while True:
            with self.cond:
                while not self._render_pending and not self.closed:
                    self.cond.wait(0.5)
                if self.closed:
                    return
                self._render_pending = False  # a compile during this render sets it again: one more render
                path.write_bytes(self._scene or b"{}")
                self._render_state = dataclasses.replace(self._render_state, state=RENDERING, error=None)
                self._changed()
            error = None
            try:
                self._render(path)
            except Exception as exc:  # noqa: BLE001  # a Blender failure is reported, the server goes on
                error = _message(exc)
                print(f"render error: {error}", file=sys.stderr, flush=True)
            with self.cond:
                done_at = time.strftime("%H:%M:%S") if error is None else self._render_state.time
                self._render_state = dataclasses.replace(self._render_state, state=IDLE, time=done_at, error=error)
                self._changed()

    # -- lifecycle
    def start(self) -> None:
        """Compile once (a failure is reported, not raised), then watch and render in background threads."""
        self.recompile()
        targets = [self._watch_loop] + ([self._render_loop] if self._render is not None else [])
        for target in targets:
            thread = threading.Thread(target=target, daemon=True)
            thread.start()
            self._threads.append(thread)

    def stop(self) -> None:
        with self.cond:
            self.closed = True
            self.cond.notify_all()
        for thread in self._threads:
            thread.join(timeout=2)
        self._tmp.cleanup()


# ---- HTTP ----


class _Handler(BaseHTTPRequestHandler):
    server: PreviewServer
    protocol_version = "HTTP/1.1"

    def log_message(self, format: str, *args: Any) -> None:  # quiet: the terminal shows compile errors
        pass

    def _send(self, code: int, body: bytes, content_type: str, headers: dict[str, str] | None = None) -> None:
        self.send_response(code)
        self.send_header("Content-Type", content_type)
        for name, value in (headers or {}).items():
            self.send_header(name, value)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def _route(self) -> tuple[Preview | None, str]:
        """/k/... is the k-th preview; any other path is the first one."""
        path = self.path.split("?", 1)[0]
        previews = self.server.previews
        match = re.fullmatch(r"/(\d+)(/.*)?", path)
        if match is None:
            return previews[0], path
        k = int(match.group(1))
        return (previews[k] if k < len(previews) else None), match.group(2) or ""

    def do_GET(self) -> None:
        preview, path = self._route()
        if preview is None:
            self._send(404, b"not found", "text/plain; charset=utf-8")
        elif path == "":  # /k: relative links in the page need the trailing slash
            self._send(301, b"", "text/plain; charset=utf-8", {"Location": self.path.split("?", 1)[0] + "/"})
        elif path == "/":
            self._send(200, preview.page, "text/html; charset=utf-8")
        elif path == "/scene.json":
            scene = preview.scene_bytes()
            if scene is None:
                self._send(404, json.dumps({"error": preview.status()["error"]}).encode(), "application/json")
            else:
                self._send(200, scene, "application/json")
        elif path in ASSETS:
            name, content_type = ASSETS[path]
            self._send(200, _cached_bytes(VIEWER / name), content_type)
        elif path == "/status":
            self._send(200, json.dumps(preview.status()).encode(), "application/json")
        elif path == "/events":
            self._events(preview)
        else:
            self._send(404, b"not found", "text/plain; charset=utf-8")

    def do_POST(self) -> None:
        preview, path = self._route()
        if preview is None or path != "/render-view":
            self._send(404, b"not found", "text/plain; charset=utf-8")
            return
        body = self.rfile.read(int(self.headers.get("Content-Length") or 0))
        try:
            preview.render_view(json.loads(body))
        except LookupError as exc:
            code, message = 409, str(exc)
        except (ValueError, TypeError) as exc:  # JSON syntax, validation and unknown keys
            code, message = 400, _message(exc)
        else:
            code, message = 200, None
        self._send(code, json.dumps({"error": message} if message else {"ok": True}).encode(), "application/json")

    def _events(self, preview: Preview) -> None:
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Connection", "close")
        self.end_headers()
        self.close_connection = True
        last = -1
        try:
            while not preview.closed:
                seq, status = preview.wait_for_change(last, 15)
                if seq != last:
                    last = seq
                    self.wfile.write(f"event: status\ndata: {json.dumps(status)}\n\n".encode())
                else:
                    self.wfile.write(b": keepalive\n\n")
                self.wfile.flush()
        except (BrokenPipeError, ConnectionResetError, OSError):
            return


class PreviewServer(ThreadingHTTPServer):
    daemon_threads = True

    def __init__(self, address: tuple[str, int], previews: Sequence[Preview]) -> None:
        super().__init__(address, _Handler)
        self.previews = list(previews)


def serve(previews: Sequence[Preview], host: str, port: int, open_browser: bool = False) -> int:
    """Run until Ctrl-C. Port 0 picks a free port; the URL printed is the real one."""
    try:
        server = PreviewServer((host, port), previews)
    except OSError as exc:
        print(f"error: cannot listen on {host}:{port}: {exc}", file=sys.stderr)
        return 2
    url = f"http://{host}:{server.server_address[1]}/"
    for preview in previews:
        preview.start()
    print(f"Serving {url} (Ctrl-C to stop)", flush=True)
    if open_browser:
        webbrowser.open(url)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("", flush=True)
    finally:
        for preview in previews:
            preview.stop()
        server.server_close()
    return 0
