// The few parts of the runtime the rules' program uses (server.ts); the game itself runs in a browser.
declare module 'node:fs' {
  export function writeSync(fd: number, data: Uint8Array, offset: number): number;
  export function writeFileSync(path: string, data: string): void;
  export function readFileSync(path: string, encoding: 'utf8'): string;
  export function renameSync(from: string, to: string): void;
  export function rmSync(path: string, options: { force: boolean }): void;
  export function mkdirSync(path: string, options: { recursive: boolean }): void;
}
declare const process: {
  argv: string[];
  exit(code: number): never;
  stdin: { setEncoding(e: string): void; on(event: 'data', f: (chunk: string) => void): void; on(event: 'end' | 'error', f: () => void): void };
};
