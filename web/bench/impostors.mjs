// Run from the repository root. The mesh source is an archive of the base commit.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { resolve } from "node:path";
import { chromium } from "@playwright/test";
import { build } from "esbuild";
import { shallowFaces } from "./impostor-face-fixture.mjs";

const artifacts = resolve("build/impostors");
const out = resolve(process.env.GEMMY_IMPOSTOR_OUTPUT ?? artifacts);
const base = resolve(artifacts, "base");
await mkdir(out, { recursive: true });
const small = JSON.parse(await readFile("tests/fixtures/rocksalt/scene.golden.json"));
small.bonds[0].line_style = "dashed";
small.bonds[1].line_style = "dotted";
const grazing = shallowFaces(small);
const fixtures = { small, grazing };
const dense = { ...small, points: [], atoms: [], bonds: [], arrows: [], polyhedra: [], topologies: [] };
dense.cell = dense.display_box = {
  origin: [0, 0, 0],
  vectors: [
    [32, 0, 0],
    [0, 32, 0],
    [0, 0, 8],
  ],
};
const atomMaterial = small.atoms[0].material;
const bondMaterial = small.bonds[0].materials[0];
for (let z = 0; z < 8; z++) {
  for (let y = 0; y < 32; y++) {
    for (let x = 0; x < 32; x++) {
      const ref = String(dense.atoms.length);
      const key = `${ref}@0,0,0`;
      dense.points.push({
        key,
        ref,
        label: "Mg",
        element: "Mg",
        position: [x, y, z],
        fractional: [x / 32, y / 32, z / 8],
      });
      dense.atoms.push({ key, point: key, material: atomMaterial, radius: 0.38 });
      if (x) {
        const a = `${Number(ref) - 1}@0,0,0`;
        dense.bonds.push({
          key: `${a}|${key}|0`,
          entity: `${Number(ref) - 1}|${ref}|0,0,0|0`,
          points: [a, key],
          material: bondMaterial,
          radius: 0.095,
          line_style: "solid",
          rule: 0,
        });
      }
    }
  }
}
fixtures.dense = dense;
const { constants, fonts } = JSON.parse(
  execFileSync(
    ".venv/bin/python",
    [
      "-c",
      "import json; from gemmy.view import render_constants, _axis_fonts; print(json.dumps(dict(constants=render_constants(), fonts=_axis_fonts())))",
    ],
    { encoding: "utf8" },
  ),
);
const entry = `
import "./src/main";
import { renderer, root, scene } from "./src/view/render/draw";
import { nextFrame } from "./src/view/render/loop";
import { camera, loaded, showBonds } from "./src/view/state";
import { Vector3 } from "three";
import { applyQuality } from "./src/view/render/quality-apply";
import { selection } from "./src/app/stage/picking";
import { exposeTestHooks } from "./e2e/support/viewer-hooks";
window.__gemmyTest = true;
exposeTestHooks();
Object.assign(window, { probe: {
  nextFrame, selection, showBonds, loaded,
  atomPixel(index) {
    const p = loaded.peek().publication.loaded.points[index].position;
    const ndc = new Vector3(...p).add(root.position).project(camera.peek());
    const rect = renderer.domElement.getBoundingClientRect();
    return [rect.left + (ndc.x + 1) * rect.width / 2, rect.top + (1 - ndc.y) * rect.height / 2];
  },
  async measure(level, playing = false) {
    const gl = renderer.getContext();
    const timer = gl.getExtension("EXT_disjoint_timer_query_webgl2");
    const debug = gl.getExtension("WEBGL_debug_renderer_info");
    const draw = () => {
      QUALITY_CALL;
      renderer.render(scene, camera.peek());
    };
    const samples = [];
    let triangles;
    for (let i = 0; i < 9; i++) {
      await new Promise(requestAnimationFrame);
      const query = timer && gl.createQuery();
      const start = performance.now();
      if (query) gl.beginQuery(timer.TIME_ELAPSED_EXT, query);
      draw();
      triangles = renderer.info.render.triangles;
      if (query) gl.endQuery(timer.TIME_ELAPSED_EXT);
      // Completion time is reported separately when the timer extension is absent.
      gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
      const wall = performance.now() - start;
      if (query) {
        const deadline = performance.now() + 5000;
        while (!gl.getQueryParameter(query, gl.QUERY_RESULT_AVAILABLE)) {
          if (performance.now() > deadline) throw new Error("GPU timer query did not complete");
          await new Promise(requestAnimationFrame);
        }
        if (i >= 3 && !gl.getParameter(timer.GPU_DISJOINT_EXT)) samples.push(gl.getQueryParameter(query, gl.QUERY_RESULT) / 1e6);
        gl.deleteQuery(query);
      } else if (i >= 3) samples.push(wall);
    }
    return { timer: !!timer, gpu: debug && gl.getParameter(debug.UNMASKED_RENDERER_WEBGL),
      msaa: gl.getParameter(gl.SAMPLES), sampleVariables: !!gl.getExtension("OES_sample_variables"),
      triangles, samples };
  }
}});
`;
const scripts = new Map();
const versions = process.argv.includes("--smoke")
  ? [["trial", "web"]]
  : [
      ["mesh", resolve(base, "web")],
      ["trial", "web"],
    ];
for (const [name, dir] of versions) {
  const bundled = await build({
    absWorkingDir: resolve(dir),
    stdin: {
      contents: entry.replace(
        "QUALITY_CALL",
        name === "mesh"
          ? "applyQuality(loaded.peek().drawn, level, { outlinesOn: true, playing })"
          : "applyQuality(level, true)",
      ),
      resolveDir: resolve(dir),
      sourcefile: "impostor-benchmark.ts",
    },
    bundle: true,
    format: "esm",
    target: "es2022",
    jsx: "automatic",
    write: false,
    define: {
      __CONSTANTS_JSON__: JSON.stringify(constants),
      __AXIS_FONTS_JSON__: JSON.stringify(fonts),
      "process.env.NODE_ENV": '"production"',
    },
  });
  scripts.set(name, bundled.outputFiles[0].text);
}
const template = await readFile("web/page.html", "utf8");
const css = await readFile("web/style.css", "utf8");
const compareFiles = new Map(
  await Promise.all(
    [
      ["index.html", "text/html"],
      ["compare.js", "text/javascript"],
      ["viewer.css", "text/css"],
    ].map(async ([name, type]) => [name, { type, data: await readFile(resolve(artifacts, "compare", name)) }]),
  ),
);
const server = createServer((req, res) => {
  const url = new URL(req.url, "http://localhost");
  const [name, fixture] = url.pathname.slice(1).split("/");
  if (name === "compare") {
    const { type, data } = compareFiles.get(fixture);
    res.setHeader("Content-Type", type);
    return res.end(data);
  }
  if (fixture === "viewer.js") {
    res.setHeader("Content-Type", "text/javascript");
    return res.end(scripts.get(name));
  }
  const html = template
    .replace("/*__STYLE__*/", css)
    .replace("//__SCRIPT__", `import "/${name}/viewer.js";`)
    .replaceAll(
      /__[A-Z_]+__/g,
      (token) =>
        ({
          __TITLE__: "Impostor comparison",
          __SCENE_JSON__: JSON.stringify(fixtures[fixture] ?? small),
        })[token] ?? "",
    )
    .replaceAll(/<link[^>]*https:\/\/fonts[^>]*>\n/g, "");
  res.end(html);
});
await new Promise((done) => server.listen(0, "127.0.0.1", done));
try {
  const browser = await chromium.launch({ channel: "chrome", headless: true, args: ["--enable-unsafe-swiftshader"] });
  try {
    const page = await browser.newPage({ viewport: { width: 800, height: 600 }, deviceScaleFactor: 1 });
    console.log(browser.version());
    const origin = `http://127.0.0.1:${server.address().port}`;
    const errors = [];
    const baselineWarnings = new Map();
    page.on("pageerror", (error) => {
      errors.push(error.message);
      console.error(error);
    });
    page.on("console", (message) => {
      if (message.type() !== "error") return;
      if (message.text().includes("computeBoundingSphere(): Computed radius is NaN")) {
        baselineWarnings.set(message.text(), (baselineWarnings.get(message.text()) ?? 0) + 1);
        return;
      }
      errors.push(message.text());
      console.error(message.text());
    });
    const open = async (name, fixture, capture = true) => {
      await page.goto(`${origin}/${name}/${fixture}${capture ? "?capture=1" : ""}`);
      await page
        .waitForFunction(() => window.probe?.loaded.peek().publication, { timeout: 10000 })
        .catch(async (error) => {
          throw new Error(await page.locator("#overlay").textContent(), { cause: error });
        });
      if (!capture) await page.addStyleTag({ content: "#ui, #triad { display: none !important; }" });
      if (capture) {
        await page.evaluate(() => window.gemmy.ready());
        await page.evaluate(async () => {
          window.gemmy.set({ axes: false, unitCell: false, displayBox: false });
          await window.gemmy.rendered();
        });
      }
    };
    const all = {};
    for (const [name] of versions) {
      await open(name, "small");
      for (const [theme, width] of [
        ["light", 1],
        ["dark", 2],
      ]) {
        if (theme === "dark")
          await page.evaluate(() => {
            window.gemmy.set({ view: window.gemmy.state().view.replace(/^ortho;zoom=[^;]+/, "persp;lens=50") });
          });
        const { png, svg } = await page.evaluate(
          async ([theme, outlineWidth]) => {
            window.gemmy.set({ theme, outlineWidth });
            await window.gemmy.rendered();
            const blob = await window.gemmy.export("png", { transparent: false });
            const svg = await window.gemmy.export("svg");
            return { png: [...new Uint8Array(await blob.arrayBuffer())], svg };
          },
          [theme, width],
        );
        assert(svg.includes("<path"));
        await writeFile(resolve(out, `${name}-${theme}.png`), Buffer.from(png));
        await writeFile(resolve(out, `${name}-${theme}.svg`), svg);
      }
      if (name === "trial") {
        const alpha = await page.evaluate(async () => {
          window.gemmy.set({ axes: true });
          await window.gemmy.rendered();
          const svg = await window.gemmy.export("svg");
          if (!svg.includes("<path")) throw new Error("empty traced SVG");
          const image = await createImageBitmap(await window.gemmy.export("png"));
          const canvas = new OffscreenCanvas(image.width, image.height);
          const context = canvas.getContext("2d");
          context.drawImage(image, 0, 0);
          const pixels = context.getImageData(0, 0, image.width, image.height).data;
          return { corner: pixels[3], opaque: pixels.some((value, i) => i % 4 === 3 && value === 255) };
        });
        assert.deepEqual(alpha, { corner: 0, opaque: true });
        const comparison = await page.evaluate(() => window.__gemmyCompareWithCpu());
        assert(comparison.covered > 0);
        assert(comparison.differing / comparison.covered <= 0.002, JSON.stringify(comparison));
        await open(name, "small", false);
        await page.evaluate(() => window.probe.nextFrame());
        const document = await page.evaluate(() => window.probe.loaded.peek().publication.loaded);
        let selected = false;
        for (const atom of document.atoms.slice(0, 20)) {
          const i = document.points.findIndex((point) => point.key === atom.point);
          const [x, y] = await page.evaluate((index) => window.probe.atomPixel(index), i);
          await page.mouse.click(x, y);
          selected = await page.evaluate(() => window.probe.selection.peek()?.collection === "atoms");
          if (selected) break;
        }
        assert(selected, "click selects an atom");
        await page.evaluate(() => window.probe.nextFrame());
      }
      await open(name, "grazing");
      const grazingPng = await page.evaluate(async () => {
        window.gemmy.set({ theme: "light", view: "ortho;zoom=1;eye=0,0,15;at=0,0,0;up=0,1,0" });
        await window.gemmy.rendered();
        const png = await window.gemmy.export("png", { transparent: false });
        return [...new Uint8Array(await png.arrayBuffer())];
      });
      await writeFile(resolve(out, `${name}-grazing.png`), Buffer.from(grazingPng));
      if (!process.argv.includes("--smoke")) {
        console.log("Measuring", name);
        await open(name, "dense");
        await page.screenshot({ path: resolve(out, `${name}-dense.png`) });
        all[name] = {};
        for (const [label, bonds, level, playing] of [
          ["atoms-full", false, "full", false],
          ["atoms-playback", false, "full", true],
          ["atoms-and-bonds-full", true, "full", false],
          ["atoms-and-bonds-moving", true, "moving", false],
        ]) {
          await page.evaluate(async (bonds) => {
            window.probe.showBonds.value = bonds;
            await window.probe.nextFrame();
          }, bonds);
          all[name][label] = await page.evaluate(
            ([level, playing]) => window.probe.measure(level, playing),
            [level, playing],
          );
        }
        await writeFile(resolve(out, "timings.json"), JSON.stringify(all, null, 2));
      }
      assert.equal(errors.length, 0, errors[0]);
      if (baselineWarnings.size) console.log(name, Object.fromEntries(baselineWarnings));
      baselineWarnings.clear();
    }
    await page.goto(`${origin}/compare/index.html`);
    await page.locator("#stage canvas").waitFor({ state: "visible" });
    await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
    await page.screenshot({ path: resolve(out, "compare-light.png") });
    await page.locator("#theme").selectOption("dark");
    await page.locator("#projection").selectOption("perspective");
    await page.locator("#width").fill("2.5");
    await page.mouse.move(620, 220);
    await page.mouse.down();
    await page.mouse.move(654, 232, { steps: 4 });
    await page.mouse.up();
    assert.equal(await page.locator("html").getAttribute("data-theme"), "dark");
    assert.equal(await page.locator("output").textContent(), "2.50");
    await page.screenshot({ path: resolve(out, "compare-dark.png") });
    assert.equal(errors.length, 0, errors[0]);
  } finally {
    await browser.close();
  }
} finally {
  server.close();
}
