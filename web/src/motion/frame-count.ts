// The frame count a trajectory shows while its file streams: an estimate, never below the frames already here. For a file
// read in its own bytes, the count is the file's size over the bytes per frame so far (the bytes its frames end at, over
// the frames). That is steady however far the read runs ahead of the parsing: frames arrive in batches, and the bytes read
// lead them. A gzip file has no byte count to set against its size, so the share of the file read stands in.

export interface StreamingRead {
  // The frames here.
  arrived: number;
  // The file's bytes that the frames here end at; null for a gzip file, whose bytes are not the file's.
  consumed: number | null;
  fileSize: number;
  // The share of the file read so far, for a gzip file.
  share: number;
}

// The estimated frame count of the file: rounded up, and never below the frames already here.
export function estimateFrameCount(read: StreamingRead): number {
  const byBytes = read.consumed !== null && read.consumed > 0 ? (read.fileSize * read.arrived) / read.consumed : null;
  const byShare = read.share > 0 ? read.arrived / read.share : read.arrived;
  return Math.max(read.arrived, Math.ceil(byBytes ?? byShare));
}
