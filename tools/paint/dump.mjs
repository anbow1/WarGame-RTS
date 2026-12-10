// node tools/paint/dump.mjs <glb file name> <outDir>  : saves decoded textures as PNG
import { spawn } from 'node:child_process';
import { writeFileSync, mkdtempSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const [file, out] = process.argv.slice(2);
mkdirSync(out, { recursive: true });
const port = 9533 + Math.floor(Math.random() * 200);
const prof = mkdtempSync(join(tmpdir(), 'cdp-'));
const chrome = spawn('C:/Program Files/Google/Chrome/Application/chrome.exe', ['--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${prof}`, '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--no-first-run', 'about:blank'], { stdio: 'ignore' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let ws;
for (let i = 0; i < 50; i++) { try { const p = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find((t) => t.type === 'page'); if (p) { ws = new WebSocket(p.webSocketDebuggerUrl); break; } } catch {} await sleep(200); }
await new Promise((r) => ws.addEventListener('open', r));
let id = 0; const pending = new Map();
ws.addEventListener('message', (ev) => { const m = JSON.parse(ev.data); if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); } if (m.method === 'Runtime.exceptionThrown') console.log('[exception]', JSON.stringify(m.params.exceptionDetails).slice(0, 500)); });
const send = (method, params = {}) => new Promise((r) => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
const evaluate = async (expr) => (await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true })).result?.result?.value;
await send('Runtime.enable'); await send('Page.enable');
await send('Page.navigate', { url: `http://localhost:5199/tools/paint/dump.html?file=${file}` });
let data = null;
for (let i = 0; i < 120 && !data; i++) { await sleep(1000); data = await evaluate('window.DUMP ? JSON.stringify(window.DUMP) : null'); }
chrome.kill();
if (!data) { console.log('no data'); process.exit(1); }
JSON.parse(data).forEach((d, i) => { const n = `${file.replace('.glb', '')}_${i}_${d.slot}.png`; writeFileSync(join(out, n), Buffer.from(d.png.split(',')[1], 'base64')); console.log(n, d.mat, d.w, d.h, d.cls); });
process.exit(0);
