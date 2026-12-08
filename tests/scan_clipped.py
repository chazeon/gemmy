"""Inputs whose last line is clipped (no terminator) and sits where a block or row of a machine would raise. Rule 24
(web/src/read/scan/README.md, Decided 24): an unterminated line raises no error and decides nothing. Each input here is
one
complete frame, then a clipped line that the machine reads as the start of a row or block; the expectation is that frame
1 is read and the tail is dropped. Shared by the Python and the TypeScript scanner tests."""

EXT_FRAME = b"1\n\nFe 0 0 0\n"
XDAT_HEADER = b"t\n1.0\n4 0 0\n0 4 0\n0 0 4\n"
XDAT_FRAME = XDAT_HEADER + b"Fe O\n1 1\nDirect configuration=     1\n0.5 0.5 0.5\n0.5 0.5 0.5\n"
DUMP_FRAME = (
    b"ITEM: TIMESTEP\n0\nITEM: NUMBER OF ATOMS\n1\nITEM: BOX BOUNDS pp pp pp\n0 1\n0 1\n0 1\n"
    b"ITEM: ATOMS id x y z\n1 0 0 0\n"
)

# (name, data): each is frame 1 and a clipped tail.
CLIPPED_TAILS = [
    ("extxyz-properties-unreadable", EXT_FRAME + b"1\nProperties=x\nFe 0 0 0"),
    ("extxyz-bare-count-short-row", EXT_FRAME + b"2\n\nFe 0 0 0\n5"),
    ("extxyz-short-row-then-clipped-row", EXT_FRAME + b"3\n\nFe 0 0\nFe 0 0 0 0"),
    (
        "xdatcar-short-row-then-clipped-row",
        XDAT_FRAME + b"t\n1.0\n4 0 0\n0 4 0\n0 0 4\nFe O\n2 1\nDirect configuration=     2\n0.5 0.5\n0.5 0.5 0.5",
    ),
    ("dump-clipped-timestep-value", DUMP_FRAME + b"ITEM: TIMESTEP\n1x"),
    ("dump-clipped-count-value", DUMP_FRAME + b"ITEM: TIMESTEP\n1\nITEM: NUMBER OF ATOMS\nx"),
    (
        "dump-clipped-block-in-box",
        DUMP_FRAME + b"ITEM: TIMESTEP\n1\nITEM: NUMBER OF ATOMS\n1\nITEM: BOX BOUNDS pp pp pp\n0 1\nITEM: ATOMS",
    ),
    (
        "dump-clipped-wide-row",
        DUMP_FRAME + b"ITEM: TIMESTEP\n1\nITEM: NUMBER OF ATOMS\n2\n"
        b"ITEM: BOX BOUNDS pp pp pp\n0 1\n0 1\n0 1\nITEM: ATOMS id x y z\n1 0 0 0\n2 0 0 0 0",
    ),
]
