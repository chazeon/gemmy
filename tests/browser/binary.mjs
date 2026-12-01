// Dropped binary trajectories in headless Chrome, read by tests/test_browser_binary.py. The page is the hosted
// viewer; the files the run drops are served beside it in drop/. Drops, in order: a DCD with no topology (its tab
// says what it needs); an XTC with its extended XYZ topology (the player shows its five frames); a cut DCD with its
// topology (the player shows four frames and the note says so); then a GRO and a PDB of three frames dropped alone (each is
// its own trajectory), a GRO whose atom count changes (the read fails, naming the frame), and an XTC with a gzipped PDB
// topology, an XTC with a GRO topology of over 200 MB, and one with a PDB topology that starts with a byte order mark. Desktop only, keys and drops only. Prints one JSON
// document.
//
// Usage: node binary.mjs <devtools-port> <base-url>
import { connect } from "./cdp.mjs";

const [portText, base] = process.argv.slice(2);
const POLL_MS = 100;
const WAIT_MS = 60000;
const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));

const connection = await connect(Number(portText));
const { targetId } = await connection.send("Target.createTarget", { url: "about:blank" });
const { sessionId } = await connection.send("Target.attachToTarget", { targetId, flatten: true });
const s = (method, params = {}) => connection.send(method, params, sessionId);

async function evaluate(expression) {
  const reply = await s("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
  if (reply.exceptionDetails) {
    throw new Error(`page error: ${reply.exceptionDetails.exception?.description ?? reply.exceptionDetails.text}`);
  }
  return reply.result.value;
}

// Waits until the expression is true in the page, or fails with what it was waiting for and the page's state (its URL,
// the playback hook, and any error the page recorded).
async function waitFor(expression, what) {
  for (let waited = 0; waited < WAIT_MS; waited += POLL_MS) {
    if (await evaluate(`!!(${expression})`)) return;
    await sleep(POLL_MS);
  }
  const state = await evaluate(`JSON.stringify({ href: location.href, playback: typeof window.__gemmyPlaybackState,
    pageErrors: window.__pageErrors ?? null, text: document.body.innerText.slice(0, 300) })`);
  throw new Error(`timed out waiting for ${what}: ${state}`);
}

// Drops the named files of drop/ on the page, as a drag and drop would.
async function drop(names) {
  await evaluate(`(async () => {
    const transfer = new DataTransfer();
    for (const name of ${JSON.stringify(names)}) {
      const bytes = await (await fetch(new URL("drop/" + name, ${JSON.stringify(base)}))).arrayBuffer();
      transfer.items.add(new File([bytes], name, { type: "application/octet-stream" }));
    }
    window.dispatchEvent(new DragEvent("drop", { dataTransfer: transfer, bubbles: true, cancelable: true }));
    return true;
  })()`);
}

const PAGE_TEXT = `document.body.innerText`;
const PLAYER = `(() => { const { frameCount, reading } = window.__gemmyPlaybackState(); return { frameCount, reading }; })()`;

const result = {};
await s("Page.enable");
// The page exposes its playback to a test page only (window.__gemmyTest), set before the page's own scripts run, as the
// other browser drivers do.
await s("Page.addScriptToEvaluateOnNewDocument", { source: "window.__gemmyTest = true;" });
await s("Page.navigate", { url: base });
await waitFor(`typeof window.__gemmyPlaybackState === "function"`, "the page's playback");

// 1. A DCD dropped alone: its tab says it needs its topology.
await drop(["orth.dcd"]);
await waitFor(`${PAGE_TEXT}.includes("no atom names or elements")`, "the topology message");
result.missingTopology = await evaluate(`${PAGE_TEXT}.includes("Drop its topology with it")`);

// 2. An XTC with its topology: the player shows its five frames once the read has ended.
await drop(["orth.xtc", "topo6.xyz"]);
await waitFor(`window.__gemmyPlaybackState().frameCount === 5 && !window.__gemmyPlaybackState().reading`, "five frames");
result.xtc = await evaluate(PLAYER);

// 2b. The same XTC with the read held before its first batch: the slider already spans the file's five frames, exactly,
// while nothing has loaded.
await evaluate(`window.__gemmyMotion.setReadHold("first")`);
await drop(["orth.xtc", "topo6.xyz"]);
await waitFor(`window.__gemmyPlaybackState().reading && window.__gemmyPlaybackState().exactCount`, "the held read's exact count");
result.held = await evaluate(`(() => { const { frameCount, exactCount, loadedFrames } = window.__gemmyPlaybackState(); return { frameCount, exactCount, loadedFrames }; })()`);
await evaluate(`window.__gemmyMotion.releaseRead()`);
await evaluate(`window.__gemmyMotion.setReadHold("none")`);
await waitFor(`window.__gemmyPlaybackState().frameCount === 5 && !window.__gemmyPlaybackState().reading`, "five frames after release");

// 3. A cut DCD with its topology: four frames, and the note says the last one was dropped.
await drop(["cut836.dcd", "topo6.xyz"]);
await waitFor(`window.__gemmyPlaybackState().frameCount === 4 && !window.__gemmyPlaybackState().reading`, "four frames");
result.cut = await evaluate(PLAYER);
result.note = await evaluate(`${PAGE_TEXT}.includes("4 frames kept")`);

// 4. A GRO of three frames is a trajectory by itself: the player shows its three frames.
await drop(["multi.gro"]);
await waitFor(`window.__gemmyPlaybackState().frameCount === 3 && !window.__gemmyPlaybackState().reading`, "three GRO frames");
result.gro = await evaluate(PLAYER);

// 5. The same atoms as a PDB with MODEL blocks.
await drop(["multi.pdb"]);
await waitFor(`${PAGE_TEXT}.includes("multi.pdb") && window.__gemmyPlaybackState().frameCount === 3 && !window.__gemmyPlaybackState().reading`, "three PDB frames");
result.pdb = await evaluate(PLAYER);

// 6. A GRO whose third frame has fewer atoms: the read fails, naming the frame.
await drop(["changing.gro"]);
await waitFor(`${PAGE_TEXT}.includes("frame 3 has 3 atoms, but frame 1 has 4")`, "the atom count message");
result.changing = true;

// 7. An XTC with a gzipped PDB as its topology: the topology is decompressed, as it is when it is opened on its own.
await drop(["orth.xtc", "topo6.pdb.gz"]);
await waitFor(`window.__gemmyPlaybackState().frameCount === 5 && !window.__gemmyPlaybackState().reading`, "five frames with a gzipped topology");
result.gzipTopology = await evaluate(PLAYER);

// 8. An XTC with a plain GRO topology over the whole-file size limit (200 MB): only the GRO's first frame is read, so the
// pair opens. The GRO is its six atoms and 201 MB of blank padding, built in the page from one shared piece.
await evaluate(`(async () => {
  const atoms = ["N", "CA", "C", "O", "OW", "HW1"].map(
    (name, k) => "    1ALA" + name.padStart(7) + String(k + 1).padStart(5) + "   0.100   0.100   0.100\\n",
  );
  const head = new Blob(["six atoms\\n    6\\n" + atoms.join("") + "   3.00000   3.00000   3.00000\\n"]);
  const piece = new Blob([new Uint8Array(1024 * 1024).fill(32)]);
  const big = new File([head, ...Array(201).fill(piece)], "large.gro", { type: "application/octet-stream" });
  const bytes = await (await fetch(new URL("drop/orth.xtc", ${JSON.stringify(base)}))).arrayBuffer();
  const transfer = new DataTransfer();
  transfer.items.add(new File([bytes], "orth.xtc", { type: "application/octet-stream" }));
  transfer.items.add(big);
  window.dispatchEvent(new DragEvent("drop", { dataTransfer: transfer, bubbles: true, cancelable: true }));
  return true;
})()`);
await waitFor(`window.__gemmyPlaybackState().frameCount === 5 && !window.__gemmyPlaybackState().reading`, "five frames with a large GRO topology");
result.largeTopology = await evaluate(PLAYER);

// 9. An XTC with a plain PDB topology that starts with a UTF-8 byte order mark before its first atom record: the mark is
// cut off before chemfiles reads it, so all six atoms are read and the pair opens.
await evaluate(`(async () => {
  const atoms = ["N", "CA", "C", "O", "OW", "HW1"].map(
    (name, k) => "ATOM  " + String(k + 1).padStart(5) + " " + name.padEnd(4) + " ALA A   1       1.000   1.000   1.000  1.00  0.00\\n",
  );
  const bytes = await (await fetch(new URL("drop/orth.xtc", ${JSON.stringify(base)}))).arrayBuffer();
  const transfer = new DataTransfer();
  transfer.items.add(new File([bytes], "orth.xtc", { type: "application/octet-stream" }));
  transfer.items.add(new File([new Uint8Array([0xef, 0xbb, 0xbf]), atoms.join("")], "bom.pdb", { type: "application/octet-stream" }));
  window.dispatchEvent(new DragEvent("drop", { dataTransfer: transfer, bubbles: true, cancelable: true }));
  return true;
})()`);
await waitFor(`window.__gemmyPlaybackState().frameCount === 5 && !window.__gemmyPlaybackState().reading`, "five frames with a BOM-prefixed PDB topology");
result.bomTopology = await evaluate(PLAYER);

console.log(JSON.stringify(result));
connection.close();
