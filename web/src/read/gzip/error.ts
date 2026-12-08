// What went wrong in a gzip read. Each class has its message here, so a caller shows it and decides nothing from the text.

export type GzipFailure = "corrupt" | "truncated" | "memory";

const MESSAGES: Record<GzipFailure, string> = {
  corrupt: "The gzip data is corrupt",
  truncated: "The gzip file is truncated",
  memory: "Not enough memory to decompress the gzip file",
};

// The result codes of gzindex.c (GZ_DATA_ERROR, GZ_MEMORY_ERROR, GZ_TRUNCATED).
const FAILURE_OF_CODE: Record<number, GzipFailure> = { [-1]: "corrupt", [-2]: "memory", [-3]: "truncated" };

export class GzipError extends Error {
  readonly failure: GzipFailure;

  constructor(failure: GzipFailure) {
    super(MESSAGES[failure]);
    this.name = "GzipError";
    this.failure = failure;
  }
}

export function gzipErrorOf(code: number): GzipError {
  return new GzipError(FAILURE_OF_CODE[code]);
}
