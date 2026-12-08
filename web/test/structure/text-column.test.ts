// Words read in place (read/structure/text-column.ts): a column encoded from strings, a column over a buffer by position, words
// compared byte for byte across two columns, and the words given back as strings (UTF-8 included).
import { describe, expect, it } from "vitest";
import { columnOfWords, sameWord, type TextColumn, wordAt, wordCount, wordsOf } from "@/read/structure/text-column";

describe("TextColumn", () => {
  it("gives back the words it was encoded from, the empty word and UTF-8 included", () => {
    const column = columnOfWords(["7", "", "a1b2-c3", "007", "Fé"]);
    expect(wordCount(column)).toBe(5);
    expect(wordsOf(column, 0, 5)).toEqual(["7", "", "a1b2-c3", "007", "Fé"]);
  });

  it("compares words across columns byte for byte: same bytes and same length", () => {
    const firstFrame = columnOfWords(["7", "007", "70"]);
    const later = columnOfWords(["7", "7", "7"]);
    expect(sameWord(later, 0, firstFrame, 0)).toBe(true);
    expect(sameWord(later, 1, firstFrame, 1)).toBe(false);
    expect(sameWord(later, 2, firstFrame, 2)).toBe(false);
  });

  it("reads words from a buffer by position", () => {
    const bytes = new TextEncoder().encode("1 Al 0.1\n2 O 0.2\n2 O 0.3\n1 Al 0.4\n");
    const column: TextColumn = {
      bytes,
      start: Uint32Array.from([0, 9, 17, 25]),
      end: Uint32Array.from([1, 10, 18, 26]),
    };
    expect(wordsOf(column, 0, 4)).toEqual(["1", "2", "2", "1"]);
    expect(wordAt(column, 3)).toBe("1");
    expect(sameWord(column, 0, columnOfWords(["1"]), 0)).toBe(true);
  });
});
