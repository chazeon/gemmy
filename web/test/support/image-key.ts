import { type AtomImage, type ImageKey } from "@/build/engine/types";

export function parseImageKey(key: ImageKey): AtomImage {
  const [atom, shift] = key.split("@");
  const [n0, n1, n2] = shift.split(",").map(Number);
  return { atom: Number(atom), n: [n0, n1, n2] };
}
