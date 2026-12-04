# Art tools

- 2D art (Tripo text-to-image): `prompts.tsv`, `tripo-gen.sh`, `web-prompts.py`, `build.py`; the art
  itself and its README are in `packages/client/public/assets/art2d/`.
- 3D terrain props (Tripo image-to-3D): `tripo-prop.mjs`, below.

## 3D terrain props from Tripo (2026-12-04)

The pine, sheep, wheat sheaf, boulders and brick stack standing on the tiles of the 3D board
(`packages/client/src/board/pieces3d/props.ts`) are Tripo models. `?props=forma` in the game URL
shows the Forma models they replaced (`tools/forma/props/`) instead.

1. **Image**: Tripo website, text-to-image, 1024x1024, with a prompt below (text prompts only, never
   a reference image). Pick an image where the object is round and seen a little from above: if
   the top of the tree tiers or of the wheat crown shows, the 3D model comes out round; if only one
   face with a thick rim shows, it comes out flat.
2. **3D**: Tripo image-to-3D from that image, with texture. Export GLB (the full model is fine:
   ~2M triangles, 60-140 MB) to `data/raw/tripo/models/<prop>.glb` (git-ignored).
3. **Prop**: `node --max-old-space-size=8192 tools/art/tripo-prop.mjs <prop>` simplifies it to a
   few thousand triangles, keeps the base colour texture at 512 px, stands it on the ground at its
   size on the board and writes `packages/client/public/assets/models/props/tripo/<prop>.glb`
   (130-180 KB). Sizes and triangle counts are the `PROPS` table at the top of the script. A new
   prop also needs its name in `TRIPO` and `RULES` in `props.ts`.

Why simplify: the board shows a prop some 30 px tall; there the 10k-triangle model with its
texture looks the same as Tripo's 5M-triangle one, which took 441 MB of memory and froze the page
(`docs/research/3D_MAP_SURVEY.md`, Tripo trial).

### Prompts

"Wooden toy" in a prompt gives flat cut-outs (a plywood tree, a relief sheaf); "clay figurine, a
fully rounded 3D sculpture" gives round ones. Negative prompt for all:

```text
flat, cut-out, silhouette, relief carving, plaque, slab, plywood, 2D, fan shape, thin stalks, individual leaves, loose straw, multiple objects, ground, shadow, pedestal, cropped, text, watermark
```

**sheep** (meadow)

```text
A single cute sheep figure for a board game, styled as a hand-painted wooden toy miniature. Chunky simplified shapes: a plump rounded body of cream-white wool made of a few big soft cloud-like bumps (no fine fur, no hair strands), a small dark charcoal-grey head with two small ears, four short sturdy dark legs, clearly separated and all four visible. Standing calmly, head turned slightly towards the viewer. Smooth matte painted surfaces with gently rounded edges, warm storybook colours. Seen from a three-quarter front-side view from slightly above (about 20 degrees), the whole sheep in frame and centered, filling about 75 percent of the frame. Isolated on a plain pure white background, soft even studio light from the upper left, no ground, no grass, no cast shadow, no base plate, no text, no other objects.
```

**pine** (forest; tinted in the game for wilds, grove and jungle)

```text
A single small pine tree for a board game, a small hand-painted clay figurine: a fully rounded 3D sculpture, not a flat cut-out. Three stacked round cone-shaped tiers of deep green foliage, each tier round in cross-section with soft rounded edges and a few big soft bumps, the same shape seen from every side, a short sturdy brown trunk at the bottom. Chunky simplified forms, no individual needles, no thin branches. Smooth matte paint, warm storybook colours. Seen from a three-quarter view from above (about 30 degrees) so the round tiers are visible from above, the whole tree in frame and centered, filling about 75 percent of the frame. Isolated on a plain pure white background, soft even studio light from the upper left, no ground, no cast shadow, no base plate, no text, no other objects.
```

**sheaf** (field)

```text
A single wheat sheaf for a board game, a small hand-painted clay figurine: a fully rounded 3D sculpture, not a flat cut-out, with a circular footprint and the same shape seen from every side, radially symmetric like a vase. A wide round flared base of straw, pinched at the middle by a thick brown rope band tied in a knot, opening at the top into a round dome-shaped crown of plump wheat ears pointing outwards in every direction, like a pom-pom. Chunky simplified forms: the wheat ears as big rounded bumps, no thin stalks, no loose straw. Golden yellow with warm ochre shading, smooth matte paint. Seen from a three-quarter view from above (about 30 degrees) so the round top of the crown is visible, the whole sheaf in frame and centered, filling about 75 percent of the frame. Isolated on a plain pure white background, soft even studio light from the upper left, no ground, no cast shadow, no base plate, no text, no other objects.
```

**rock** (quarry; tinted gold for the gold mine, so keep it neutral grey)

```text
A small cluster of three chunky boulders for a board game, styled as a hand-painted wooden toy miniature: one larger rounded rock with two smaller ones leaning against it, simple soft faceted shapes with gently rounded edges (no cracks, no moss, no pebbles). Plain neutral light grey stone with very subtle warm variation, smooth matte painted surfaces. Seen from a three-quarter view from slightly above (about 20 degrees), the whole cluster in frame and centered, filling about 75 percent of the frame. Isolated on a plain pure white background, soft even studio light from the upper left, no ground, no cast shadow, no base plate, no text, no other objects.
```

**bricks** (clay pit)

```text
A small neat stack of bricks for a board game, styled as a hand-painted wooden toy miniature: three terracotta-red bricks lying side by side at the bottom and two bricks laid crosswise on top of them, chunky rectangular blocks with gently rounded edges (no mortar, no cracks, no holes, no texture details). Smooth matte painted surfaces, warm terracotta storybook colours. Seen from a three-quarter view from slightly above (about 20 degrees), the whole stack in frame and centered, filling about 75 percent of the frame. Isolated on a plain pure white background, soft even studio light from the upper left, no ground, no cast shadow, no base plate, no text, no other objects.
```
