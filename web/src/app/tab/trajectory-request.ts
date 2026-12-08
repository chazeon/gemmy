// The request of a dropped trajectory's read: the file, and the read options its frames are read with (the types the first
// frame was read with). app/tab/structure-load.ts makes it, app/shell/loader.ts and app/tab/trajectory-load.ts start it.

import { type BinaryOpen } from "@/build/trajectory/read-context";
import { type HeadHandoff } from "@/read/structure/head";
import { type ReadStructureOptions } from "@/read/structure/read-prep";

// A trajectory's read, for the page to start once its tab is shown (app/shell/show-tab.ts): the file and the read options the frames are
// read with (the types the first frame was read with). A binary trajectory's setup and first frame (read/binary/steps.ts) come with
// it when the file is one. A text trajectory's head comes with it (its frame 1 and the scan's cursor).
export interface TrajectoryRequest {
  file: File;
  options: ReadStructureOptions;
  // The head the page read (read/structure/head.ts handoffOf): frame 1 and where the worker's scan resumes. A text trajectory has one.
  head?: HeadHandoff;
  binary?: BinaryOpen;
}
