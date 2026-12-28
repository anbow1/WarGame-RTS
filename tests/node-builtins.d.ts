declare module 'node:fs' {
  export function readdirSync(path: string): string[];
  export function statSync(path: string): { size: number };
  export function existsSync(path: string | URL): boolean;
  export function readFileSync(path: string | URL, encoding: 'utf8' | 'base64'): string;
}
declare module 'node:module' {
  export function createRequire(url: string): (id: string) => unknown;
}
declare module 'node:path' {
  export function join(...parts: string[]): string;
  export function resolve(...parts: string[]): string;
  export const win32: unknown;
}
