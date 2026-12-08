// The merged coverage report of `npm --prefix web run coverage` (docs/testing.md "Coverage"). Three inputs, all about
// web/src/**/*.ts: the browser suite's V8 entries (web/coverage/e2e-raw, one file per test, each script's source stored
// once under sources/), Vitest's istanbul JSON (web/coverage/vitest/coverage-final.json), and the node bridge's V8 data
// (web/coverage/bridge-raw, one file per node process; its bundles in web/coverage/bridge-bundles carry inline source
// maps, tests/node_coverage.py). The V8 entries are converted to istanbul by monocart-coverage-reports (its source maps
// map each bundle back to web/src); the istanbul sets are merged into one report (HTML, lcov, json-summary) in
// web/coverage/report, and the summary is printed per area of web/src (its band and area: build/config, view/page).
import { existsSync, readdirSync, readFileSync, rmSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { CoverageReport } from "monocart-coverage-reports";

const here = path.dirname(fileURLToPath(import.meta.url));
const COVERAGE = path.join(here, "coverage");
const RAW = path.join(COVERAGE, "e2e-raw");
const SOURCES = path.join(RAW, "sources");
const VITEST = path.join(COVERAGE, "vitest", "coverage-final.json");
const BROWSER = path.join(COVERAGE, "browser-istanbul");
const BRIDGE_RAW = path.join(COVERAGE, "bridge-raw");
const BRIDGE_BUNDLES = path.join(COVERAGE, "bridge-bundles");
const BRIDGE = path.join(COVERAGE, "bridge-istanbul");
const REPORT = path.join(COVERAGE, "report");
const SRC = path.join(here, "src");

// monocart writes its paths without the leading slash of an absolute path ("Volumes/..."), and the browser's sources
// relative to web/ ("src/..."); Vitest's are absolute.
const absolutePath = (key) => (key.startsWith("/") ? key : `/${key}`);
const fromKey = (key) =>
  key.startsWith("/") ? key : existsSync(path.join(here, key)) ? path.join(here, key) : absolutePath(key);

// Only the viewer's TypeScript: anything outside web/src (three.js, fastatoms, the pages' own HTML, the JSON the
// sources import) is dropped.
function srcOnly(istanbul) {
  const kept = {};
  for (const [key, file] of Object.entries(istanbul)) {
    const absolute = fromKey(key);
    if (absolute.startsWith(`${SRC}${path.sep}`) && /\.tsx?$/.test(absolute))
      kept[absolute] = { ...file, path: absolute };
  }
  return kept;
}

// The browser suite's entries, test file by test file, as V8 data for monocart. The source text is read once per hash.
async function browserToIstanbul() {
  const mcr = new CoverageReport({ name: "browser", outputDir: BROWSER, reports: [["json"]] });
  const texts = new Map();
  const text = (hash) => {
    if (!texts.has(hash)) texts.set(hash, readFileSync(path.join(SOURCES, `${hash}.js`), "utf8"));
    return texts.get(hash);
  };
  for (const file of readdirSync(RAW).filter((name) => name.endsWith(".json"))) {
    const { entries } = JSON.parse(readFileSync(path.join(RAW, file), "utf8"));
    await mcr.add(entries.map(({ sourceHash, ...entry }) => ({ ...entry, source: text(sourceHash) })));
  }
  await mcr.generate();
  return JSON.parse(readFileSync(path.join(BROWSER, "coverage-final.json"), "utf8"));
}

// The node bridge's V8 data (tests/node_coverage.py): one file per node process, each a snapshot of that process's counts,
// so the processes' counts add up. A bundle's functions are summed by their name and offsets, and the sum goes to monocart
// with the bundle's text (its inline source map maps it to web/src).
async function bridgeToIstanbul() {
  const sums = new Map();
  for (const file of readdirSync(BRIDGE_RAW).filter((name) => name.endsWith(".json"))) {
    const { result } = JSON.parse(readFileSync(path.join(BRIDGE_RAW, file), "utf8"));
    for (const script of result) {
      if (!script.url.startsWith("file://")) continue;
      const bundle = fileURLToPath(script.url);
      if (!bundle.startsWith(`${BRIDGE_BUNDLES}${path.sep}`)) continue;
      if (!sums.has(bundle)) sums.set(bundle, { functions: new Map() });
      addCounts(sums.get(bundle).functions, script.functions);
    }
  }
  const entries = [...sums].map(([bundle, { functions }]) => ({
    url: pathToFileURL(bundle).href,
    scriptId: bundle,
    source: readFileSync(bundle, "utf8"),
    functions: [...functions.values()].map((fn) => ({ ...fn, ranges: [...fn.ranges.values()] })),
  }));
  const mcr = new CoverageReport({ name: "bridge", outputDir: BRIDGE, reports: [["json"]] });
  await mcr.add(entries);
  await mcr.generate();
  return JSON.parse(readFileSync(path.join(BRIDGE, "coverage-final.json"), "utf8"));
}

// Adds one V8 process's functions to a bundle's sums (keyed like the browser's: a function by its name and first range,
// a range by its offsets).
function addCounts(functions, list) {
  for (const fn of list) {
    const first = fn.ranges[0];
    if (first === undefined) continue;
    const key = `${fn.functionName}:${first.startOffset}:${first.endOffset}`;
    if (!functions.has(key))
      functions.set(key, { functionName: fn.functionName, isBlockCoverage: fn.isBlockCoverage, ranges: new Map() });
    const sum = functions.get(key).ranges;
    for (const range of fn.ranges) {
      const rangeKey = `${range.startOffset}:${range.endOffset}`;
      if (sum.has(rangeKey)) sum.get(rangeKey).count += range.count;
      else sum.set(rangeKey, { ...range });
    }
  }
}

// The area of a web/src file: its band and its area, two path segments (src/build/config/x.ts is build/config). A
// file directly in a band folder is its own area (src/core/errors.ts is core/errors.ts), and a file directly in src/
// is the root's (main.ts).
function areaOf(rel) {
  return rel.length < 2 ? "(src root)" : `${rel[0]}/${rel[1]}`;
}

// The totals of the summary per area (areaOf).
function areaTotals(summary) {
  const areas = new Map();
  const add = (name, metrics) => {
    const total = areas.get(name) ?? { statements: [0, 0], branches: [0, 0], functions: [0, 0], lines: [0, 0] };
    for (const key of Object.keys(total)) {
      total[key][0] += metrics[key].covered;
      total[key][1] += metrics[key].total;
    }
    areas.set(name, total);
  };
  for (const [file, metrics] of Object.entries(summary)) {
    if (file === "total") continue;
    const rel = path.relative(SRC, absolutePath(file)).split(path.sep);
    add(areaOf(rel), metrics);
  }
  return areas;
}

const percent = ([covered, total]) => (total === 0 ? "-" : `${((100 * covered) / total).toFixed(1)}%`);
const cell = ([covered, total]) =>
  `${String(covered).padStart(6)}/${String(total).padEnd(6)} ${percent([covered, total]).padStart(6)}`;

function printSummary(summary) {
  const areas = areaTotals(summary);
  const names = [...areas.keys()].sort();
  const header = "area".padEnd(24) + ["statements", "branches", "functions", "lines"].map((h) => h.padEnd(24)).join("");
  const rows = names.map((name) => {
    const t = areas.get(name);
    return (
      name.padEnd(24) + ["statements", "branches", "functions", "lines"].map((k) => cell(t[k]).padEnd(24)).join("")
    );
  });
  const total = { statements: [0, 0], branches: [0, 0], functions: [0, 0], lines: [0, 0] };
  for (const t of areas.values())
    for (const k of Object.keys(total)) {
      total[k][0] += t[k][0];
      total[k][1] += t[k][1];
    }
  console.log(["", "coverage of web/src (covered/total, percent)", header, ...rows].join("\n"));
  console.log(
    "total".padEnd(24) +
      ["statements", "branches", "functions", "lines"].map((k) => cell(total[k]).padEnd(24)).join(""),
  );
}

async function main() {
  rmSync(REPORT, { recursive: true, force: true });
  rmSync(BROWSER, { recursive: true, force: true });
  rmSync(BRIDGE, { recursive: true, force: true });
  const parts = [];
  if (existsSync(VITEST)) parts.push(srcOnly(JSON.parse(readFileSync(VITEST, "utf8"))));
  if (existsSync(RAW)) parts.push(srcOnly(await browserToIstanbul()));
  if (existsSync(BRIDGE_RAW)) parts.push(srcOnly(await bridgeToIstanbul()));
  if (parts.length === 0) throw new Error("no coverage data: run `npm --prefix web run coverage`");

  const mcr = new CoverageReport({
    name: "gemmy viewer (web/src)",
    outputDir: REPORT,
    reports: [["html"], ["lcovonly"], ["json-summary"]],
  });
  for (const part of parts) await mcr.add(part);
  await mcr.generate();
  const summary = JSON.parse(readFileSync(path.join(REPORT, "coverage-summary.json"), "utf8"));
  printSummary(summary);
}

await main();
