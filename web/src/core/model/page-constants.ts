// The page's own constants and the camera's projection: the numbers gemmy.view puts in the page (gemmy.view.render_constants), and
// the two projections the camera has. Neither is part of a scene document.

// The camera's projection: orthographic or perspective.
export type Projection = "ortho" | "persp";

// The numbers gemmy.view puts in the page (gemmy.view.render_constants).
export interface Constants {
  sceneSchemaVersion: number; // the scene format this viewer reads (scene_version.json)
  distanceFactor: number;
  distanceMin: number;
  orthoFactor: number;
  orthoMin: number;
  sensorWidth: number;
  lenses: number[];
  defaultLens: number;
  triad: {
    size: number;
    margin: number;
    arrowRadius: number;
    labelPad: number;
    labelSize: number;
    labelReach: number;
    headRadiusRatio: number;
    headLengthRatio: number;
    dotRadius: number;
    depthFadeMax: number;
  };
}
