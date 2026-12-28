declare module 'node:fs' {
  export function readdirSync(path: string): string[];
  export function statSync(path: string): { size: number };
  export function existsSync(path: string | URL): boolean;
  export function readFileSync(path: string | URL, encoding: 'utf8' | 'base64'): string;
  export function mkdtempSync(prefix: string): string;
  export function rmSync(path: string, options?: { recursive?: boolean; force?: boolean }): void;
}
declare module 'node:module' {
  export function createRequire(url: string): (id: string) => unknown;
}
declare module 'node:path' {
  export function join(...parts: string[]): string;
  export function resolve(...parts: string[]): string;
  export const win32: unknown;
}
declare module 'node:os' {
  export function tmpdir(): string;
}
declare module 'node:child_process' {
  interface Child {
    stdin: { write(s: string): void; end(): void };
    stdout: { on(event: 'data', f: (d: Uint8Array) => void): void };
    on(event: 'exit', f: (code: number | null) => void): void;
  }
  export function spawn(cmd: string, args: string[]): Child;
}
