import { createScanner } from "@/read/scan/driver";
import { frameBytes } from "@/read/structure/decode/batch-bytes";

// Test-only: the bytes of a text's first frame, as the page's head gives them: the scanner's first ref, read alone (its span,
// under the header that governs it when that lies outside the span).
export function firstFrameBytes(text: string, name: string): Uint8Array {
  const bytes = new TextEncoder().encode(text);
  const scanner = createScanner(name);
  const [frame] = [...scanner.push(bytes), ...scanner.finish()];
  return frameBytes(bytes, frame);
}
