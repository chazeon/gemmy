import { readStart } from "./support/edit-trace";
import "@/main";
import { exposeTestHooks } from "./support/viewer-hooks";

exposeTestHooks();

// Measure Apply at dispatch, before the type answer starts doing work.
document.addEventListener(
  "click",
  (event) => {
    if (event.target instanceof Element && event.target.closest('[data-testid="type-apply"]')) readStart("apply");
  },
  true,
);
