import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const distDir = new URL('../dist/', import.meta.url);
const hasDist = existsSync(distDir);

describe('PWA build output', () => {
  it.skipIf(!hasDist)('writes sw.js with index.html and models/, and valid manifest with existing icons', () => {
    const swUrl = new URL('sw.js', distDir);
    expect(existsSync(swUrl)).toBe(true);
    const sw = readFileSync(swUrl, 'utf8');
    const match = sw.match(/const FILES = (\{[\s\S]*?\});/);
    expect(match).not.toBeNull();

    const files = JSON.parse(match![1]!) as Record<string, string>;
    expect(files['index.html']).toBeTypeOf('string');
    const modelFiles = Object.keys(files).filter((k) => k.startsWith('models/'));
    expect(modelFiles.length).toBeGreaterThan(0);
    expect(Object.keys(files).filter((k) => /_ultra\.glb$/.test(k))).toEqual([]);

    const manifestUrl = new URL('manifest.webmanifest', distDir);
    expect(existsSync(manifestUrl)).toBe(true);
    const manifest = JSON.parse(readFileSync(manifestUrl, 'utf8')) as {
      name: string;
      short_name: string;
      icons: Array<{ src: string; sizes: string; type: string }>;
    };
    expect(manifest.name).toBeTruthy();
    expect(manifest.short_name).toBe('Kurtyna');
    expect(Array.isArray(manifest.icons)).toBe(true);
    expect(manifest.icons.length).toBeGreaterThan(0);

    for (const icon of manifest.icons) {
      expect(existsSync(new URL(icon.src, distDir))).toBe(true);
    }
    expect(existsSync(new URL('icons/apple-touch-icon.png', distDir))).toBe(true);
  });
});
