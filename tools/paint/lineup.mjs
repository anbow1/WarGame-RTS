// node tools/paint/lineup.mjs <url> <outDir> <tag> : headless Chrome opens the lineup page, saves
// <outDir>/<tag>_<GROUP>.jpg for each faction and <outDir>/<tag>_table.json / .txt
import { spawn } from 'node:child_process';
import { writeFileSync, mkdtempSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const [url, out, tag] = process.argv.slice(2);
mkdirSync(out, { recursive: true });
const port = 9333 + Math.floor(Math.random() * 200);
const prof = mkdtempSync(join(tmpdir(), 'cdp-'));
const chrome = spawn('C:/Program Files/Google/Chrome/Application/chrome.exe', [
  '--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${prof}`,
  '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist',
  '--window-size=400,300', '--no-first-run', 'about:blank',
], { stdio: 'ignore' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let ws;
for (let i = 0; i < 50; i++) {
  try {
    const page = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find((t) => t.type === 'page');
    if (page) { ws = new WebSocket(page.webSocketDebuggerUrl); break; }
  } catch { /* not up yet */ }
  await sleep(200);
}
await new Promise((r) => ws.addEventListener('open', r));
let id = 0;
const pending = new Map();
ws.addEventListener('message', (ev) => {
  const m = JSON.parse(ev.data);
  if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
  if (m.method === 'Runtime.consoleAPICalled' && ['error', 'warning'].includes(m.params.type)) console.log(`[${m.params.type}]`, m.params.args.map((a) => a.value ?? a.description ?? '').join(' ').slice(0, 400));
  if (m.method === 'Runtime.exceptionThrown') console.log('[exception]', JSON.stringify(m.params.exceptionDetails).slice(0, 600));
});
const send = (method, params = {}) => new Promise((r) => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
const evaluate = async (expr) => (await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true })).result?.result?.value;
await send('Runtime.enable');
await send('Page.enable');
await send('Page.navigate', { url });
let data = null;
for (let i = 0; i < 180 && !data; i++) { await sleep(1000); data = await evaluate('window.LINEUP ? JSON.stringify(window.LINEUP) : null'); }
chrome.kill();
if (!data) { console.log('no data'); process.exit(1); }
const { rows, sheets } = JSON.parse(data);
for (const [g, url2] of Object.entries(sheets)) writeFileSync(join(out, `${tag}_${g}.jpg`), Buffer.from(url2.split(',')[1], 'base64'));
writeFileSync(join(out, `${tag}_table.json`), JSON.stringify(rows, null, 1));
const txt = rows.map((r) => `${r.group}  ${r.key.padEnd(9)} lum=${r.lum.toFixed(3)} k=${r.gain.toFixed(2)}  linRGB=${r.r.toFixed(3)},${r.g.toFixed(3)},${r.b.toFixed(3)}  sRGB=${r.srgb}`).join('\n');
writeFileSync(join(out, `${tag}_table.txt`), txt + '\n');
console.log(txt);
process.exit(0);
