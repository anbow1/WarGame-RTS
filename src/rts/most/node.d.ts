// The few parts of the runtime the rules' program uses (server.ts); the game itself runs in a browser.
declare module 'node:fs' {
  export function writeSync(fd: number, data: Uint8Array, offset: number): number;
}
declare const process: {
  exit(code: number): never;
  stdin: { setEncoding(e: string): void; on(event: 'data', f: (chunk: string) => void): void; on(event: 'end' | 'error', f: () => void): void };
};
