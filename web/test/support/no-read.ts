// Test-only: the reader of a tab whose test never reads a source. A read through it is a bug in the test, so it fails at once.
import { type SourceReader } from "../../src/app/tab/read-graph";

export const noRead: SourceReader = async () => {
  throw new Error("this test does not read a source");
};
