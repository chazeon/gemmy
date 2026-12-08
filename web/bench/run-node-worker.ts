// The ordinary motion entry with a read-only Wasm probe for Node worker diagnostics.
import "@/build/motion/entry";
import { requireModule } from "../vendor/fastatoms/module.js";

export function wasmBackingBytes(): number {
  try {
    return requireModule().HEAPU8.byteLength;
  } catch {
    return 0; // An assembly lane does not initialize fastatoms when it receives searched rows.
  }
}
