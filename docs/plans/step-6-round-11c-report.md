# Step 6 round 11C

## Exact blocks

The player uses sorted half-open ranges of installed exact geometry. Decoded packets feed coordinates and timesteps independently. A range can contribute coverage from any drawable revision, so a partial edit keeps the existing blocks on the bar. The track shades each block and leaves gaps visible even when the head has moved farther along the run.

Playback uses the growth of the block under the head for the streaming buffer. It pauses advancement at a gap and requests the frame just past the block. A seek into a gap shows the nearest exact frame, choosing the earlier frame on a tie, and remembers the requested frame until it becomes exact. Previous and Next step across gaps. Loop resumes when the read has ended and the full run is exact. A seek beyond a lone exact prefix keeps the Streaming rule's settle-in-place behavior. The ordered stream continues to use its prefix and arrival log.

## Static cutoff

The TypeScript static compile and the structure-load warning count now include hidden rules in their neighbor cutoff, as the Python static compile already did. The shared cutoff option remains in place because the concurrent engine still has callers that use both forms. The new parity case places an atom beyond the visible rule's far window and inside the hidden rule's longer window. Both compilers keep the atom and draw only the visible bond. No scene golden changed.

## Merge handoff

Replace the no-op `ExactSource.request(frame)` in `web/src/app/tab/exact-run.ts` with round 10's fragment-priority worker message. Route it through the worker for the active read, preserving the zero-based frame passed by playback. The page should forward demand for the frame after a stalled block and for the target of a seek into a gap. Exact coverage comes from installed ranges, so dispatch and decode alone do not resolve the demand.

## Verification

- Before each commit, ran Vitest, TypeScript, Biome, and the Python golden and always tests.
- The playback model tests cover separated blocks, block-local streaming growth, a stall and successive requests, a drag into a gap and delayed landing, stepping across gaps, and loop after read completion. Existing prefix streaming tests ran unchanged. Page tests check that decoded packets and partial edits preserve exact coverage.
- The Playwright test drives the real player bar with three exact blocks. It checks buffered shading and the head holding while the player remains in its playing state. The trajectory test helper now clicks the inspector folder title through Playwright so it waits for the dock slide to settle.
- The static cutoff parity case reproduced the TypeScript mismatch before the fix and passed afterward.

The wider static compile and bond parity run reported 167 passes and 69 failures. The same 69 failures reproduced with the original cutoff. The new regression was the only case whose outcome changed.


The final focused browser run passed the exact-block spec and all three existing streaming specs with their assertions intact. On the starting viewer at `56d2acb2`, a failed read displayed 21 total frames after accepting 20, and the display box changed across the whole-run swap. The starting viewer also failed the streaming-click timing spec in five isolated runs because the file finished before the click.
