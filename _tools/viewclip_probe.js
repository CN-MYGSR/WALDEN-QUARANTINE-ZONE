'use strict';
// node _tools/viewclip_probe.js [URL]  — 蹲/趴第一人称穿模检查
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { mkdtempSync, writeFileSync } = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { setTimeout: sleep } = require('node:timers/promises');

const game = new URL(process.argv[2] || 'http://127.0.0.1:8123/');
let chrome;
async function endpoint() {
  const profile = mkdtempSync(path.join(os.tmpdir(), 'walden-view-'));
  chrome = spawn('C:/Program Files/Google/Chrome/Application/chrome.exe', [
    '--headless=new', '--remote-debugging-port=0', '--user-data-dir=' + profile,
    '--window-size=1280,720', '--mute-audio', '--enable-unsafe-swiftshader', 'about:blank'
  ], { stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true });
  return new Promise((resolve, reject) => {
    let log = '';
    chrome.stderr.on('data', c => { log += c; const m = log.match(/DevTools listening on (ws:\/\/[^\s]+)/); if (m) resolve(m[1]); });
    chrome.once('error', reject); chrome.once('exit', c => reject(Error('Chrome exited ' + c)));
  });
}
(async () => {
  const ws = new WebSocket(await endpoint());
  await new Promise((ok, fail) => { ws.onopen = ok; ws.onerror = fail; });
  let seq = 0, sid; const pending = new Map();
  ws.onmessage = ({ data }) => { const { id, result, error } = JSON.parse(data); if (!pending.has(id)) return;
    const p = pending.get(id); pending.delete(id); clearTimeout(p.t); error ? p.f(Error(error.message)) : p.o(result); };
  const rpc = (method, params = {}, session) => new Promise((o, f) => { const id = ++seq;
    const t = setTimeout(() => { pending.delete(id); f(Error('timeout ' + method)); }, 45000);
    pending.set(id, { o, f, t }); ws.send(JSON.stringify({ id, method, params, sessionId: session })); });
  const page = (m, p) => rpc(m, p, sid);
  const read = async expression => {
    const r = await page('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true, userGesture: true });
    if (r.exceptionDetails) throw Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
    return r.result.value;
  };
  const waitFor = async expression => { const stop = Date.now() + 40000;
    while (Date.now() < stop) { if (await read(expression).catch(() => false)) return; await sleep(120); }
    throw Error('timeout ' + expression); };
  const shot = async file => { const { data } = await page('Page.captureScreenshot', { format: 'png' });
    writeFileSync(path.join(process.cwd(), file), Buffer.from(data, 'base64')); };
  const { browserContextId } = await rpc('Target.createBrowserContext');
  try {
    const { targetId } = await rpc('Target.createTarget', { browserContextId, url: 'about:blank' });
    ({ sessionId: sid } = await rpc('Target.attachToTarget', { targetId, flatten: true }));
    await page('Page.enable'); await page('Runtime.enable');
    await page('Emulation.setDeviceMetricsOverride', { width: 1280, height: 720, deviceScaleFactor: 1, mobile: false });
    await page('Network.enable'); await page('Network.setBlockedURLs', { urls: ['*://gamesvibe.app/*', '*://vibe.lumigrav.space/*'] });
    await page('Page.addScriptToEvaluateOnNewDocument', { source: `
      localStorage.setItem('sf_campaign','6'); localStorage.setItem('sf_range','1'); localStorage.setItem('sf_autodeploy','1');
      localStorage.setItem('sf_rangeWpn','m4'); localStorage.setItem('sf_touch','0');
      window.VibeHubWorkshop={beforeStart:Promise.resolve(),markGameReady(){}};` });
    await page('Page.navigate', { url: game.href });
    await waitFor('document.readyState==="complete"&&typeof el("deployBtn").onclick==="function"&&!el("deploy").classList.contains("hidden")');
    await read("el('deployBtn').click()");
    await waitFor("player.deployed&&player.alive&&player.curW.key==='m4'");
    await sleep(600);
    await read("player.ads=false; VM.state='idle'; player.yaw=Math.PI; player.pitch=-0.35; player.viewYaw=player.yaw; player.viewPitch=player.pitch;");
    for (const mode of ['stand', 'crouch', 'prone']) {
      await read(`player.crouch=${mode === 'crouch'}; player.prone=${mode === 'prone'};`);
      await sleep(900);
      await shot('outputs/qa_view_' + mode + '.png');
      const info = await read(`(()=>{ const m=player.mesh; const b=new THREE.Box3().setFromObject(m.torsoG);
        const c=camera.position, e=0.01;
        const inside=c.x>b.min.x-e&&c.x<b.max.x+e&&c.y>b.min.y-e&&c.y<b.max.y+e&&c.z>b.min.z-e&&c.z<b.max.z+e;
        return {eyeH:+player.eyeH.toFixed(2), camY:+camera.position.y.toFixed(2), camZ:+camera.position.z.toFixed(2),
                torsoMinZ:+b.min.z.toFixed(2), torsoMaxZ:+b.max.z.toFixed(2), torsoMinY:+b.min.y.toFixed(2), torsoMaxY:+b.max.y.toFixed(2),
                rootZ:+m.root.position.z.toFixed(2), pelvisY:+m.pelvis.position.y.toFixed(2),
                torsoVisible:!!m.torsoG.visible, camInside:inside}; })()`);
      console.log(mode, JSON.stringify(info));
      if (mode === 'prone') assert.equal(info.torsoVisible, false, '趴下时躯干应隐藏以避免糊镜头');
      else {
        assert.equal(info.torsoVisible, true, mode + ' 躯干应可见');
        assert.equal(info.camInside, false, mode + ' 摄像机不应位于躯干包围盒内');
      }
    }
    console.log('WROTE outputs/qa_view_stand|crouch|prone.png');
    console.log('PASS viewclip');
  } finally {
    await rpc('Target.disposeBrowserContext', { browserContextId }); ws.close(); if (chrome) chrome.kill();
  }
})().catch(e => { console.error('FAIL viewclip:', e.message); process.exitCode = 1; });
