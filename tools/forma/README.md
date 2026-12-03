# 3D pieces with Forma

The board stays the 2D SVG; only the pieces standing on it are 3D (PO 2026-12-03). The models are
written as short [Forma](https://github.com/wrong-nebula/forma) scripts (`Forma-Pipe` language),
turned into `.glb` files here, and drawn in the game by three.js
(`packages/client/src/board/pieces3d/Pieces3D.tsx`).

| file | piece | shape |
|---|---|---|
| `pieces/settlement.forma` | settlement | the 2D sprite's house: square footprint, symmetric gable roof (gables at both X ends) |
| `pieces/city.forma` | city | the 2D sprite's L keep: tall block (gable roof) on the left, flat low wing on the right |
| `pieces/road.forma` | road | the 2D road bar as a stick: 0.8 of an edge long |

Rules the scripts follow, so the pieces stay geometrically clean and symmetric:

- each piece is **one prism**: a symmetric profile (`extrude2d`) extruded straight through, never
  boxes glued together and bevelled afterwards (that left lopsided chamfers);
- every edge is rounded the same way (`bevel(vertical|top_rim|bottom_rim, b, segs=3)` on the prism,
  before turning it), then `smooth(angle=40)` for soft shading;
- units: `1.0` = one hex radius (`SIZE` px on the board); Z up, `-Y` faces the viewer;
- the material named `player` is repainted with the seat colour in the game.

## Build

```bash
# once: the engine (GPL-3.0, a build tool only, never bundled), git-ignored in data/raw/
git clone https://github.com/wrong-nebula/forma data/raw/forma
git -C data/raw/forma checkout 3f72623dcdd64c7421745b6522262be1f9f41172

node tools/forma/build.mjs              # every piece
node tools/forma/build.mjs city         # one piece
```

Output: `packages/client/public/assets/models/<piece>.glb` (served to the game) and
`docs/forma/<piece>.png` (Forma's front / right / top / iso preview, for review). The npm package
`forma-3d` 0.4.2 is older than the repo and cannot export the scene, hence the clone
(`FORMA_HOME` points elsewhere if needed).

## In the game

- The "3D" button in the board's zoom group switches between the 3D models and the 2D art (saved
  in `localStorage` `boschtan.pieces3d`; `?pieces3d=0|1` in the URL wins). Without WebGL the board
  quietly keeps the 2D art. Phones have no zoom group: 3D is on by default.
- Buildings are seen from one fixed orthographic 3/4 view (`ELEV`, `YAW` in `Pieces3D.tsx`) like
  the painted sprites, with their footprint centre on the 2D anchor; roads are the 2D bar made
  solid, turned along their edge. Ruins (Highlands), ships, wardens and the other expansion pieces
  are still 2D.
