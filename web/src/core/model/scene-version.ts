// The scene schema version, one definition for the page and the standalone TS tests: src/gemmy/scene_version.json, the same
// file the Python side reads (docs/plans/phase-4-contract.md §6).
import sceneVersion from "../../../../src/gemmy/scene_version.json";

export const SCENE_SCHEMA_VERSION: number = sceneVersion.scene_schema_version;
