// The text of the scene file a scene was loaded from (phase-4 contract R41.1): exporting a loaded scene gives that text back, not a
// serialization of what was read from it. A document made by the sampler has no such text, and is written as the compile writes
// it (indented by two). The loader remembers the text under the document it parsed; a loaded scene's committed document is that
// same object.
import { type Scene } from "@/core/model/scene";

const INDENT = 2;
const texts = new WeakMap<Scene, string>();

// The loader parsed `text` into `doc`.
export function rememberSceneText(doc: Scene, text: string): void {
  texts.set(doc, text);
}

// The scene file text of a committed document.
export function sceneText(doc: Scene): string {
  return texts.get(doc) ?? JSON.stringify(doc, null, INDENT);
}
