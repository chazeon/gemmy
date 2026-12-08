// A drag and drop onto the window, as the browser sends it: the files go into one DataTransfer, in the order given, and the
// drop event is dispatched on the window. The page reads them as it reads a user's drop.

import { readFileSync } from "node:fs";
import { type Page } from "@playwright/test";

// One file to drop. A text file is a text/plain File of its text. The bytes of a file are base64 (the page decodes them),
// so a gzip file keeps its bytes. A url is fetched by the page: the bytes it serves become an octet-stream File.
export type DroppedFile =
  | { kind: "text"; name: string; text: string }
  | { kind: "bytes"; name: string; base64: string }
  | { kind: "url"; name: string; url: string };

// A file of the disk, as a text file named as given.
export const textFromDisk = (name: string, file: string): DroppedFile => ({
  kind: "text",
  name,
  text: readFileSync(file, "utf8"),
});

// A file on the disk, dropped under the name given: each is read as text.
export interface DiskFile {
  file: string;
  name: string;
}

export function dropDiskFiles(page: Page, files: DiskFile[]): Promise<void> {
  return dropFiles(
    page,
    files.map(({ file, name }) => textFromDisk(name, file)),
  );
}

// Files of the site's drop/ folder (base is the site's URL), fetched by the page, then texts made here: in that order.
export function dropSiteFiles(
  page: Page,
  base: string,
  names: string[],
  texts: { name: string; text: string }[] = [],
): Promise<void> {
  return dropFiles(page, [
    ...names.map((name): DroppedFile => ({ kind: "url", name, url: new URL(`drop/${name}`, base).href })),
    ...texts.map(({ name, text }): DroppedFile => ({ kind: "text", name, text })),
  ]);
}

// The drop is not waited for: the caller waits for what the drop shows. With clickAfter, the page clicks that element once the
// drop is dispatched, in the same step (a button that the drop's own handler leaves for the click).
export async function dropFiles(page: Page, files: DroppedFile[], clickAfter?: string): Promise<void> {
  await page.evaluate(
    async ({ files, clickAfter }) => {
      const transfer = new DataTransfer();
      for (const file of files) {
        if (file.kind === "text") {
          transfer.items.add(new File([file.text], file.name, { type: "text/plain" }));
        } else if (file.kind === "bytes") {
          const bytes = Uint8Array.from(atob(file.base64), (char) => char.charCodeAt(0));
          transfer.items.add(new File([bytes], file.name, { type: "application/octet-stream" }));
        } else {
          const bytes = await (await fetch(file.url)).arrayBuffer();
          transfer.items.add(new File([bytes], file.name, { type: "application/octet-stream" }));
        }
      }
      window.dispatchEvent(new DragEvent("drop", { dataTransfer: transfer, bubbles: true, cancelable: true }));
      if (clickAfter !== undefined) document.querySelector<HTMLElement>(clickAfter)?.click();
    },
    { files, clickAfter },
  );
}
