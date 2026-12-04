#!/usr/bin/env node
// Turn a Tripo image-to-3D model into a terrain prop of the 3D board.
//
//   node tools/art/tripo-prop.mjs              # every prop in PROPS
//   node tools/art/tripo-prop.mjs pine rock    # some of them
//
// Input : data/raw/tripo/models/<prop>.glb      (Tripo's textured model as downloaded: ~2M
//                                               triangles, 2048 px base colour, normal and
//                                               roughness maps, 60-140 MB; git-ignored)
// Output: packages/client/public/assets/models/props/tripo/<prop>.glb   (what the game loads)
//
// What it does: welds and simplifies the mesh to a few thousand triangles (the texture carries
// the detail: at the board's size a 10k model looks the same as the 2M one), keeps only the base
// colour texture at 512 px (the board draws props with a Lambert material: no normal or
// roughness map), stands the model on the ground (base at y = 0, centred), brings it to its size
// on the board (hex radii, as the Forma props) and quantises it.
//
// The glTF tools are a build-only dependency, installed outside git like Forma
// (override the folder with GLTF_TOOLS):
//   npm install --prefix data/raw/gltf-tools --save-exact @gltf-transform/core@4.2.1 \
//     @gltf-transform/extensions@4.2.1 @gltf-transform/functions@4.2.1 meshoptimizer@0.22.0 sharp@0.34.3
import { existsSync } from 'node:fs';
import { mkdir, stat } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const TOOLS = resolve(process.env.GLTF_TOOLS || join(ROOT, 'data/raw/gltf-tools'));
if (!existsSync(join(TOOLS, 'node_modules/@gltf-transform/core'))) {
  console.error(`glTF tools not found in ${TOOLS}. Install them first:
  npm install --prefix data/raw/gltf-tools --save-exact @gltf-transform/core@4.2.1 \\
    @gltf-transform/extensions@4.2.1 @gltf-transform/functions@4.2.1 meshoptimizer@0.22.0 sharp@0.34.3`);
  process.exit(1);
}
const need = createRequire(join(TOOLS, 'package.json'));
const { NodeIO, getBounds } = need('@gltf-transform/core');
const { ALL_EXTENSIONS } = need('@gltf-transform/extensions');
const { weld, simplify, dedup, prune, quantize, textureCompress, transformMesh } = need('@gltf-transform/functions');
const { MeshoptSimplifier } = need('meshoptimizer');
const sharp = need('sharp');

/**
 * The props: triangles to keep, and their size on the board in hex radii (as the Forma props
 * they replace: tools/forma/props/*.forma), by height or by length (the longer of x and z).
 */
const PROPS = {
  sheep: { tris: 8000, length: 0.13 },
  pine: { tris: 6000, height: 0.24 },
  sheaf: { tris: 6000, height: 0.15 },
  rock: { tris: 5000, length: 0.17 },
  bricks: { tris: 5000, length: 0.13 },
};
const TEXTURE = 512;

const IN = join(ROOT, 'data/raw/tripo/models');
const OUT = join(ROOT, 'packages/client/public/assets/models/props/tripo');

async function build(name) {
  const spec = PROPS[name];
  const src = join(IN, `${name}.glb`);
  if (!spec) throw new Error(`unknown prop ${name} (known: ${Object.keys(PROPS).join(', ')})`);
  if (!existsSync(src)) throw new Error(`missing ${src}: save Tripo's model there`);
  const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
  const doc = await io.read(src);
  const root = doc.getRoot();
  // Tripo marks its files with an extension nothing reads.
  for (const e of root.listExtensionsUsed()) e.dispose();

  const prims = root.listMeshes().flatMap((m) => m.listPrimitives());
  const before = prims.reduce((n, p) => n + p.getIndices().getCount() / 3, 0);
  await doc.transform(weld());
  await MeshoptSimplifier.ready;
  await doc.transform(simplify({ simplifier: MeshoptSimplifier, ratio: spec.tris / before, error: 0.02 }));

  // Base colour only.
  for (const m of root.listMaterials()) {
    m.setNormalTexture(null);
    m.setMetallicRoughnessTexture(null);
    m.setOcclusionTexture(null);
    m.setEmissiveTexture(null);
  }
  await doc.transform(dedup(), prune());
  await doc.transform(
    textureCompress({ encoder: sharp, targetFormat: 'jpeg', resize: [TEXTURE, TEXTURE], quality: 85 }),
  );

  // Stand it on the ground, centred, at its size on the board (baked into the vertices).
  const scene = root.listScenes()[0];
  const b = getBounds(scene);
  const size = b.max.map((v, i) => v - b.min[i]);
  const k = spec.height ? spec.height / size[1] : spec.length / Math.max(size[0], size[2]);
  const cx = (b.min[0] + b.max[0]) / 2;
  const cz = (b.min[2] + b.max[2]) / 2;
  // Column-major: scale k, then translate so the base centre sits at the origin.
  const matrix = [k, 0, 0, 0, 0, k, 0, 0, 0, 0, k, 0, -cx * k, -b.min[1] * k, -cz * k, 1];
  for (const node of root.listNodes()) {
    const mesh = node.getMesh();
    if (!mesh) continue;
    // Bake the node's own transform first, then ours.
    transformMesh(mesh, node.getWorldMatrix());
    transformMesh(mesh, matrix);
    node.setTranslation([0, 0, 0]).setRotation([0, 0, 0, 1]).setScale([1, 1, 1]);
    if (node.getParentNode()) scene.addChild(node);
  }
  await doc.transform(prune(), quantize());

  await mkdir(OUT, { recursive: true });
  const out = join(OUT, `${name}.glb`);
  await io.write(out, doc);
  const after = root
    .listMeshes()
    .flatMap((m) => m.listPrimitives())
    .reduce((n, p) => n + p.getIndices().getCount() / 3, 0);
  const s = getBounds(root.listScenes()[0]);
  const dims = s.max.map((v, i) => (v - s.min[i]).toFixed(3)).join(' x ');
  const kb = Math.round((await stat(out)).size / 1024);
  console.log(`${name}: ${before} -> ${after} triangles, ${dims} hex radii, ${kb} KB`);
}

const names = process.argv.slice(2);
for (const name of names.length ? names : Object.keys(PROPS)) await build(name);
