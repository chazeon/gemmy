// The ids and small tuples the data model shares. Vec3 and Color are the scene document's two general aliases.
export type Vec3 = [number, number, number];
export type Color = [number, number, number, number];

export type AtomId = number; // canonical, 0-based, the atom's place in the atom table
export type FrameIndex = number; // 0-based; the file's frame number is FrameIndex + 1
export type Range = [number, number]; // a closed interval: [low, high]
export type Bool3 = readonly [boolean, boolean, boolean];
