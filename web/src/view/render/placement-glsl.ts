// Texture placement for atoms, bonds, arrows, solid faces, and hard edges.
import { ARROW, DASH, EPS } from "@/core/config";
import { HARD_EDGE_COS } from "@/view/draw-data/hard-edges";
import { KIND } from "@/view/draw-data/slot-refs";

// The positions texture is TEXTURE_WIDTH texels wide, with the rows wrapping: a texel's place is its index's remainder and quotient.
export const TEXTURE_WIDTH = 2048;

// The arrow's proportions (forms.ts: the rules of geom.arrow_parts on the Blender side).
const HEAD_MIN_RADII = 3;
const HEAD_MAX_SHARE = 0.8;
const SHAFT_MIN_SHARE = 0.2;
const HEAD_CENTER_SHARE = 0.5;
// A clip position outside the view, where a piece that is not drawn is sent: every vertex of it lands on the one point.
const CULLED_CLIP = 2;
// A rotation is the half turn about z when the direction is this near straight down (three's setFromUnitVectors does the same).
const DOWN_TOLERANCE = 1e-6;

// A float literal: GLSL reads a bare integer as int.
function glsl(value: number): string {
  return value.toPrecision(9);
}

// Negative point references index the centroids packed after the atoms.
export const COMMON = /* glsl */ `
uniform highp sampler2D gemFrameA;
uniform highp sampler2D gemFrameB;
uniform float gemAlpha;
uniform mat3 gemLattice;
uniform vec3 gemTranslation;
uniform float gemAtomCount;
#define GEM_TEXTURE_WIDTH ${TEXTURE_WIDTH}
#define GEM_CULLED vec4(${glsl(CULLED_CLIP)}, ${glsl(CULLED_CLIP)}, ${glsl(CULLED_CLIP)}, 1.0)

vec3 gemFraction(float reference) {
  float texel = reference < 0.0 ? gemAtomCount - reference - 1.0 : reference;
  int index = int(texel);
  ivec2 at = ivec2(index % GEM_TEXTURE_WIDTH, index / GEM_TEXTURE_WIDTH);
  vec3 from = texelFetch(gemFrameA, at, 0).xyz;
  return gemAlpha == 0.0 ? from : mix(from, texelFetch(gemFrameB, at, 0).xyz, gemAlpha);
}

// A point's position: (fraction + shift + translation) times the lattice, the sampler's (p + n + t) . L.
vec3 gemPlace(vec4 end) {
  return gemLattice * (gemFraction(end.x) + end.yzw + gemTranslation);
}

vec3 gemUnit(vec3 v) {
  float len = length(v);
  return len > 0.0 ? v / len : vec3(0.0);
}
`;

// The pieces that are instances of a unit shape: the transform is a center, a rotation of +y onto the piece's direction, and a scale.
export const INSTANCE = /* glsl */ `
attribute vec4 gemEndA;
attribute vec4 gemEndB;
attribute vec4 gemShape;
attribute vec4 gemLive;

#define GEM_KIND_SPHERE ${KIND.sphere}
#define GEM_KIND_CYLINDER ${KIND.cylinder}
#define GEM_KIND_DASH ${KIND.dash}
#define GEM_KIND_DOT ${KIND.dot}
#define GEM_KIND_SHAFT ${KIND.shaft}
#define GEM_KIND_HEAD ${KIND.head}
#define GEM_KIND_LINE ${KIND.line}
#define GEM_EPS ${glsl(EPS)}
#define GEM_DASH_LENGTH ${glsl(DASH.length)}
#define GEM_DASH_GAP ${glsl(DASH.gap)}
#define GEM_DASH_MIN ${glsl(DASH.min)}
#define GEM_HEAD_RATIO ${glsl(ARROW.headLengthRatio)}
#define GEM_HEAD_RADIUS_RATIO ${glsl(ARROW.headRadiusRatio)}
#define GEM_HEAD_MIN_RADII ${glsl(HEAD_MIN_RADII)}
#define GEM_HEAD_MAX_SHARE ${glsl(HEAD_MAX_SHARE)}
#define GEM_SHAFT_MIN_SHARE ${glsl(SHAFT_MIN_SHARE)}
#define GEM_HEAD_CENTER_SHARE ${glsl(HEAD_CENTER_SHARE)}
#define GEM_DOWN_TOLERANCE ${glsl(DOWN_TOLERANCE)}

vec3 gemCenter = vec3(0.0);
mat3 gemRotation = mat3(1.0);
vec3 gemScale = vec3(1.0);
bool gemHidden = false;
float gemRadius = 1e9; // the cross-section the outline's cap reads

// The rotation that takes +y onto the unit vector d, by Rodrigues' formula (the same turn as three's setFromUnitVectors).
mat3 gemRotationTo(vec3 d) {
  if (d.y < -1.0 + GEM_DOWN_TOLERANCE) return mat3(-1.0, 0.0, 0.0, 0.0, -1.0, 0.0, 0.0, 0.0, 1.0);
  vec3 v = vec3(d.z, 0.0, -d.x);
  mat3 cross_ = mat3(0.0, v.z, -v.y, -v.z, 0.0, v.x, v.y, -v.x, 0.0);
  return mat3(1.0) + cross_ + cross_ * cross_ / (1.0 + d.y);
}

// A cylinder from one point to another: its center, its turn and its length. It is not drawn when it has no length.
void gemAlong(vec3 from, vec3 to, float radius) {
  vec3 delta = to - from;
  float len = length(delta);
  gemCenter = 0.5 * (from + to);
  gemRotation = len > 0.0 ? gemRotationTo(delta / len) : mat3(1.0);
  gemScale = vec3(radius, len, radius);
  gemHidden = gemHidden || !(len > 0.0);
}

// An arrow's pieces: the atom is the tip or the tail, and the other end is one vector away.
void gemPlaceArrow(int kind, vec3 anchor, float radius) {
  vec3 vector = gemEndB.yzw;
  float atomIsTip = gemShape.z;
  vec3 tail = anchor - vector * atomIsTip;
  vec3 tip = anchor + vector * (1.0 - atomIsTip);
  if (kind == GEM_KIND_LINE) {
    gemAlong(tail, tip, radius);
    return;
  }
  vec3 delta = tip - tail;
  float len = length(delta);
  vec3 dir = gemUnit(delta);
  float head = min(max(len * GEM_HEAD_RATIO, radius * GEM_HEAD_MIN_RADII), len * GEM_HEAD_MAX_SHARE);
  float shaft = max(len - head, len * GEM_SHAFT_MIN_SHARE);
  vec3 shaftEnd = tail + dir * shaft;
  if (kind == GEM_KIND_SHAFT) {
    gemAlong(tail, shaftEnd, radius);
    return;
  }
  float headRadius = radius * GEM_HEAD_RADIUS_RATIO;
  gemCenter = shaftEnd + dir * head * GEM_HEAD_CENTER_SHARE;
  gemRotation = len > 0.0 ? gemRotationTo(dir) : mat3(1.0);
  gemScale = vec3(headRadius, head, headRadius);
  gemRadius = headRadius;
  gemHidden = gemHidden || !(head > 0.0);
}

// Dash number gemLive.z of a dashed bond with gemLive.y dashes: the spread of dashfractions (core/geom/dashes.ts), cut to the stretch.
void gemPlaceDash(vec3 a, vec3 b, float radius) {
  float dash = max(GEM_DASH_LENGTH * radius, GEM_DASH_MIN);
  float gap = dash * GEM_DASH_GAP / GEM_DASH_LENGTH;
  float count = gemLive.y;
  float span = count * dash + (count - 1.0) * gap;
  bool measured = distance(a, b) > GEM_EPS;
  float dashShare = measured ? dash / span : 0.0;
  float period = measured ? (dash + gap) / span : 0.0;
  float first = max(gemLive.z * period, gemShape.z);
  float last = max(first, min(gemLive.z * period + dashShare, gemShape.w));
  gemAlong(mix(a, b, first), mix(a, b, last), radius);
}

// Builds the piece's transform into the globals above.
void gemPlaceInstance() {
  gemHidden = gemLive.x < 0.5;
  int kind = int(gemShape.x + 0.5);
  float radius = gemShape.y;
  gemRadius = radius;
  vec3 a = gemPlace(gemEndA);
  if (kind == GEM_KIND_SPHERE) {
    gemCenter = a;
    gemScale = vec3(radius);
  } else if (kind >= GEM_KIND_SHAFT) {
    gemPlaceArrow(kind, a, radius);
  } else {
    vec3 b = gemPlace(gemEndB);
    if (kind == GEM_KIND_CYLINDER) gemAlong(mix(a, b, gemShape.z), mix(a, b, gemShape.w), radius);
    else if (kind == GEM_KIND_DASH) gemPlaceDash(a, b, radius);
    else {
      gemCenter = mix(a, b, (gemLive.z + 0.5) / max(gemLive.y, 1.0));
      gemScale = vec3(radius);
    }
  }
}

vec3 gemInstancePosition(vec3 p) {
  return gemCenter + gemRotation * (p * gemScale);
}

// A normal goes through the inverse transpose of the scale and the turn, as three does for an instance matrix.
vec3 gemInstanceNormal(vec3 n) {
  return normalize(gemRotation * (n / gemScale));
}
`;

// The solids' triangles: a vertex knows its triangle's three corners, so it builds the flat normal itself. The vertex's own corner
// and whether it is drawn are in its position attribute (x, y).
export const SOLID = /* glsl */ `
attribute vec4 gemCornerA;
attribute vec4 gemCornerB;
attribute vec4 gemCornerC;

vec3 gemSolidA;
vec3 gemSolidB;
vec3 gemSolidC;
bool gemHidden = false;

void gemPlaceSolid() {
  gemHidden = position.y < 0.5;
  gemSolidA = gemPlace(gemCornerA);
  gemSolidB = gemPlace(gemCornerB);
  gemSolidC = gemPlace(gemCornerC);
}

vec3 gemSolidPosition() {
  int which = int(position.x + 0.5);
  return which == 0 ? gemSolidA : (which == 1 ? gemSolidB : gemSolidC);
}

vec3 gemSolidNormal() {
  return gemUnit(cross(gemSolidB - gemSolidA, gemSolidC - gemSolidA));
}
`;

// The solids' hard edges: an edge is drawn when one face meets it, or when its first two faces' normals are more than the hard-edge
// angle apart (hard-edges.ts). A face's normal is its sign times the cross of the edge and the way to the face's opposite corner.
export const EDGE = /* glsl */ `
attribute vec4 gemEdgeP;
attribute vec4 gemEdgeQ;
attribute vec4 gemEdgeOppA;
attribute vec4 gemEdgeOppB;
attribute vec4 gemEdgeInfo;
#define GEM_HARD_EDGE_COS ${glsl(HARD_EDGE_COS)}
bool gemHidden = false;

vec3 gemPlaceEdge() {
  vec3 p = gemPlace(gemEdgeP);
  vec3 q = gemPlace(gemEdgeQ);
  bool hard = gemEdgeInfo.z < 1.5;
  if (!hard) {
    vec3 along = q - p;
    vec3 na = gemEdgeInfo.x * gemUnit(cross(along, gemPlace(gemEdgeOppA) - p));
    vec3 nb = gemEdgeInfo.y * gemUnit(cross(along, gemPlace(gemEdgeOppB) - p));
    hard = dot(na, nb) < GEM_HARD_EDGE_COS;
  }
  gemHidden = position.y < 0.5 || !hard;
  return position.x < 0.5 ? p : q;
}
`;

// Where the toon material's own vertex shader takes the normal, the position and the clip position: each is replaced by the placed one.
export const TOON_INSTANCE_REPLACEMENTS: [string, string][] = [
  ["#include <beginnormal_vertex>", "gemPlaceInstance();\nvec3 objectNormal = gemInstanceNormal(normal);"],
  ["#include <begin_vertex>", "vec3 transformed = gemInstancePosition(position);"],
  ["#include <project_vertex>", "#include <project_vertex>\nif (gemHidden) gl_Position = GEM_CULLED;"],
];

export const TOON_SOLID_REPLACEMENTS: [string, string][] = [
  ["#include <beginnormal_vertex>", "gemPlaceSolid();\nvec3 objectNormal = gemSolidNormal();"],
  ["#include <begin_vertex>", "vec3 transformed = gemSolidPosition();"],
  ["#include <project_vertex>", "#include <project_vertex>\nif (gemHidden) gl_Position = GEM_CULLED;"],
];

export const EDGE_REPLACEMENTS: [string, string][] = [
  ["#include <begin_vertex>", "vec3 transformed = gemPlaceEdge();"],
  ["#include <project_vertex>", "#include <project_vertex>\nif (gemHidden) gl_Position = GEM_CULLED;"],
];
