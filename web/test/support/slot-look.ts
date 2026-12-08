// The look a node test installs a slot layout with (view/scene/slot-meshes.ts): the shapes at their smallest and plain materials, so
// no renderer or draw.ts is needed.
import { BoxGeometry, LineBasicMaterial, MeshBasicMaterial } from "three";
import { type SlotLook } from "@/view/scene/slot-meshes";

export function plainLook(): SlotLook {
  const shape = () => new BoxGeometry(1, 1, 1);
  return {
    shapes: { cylinder: shape, cone: shape },
    outline: { instances: new MeshBasicMaterial(), solids: new MeshBasicMaterial() },
    edges: new LineBasicMaterial(),
    cellBox: new LineBasicMaterial(),
    displayBox: new LineBasicMaterial(),
  };
}
