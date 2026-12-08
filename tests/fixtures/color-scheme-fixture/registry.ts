// The registry with one theme beyond the shipped ones, for tests/schemes/test_ts_color_schemes.py: the shipped VESTA, Jmol and
// Modern files, then the fixture theme, listed the way web/src/build/schemes/registry.ts lists them. The test bundle uses it
// in place of the shipped registry (tests/ts_bundle.py, `registry`).
import type { SchemeFile } from "../../../web/src/build/schemes/registry";
import fixture from "./fixture-theme.json";
import jmol from "../../../src/gemmy/schemes/jmol.json";
import modern from "../../../src/gemmy/schemes/modern.json";
import vesta from "../../../src/gemmy/schemes/vesta.json";

export const SCHEMES: readonly SchemeFile[] = [vesta, jmol, modern, fixture];
