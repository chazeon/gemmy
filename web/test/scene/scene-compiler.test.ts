// The viewer's loading of the structure compiler (web/src/view/scene/compiler.ts): the compiler address's rules, the retry address,
// the redacted load message and the check of the fetched script's reply. The fetch, the blob script and the DOM are not
// tested here. The same address rules serve the motion worker (gemmy-motion), tested beside the compiler's.
import { describe, expect, it } from "vitest";
import { compilerLoadMessage, compilerUrl, motionUrl, retryHref, scriptReplyProblem } from "@/view/scene/compiler";

const PAGE = "https://chazeon.github.io/gemmy/view/compile.js";
const MOTION_PAGE = "https://chazeon.github.io/gemmy/view/motion.js";

type Outcome = { ok: unknown } | { error: string };

// The value of a call, or the message of the error it throws.
function outcome(run: () => unknown): Outcome {
  try {
    return { ok: run() };
  } catch (error) {
    return { error: error instanceof Error ? error.message : String(error) };
  }
}

const errorOf = (result: Outcome): string => ("error" in result ? result.error : "");

function replyProblem(url: string, status: number, contentType: string | null): string | null {
  return scriptReplyProblem({ url, status, contentType } as Parameters<typeof scriptReplyProblem>[0], PAGE);
}

describe("compiler address and load message", () => {
  it("the first try loads the href as it is", () => {
    expect(retryHref(PAGE, 0)).toBe(PAGE);
  });

  it("a retry adds a retry query and keeps the others", () => {
    expect(retryHref(PAGE, 1)).toBe(`${PAGE}?retry=1`);
    expect(retryHref(PAGE, 3)).toBe(`${PAGE}?retry=3`);
    expect(retryHref(`${PAGE}?v=abc`, 2)).toBe(`${PAGE}?v=abc&retry=2`);
  });

  it("a retry replaces an earlier retry query", () => {
    expect(retryHref(`${PAGE}?retry=1&v=abc`, 2)).toBe(`${PAGE}?retry=2&v=abc`);
  });

  it("the load error names the address and gives the reason", () => {
    expect(compilerLoadMessage(PAGE, "the server answered 404", "https:")).toBe(
      `Could not load the compiler (${PAGE}). Reason: the server answered 404.`,
    );
  });

  it("the load error drops the query and the credentials", () => {
    const href = "https://user:secret@chazeon.github.io/gemmy/view/compile.js?token=abc123#frag";
    const message = compilerLoadMessage(href, "the browser could not fetch or run it", "https:");
    expect(message).toBe(`Could not load the compiler (${PAGE}). Reason: the browser could not fetch or run it.`);
    expect(message).not.toContain("secret");
    expect(message).not.toContain("token");
    expect(message).not.toContain("abc123");
  });

  it("a file page is told to serve over http", () => {
    expect(compilerLoadMessage(PAGE, "the browser could not fetch or run it", "file:")).toBe(
      `Could not load the compiler (${PAGE}). A hosted page must be served over http, not opened as a file.` +
        " Reason: the browser could not fetch or run it.",
    );
  });

  it("a relative compiler address resolves against the page", () => {
    expect(outcome(() => compilerUrl("compile.js", PAGE))).toEqual({ ok: PAGE });
    expect(outcome(() => compilerUrl("../compile.js", PAGE))).toEqual({
      ok: "https://chazeon.github.io/gemmy/compile.js",
    });
  });

  it("a compiler on another site is refused without its query", () => {
    const message = errorOf(outcome(() => compilerUrl("https://evil.example/compile.js", PAGE)));
    expect(message).toContain("on another site");
    expect(message).toContain("https://evil.example");
    expect(errorOf(outcome(() => compilerUrl("//evil.example/compile.js", PAGE)))).toContain("on another site");
  });

  it("the refusal of another site leaves out the credentials and the query", () => {
    const message = errorOf(outcome(() => compilerUrl("https://user:pw@evil.example/compile.js?t=1", PAGE)));
    expect(message).not.toContain("pw");
    expect(message).not.toContain("t=1");
    expect(message).toContain("https://evil.example/compile.js");
  });

  it("a compiler that is not http is refused", () => {
    expect(errorOf(outcome(() => compilerUrl("javascript:alert(1)", PAGE)))).toContain("not http or https");
  });

  it("a meta that is not an address is refused with a message", () => {
    expect(outcome(() => compilerUrl("http://[", PAGE))).toEqual({
      error: "The page's compiler meta is not a valid address.",
    });
  });

  it("a file page is told to serve over http before any load", () => {
    expect(errorOf(outcome(() => compilerUrl("compile.js", "file:///tmp/view.html")))).toContain(
      "must be served over http",
    );
  });
});

describe("script reply", () => {
  it("a reply from the page site with a JavaScript type may run", () => {
    expect(replyProblem(PAGE, 200, "text/javascript; charset=utf-8")).toBeNull();
    expect(replyProblem(PAGE, 200, "application/javascript")).toBeNull();
  });

  it("a reply with an error status is refused", () => {
    expect(replyProblem(PAGE, 404, "text/javascript")).toBe("the server answered 404");
  });

  it("a reply redirected to another site is refused", () => {
    expect(replyProblem("https://evil.example/compile.js", 200, "text/javascript")).toBe(
      "it was served from another site",
    );
  });

  it("a reply that is not JavaScript is refused", () => {
    expect(replyProblem(PAGE, 200, "text/plain")).toBe("it is served as text/plain, not JavaScript");
    expect(replyProblem(PAGE, 200, null)).toBe("it is served as no type, not JavaScript");
  });
});

describe("motion worker address", () => {
  it("a relative motion address resolves against the page", () => {
    expect(outcome(() => motionUrl("motion.js", MOTION_PAGE))).toEqual({ ok: MOTION_PAGE });
    expect(outcome(() => motionUrl("../motion.js", MOTION_PAGE))).toEqual({
      ok: "https://chazeon.github.io/gemmy/motion.js",
    });
  });

  it("a motion worker on another site is refused and named as the worker", () => {
    expect(outcome(() => motionUrl("https://evil.example/motion.js?t=1", MOTION_PAGE))).toEqual({
      error:
        "The motion worker's address https://evil.example/motion.js is on another site" +
        " (https://evil.example); the page loads it from its own site only.",
    });
  });

  it("a motion worker that is not http is refused", () => {
    expect(outcome(() => motionUrl("javascript:alert(1)", MOTION_PAGE))).toEqual({
      error: "The motion worker's address javascript:alert(1) is not http or https, so the page will not load it.",
    });
  });

  it("a file page cannot load the motion worker", () => {
    expect(outcome(() => motionUrl("motion.js", "file:///tmp/view.html"))).toEqual({
      error:
        "The motion worker (file:/tmp/motion.js) cannot load from a file: page." +
        " A hosted page must be served over http.",
    });
  });

  it("a motion meta that is not an address is refused with a message", () => {
    expect(outcome(() => motionUrl("http://[", MOTION_PAGE))).toEqual({
      error: "The page's motion worker meta is not a valid address.",
    });
  });

  it("the compiler and the motion worker share the address rules", () => {
    // Each rule names its script: the same content gives the same reason with the other label.
    const compiler = errorOf(outcome(() => compilerUrl("https://evil.example/x.js", PAGE)));
    const motion = errorOf(outcome(() => motionUrl("https://evil.example/x.js", MOTION_PAGE)));
    expect(compiler.replace("The compiler", "The motion worker")).toBe(motion);
  });
});
