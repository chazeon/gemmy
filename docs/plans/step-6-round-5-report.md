# Step 6 round 5

## Coverage

The interval producer keeps center spheres and center–ligand bonds in the drawing run. Their segments carry the hull rules that can cover them, with the names the polyhedron style cascade reads. A change in that set splits a segment even when another hull still covers the same record. The page applies the requested rule eyes and coverage checkboxes on the next draw. The segment watch visits coverage changes during playback alongside other segment boundaries. An edit invalidates visibility once.

`compileRun` keeps its existing frame assembly. The drawing run's metadata is consumed at the document boundary in `sampleRun`. The selection card's direct record lookup uses the same visibility mask. Both the TypeScript and Python style cascades now honor `hide_covered_bonds` on a polyhedron style. The style folder exposes that checkbox.

The page also keeps atom and bond style-hidden records. A bond eye that qualifies for a paint-only worker edit keeps its records through the exact restyle. Where the worker must replace the geometry, the page can reuse the preceding layout on an immediate reversal at a frame that layout covers. The worker still settles effects on placement, pulled ligands, completion, selection shells, and displacement arrows.

Files touched under `web/src/view/draw-data` were `slot-mask.ts` and `committed-sample.ts`. They implement the visibility decision and pass it to the document sampler.

## Measurements

The headless Chrome benchmark opened the 8,192-atom, 4,001-frame synthetic LAMMPS dump from `scripts/gen_bench_dump.py`. The config used an Al–O topology-locked polyhedron with a 0.40–2.30 Å window and coverage enabled. It included an Al–O bond rule with the same window to measure covered bond records, plus the load benchmark's O–H rule at 0.80–1.20 Å. The benchmark sought to frame 40, invoked the tab's actual edit handler and counted animation callbacks through the first canvas draw with the changed Al sphere count.

| When | Hide, first draw with centers | Show, first draw without centers |
| --- | ---: | ---: |
| Read open, 67 frames published | 1 animation frame (26.8 ms) | 1 animation frame (27.9 ms) |
| Read settled, all 4,001 frames published | 1 animation frame (27.2 ms) | 1 animation frame (25.2 ms) |

The draw showed 553 Al spheres with the rule on and 2,601 with it off. Each measured toggle used the installed layout.

The cost comparison uses one fresh headless Chrome run per build on the Mac. Both runs used the same dump, config and measurement procedure. Read time is from file drop to the terminal run publication. Peak RSS is the maximum sampled across Chrome's processes during that read. Settled memory follows five seconds of playback and a requested garbage collection.

| Metric | Round 4, `b0f51753` | Round 5 | Change |
| --- | ---: | ---: | ---: |
| Atom records and slots | 8,982 | 10,557 | +1,575 |
| Bond records | 6,552 | 12,852 | +6,300 |
| Bond slots | 13,104 | 25,704 | +12,600 |
| Total slots | 24,687 | 38,862 | +14,175 |
| Atom segments | 992,952 | 1,979,455 | +986,503 |
| Bond segments | 3,942,018 | 7,888,030 | +3,946,012 |
| First frame in the store | 1.01 s | 1.11 s | +0.10 s |
| Read to terminal publication | 180.71 s | 202.70 s | +21.99 s |
| Peak Chrome RSS during the read | 3,466 MiB | 5,053 MiB | +1,587 MiB |
| Settled Chrome RSS | 2,718 MiB | 4,170 MiB | +1,452 MiB |
| Settled page and worker JS heap | 286 MiB | 305 MiB | +19 MiB |
| Settled page and worker ArrayBuffer backing | 1,436 MiB | 1,794 MiB | +358 MiB |

Records count distinct instances across the run, including periodic images. The split-color bonds use two slots per record in this config. The RSS totals describe these individual runs. The retained ArrayBuffer delta includes 246 MiB on the page and 112 MiB in the worker.

## Toggle audit

The table describes the trajectory canvas once the interval drawing run has opened. A resident record has already been published for the frame being drawn.

| Control | Hide on next draw | Show on next draw | Dependence on the worker |
| --- | --- | --- | --- |
| View · Visible objects · Atoms, Bonds, Shapes | Yes | Yes | Each switch acts on its mesh group, including shapes from cluster and ring rules. |
| View · Outlines and Axes | Yes | Yes | Page settings. |
| View · Visible boxes · Unit cell and Display box | Yes | Yes | Page settings. |
| Atom-label eye and element-group eye | Yes | Yes | The stream keeps spheres hidden by styles. Placement still determines the available images. |
| Show center atom | Yes | Yes | Uses the atom visibility cascade. A covering hull can still mask the sphere. |
| Bond style eye | Yes | Yes | The stream keeps style-hidden bonds once their geometry rule has produced them. |
| Bond rule eye | Yes | Yes for resident records | A rule hidden since the read opened needs a geometry compile. A hide that affects placement can replace the layout, with the previous layout available for a reversal on its published frames. |
| Polyhedron rule eye | Yes, with covered centers and bonds | Yes for resident records, with covered centers and bonds | A rule hidden since the read opened needs its hulls compiled. The preceding visible layout can serve a reversal on its published frames after exact replacement. |
| Cluster and ring rule eyes | Yes | Yes for resident records | A rule hidden since the read opened needs its geometry compiled. The preceding visible layout can serve a reversal on its published frames. |
| Polyhedron style eye | Yes, with covered centers and bonds | Yes for resident hulls, with coverage | A style hidden from the opening can suppress hulls and their ligand pulls, so first show needs a worker publication. The preceding visible layout can serve a reversal on its published frames. |
| Hide covered bonds on a polyhedron rule or style | Yes when checked | Yes when unchecked | Takes effect for the resident hulls without waiting for the exact edit. |
| Image centers, Whole molecules, Periodic a/b/c, Keep centered | Worker | Worker | These change images, normalization, or placement. |
| Loop and Smooth playback | Local | Local | Playback preferences. |
| Metal pairs | — | — | Affects subsequent detection. |

## Verification and limits

The edit-replay tests cover hide and show in both orders, before and after exact publication, while the read is open and after it finishes. The drawing test steps and seeks across coverage boundaries, including a frame where one of two overlapping rules stops covering the center. Tests compare compiled records and sampled scenes against the existing `compileRun` oracle. The required Vitest, TypeScript, Biome, Python golden and Python invariant suites passed.

The static head before the interval stream opens carries its compiled document. It can hide resident records with the page mask. Revealing an omitted center, bond, or hull there needs a new compile. An exact geometry hide can leave later frames beyond the preceding layout's published range during a read. Showing the rule on those frames needs the worker. Other geometry effects of an eye still settle with the exact edit.

The load cost measures a read before any edit. It excludes the extra layout held temporarily for a visibility reversal. Full-run oracle comparison at this size remains open, including the previously reported debounce-filled bond reach discrepancy.
