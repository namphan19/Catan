#!/usr/bin/env node
// Build the 3D board pieces from their Forma scripts.
//
//   node tools/forma/build.mjs              # every piece and terrain prop
//   node tools/forma/build.mjs city road    # some of them
//
// Input : tools/forma/pieces/<piece>.forma               (Forma-Pipe, see tools/forma/README.md)
//         tools/forma/props/<prop>.forma                 (terrain props: trees, sheep, rocks...)
// Output: packages/client/public/assets/models/<piece>.glb (served to the game; props in models/props/)
//         docs/forma/<piece>.png                         (Forma's 4-view preview, for review; props in docs/forma/props/)
//
// Forma (github.com/wrong-nebula/forma, GPL-3.0) is only a build tool here: it runs on the
// developer machine and is never bundled into the client; the game loads the generated .glb
// files with three.js. The npm build (forma-3d 0.4.2) is older than the repo and lacks the
// multi-part scene export, so the engine is loaded from a clone of the repo at FORMA_COMMIT,
// kept in the git-ignored data/raw/forma (override with FORMA_HOME):
//   git clone https://github.com/wrong-nebula/forma data/raw/forma
//   git -C data/raw/forma checkout 3f72623dcdd64c7421745b6522262be1f9f41172
import { existsSync } from 'node:fs';
import { readdir, readFile, writeFile, mkdir } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const FORMA_COMMIT = '3f72623dcdd64c7421745b6522262be1f9f41172';
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const FORMA_HOME = resolve(process.env.FORMA_HOME || join(ROOT, 'data/raw/forma'));
if (!existsSync(join(FORMA_HOME, 'lib/index.mjs'))) {
  console.error(`Forma not found in ${FORMA_HOME}. Clone it first:
  git clone https://github.com/wrong-nebula/forma data/raw/forma
  git -C data/raw/forma checkout ${FORMA_COMMIT}`);
  process.exit(2);
}
try {
  const head = execFileSync('git', ['-C', FORMA_HOME, 'rev-parse', 'HEAD'], { encoding: 'utf-8' }).trim();
  if (head !== FORMA_COMMIT) console.warn(`warn: Forma at ${head.slice(0, 10)}, models were made with ${FORMA_COMMIT.slice(0, 10)}`);
} catch {
  // not a git checkout: use it as is
}
const { loadForma } = await import(pathToFileURL(join(FORMA_HOME, 'lib/index.mjs')).href);
const MODELS = join(ROOT, 'packages/client/public/assets/models');
const DOCS = join(ROOT, 'docs/forma');
/** Source folder -> output folders. */
const KINDS = [
  { src: join(ROOT, 'tools/forma/pieces'), out: MODELS, preview: DOCS },
  { src: join(ROOT, 'tools/forma/props'), out: join(MODELS, 'props'), preview: join(DOCS, 'props') },
];

async function listJobs(filters) {
  const jobs = [];
  for (const k of KINDS) {
    if (!existsSync(k.src)) continue;
    for (const f of (await readdir(k.src)).filter((n) => n.endsWith('.forma')).sort()) {
      jobs.push({ piece: f.replace(/\.forma$/, ''), file: join(k.src, f), out: k.out, preview: k.preview });
    }
  }
  return jobs.filter((j) => !filters.length || filters.includes(j.piece));
}

const engine = await loadForma();
const jobs = await listJobs(process.argv.slice(2));
if (!jobs.length) {
  console.error('No .forma files matched.');
  process.exit(2);
}
let failed = 0;
for (const job of jobs) {
  const session = engine.createSession();
  try {
    const obs = session.eval(await readFile(job.file, 'utf-8'), { strict: true });
    if (!obs.ok) throw new Error(obs.text);
    const glb = session.exportSceneBytes();
    await mkdir(job.out, { recursive: true });
    await mkdir(job.preview, { recursive: true });
    await writeFile(join(job.out, `${job.piece}.glb`), glb);
    await writeFile(join(job.preview, `${job.piece}.png`), session.exportScenePngBytes(512));
    const parts = Object.entries(obs.parts).map(([n, p]) => `${n}(${p.tris}t)`).join(' ');
    console.log(`ok   ${job.piece.padEnd(12)} ${String(glb.length).padStart(6)} B  ${parts}`);
    for (const w of obs.warnings) console.log(`     warn: ${w}`);
  } catch (err) {
    failed++;
    console.error(`FAIL ${job.piece}\n${err instanceof Error ? err.message : err}`);
  } finally {
    session.free();
  }
}
process.exit(failed ? 1 : 0);
