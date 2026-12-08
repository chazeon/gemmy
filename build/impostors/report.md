# Sphere and bond impostors

After the silhouette and bond-entry fixes, the full frame with 8,192 atoms and 7,936 bonds measured **1.635 ms** of GPU time on the Apple M6. The original impostor trial measured **1.64 ms** for that frame. Both impostor versions submit **32,256 triangles**.

## GPU timing

Chromium 158.0.8127.108, ANGLE Metal on Apple M6, 800 × 600 drawing buffer at 1× with four MSAA samples. The fixture is a synthetic 32 × 32 × 8 lattice, with one solid bond between neighboring atoms along each row. Mesh measurements use `041a4844`. Each result is the median of six `EXT_disjoint_timer_query_webgl2` samples after three warmup frames. The query covers the scene render, and triangle counts come from Three.js. Both variants use the same fixture, camera, and viewport. The timings exclude trajectory decoding and compare a stationary frame.

| Mode | Mesh triangles | Impostor triangles | Mesh GPU ms | Impostor GPU ms |
| --- | ---: | ---: | ---: | ---: |
| Atoms, full | 36,175,872 | 16,384 | 11.21 | 0.84 |
| Atoms, orthographic playback | 8,650,752 | 16,384 | 8.15 | 0.81 |
| Atoms and bonds, full | 37,699,584 | 32,256 | 18.37 | 1.635 |
| Atoms and bonds, moving | 3,137,536 | 32,256 | 3.32 | 1.39 |

The full mesh frame with bonds ranged from 17.38 to 20.72 ms on the rerun. The equivalent impostor draw ranged from 1.58 to 1.73 ms. [Raw timings](timings.json).

The playback sphere tessellation reduction has been removed. The full impostor scene saved about 0.25 ms in moving quality on this fixture. The scrub ladder still suppresses outlines and drops the pixel ratio at its lowest level. All levels now share the same geometry.

## Rebase verification

With codex-13 at `d7d19919`, the same dense frame measured **1.581 ms** median (1.531–1.637 ms) and **32,256 triangles**. The rebase retains codex-13’s provisional edits, seek layout reuse, and playback pacing. [Raw rebase timings](rebase-timings.json).

The fast suite passed with 3,470 pytest and 2,980 Vitest passes. TypeScript, Biome, Ruff, the viewer build, and the single-page Chrome checks passed. Production TypeScript and TSX total 55,947 lines.

On codex-13 `de7508d3`, the viewer build, TypeScript check, targeted render and scene tests, and single-page Chrome smoke check passed. Production TypeScript and TSX total 55,973 lines.

## Visual checks

The standalone page uses the same viewer lighting and outline inputs on both sides. The existing viewer applies a directional toon light and ambient fill. The sphere and capped cylinder filter their boundary from the signed ray distance. With four MSAA samples and shader sample-mask support, covered samples write opaque color and preserve the ray-hit depth. This closes the pale bond-entry line in the inspected crop. Other contexts use premultiplied alpha-to-coverage. The four-sample path was verified in Chrome on this Mac. The cylindrical border still approximates the mesh back shell. [WebGL sample-mask specification](https://registry.khronos.org/webgl/extensions/OES_sample_variables/)

- [4× bond-entry and silhouette crop](joints-4x.png). Mesh, original impostor, and fixed impostor from left to right.
- [4× opaque face crossing](opaque-face-4x.png) and [4× transparent face crossing](transparent-face-4x.png). The face fixture uses a 12-degree view angle and 35% opacity for the transparent face. Full frames are available for the [mesh](mesh-grazing.png) and [impostors](trial-grazing.png).
- Standalone mesh vs sphere impostor in [light orthographic](compare-light.png) and [dark perspective](compare-dark.png).
- Small fixture with overlapping atoms, bonds and polyhedra in [light mesh](mesh-light.png), [light impostor](trial-light.png), [dark mesh](mesh-dark.png), and [dark impostor](trial-dark.png).
- The timed fixture at full quality with [meshes](mesh-dense.png) and [impostors](trial-dense.png).

One Chrome page exercised atom click selection, solid and patterned bonds, opaque and transparent PNGs, and traced SVGs in both projections. The standalone controls and CPU-sampled placement comparison passed in the same browser. Three.js logged a bounding-sphere warning during the small fixture in both builds. There were no shader compile errors. The render and scene Vitest areas passed 237 tests with one existing expected failure.

## Reproduce

From the worktree root with its dependencies installed:

```sh
mkdir -p build/impostors/base
git archive 041a4844 web src/gemmy | tar -x -C build/impostors/base
ln -s "$PWD/web/node_modules" build/impostors/base/web/node_modules
node build/impostors/compare/build.mjs
node web/bench/impostors.mjs
```

Crops use nearest-neighbor 4× enlargement of the 2× PNG exports. The original impostor for the bond comparison is the image at `30de15dc:build/impostors/trial-light.png`. The crop rectangles are `108×103+882+851` for the bond entry, `160×130+405+500` for the opaque face, and `160×130+1085+500` for the transparent face.

To use the comparison alone, serve `build/impostors/compare/` and open its `index.html`.
