// The viewer's loading of scenes by URL, gist or file (web/src/view/scene/): the address parsing, gzip detection and the scene checks,
// the view hash, the pose placement, the names, the examples, and the tab list. The page itself (the DOM) is not tested here.

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { addTab, chooseLeaving, closeTab, tabsOf, uniqueLabel } from "@/app/shell/tab-model";
import { isGzip } from "@/core/bytes/source";
import { baseDistance } from "@/view/camera/framing";
import { cameraPosition, upAxis, ZOOM_MAX, ZOOM_MIN } from "@/view/camera/view-state";
import { decodeAddress, decodeView, encodeAddress, encodeView, viewFromPose } from "@/view/camera/viewhash";
import { pickGistFile } from "@/view/scene/gist";
import { sceneFromBytes } from "@/view/scene/read";
import { fromOf, linkOf, nameOf, pageStructureOf, parseSources } from "@/view/scene/source";
import { examplesOf } from "../support/examples-gallery";

const BASE = "https://chazeon.github.io/gemmy/";
const BENZENE_GOLDEN = fileURLToPath(new URL("../../../tests/fixtures/benzene/scene.golden.json", import.meta.url));

function parseTry(search: string) {
  try {
    return { ok: parseSources(search, BASE) };
  } catch (error) {
    return { error: error instanceof Error ? error.message : String(error) };
  }
}

// The scene reader's message, or nothing when the text parses.
async function parseOrError(text: string): Promise<{ error?: string }> {
  try {
    await sceneFromBytes(new TextEncoder().encode(text));
    return {};
  } catch (error) {
    return { error: error instanceof Error ? error.message : String(error) };
  }
}

// A valid scene (the benzene fixture's golden) with `extra` set over it.
function sceneOf(extra: Record<string, unknown> = {}) {
  const golden = JSON.parse(readFileSync(BENZENE_GOLDEN, "utf-8"));
  return { ...golden, source_comment: "tiny", ...extra };
}

// A pose for the address: its eye, target and up, with the lens of a perspective view.
function poseOf(projection: "persp" | "ortho", eye: number[], at: number[], up: number[], zoom = 1.0) {
  return { projection, lens: projection === "persp" ? 50 : 0, zoom, eye, at, up };
}

// The placed camera of a pose, read back as its eye, target, up and zoom (null when the pose places nothing).
function placedOf(pose: ReturnType<typeof poseOf>, extent: number) {
  const view = viewFromPose(pose as never, extent, 50);
  if (view === null) return null;
  return {
    eye: cameraPosition(view, extent),
    at: view.target,
    up: upAxis(view.orientation),
    zoom: view.zoom,
    projection: view.projection,
    base: baseDistance(extent),
    zoomMin: ZOOM_MIN,
    zoomMax: ZOOM_MAX,
  };
}

const length = (v: number[]) => Math.hypot(...v);

function expectNear(actual: ArrayLike<number>, expected: number[], tolerance = 1e-6) {
  expect(actual.length).toBe(expected.length);
  for (let k = 0; k < expected.length; k++) expect(Math.abs(actual[k] - expected[k])).toBeLessThanOrEqual(tolerance);
}

const labelsOf = (list: { tabs: readonly { label: string }[] }) => list.tabs.map((tab) => tab.label);

// The tab list's home tab, as the page's tabs are objects with a label.
const HOME = { label: "home" };

describe("scene addresses", () => {
  it("scene URLs resolve against the page and several scenes are kept", () => {
    expect(parseTry("?scene=nacl/scene.json.gz&scene=https://example.org/a.json")).toEqual({
      ok: [
        { kind: "url", url: "https://chazeon.github.io/gemmy/nacl/scene.json.gz" },
        { kind: "url", url: "https://example.org/a.json" },
      ],
    });
  });

  it.each(["?scene=file:///etc/passwd", "?scene=javascript:alert(1)", "?scene=", "?scene=%20"])(
    "only http and https scene URLs are taken (%s)",
    (search) => {
      expect(parseTry(search)).toHaveProperty("error");
    },
  );

  it("a gist and a file are parsed, and a gist excludes a scene", () => {
    expect(parseTry("?gist=0123abcd&file=ice.json.gz")).toEqual({
      ok: [{ kind: "gist", id: "0123abcd", file: "ice.json.gz" }],
    });
    expect(parseTry("?gist=0123abcd")).toEqual({ ok: [{ kind: "gist", id: "0123abcd", file: null }] });
    expect(parseTry("?gist=0123abcd&scene=https://example.org/a.json")).toHaveProperty("error");
    expect(String(parseTry("?gist=0123abcd&scene=https://example.org/a.json").error)).toContain("not both");
    expect(String(parseTry("?gist=../../etc").error)).toContain("gist id");
  });

  it("an empty address asks for no scene", () => {
    expect(parseTry("")).toEqual({ ok: [] });
  });
});

describe("scene documents", () => {
  it("gzip is detected by its magic bytes, and both forms load", async () => {
    const plain = new TextEncoder().encode(JSON.stringify(sceneOf()));
    const compressed = new Uint8Array(gzipSync(plain));
    const fromGz = await sceneFromBytes(compressed);
    const fromPlain = await sceneFromBytes(plain);
    expect({
      gzip: isGzip(compressed),
      plain: isGzip(plain),
      empty: isGzip(new Uint8Array(0)),
      gzId: fromGz.source_comment,
      plainId: fromPlain.source_comment,
    }).toEqual({ gzip: true, plain: false, empty: false, gzId: "tiny", plainId: "tiny" });
  });

  it("a scene from another schema version is refused by name", async () => {
    const found = await parseOrError(JSON.stringify(sceneOf({ schema_version: 2 })));
    expect(found.error).toContain("schema_version 2");
    expect(found.error).toContain("reads version 6");
    expect(found.error).toContain("Recompile the scene from its config");
  });

  it("a v5 scene fails the version check with the recompile advice, whatever else it holds", async () => {
    const found = await parseOrError(JSON.stringify(sceneOf({ schema_version: 5, primitives: {} })));
    expect(found.error).toContain("schema_version 5");
    expect(found.error).toContain("reads version 6");
    expect(found.error).toContain("Recompile the scene from its config");
  });

  it("a document that is not a scene is refused", async () => {
    expect((await parseOrError(JSON.stringify([]))).error).toContain("not a gemmy scene");
    expect((await parseOrError("{")).error).toContain("not valid JSON");
  });

  it("a scene that breaks the schema is refused with its first problems named", async () => {
    const broken = sceneOf({ atoms: [{ key: "0@0,0,0", point: "9@0,0,0", radius: 1, material: "m0" }] });
    const found = await parseOrError(JSON.stringify(broken));
    expect(found.error).toContain("not a valid gemmy scene");
    expect(found.error).toContain("atoms[0]");
  });

  it("a gist takes the named file or the first scene file", () => {
    const files = {
      "notes.md": { filename: "notes.md", raw_url: "https://gist.example/notes" },
      "ice.json.gz": { filename: "ice.json.gz", raw_url: "https://gist.example/ice" },
      "nacl.JSON": { filename: "nacl.JSON", raw_url: "https://gist.example/nacl" },
    };
    const names = [pickGistFile(files as never, null).filename, pickGistFile(files as never, "notes.md").filename];
    let missing: string | null = null;
    try {
      pickGistFile({ "a.md": files["notes.md"] } as never, null);
    } catch (error) {
      missing = error instanceof Error ? error.message : String(error);
    }
    expect(names).toEqual(["ice.json.gz", "notes.md"]);
    expect(missing).toContain("no .json or .json.gz");
  });
});

describe("view hash", () => {
  it("a view round-trips to four figures and back to the same text", () => {
    const pose = {
      projection: "persp" as const,
      lens: 50,
      zoom: 1,
      eye: [1.23456, -0.000123456, 12345.6],
      at: [0, 0, 0],
      up: [0, 0, 1],
    };
    const text = encodeView(pose as never);
    const back = decodeView(text);
    expect(text).toBe("persp;lens=50;eye=1.235,-0.0001235,12350;at=0,0,0;up=0,0,1");
    expect(encodeView(back as never)).toBe(text);
    expect(back?.eye).toEqual([1.235, -0.0001235, 12350]);
  });

  it("an orthographic view keeps its zoom and drops the lens", () => {
    const text = encodeView({
      projection: "ortho",
      lens: 50,
      zoom: 1.23456,
      eye: [0, 0, 8],
      at: [0, 0, 0],
      up: [0, 1, 0],
    } as never);
    expect(text).toBe("ortho;zoom=1.235;eye=0,0,8;at=0,0,0;up=0,1,0");
    const back = decodeView(text);
    expect(back?.zoom).toBe(1.235);
    expect(back?.projection).toBe("ortho");
  });

  it.each([
    "",
    "sideways;lens=50;eye=0,0,1;at=0,0,0;up=0,0,1",
    "persp;lens=0;eye=0,0,1;at=0,0,0;up=0,0,1",
    "persp;lens=50;eye=0,0;at=0,0,0;up=0,0,1",
    "persp;lens=50;eye=0,0,x;at=0,0,0;up=0,0,1",
    "ortho;zoom=abc",
  ])("a view that is not one decodes to null (%j)", (text) => {
    expect(decodeView(text)).toBeNull();
  });
});

describe("address with a selection", () => {
  const pose = {
    projection: "persp" as const,
    lens: 50,
    zoom: 1,
    eye: [0, 0, 12],
    at: [0, 0, 0],
    up: [0, 1, 0],
  };
  const view = encodeView(pose as never);

  it.each([
    ["an atom", "atom 5"],
    ["an atom with an image shift", "atom 5+1_0_0"],
    ["a bond", "bond 5+1_0_0 6"],
    ["a polyhedron", "polyhedron 5 octahedron"],
  ])("%s's key round-trips through the address", (_, key) => {
    const text = encodeAddress(pose as never, key);
    const back = decodeAddress(text);
    expect(back.selection).toBe(key);
    expect(back.pose?.eye).toEqual([0, 0, 12]);
    expect(encodeAddress(back.pose as never, back.selection)).toBe(text);
  });

  it("the key is percent-encoded, so a space and a reference's plus are not read as separators", () => {
    const text = encodeAddress(pose as never, "atom 5+1_0_0");
    expect(text).toBe(`view=${view}&sel=atom%205%2B1_0_0`);
  });

  it("an address with no selection is the view alone", () => {
    expect(encodeAddress(pose as never, null)).toBe(`view=${view}`);
    expect(decodeAddress(`view=${view}`)).toEqual({ pose: decodeView(view), selection: null });
  });

  it("an empty key is no selection", () => {
    expect(decodeAddress(`view=${view}&sel=`).selection).toBeNull();
  });

  it("a key that no object has is read as written: the scene decides that it selects nothing", () => {
    expect(decodeAddress(`view=${view}&sel=atom%20nothing`).selection).toBe("atom nothing");
  });

  it("a garbled view with a selection keeps the selection and drops the view", () => {
    const back = decodeAddress("view=sideways;lens=50&sel=atom%205");
    expect(back.pose).toBeNull();
    expect(back.selection).toBe("atom 5");
  });

  it("an address with neither a view nor a selection says nothing", () => {
    expect(decodeAddress("")).toEqual({ pose: null, selection: null });
  });
});

describe("pose placement", () => {
  it("an orthographic eye far away moves to the standard distance in the same direction", () => {
    const eye = [37.56, -356.5, 1646.0];
    const at = [0.0, 0.0, 0.0];
    const placed = placedOf(poseOf("ortho", eye, at, [-0.6627, -0.6607, 0.3525], 0.7509), 20.0);
    if (placed === null) throw new Error("no placement");
    expect(length(placed.eye.map((x, i) => x - at[i]))).toBeCloseTo(20.0 * 8, 6);
    expectNear(
      placed.eye,
      eye.map((x) => (x / length(eye)) * 160.0),
    );
    expect(placed.at).toEqual(at);
    expect(placed.zoom).toBe(0.7509);
    expect(length(placed.up)).toBeCloseTo(1.0, 6);
  });

  it("an orthographic placement is taken from the target, not the origin", () => {
    const at = [1.0, 2.0, 3.0];
    const placed = placedOf(poseOf("ortho", [1.0, 2.0, 103.0], at, [0, 1, 0]), 10.0);
    expectNear(placed?.eye ?? [], [1.0, 2.0, 3.0 + 80.0]);
  });

  it("a perspective eye beyond the maximum distance is clamped to the minimum zoom", () => {
    const placed = placedOf(poseOf("persp", [0, 0, 5000], [0, 0, 0], [0, 1, 0]), 20.0);
    if (placed === null) throw new Error("no placement");
    expect(placed.zoom).toBeCloseTo(placed.zoomMin, 6);
    expect(length(placed.eye)).toBeCloseTo(placed.base / placed.zoomMin, 6);
  });

  it("a perspective eye inside the minimum distance is clamped to the maximum zoom", () => {
    const placed = placedOf(poseOf("persp", [0, 0.5, 0.5], [0, 0, 0], [0, 1, 0]), 20.0);
    if (placed === null) throw new Error("no placement");
    expect(placed.zoom).toBeCloseTo(placed.zoomMax, 6);
    expect(length(placed.eye)).toBeCloseTo(placed.base / placed.zoomMax, 6);
  });

  it("a perspective eye in range is unchanged", () => {
    const eye = [30.0, -40.0, 120.0];
    const placed = placedOf(poseOf("persp", eye, [0, 0, 0], [0, 1, 0]), 20.0);
    if (placed === null) throw new Error("no placement");
    expectNear(placed.eye, eye);
    expect(placed.zoom).toBeCloseTo(placed.base / length(eye), 6);
  });

  it.each([
    ["an eye on the target has no direction", poseOf("ortho", [0, 0, 0], [0, 0, 0], [0, 1, 0])],
    ["an eye on the target (perspective) has no direction", poseOf("persp", [4, 4, 4], [4, 4, 4], [0, 1, 0])],
    ["a zero up places nothing", poseOf("persp", [0, 0, 9], [0, 0, 0], [0, 0, 0])],
  ])("a pose without a direction places nothing (%s)", (_name, pose) => {
    expect(placedOf(pose, 20.0)).toBeNull();
  });
});

describe("names, sources and links", () => {
  it("a scene is named after its folder or its file", () => {
    expect([
      nameOf({ kind: "url", url: "https://x.example/nacl/scene.json.gz" } as never),
      nameOf({ kind: "url", url: "https://x.example/runs/ice-ih.json" } as never),
      nameOf({ kind: "url", url: "https://x.example/a%20b/scene.json" } as never),
      nameOf({ kind: "gist", id: "0123", file: "ice.json.gz" } as never),
    ]).toEqual(["nacl", "ice-ih", "a b", "ice.json.gz"]);
  });

  it("an examples structure is fetched from its folder", () => {
    const source = pageStructureOf("POSCAR", ["labels.json", "config.toml"], "https://chazeon.github.io/gemmy/nacl/");
    expect([
      source.kind,
      source.file.name,
      source.file.url,
      source.sidecars.map((file) => file.url),
      nameOf(source),
      fromOf(source),
    ]).toEqual([
      "page-structure",
      "POSCAR",
      "https://chazeon.github.io/gemmy/nacl/POSCAR",
      ["https://chazeon.github.io/gemmy/nacl/labels.json", "https://chazeon.github.io/gemmy/nacl/config.toml"],
      "POSCAR",
      "https://chazeon.github.io/gemmy/nacl/POSCAR",
    ]);
  });

  it("an examples structure names only plain files of its folder", () => {
    const base = "https://chazeon.github.io/gemmy/nacl/";
    const tryNames = (structure: string, files: string[]) => {
      try {
        return pageStructureOf(structure, files, base).file.url;
      } catch (error) {
        return error instanceof Error ? error.message : String(error);
      }
    };
    expect(tryNames("a#b.cif", [])).toBe("https://chazeon.github.io/gemmy/nacl/a%23b.cif");
    expect(tryNames("../POSCAR", [])).toContain("not a plain file name");
    expect(tryNames("POSCAR", ["https://evil.example/x"])).toContain("not a plain file name");
  });

  it("a bad gallery entry is skipped and the others stay", async () => {
    const entry = (name: string, structure = "POSCAR", thumbnail = `${name}/thumbnail.png`) => ({
      name,
      title: name,
      description: "d",
      thumbnail,
      structure: { structure, files: [] },
    });
    const warn = console.warn;
    console.warn = () => {};
    try {
      const kept = (
        await examplesOf([
          entry("nacl"),
          entry("ice", ""),
          entry("zeta", "POSCAR", "../x.png"),
          entry("../up"),
          { name: 1 },
        ] as never)
      ).map((example) => example.name);
      expect(kept).toEqual(["nacl"]);
    } finally {
      console.warn = warn;
    }
  });

  it("every kind of source has a name, a line and a link", () => {
    const page = "https://chazeon.github.io/gemmy/#view=persp;lens=50";
    const names = { name: "nacl", from: "a crystal" };
    const file = { kind: "file", file: { name: "mine.json" } };
    const embedded = { kind: "embedded", doc: {}, page: names };
    const live = { kind: "live", page: names };
    expect({
      names: [
        nameOf(file as never),
        nameOf(live as never),
        nameOf(embedded as never),
        nameOf({ kind: "gist", id: "0123", file: null } as never),
      ],
      lines: [
        fromOf(file as never),
        fromOf(live as never),
        fromOf({ kind: "url", url: "https://example.org/a.json" } as never),
      ],
      structureTab: linkOf(pageStructureOf("POSCAR", [], "https://chazeon.github.io/gemmy/nacl/"), page),
      sceneTab: linkOf({ kind: "url", url: "https://example.org/a.json" } as never, page),
      gistTab: linkOf({ kind: "gist", id: "0123", file: null } as never, page),
      gistFileTab: linkOf({ kind: "gist", id: "0123", file: "ice.json.gz" } as never, page),
      liveTab: linkOf(live as never, page),
      embeddedTab: linkOf(embedded as never, page),
      fileTab: linkOf(file as never, page),
    }).toEqual({
      names: ["mine.json", "nacl", "nacl", "gist 0123"],
      lines: ["local file", "a crystal", "https://example.org/a.json"],
      structureTab: "https://chazeon.github.io/gemmy/",
      sceneTab: "https://chazeon.github.io/gemmy/?scene=https%3A%2F%2Fexample.org%2Fa.json",
      gistTab: "https://chazeon.github.io/gemmy/?gist=0123",
      gistFileTab: "https://chazeon.github.io/gemmy/?gist=0123&file=ice.json.gz",
      liveTab: "https://chazeon.github.io/gemmy/",
      embeddedTab: null,
      fileTab: null,
    });
  });
});

describe("the viewer's tab list", () => {
  const own = { label: "nacl" };
  const ice = { label: "ice-ih" };
  const drop = { label: "mine.json" };

  it("a tab added is the last and the current one", () => {
    const first = tabsOf([own]);
    const added = addTab(first, drop);
    expect({ labels: labelsOf(added), current: added.current, before: first.current }).toEqual({
      labels: ["nacl", "mine.json"],
      current: 1,
      before: 0,
    });
  });

  it("choosing a tab makes it current, and an index out of range changes nothing", () => {
    const list = tabsOf([own, ice, drop], 2);
    expect({
      chosen: chooseLeaving(list, 0, () => false).current,
      kept: chooseLeaving(list, 3, () => false) === list,
      negative: chooseLeaving(list, -1, () => false) === list,
    }).toEqual({ chosen: 0, kept: true, negative: true });
  });

  it("closing the current tab makes the previous one current", () => {
    const closed = closeTab(tabsOf([own, ice, drop], 2), 2, HOME);
    expect({ labels: labelsOf(closed), current: closed.current }).toEqual({ labels: ["nacl", "ice-ih"], current: 1 });
  });

  it("closing the first tab while it is current leaves the next one first", () => {
    const closed = closeTab(tabsOf([ice, drop], 0), 0, HOME);
    expect({ labels: labelsOf(closed), current: closed.current }).toEqual({ labels: ["mine.json"], current: 0 });
  });

  it("closing a tab before the current one keeps the same tab current", () => {
    const closed = closeTab(tabsOf([own, ice, drop], 2), 0, HOME);
    expect({ labels: labelsOf(closed), current: closed.current }).toEqual({
      labels: ["ice-ih", "mine.json"],
      current: 1,
    });
  });

  it("closing a tab after the current one changes nothing but the list", () => {
    const closed = closeTab(tabsOf([own, ice, drop], 0), 2, HOME);
    expect({ labels: labelsOf(closed), current: closed.current }).toEqual({ labels: ["nacl", "ice-ih"], current: 0 });
  });

  it("a repeated label gets the smallest free number", () => {
    expect([
      uniqueLabel("ice.json", []),
      uniqueLabel("ice.json", ["nacl"]),
      uniqueLabel("ice.json", ["ice.json"]),
      uniqueLabel("ice.json", ["ice.json", "ice.json (2)"]),
    ]).toEqual(["ice.json", "ice.json", "ice.json (2)", "ice.json (3)"]);
  });
});
