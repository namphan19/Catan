# 3D pieces with Forma

The 3D board (PO 2026-12-03) is the 2D SVG board art tilted and turned in perspective, with a 3D
model for every piece standing on it. The models are written as short [Forma](https://github.com/wrong-nebula/forma) scripts (`Forma-Pipe` language),
turned into `.glb` files here, and drawn in the game by three.js
(`packages/client/src/board/pieces3d/Pieces3D.tsx`).

| file | piece | shape |
|---|---|---|
| `pieces/road.forma` | road | the 2D road bar as a stick: 0.8 of an edge long |
| `pieces/settlement.forma` | settlement | the 2D sprite's house: square footprint, symmetric gable roof (gables at both X ends) |
| `pieces/city.forma` | city | the 2D sprite's L keep: tall block (gable roof) on the left, flat low wing on the right |
| `pieces/blocker.forma` | blocker (robber) | dark pawn: flared foot, tapering cloak, round head |
| `pieces/warden.forma` | Strongholds warden | great helm (steel, dark T visor) on a round base, plume; base and plume in the owner's colour. Parts `only_r2` (gold band) / `only_r3` (gold crown) mark the rank |
| `pieces/rampart.forma` | Strongholds rampart | crenellated wall (four merlons), set in front of its city |
| `pieces/capital.forma` | Strongholds capital | the PO's metropolis (an H-shaped gate: two pillars with pyramid roofs, a bridge, an opening under it), every edge rounded with the city's radius (each pillar a loft of rounded rectangles), standing across its city's low wing: the wing runs through the opening, a pillar in front of it and one behind (the rampart moves out in front of the gate). All in the track's colour (`only_commerce`, `only_council`, `only_learning`). Modelled in the city's frame, drawn at the city's spot |
| `pieces/toppled.forma` | Strongholds toppled city | three wooden blocks, two side by side and one on top |
| `pieces/caravan.forma` | Strongholds caravan | covered cart: body and wheels in the owner's colour, cream canvas hood |
| `pieces/cog.forma` | Tidelands cog / warship | lens-shaped hull in the owner's colour, mast, square sail across; part `only_war` (stern castle) makes it a warship |
| `pieces/corsair.forma` | Tidelands corsair | black hull, mast, red sail facing the viewer |
| `pieces/fort.forma` | Tidelands corsair fort | round stone tower with four merlons on a rock plinth |
| `pieces/landing.forma` | Tidelands landing flag | pole on a round foot, swallow-tailed flag in the owner's colour |

Highlands ruins reuse the settlement / city models with faded colours (the 2D vines stay on top).

Terrain props (`props/*.forma` -> `models/props/*.glb`, previews in `docs/forma/props/`): small models
standing on the land tiles of the terrain board (`packages/client/src/board/pieces3d/props.ts` says
which terrain gets which, how many and where). They are drawn many times over (instanced), so they
are low-poly and faceted, with no bevels and no outline; their colours are tinted per terrain in the
game. The desert gets none.

Since 2026-12-04 the game shows **Tripo** models of all five props instead (`models/props/tripo/`,
made by `tools/art/tripo-prop.mjs`, see `tools/art/README.md`); the Forma ones below are kept to
compare: `?props=forma` in the game URL shows them.

| file | prop | on |
|---|---|---|
| `props/pine.forma` | pine: trunk and three stacked cones | forest, wilds (darker), grove (lighter), jungle |
| `props/sheep.forma` | sheep: woolly body, dark head and legs | meadow |
| `props/sheaf.forma` | wheat sheaf: a tied stook | field |
| `props/bricks.forma` | brick stack: three bricks, two across on top | clay pit |
| `props/rock.forma` | two boulders | quarry, gold mine (ore) |

Rules the scripts follow, so the pieces stay geometrically clean and symmetric:

- each part is **one prism** (a symmetric profile, `extrude2d`, extruded straight through) or one
  solid of revolution (`revolve`); never boxes glued together and bevelled afterwards (that left
  lopsided chamfers);
- every edge is rounded the same way (`bevel(vertical|top_rim|bottom_rim, b, segs=3)` on the prism,
  before turning it), then `smooth(angle=40)` for soft shading;
- units: `1.0` = one hex radius (`SIZE` px on the board); Z up, `-Y` faces the viewer;
- the material named `player` is repainted with the seat colour in the game; other materials keep
  their colour (stone, gold, steel...). Colours are written as glTF base colours, which are
  LINEAR: for an sRGB colour `s` write `s^2.2` (sRGB 0.6 grey = 0.33), or the piece comes out pale;
- a part named `only_<tag>` is shown only for pieces registered with that tag (one model, several
  variants: warden ranks, cog / warship);
- a piece drawn larger than its natural size says so with `K` (`| scale(K, K, K)` on every part).

## Build

```bash
# once: the engine (GPL-3.0, a build tool only, never bundled), git-ignored in data/raw/
git clone https://github.com/wrong-nebula/forma data/raw/forma
git -C data/raw/forma checkout 3f72623dcdd64c7421745b6522262be1f9f41172

node tools/forma/build.mjs              # every piece and prop
node tools/forma/build.mjs city pine    # some of them
```

Output: `packages/client/public/assets/models/<piece>.glb` (served to the game) and
`docs/forma/<piece>.png` (Forma's front / right / top / iso preview, for review); props go to
`models/props/` and `docs/forma/props/`. The npm package
`forma-3d` 0.4.2 is older than the repo and cannot export the scene, hence the clone
(`FORMA_HOME` points elsewhere if needed).

## In the game

- Two board views: the 3D board (default) and the flat 2D board with the painted sprites. The "3D"
  button in the board's zoom group switches (saved in `localStorage` `boschtan.pieces3d`;
  `?pieces3d=0|1` in the URL wins). Without WebGL the board quietly stays 2D.
- 3D board: both SVG layers get a CSS `rotateX(tilt) rotateZ(spin)` under the wrap's `perspective`
  (`board/projection.ts`), so the browser draws and hit-tests the 2D art in perspective: every
  click, hint and badge works as in 2D. The three.js camera (`Pieces3D.tsx`) reproduces that
  perspective exactly, so each model stands on its 2D spot. Mouse: drag turns (left / right) and
  tilts (up / down), Shift + drag moves, wheel zooms; touch: one finger moves, two fingers zoom and
  turn; the turn buttons spin by 60 degrees (the hex grid's own symmetry), the fit button resets the
  view (online: to the seat's own side of the table, `seatSpin`). Number tokens, harbor medallions
  and badges stay upright and readable whatever the turn (`board/orient.tsx`).
- Terrain board (detail "full", the default; `board/pieces3d/Terrain3D.tsx`): a second three.js
  canvas UNDER the base SVG draws the island itself: bevelled hex tiles carrying the painted art on a
  sand bed, water a little lower (shallows, surf along the coast), the terrain props, cloud shadows.
  The tiles' tops lie on the SVG plane, so tokens, highlights and clicks are unchanged; the base SVG
  drops its own tile art and sea. A prop in a piece's way steps aside. The table menu switches to
  the "light" board (the 2D art tilted, no terrain layer): `localStorage` `boschtan.board3d`,
  `?board3d=full|lite` in the URL wins. Without WebGL the light board shows; a device too slow for
  the motion gets still water; `prefers-reduced-motion` stops all motion.
- Each 2D piece component registers its 3D stand-in with `use3D` (`board/pieces3d/registry.tsx`:
  model, ground point, owner, variant tag, offset) right where it computes its 2D placement, and
  hides its 2D drawing (class `in-3d`) while the 3D layer shows. Badges and markers (rank, lair
  count, toppled "!", fleet skull, Highlands vines) stay 2D on the board; ground marks under a
  model (warden ring, the blocker's pale spot) move under the canvas with `<Ground>`.
- Standing pieces stand upright on the board, turned by `YAW` so they show two sides; roads and
  cogs lie along their edge. Hover previews are see-through models on a second canvas over the
  highlights. Only `road`, `settlement`, `city` and `blocker` load with the board; the expansion
  models load when first needed.
- Still flat: the pieces under the pointer while dragging a build onto the board, and the tokens
  (numbers, harbors, rewards, wonder sites, silk), which lie on the board.
