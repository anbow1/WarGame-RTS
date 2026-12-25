// The check of a finished program (main.cjs, --smoke=<folder>): the title screen opens, a battle
// starts and its clock runs, nothing fails to load. Leaves tytul.png, bitwa.png and wynik.json.
const { app } = require('electron');
const fs = require('node:fs');
const path = require('node:path');

const START_LIMIT_S = 420;
/** the battle clock to reach; every frame is slow without a graphics card */
const BATTLE_S = 0.4;

const say = (text) => console.log(`[smoke] ${text}`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function run(win, dir, url, quality) {
  fs.mkdirSync(dir, { recursive: true });
  const problems = [];
  const result = { ok: false, quality, versions: { electron: process.versions.electron, chrome: process.versions.chrome }, problems };
  const web = win.webContents;
  const js = (code) => web.executeJavaScript(code);
  web.on('console-message', (event) => {
    if (event.level === 'error') problems.push(event.message);
  });
  web.on('did-fail-load', (_e, code, text, failed) => problems.push(`${failed}: ${text} (${code})`));
  const picture = async (name) => fs.writeFileSync(path.join(dir, name), (await web.capturePage()).toPNG());
  try {
    await win.loadURL(url);
    say('title screen loaded');
    await sleep(1500);
    await picture('tytul.png');
    result.buttons = await js(`[...document.querySelectorAll('#menu [data-desktop]')].filter((b) => b.offsetParent).length`);
    if (result.buttons !== 2) throw new Error('the buttons of the program are missing');
    // The save must survive a restart: the storage of the app's own address works.
    await js(`localStorage.setItem('kurtyna-smoke', '1')`);
    await js(`document.getElementById('set-quality').value = '${quality}'; document.getElementById('btn-start').click()`);
    say('battle asked for');
    const t0 = Date.now();
    for (;;) {
      const time = await js(`window.__rts?.sim.time ?? -1`);
      if (time > BATTLE_S) {
        result.battleTime = time;
        break;
      }
      if (Date.now() - t0 > START_LIMIT_S * 1000) throw new Error(`no battle after ${START_LIMIT_S} s (clock ${time})`);
      await sleep(500);
    }
    say(`battle clock ${result.battleTime}`);
    result.preset = await js(`document.getElementById('set-quality').value`);
    if (result.preset !== quality) throw new Error('the preset was not taken');
    result.startSeconds = Math.round((Date.now() - t0) / 1000);
    result.units = await js(`window.__rts.sim.unitList.length`);
    result.gpu = await js(`(() => { const gl = window.__rts.view.renderer.getContext(); const e = gl.getExtension('WEBGL_debug_renderer_info'); return e ? gl.getParameter(e.UNMASKED_RENDERER_WEBGL) : ''; })()`);
    result.sounds = await js(`fetch('./sounds/tank.mp3').then((r) => r.ok && r.headers.get('content-type'))`);
    if (result.sounds !== 'audio/mpeg') throw new Error('sounds are not served');
    await picture('bitwa.png');
    if (problems.length) throw new Error('errors in the console');
    result.ok = true;
  } catch (e) {
    result.error = String(e);
  }
  fs.writeFileSync(path.join(dir, 'wynik.json'), JSON.stringify(result, null, 2));
  app.exit(result.ok ? 0 : 1);
}

module.exports = { run };
