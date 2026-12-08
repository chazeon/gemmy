// The camera area's node entry (tests/viewer_bundle.py `viewer_entry("camera")`): the camera math, the view state, the
// export settings and the scene bounds, with no DOM. Three.js math bundles for node. Run by tests/camera/test_view_framing.py
// and test_view_export.py.

export { GEMMY } from "../../src/core/config";
export { span, vdot, vscale, vsub, vunit } from "../../src/core/geom/vector";
export {
  applyQuaternion,
  baseDistance,
  clipPlanesAround,
  depthOfCenter,
  fitZoom,
  fitZoomPersp,
  flyShift,
  orthoFrame,
  orthoToPerspZoom,
  perspFov,
  perspToOrthoZoom,
  viewForward,
} from "../../src/view/camera/framing";
export {
  cameraPosition,
  fitZoomFor,
  interpolated,
  orientationFromBasis,
  pivoted,
  released,
  rotated,
  shownZoom,
  withProjection,
  zoomedTo,
} from "../../src/view/camera/view-state";
export { exportView, renderCommand, settingsJson, settingsToml } from "../../src/view/export/settings";
export { triadLayout } from "../../src/view/render/triad-layout";
export { sceneBounds } from "../../src/view/scene/bounds";
