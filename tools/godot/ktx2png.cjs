// Rewrites a .glb whose pictures are KTX2 (KHR_texture_basisu) with PNG ones: Godot 4.8 reads the
// packed ones far too dark.   node tools/godot/ktx2png.cjs in.glb out.glb
const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');

const [, , input, output] = process.argv;
const RGBA32 = 13;

// the decoder is an old style script inside a folder of ES modules: node takes it only as .cjs
function decoder() {
  const dir = path.join(__dirname, '../../node_modules/three/examples/jsm/libs/basis');
  const copy = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'ktx-')), 'basis.cjs');
  fs.copyFileSync(path.join(dir, 'basis_transcoder.js'), copy);
  return require(copy)({ wasmBinary: fs.readFileSync(path.join(dir, 'basis_transcoder.wasm')) });
}

function png(w, h, rgba) {
  const alpha = rgba.some((v, i) => i % 4 === 3 && v < 255);
  const n = alpha ? 4 : 3;
  const raw = Buffer.alloc(h * (w * n + 1));
  // each row stored as differences from the row above, which packs far better
  for (let y = 0; y < h; y++) {
    const row = y * (w * n + 1);
    raw[row] = 2;
    for (let x = 0; x < w; x++) {
      for (let c = 0; c < n; c++) {
        const at = (y * w + x) * 4 + c;
        raw[row + 1 + x * n + c] = rgba[at] - (y > 0 ? rgba[at - w * 4] : 0);
      }
    }
  }
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length, 0);
    body.copy(out, 4);
    out.writeUInt32BE(zlib.crc32(body), body.length + 4);
    return out;
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(w, 0);
  head.writeUInt32BE(h, 4);
  head.set([8, alpha ? 6 : 2, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', zlib.deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}

(async () => {
  const basis = await decoder();
  basis.initializeBasis();
  const src = fs.readFileSync(input);
  const jsonLength = src.readUInt32LE(12);
  const doc = JSON.parse(src.toString('utf8', 20, 20 + jsonLength));
  const bin = src.subarray(28 + jsonLength);
  const pictures = new Map();
  for (const [i, im] of doc.images.entries()) {
    if (im.mimeType !== 'image/ktx2') continue;
    const v = doc.bufferViews[im.bufferView];
    const file = new basis.KTX2File(new Uint8Array(bin.subarray(v.byteOffset ?? 0, (v.byteOffset ?? 0) + v.byteLength)));
    if (!file.isValid() || !file.startTranscoding()) throw new Error(`${input}: picture ${i} cannot be read`);
    const { origWidth: w, origHeight: h, width, height } = file.getImageLevelInfo(0, 0, 0);
    const px = new Uint8Array(file.getImageTranscodedSizeInBytes(0, 0, 0, RGBA32));
    if (!file.transcodeImage(px, 0, 0, 0, RGBA32, 0, -1, -1)) throw new Error(`${input}: picture ${i} cannot be unpacked`);
    const [pw, ph] = px.length === w * h * 4 ? [w, h] : [width, height];
    pictures.set(im.bufferView, png(pw, ph, px));
    im.mimeType = 'image/png';
    file.close();
    file.delete();
  }
  for (const t of doc.textures) {
    const packed = t.extensions?.KHR_texture_basisu;
    if (!packed) continue;
    t.source = packed.source;
    delete t.extensions.KHR_texture_basisu;
    if (Object.keys(t.extensions).length === 0) delete t.extensions;
  }
  for (const key of ['extensionsUsed', 'extensionsRequired']) {
    if (!doc[key]) continue;
    doc[key] = doc[key].filter((e) => e !== 'KHR_texture_basisu');
    if (doc[key].length === 0) delete doc[key];
  }
  const parts = [];
  let at = 0;
  doc.bufferViews.forEach((v, i) => {
    const data = pictures.get(i) ?? bin.subarray(v.byteOffset ?? 0, (v.byteOffset ?? 0) + v.byteLength);
    v.byteOffset = at;
    v.byteLength = data.length;
    const pad = Buffer.alloc((4 - (data.length % 4)) % 4);
    parts.push(data, pad);
    at += data.length + pad.length;
  });
  doc.buffers[0].byteLength = at;
  let json = Buffer.from(JSON.stringify(doc));
  json = Buffer.concat([json, Buffer.alloc((4 - (json.length % 4)) % 4, 32)]);
  const u32 = (...v) => Buffer.from(Uint32Array.from(v).buffer);
  fs.writeFileSync(output, Buffer.concat([Buffer.from('glTF'), u32(2, 28 + json.length + at, json.length), Buffer.from('JSON'), json, u32(at), Buffer.from('BIN\0'), ...parts]));
  console.log(`${path.basename(output)}: ${pictures.size} pictures`);
})();
