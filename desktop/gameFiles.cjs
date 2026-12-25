// Which file of the built game answers an address of the app's own protocol (main.cjs).
const path = require('node:path');

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.wasm': 'application/wasm',
  '.glb': 'model/gltf-binary',
  '.ktx2': 'image/ktx2',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.mp3': 'audio/mpeg',
};

/** Path inside `root` for `url`, or null when it is not a file of the game (a broken address, or one that climbs out of `root`). */
function gameFile(root, url, p = path) {
  let name;
  try {
    name = decodeURIComponent(new URL(url).pathname);
  } catch {
    return null;
  }
  if (name.includes('\0') || name.includes('\\')) return null;
  const file = p.resolve(root, `.${name.endsWith('/') ? `${name}index.html` : name}`);
  const inside = p.relative(root, file);
  return inside !== '' && !inside.startsWith('..') && !p.isAbsolute(inside) ? file : null;
}

function contentType(file) {
  return TYPES[path.extname(file).toLowerCase()] ?? 'application/octet-stream';
}

module.exports = { gameFile, contentType };
