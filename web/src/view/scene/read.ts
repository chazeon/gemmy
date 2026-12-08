// Turning bytes into a scene: gzip or plain JSON, a size cap on both the download and the decompressed text, and the
// checks that make a scene safe to build: its schema version, then the validator (core/model/scene.ts), which every scene
// the page reads goes through, whether it came from a file, a URL, a gist, the page itself or the live server.

import { type ByteSource, decodeText, MEGABYTE } from "@/core/bytes/source";
import { errorText } from "@/core/errors";
import { type Scene, validateScene } from "@/core/model/scene";
import { SCENE_SCHEMA_VERSION } from "@/core/model/scene-version";
import { openSource } from "@/read/gzip/source";
import { rememberSceneText } from "@/view/scene/scene-text";

export const SCENE_FILE = /\.json(\.gz)?$/i; // the names a scene file can have
// The most a file may take, downloaded or decompressed, unless a caller gives a lower limit. A scene is far smaller;
// this only stops a runaway download.
export const MAX_FILE_BYTES = 200 * MEGABYTE;

// How many of a document's problems the message names.
const MAX_SHOWN_PROBLEMS = 3;

// A message for the page to show. Its text is plain: the page never puts it into HTML.
export class SceneError extends Error {}

// The name of a file without a trailing .gz: a sidecar's name once its bytes are gunzipped (so scene.json.gz is scene.json).
export function unzippedName(name: string): string {
  return name.replace(/\.gz$/i, "");
}

// The chunks of a stream, refused once they pass `limit` bytes (the stream is then left, and so canceled).
async function* capped(chunks: AsyncIterable<Uint8Array>, what: string, limit: number): AsyncGenerator<Uint8Array> {
  let total = 0;
  for await (const chunk of chunks) {
    total += chunk.byteLength;
    if (total > limit) throw new SceneError(`${what} is larger than ${limit / MEGABYTE} MB.`);
    yield chunk;
  }
}

// A byte source whose stream is refused past `limit` bytes (the loader's size rule for a file it reads whole). Its
// offsets and its progress are the source's own.
export function cappedSource(source: ByteSource, what: string, limit: number = MAX_FILE_BYTES): ByteSource {
  if (source.seekable) {
    return {
      seekable: true,
      size: source.size,
      slice: source.slice,
      stream: (from) => capped(source.stream(from), what, limit),
    };
  }
  return {
    seekable: false,
    size: source.size,
    get consumed() {
      return source.consumed;
    },
    stream: () => capped(source.stream(), what, limit),
  };
}

// All the bytes of a stream of chunks, refused once they pass `limit` (the stream is then left, and so canceled).
export async function readCapped(
  chunks: AsyncIterable<Uint8Array>,
  what: string,
  limit: number = MAX_FILE_BYTES,
): Promise<Uint8Array> {
  const parts: Uint8Array[] = [];
  let total = 0;
  for await (const chunk of capped(chunks, what, limit)) {
    total += chunk.byteLength;
    parts.push(chunk);
  }
  const all = new Uint8Array(total);
  let at = 0;
  for (const part of parts) {
    all.set(part, at);
    at += part.byteLength;
  }
  return all;
}

// The bytes of a file, gunzipped when they are gzip (read/gzip/source.ts), capped at `limit` decompressed bytes.
async function blobBytes(file: Blob, what: string, limit: number = MAX_FILE_BYTES): Promise<Uint8Array> {
  const source = await openSource(file);
  return readCapped(source.stream(), what, limit);
}

// The text of a file, gunzipped when its bytes are gzip (read/gzip/source.ts), capped at `limit` decompressed bytes.
export async function blobText(file: Blob, what: string, limit: number = MAX_FILE_BYTES): Promise<string> {
  return decodeText(await blobBytes(file, what, limit));
}

// The text in the bytes, gunzipped first when they are gzip. Scenes and structure files are read this way.
export async function sceneFromBytes(bytes: Uint8Array): Promise<Scene> {
  return parseScene(await blobText(new Blob([bytes as BlobPart]), "The decompressed file"));
}

// A local .json or .json.gz file, read in this page; it is never uploaded.
export async function sceneFromFile(file: File): Promise<Scene> {
  if (!SCENE_FILE.test(file.name)) throw new SceneError(`${file.name} is not a .json or .json.gz scene file.`);
  if (file.size > MAX_FILE_BYTES) throw new SceneError(`${file.name} is larger than ${MAX_FILE_BYTES / MEGABYTE} MB.`);
  return sceneFromBytes(new Uint8Array(await file.arrayBuffer()));
}

function parseScene(text: string): Scene {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (error) {
    throw new SceneError(`The scene is not valid JSON: ${errorText(error)}`);
  }
  const doc = checkScene(value);
  rememberSceneText(doc, text);
  return doc;
}

// The scene a parsed JSON value is, or the reason it is not one. A document of another schema version is refused first, by its
// version, so an older scene is told to be recompiled; a document of this version is then validated whole, and the first
// problems are named with their paths.
export function checkScene(value: unknown): Scene {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new SceneError("The JSON is not a gemmy scene (it is not an object).");
  }
  const { schema_version: version } = value as { schema_version?: unknown };
  if (version !== SCENE_SCHEMA_VERSION) {
    throw new SceneError(
      `This scene has schema_version ${String(version)}; this viewer reads version ${SCENE_SCHEMA_VERSION}. ` +
        "Recompile the scene from its config.",
    );
  }
  let errors: string[];
  try {
    errors = validateScene(value as Scene);
  } catch (error) {
    // A field of the wrong JSON type can make the validator throw; the scene's reader reports it as the scene's problem.
    throw new SceneError(`This is not a valid gemmy scene: ${errorText(error)}.`);
  }
  if (errors.length > 0) {
    const shown = errors.slice(0, MAX_SHOWN_PROBLEMS).join("; ");
    const more = errors.length > MAX_SHOWN_PROBLEMS ? ` (and ${errors.length - MAX_SHOWN_PROBLEMS} more)` : "";
    throw new SceneError(`This is not a valid gemmy scene: ${shown}${more}.`);
  }
  return value as Scene;
}
