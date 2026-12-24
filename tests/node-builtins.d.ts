declare module 'node:fs' {
  export function readdirSync(path: string): string[];
  export function statSync(path: string): { size: number };
  export function existsSync(path: string | URL): boolean;
  export function readFileSync(path: string | URL, encoding: 'utf8'): string;
}
