// The engine's node entry (tests/ts_bundle.py `ts_entry("engine")`): the one-frame compile of a structure and a config
// (engine/assemble-frame.ts `compileStructureFrame`). Run by tests/py-compile/test_scene_parity.py, which compares its documents
// with Python's compile/assemble_frame.py `compile_structure`.

export { compileStructureFrame } from "@/build/engine/assemble-frame";
export { initStructureReader } from "../../src/read/structure/fastatoms";
export { compileChemFixture, compileFixture } from "../support/compile-fixture";
