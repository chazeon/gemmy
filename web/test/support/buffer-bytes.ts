export function bufferBytes(owner: object): number {
  let bytes = 0;
  for (const value of Object.values(owner)) if (ArrayBuffer.isView(value)) bytes += value.byteLength;
  return bytes;
}
