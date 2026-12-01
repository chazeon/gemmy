// Turning bytes into a scene: gzip or plain JSON, a size cap on both the download and the decompressed text, and the
// checks that make a scene safe to build (its schema version and the parts the viewer reads).
import { GEMMY } from "../config";
import type { Scene } from "../types";
import { errorText } from "../errors";
import { decodeText, openSource } from "../bytes/source";

export const SCENE_FILE = /\.json(\.gz)?$/i; // the names a scene file can have
export const MEGABYTE = 1024 * 1024;
// The most a file may take, downloaded or decompressed, unless a caller gives a lower limit. A scene is far smaller;
// this only stops a runaway download.
export const MAX_FILE_BYTES = 200 * MEGABYTE;

// A message for the page to show. Its text is plain: the page never puts it into HTML.
export class SceneError extends Error {}

const isObject = (value: unknown): boolean => typeof value === "object" && value !== null;

// The name of a file without a trailing .gz: a sidecar's name once its bytes are gunzipped (so scene.json.gz is scene.json).
export function unzippedName(name: string): string {
  return name.replace(/\.gz$/i, "");
}

// All the bytes of a stream of chunks, refused once they pass `limit` (the stream is then left, and so canceled).
export async function readCapped(
  chunks: AsyncIterable<Uint8Array>,
  what: string,
  limit: number = MAX_FILE_BYTES,
): Promise<Uint8Array> {
  const parts: Uint8Array[] = [];
  let total = 0;
  for await (const chunk of chunks) {
    total += chunk.byteLength;
    if (total > limit) throw new SceneError(`${what} is larger than ${limit / MEGABYTE} MB.`);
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

// The text of a file, gunzipped when its bytes are gzip (bytes/source.ts), capped at `limit` decompressed bytes.
export async function blobText(file: Blob, what: string, limit: number = MAX_FILE_BYTES): Promise<string> {
  const source = await openSource(file);
  return decodeText(await readCapped(source.stream(), what, limit));
}

// The text in the bytes, gunzipped first when they are gzip. Scenes and structure files are read this way.
export async function fileText(bytes: Uint8Array, limit: number = MAX_FILE_BYTES): Promise<string> {
  return blobText(new Blob([bytes as BlobPart]), "The decompressed file", limit);
}

export async function sceneFromBytes(bytes: Uint8Array): Promise<Scene> {
  return parseScene(await fileText(bytes));
}

// A local .json or .json.gz file, read in this page; it is never uploaded.
export async function sceneFromFile(file: File): Promise<Scene> {
  if (!SCENE_FILE.test(file.name)) throw new SceneError(`${file.name} is not a .json or .json.gz scene file.`);
  if (file.size > MAX_FILE_BYTES) throw new SceneError(`${file.name} is larger than ${MAX_FILE_BYTES / MEGABYTE} MB.`);
  return sceneFromBytes(new Uint8Array(await file.arrayBuffer()));
}

export function parseScene(text: string): Scene {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (error) {
    throw new SceneError(`The scene is not valid JSON: ${errorText(error)}`);
  }
  return checkScene(value);
}

// The checks before anything is built. gemmy's own validation (in the outer process) covers the rest; these only catch
// what would make the page fail with an obscure error. The schema version is the one scene/ defines (scene.py).
function checkScene(value: unknown): Scene {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new SceneError("The JSON is not a gemmy scene (it is not an object).");
  }
  const { schema_version: version } = value as { schema_version?: unknown };
  if (version !== GEMMY.sceneSchemaVersion) {
    throw new SceneError(
      `This scene has schema_version ${String(version)}; this viewer reads version ${GEMMY.sceneSchemaVersion}. ` +
        "Recompile the scene from its config.",
    );
  }
  const doc = value as Scene;
  if (!Array.isArray(doc.points) || !isObject(doc.primitives) || !isObject(doc.materials)) {
    throw new SceneError(
      "The JSON has a schema_version but no points, primitives and materials: it is not a gemmy scene.",
    );
  }
  return doc;
}
