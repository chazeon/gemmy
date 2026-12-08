// The Chrome the e2e run launches, with its flags (tests/browser/chrome-flags.json). The GPU set of this platform comes
// first and alone: the SwiftShader flags in the same launch would override the GPU's --use-angle, so SwiftShader is
// used only when GEMMY_BROWSER_RENDERER=software. global-setup.ts logs the renderer this launch got.
import { execFileSync } from "node:child_process";
import { type LaunchOptions } from "@playwright/test";
import flags from "../../tests/browser/chrome-flags.json";

// GEMMY_CHROME names a Chrome: a path, or a command found on PATH (`chromium` on the Linux desktop). Unset, Playwright
// uses the installed Google Chrome (`channel: "chrome"`, the Mac). No browser is downloaded in either case.
export function chromeLaunchOptions(): LaunchOptions {
  const gpuSets = (flags.gpu as Record<string, string[][]>)[process.platform] ?? [];
  const software = process.env.GEMMY_BROWSER_RENDERER === "software";
  const args = !software && gpuSets.length > 0 ? gpuSets[0] : flags.software;
  const named = process.env.GEMMY_CHROME;
  if (named === undefined || named === "") return { channel: "chrome", args };
  const executablePath = named.includes("/") ? named : execFileSync("which", [named], { encoding: "utf8" }).trim();
  return { executablePath, args };
}
