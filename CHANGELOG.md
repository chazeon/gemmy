# Changelog

## [0.2.1] - 2026-12-07

### Fixed
- A large structure seen in perspective from inside (zoomed in among the atoms) drew very slowly and could make the browser reset the canvas. Atoms and bonds behind the camera are no longer drawn.

## [0.2.0] - 2026-12-07

Numbers below were measured on a desktop with an 8,192-atom, 4,001-frame LAMMPS dump, against 0.1.0.

### Added
- Gzipped text trajectories can be seeked, with bounded memory.
- Play and seek work before every frame is exact. An edit shows a quick preview first, under 0.3 s, and is exact again in about 7 s (was 10.5 s).
- The frame number shows as pending while a far frame is still decoding.

### Changed
- Any frame is computed from a fixed window of frames before it, so seeking and editing give the same result anywhere, without replaying from frame 1.
- Reading a trajectory file is about 8% faster, and settling after an edit about 10% faster.
- Atoms and bonds are drawn as impostor spheres and cylinders, about 7x less GPU time at 8,192 atoms. Laptops keep full quality. Picking and export follow the same surfaces.
- The frame slider: dragging shows the frame a release lands on, the play head lands on whole frames, and the slider keys do the same.
- Playback can draw between frames (Smooth playback, a checkbox in the Motion section, on by default); turn it off to see only the file's frames.
- An atom image that leaves the box for good is cut instead of drifting outside it; an atom vibrating on a cell face keeps both its images steady.
- Turning, panning and zooming a large structure draws in a lighter quality while you move, and returns to full quality when you stop.

### Fixed
- A gzip file made of several members (files joined with `cat`, or written by `pigz -i` or `bgzip`) is read in full. 0.1.0 read only the first member.

### Known limits
- A gzipped trajectory whose frames are each hundreds of MB, or that has around 200,000 atoms, can exceed the memory budget, and seeking in it can fail.
- In a gzipped trajectory larger than memory, a seek right after an abandoned one can wait until the abandoned replay finishes.

## [0.1.0] - 2026-12-01

First release: compile a structure and a config into a scene, render it in Blender, and view it in the browser.
