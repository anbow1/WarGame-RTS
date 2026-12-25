import { createRequire } from 'node:module';
import { join, resolve, win32 } from 'node:path';
import { describe, expect, it } from 'vitest';
import { desktopApi } from '../src/rts/ui/desktop';

const { gameFile, contentType } = createRequire(import.meta.url)('../desktop/gameFiles.cjs') as {
  gameFile(root: string, url: string, path?: unknown): string | null;
  contentType(file: string): string;
};

const root = resolve('/gra/pliki');

describe('files of the Windows program', () => {
  it('finds the files of the game', () => {
    expect(gameFile(root, 'kurtyna://gra/index.html')).toBe(join(root, 'index.html'));
    expect(gameFile(root, 'kurtyna://gra/')).toBe(join(root, 'index.html'));
    expect(gameFile(root, 'kurtyna://gra/sounds/tank.mp3?v=2#x')).toBe(join(root, 'sounds', 'tank.mp3'));
    expect(gameFile(root, 'kurtyna://gra/models/a%20b.glb')).toBe(join(root, 'models', 'a b.glb'));
  });

  it('never leaves the folder of the game', () => {
    for (const url of ['kurtyna://gra/../tajne.txt', 'kurtyna://gra/%2e%2e/tajne.txt', 'kurtyna://gra/..%2f..%2ftajne.txt', 'kurtyna://gra/a%5c..%5c..%5ctajne.txt', 'kurtyna://gra/%00', 'kurtyna://gra/%E0%A4%A']) {
      const file = gameFile(root, url);
      expect(file === null || file.startsWith(join(root, '/')), url).toBe(true);
    }
  });

  it('works with the paths of Windows', () => {
    const win = 'C:\\Program Files\\Żelazna Kurtyna\\resources\\game';
    expect(gameFile(win, 'kurtyna://gra/index.html', win32)).toBe(`${win}\\index.html`);
    expect(gameFile(win, 'kurtyna://gra/models/units/k2.glb', win32)).toBe(`${win}\\models\\units\\k2.glb`);
    expect(gameFile(win, 'kurtyna://gra/%2e%2e%5csekret.txt', win32)).toBeNull();
    const odd = gameFile(win, 'kurtyna://gra/D:/sekret.txt', win32);
    expect(odd === null || odd.startsWith(`${win}\\`)).toBe(true);
  });

  it('names the types the browser is strict about', () => {
    expect(contentType('a/basis_transcoder.wasm')).toBe('application/wasm');
    expect(contentType('index.JS')).toBe('text/javascript; charset=utf-8');
    expect(contentType('x.bin')).toBe('application/octet-stream');
  });
});

describe('buttons of the Windows program', () => {
  it('are there only in the program', () => {
    expect(desktopApi({})).toBeNull();
    expect(desktopApi({ kurtynaDesktop: { quit: () => undefined } })).toBeNull();
    const api = { quit: () => undefined, toggleFullscreen: () => undefined };
    expect(desktopApi({ kurtynaDesktop: api })).toBe(api);
  });
});
