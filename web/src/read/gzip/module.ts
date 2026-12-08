// The viewer bundles the gzindex factory so its standalone HTML needs no dynamic import. Motion workers load
// gzindex.mjs beside their script. Both initialize it on first use. A pointer is an offset into HEAPU8.
import { loadGzip } from "@/read/gzip/load-module";

export interface GzModule {
  // The wasm memory. It is a new view after the memory grows, so read it again after any call that can allocate.
  readonly HEAPU8: Uint8Array;
  UTF8ToString(pointer: number): string;
  _gz_zlib_version(): number;
  _gz_open(spacing: number): number;
  _gz_close(handle: number): void;
  _gz_in(handle: number, capacity: number): number;
  _gz_out(handle: number, capacity: number): number;
  _gz_out_len(handle: number): number;
  _gz_window(handle: number): number;
  _gz_point_window(handle: number): number;
  _gz_point_value(handle: number, which: number): number;
  _gz_plain_total(handle: number): number;
  _gz_set_input(handle: number, length: number): void;
  _gz_run(handle: number): number;
  _gz_finish(handle: number): number;
  _gz_restart(handle: number, bits: number, windowLength: number, skip: number, count: number): number;
  _gz_restart_run(handle: number): number;
}

const loaded = new Map<string, Promise<GzModule>>();

// The module at `url` (the viewer's copy by default; a test passes the vendored file's own address), loaded once.
export function gzipModule(url = new URL("gzindex.mjs", import.meta.url).href): Promise<GzModule> {
  let module = loaded.get(url);
  if (module === undefined) {
    module = loadGzip(url) as Promise<GzModule>;
    loaded.set(url, module);
  }
  return module;
}
