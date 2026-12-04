# MINC test fixture

`float_slices.mnc` is synthetic. It was written with the MINC tools (`rawtominc`, then
`mincmath -mult`): MINC 2, chunked and deflated, float voxels
`2 * (0.25 * (x + 10 y + 100 z) - 5)` on a 3 x 2 x 4 grid rotated 20 degrees about x
(see `src/ingest/map.test.ts`). It contains no subject data.
