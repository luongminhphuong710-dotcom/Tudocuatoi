// Build step that runs on Vercel: bundles the in-browser background remover
// and copies its model files next to the pages, so nothing loads from third-party CDNs.
import fs from 'node:fs';
import path from 'node:path';
import { build } from 'esbuild';

const out = 'public';
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(path.join(out, 'bgdata'), { recursive: true });
for (const f of ['index.html', 'admin.html']) fs.copyFileSync(path.join('src', f), path.join(out, f));

// 1) patch the library: single-thread wasm from our own folder, no proxy worker
const libSrc = fs.readFileSync('node_modules/@imgly/background-removal/dist/index.mjs', 'utf8');
const a = libSrc.indexOf('  const capabilities = {');
const b = libSrc.indexOf('  if (config.debug) {\n    console.debug("ort.env.wasm:"');
if (a < 0 || b < 0) throw new Error('background-removal: patch anchors not found');
const lib = libSrc.slice(0, a) + `  ort.env.wasm.numThreads = 1;
  ort.env.wasm.simd = true;
  ort.env.wasm.proxy = false;
  ort.env.wasm.wasmPaths = { "ort-wasm-simd.wasm": new URL("ort-wasm-simd.wasm", config.publicPath).href };
` + libSrc.slice(b);
fs.writeFileSync('bgr-lib.mjs', lib);
fs.writeFileSync('bgr-entry.mjs', "import { removeBackground } from './bgr-lib.mjs';\nwindow.BGR = removeBackground;\n");
await build({ entryPoints: ['bgr-entry.mjs'], bundle: true, format: 'esm', minify: true, outfile: path.join(out, 'bgr.js'),
  alias: { ndarray: './nd-shim.mjs' }, logLevel: 'warning' });

// 2) model data: medium (best) + small (fallback) + the single-thread SIMD wasm
const dataDir = 'node_modules/@imgly/background-removal-data/dist/';
const res = JSON.parse(fs.readFileSync(dataDir + 'resources.json', 'utf8'));
const keep = {};
for (const k of ['/models/medium', '/models/small']) {
  keep[k] = res[k];
  for (const c of res[k].chunks) fs.copyFileSync(dataDir + c.hash, path.join(out, 'bgdata', c.hash));
}
fs.writeFileSync(path.join(out, 'bgdata', 'resources.json'), JSON.stringify(keep));
const w = res['/onnxruntime-web/ort-wasm-simd.wasm'];
fs.writeFileSync(path.join(out, 'bgdata', 'ort-wasm-simd.wasm'), Buffer.concat(w.chunks.map(c => fs.readFileSync(dataDir + c.hash))));
console.log('build ok');
