// SPDX-License-Identifier: MIT
/**
 * ASE-style structure IO: `io.read` and `io.write`.
 *
 *   import { io } from "fastatoms";
 *   const atoms = io.read(text, { format: "vasp" });        // Atoms
 *   const frames = io.read(text, { filename: "traj.xyz", index: ":" });
 *   const file = await io.read(new File([bytes], "POSCAR.gz")); // Promise<Atoms>
 *   const out = io.write(atoms, { filename: "CONTCAR" });       // string
 *
 * Input types for `read`: a string, an ArrayBuffer or Uint8Array (UTF-8, BOM
 * stripped; the bytes go to the core as they are, with no JS string made), or
 * a Blob/File. A Blob is read asynchronously, so for
 * a Blob or File `read` returns a Promise; every other input gives the result
 * at once. Gzipped bytes (magic 1f 8b) are inflated with DecompressionStream,
 * which needs the async path, so they are an error for the synchronous inputs.
 */
import { Atoms, discardRaw } from "./atoms.js";
import { native, requireModule } from "./module.js";
const SLICE_FIELD = /^[+-]?\d+$/;
// ---------------------------------------------------------------------------
// Input decoding
// ---------------------------------------------------------------------------
/**
 * Duck typing, not `instanceof Blob`: a Blob or File made in another window,
 * worker or realm fails `instanceof` but has the same methods.
 */
function isBlob(input) {
    if (typeof input !== "object" || input === null) {
        return false;
    }
    const candidate = input;
    return typeof candidate.arrayBuffer === "function" && typeof candidate.size === "number";
}
function isGzip(bytes) {
    return bytes.length >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b;
}
function stripBom(text) {
    return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}
/** The bytes after a leading UTF-8 BOM (a view, no copy). */
function stripBomBytes(bytes) {
    return bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf ? bytes.subarray(3) : bytes;
}
/**
 * The first `chars` UTF-16 units of UTF-8 bytes, for the format guess. A
 * character is at most 4 bytes and 2 units, so 4 * chars bytes always decode to
 * at least `chars` complete units: the head equals that of the decoded text.
 */
function decodeHead(bytes, chars) {
    return new TextDecoder("utf-8", { ignoreBOM: true }).decode(bytes.subarray(0, 4 * chars)).slice(0, chars);
}
function toBytes(input) {
    return input instanceof Uint8Array ? input : new Uint8Array(input);
}
async function gunzip(bytes) {
    if (typeof DecompressionStream === "undefined") {
        throw new Error("gzip input needs DecompressionStream (Node 18+ or a current browser)");
    }
    const compressed = new Blob([bytes]).stream();
    const inflated = compressed.pipeThrough(new DecompressionStream("gzip"));
    return new Uint8Array(await new Response(inflated).arrayBuffer());
}
// ---------------------------------------------------------------------------
// Format guessing
// ---------------------------------------------------------------------------
/** The filename without a trailing ".gz", for the format guess. */
function baseName(filename) {
    return filename?.replace(/\.gz$/i, "");
}
/**
 * The core picks the format from the name and the content head together, and
 * a strong content signature (a LAMMPS dump magic line in traj.xyz) wins over
 * the extension. This layer only passes both on.
 */
function guessWith(filename, head, whole) {
    const mod = requireModule();
    const name = baseName(filename) ?? "";
    return native(() => mod.guessFormat(name, head, whole));
}
function orFail(guessed, label) {
    if (guessed === "") {
        throw new Error(`cannot determine the structure format of ${label}: pass { format }, or a { filename } with a known extension`);
    }
    return guessed;
}
function guessOrFail(filename, head, whole, label) {
    return orFail(guessWith(filename, head, whole), label);
}
/** Head of the text the format guess sees: enough for every content signature. */
const GUESS_HEAD_CHARS = 4096;
function resolveFormat(format, filename, text, label) {
    if (format !== undefined && format !== "") {
        return format;
    }
    const { head, whole } = guessHead(text);
    const guessed = guessWith(filename, head, whole);
    if (guessed !== "" || whole) {
        return orFail(guessed, label);
    }
    // The prefix decided nothing, and this layer holds the whole text: guess once more
    // from all of it. The text is decoded only on this fallback path.
    const all = typeof text === "string" ? text : new TextDecoder("utf-8", { ignoreBOM: true }).decode(text);
    return orFail(guessWith(filename, all, true), label);
}
/**
 * The head the format guess sees, and whether it is the whole text. A head that
 * is only a prefix tells the core so: its sniff does not decide on lines it
 * cannot see.
 */
function guessHead(text) {
    if (typeof text === "string") {
        return { head: text.slice(0, GUESS_HEAD_CHARS), whole: text.length <= GUESS_HEAD_CHARS };
    }
    // A UTF-8 character is at least a quarter of a UTF-16 unit, so more than 4 * chars
    // bytes is more than chars units: the text is not whole. Otherwise decode it all.
    if (text.length > 4 * GUESS_HEAD_CHARS) {
        return { head: decodeHead(text, GUESS_HEAD_CHARS), whole: false };
    }
    const all = new TextDecoder("utf-8", { ignoreBOM: true }).decode(text);
    return { head: all.slice(0, GUESS_HEAD_CHARS), whole: all.length <= GUESS_HEAD_CHARS };
}
// ---------------------------------------------------------------------------
// Index handling
// ---------------------------------------------------------------------------
/** Python slice semantics over `n` frames: the frame positions it selects. */
function sliceIndices(n, start, stop, step) {
    let from;
    let to;
    if (step > 0) {
        from = start === undefined ? 0 : start < 0 ? Math.max(start + n, 0) : Math.min(start, n);
        to = stop === undefined ? n : stop < 0 ? Math.max(stop + n, 0) : Math.min(stop, n);
    }
    else {
        from = start === undefined ? n - 1 : start < 0 ? Math.max(start + n, -1) : Math.min(start, n - 1);
        to = stop === undefined ? -1 : stop < 0 ? Math.max(stop + n, -1) : Math.min(stop, n - 1);
    }
    const out = [];
    for (let i = from; step > 0 ? i < to : i > to; i += step) {
        out.push(i);
    }
    return out;
}
/** One slice field: empty (undefined), or an optional sign and digits. */
function parseSliceField(field, spec) {
    const trimmed = (field ?? "").trim();
    if (trimmed === "") {
        return undefined;
    }
    if (!SLICE_FIELD.test(trimmed)) {
        throw new Error(`invalid index slice "${spec}"`);
    }
    return Number.parseInt(trimmed, 10);
}
/** A slice string, validated in full before any frame is built. */
function parseSlice(spec) {
    const parts = spec.split(":");
    if (parts.length > 3) {
        throw new Error(`invalid index slice "${spec}"`);
    }
    const start = parseSliceField(parts[0], spec);
    const stop = parseSliceField(parts[1], spec);
    const step = parseSliceField(parts[2], spec) ?? 1;
    if (step === 0) {
        throw new Error(`index slice "${spec}": step cannot be zero`);
    }
    return { start, stop, step };
}
/** A frame number, or "slice". `null` and `undefined` both mean the last frame. */
function parseIndex(index) {
    if (index === undefined || index === null) {
        return -1;
    }
    if (typeof index === "number") {
        if (!Number.isInteger(index)) {
            throw new Error(`index must be an integer or a slice string, got ${index}`);
        }
        return index;
    }
    if (index.includes(":")) {
        return "slice";
    }
    if (!/^\s*[+-]?\d+\s*$/.test(index)) {
        throw new Error(`invalid index "${index}": use an integer or a slice such as ":", "::2", "-3:"`);
    }
    return Number.parseInt(index, 10);
}
// ---------------------------------------------------------------------------
// Reading
// ---------------------------------------------------------------------------
/** Read a JS string, or UTF-8 bytes (BOM already stripped) without decoding them. */
function readText(text, filename, options) {
    const formatOptions = { ...options };
    delete formatOptions.format;
    delete formatOptions.filename;
    delete formatOptions.index;
    const label = filename === undefined ? "the input" : `"${filename}"`;
    const resolved = resolveFormat(options.format, baseName(filename), text, label);
    const mod = requireModule();
    const frameIndex = parseIndex(options.index);
    const json = (extra) => JSON.stringify({ ...formatOptions, ...extra });
    if (frameIndex !== "slice") {
        const opts = json({ index: frameIndex });
        const raw = native(() => (typeof text === "string" ? mod.read(text, resolved, opts) : mod.readBytes(text, resolved, opts)), discardRaw);
        return new Atoms(raw);
    }
    // Validate the whole slice first, so a malformed one builds no frames.
    const { start, stop, step } = parseSlice(options.index);
    const opts = json({});
    const raws = native(() => typeof text === "string" ? mod.readAll(text, resolved, opts) : mod.readAllBytes(text, resolved, opts));
    const frames = raws.map((raw) => new Atoms(raw));
    const order = sliceIndices(frames.length, start, stop, step);
    const keep = new Set(order);
    const chosen = new Map();
    frames.forEach((frame, k) => {
        if (keep.has(k)) {
            chosen.set(k, frame);
        }
        else {
            frame.dispose();
        }
    });
    // Slice order, which may be reversed or strided; not file order.
    return order.map((k) => chosen.get(k));
}
async function readBlob(blob, options) {
    const filename = options.filename ?? blob.name;
    let bytes = new Uint8Array(await blob.arrayBuffer());
    if (isGzip(bytes)) {
        bytes = await gunzip(bytes);
    }
    return readText(stripBomBytes(bytes), filename, options);
}
export function read(input, options = {}) {
    if (isBlob(input)) {
        return readBlob(input, options);
    }
    if (typeof input === "string") {
        return readText(stripBom(input), options.filename, options);
    }
    const bytes = toBytes(input);
    if (isGzip(bytes)) {
        throw new Error("gzip data needs the async path: pass a Blob or File to io.read");
    }
    return readText(stripBomBytes(bytes), options.filename, options);
}
/**
 * Serialise one structure, or a list of them, and return the text. A list
 * needs a format that holds several frames (xyz, extxyz, cif, xdatcar). The
 * format comes from `format`, else from `filename`.
 *
 * @throws if no format can be found, if a list is given for a single-frame
 *   format (as ASE does), or if the list is empty.
 */
export function write(atoms, options = {}) {
    const { format: given, filename, ...formatOptions } = options;
    if (filename !== undefined && /\.gz$/i.test(filename)) {
        throw new Error(`write: "${filename}" is gzipped; write returns text, so compress the output yourself`);
    }
    let format = given ?? "";
    if (format === "") {
        if (filename === undefined || filename === "") {
            throw new Error("write: { format } is required (or a { filename } with a known extension)");
        }
        format = guessOrFail(filename, "", true, `"${filename}"`);
    }
    const mod = requireModule();
    const json = JSON.stringify(formatOptions);
    if (atoms instanceof Atoms) {
        const handle = atoms.rawHandle();
        return native(() => mod.write(handle, format, json));
    }
    if (!mod.canWriteFrames(format)) {
        throw new Error(`write: format "${format}" holds one structure; pass a single Atoms (multi-frame formats: xyz, extxyz, cif, xdatcar)`);
    }
    if (atoms.length === 0) {
        throw new Error("write: the list of structures is empty");
    }
    const handles = atoms.map((frame) => frame.rawHandle());
    return native(() => mod.writeAll(handles, format, json));
}
