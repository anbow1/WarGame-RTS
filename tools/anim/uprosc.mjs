// Fewer triangles, keeping the picture's seams and the shape of the normals: node uprosc.mjs in.bin out.bin
// in: u32 vertices, u32 indices, u32 wanted indices, f32 pos[3n], f32 attr[5n] (normal, uv), u32 index[m]; out: u32 index[]
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
const { MeshoptSimplifier: S } = createRequire(new URL('../../package.json', import.meta.url))('meshoptimizer');
await S.ready; S.useExperimentalFeatures = true;
const b = readFileSync(process.argv[2]); const h = new Uint32Array(b.buffer.slice(b.byteOffset, b.byteOffset + 12)); const [n, m, want] = h;
const f = (o, c) => new Float32Array(b.buffer.slice(b.byteOffset + o, b.byteOffset + o + c * 4));
const pos = f(12, n * 3), at = f(12 + n * 12, n * 5); const ix = new Uint32Array(b.buffer.slice(b.byteOffset + 12 + n * 32, b.byteOffset + 12 + n * 32 + m * 4));
let out = S.simplifyWithAttributes(ix, pos, 3, at, 5, [0.25, 0.25, 0.25, 0.6, 0.6], null, want, 1.0, [])[0];
if (out.length > want * 1.35) out = S.simplifySloppy ? S.simplifySloppy(ix, pos, 3, null, want, 1.0)[0] ?? out : out;
writeFileSync(process.argv[3], Buffer.from(out.buffer, out.byteOffset, out.byteLength));
