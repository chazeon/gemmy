// Test-only (the start screen's examples): the examples a page's examples.json gives, read through the page's own reader
// (galleryNear, view/scene/examples.ts) with the file's text stubbed as the fetch's answer. Each call is a new page, since the
// reader keeps one read per address.
import { vi } from "vitest";
import { type Example, galleryNear } from "@/view/scene/examples";

let pages = 0;

export async function examplesOf(value: unknown): Promise<Example[]> {
  pages += 1;
  vi.stubGlobal("fetch", async () => new Response(JSON.stringify(value), { status: 200 }));
  try {
    const gallery = await galleryNear(`https://x.example/gallery-${pages}/index.html`);
    return gallery?.examples ?? [];
  } finally {
    vi.unstubAllGlobals();
  }
}
