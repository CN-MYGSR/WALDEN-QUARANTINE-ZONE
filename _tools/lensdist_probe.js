'use strict';
// node _tools/lensdist_probe.js [URL] — 镜片畸变方向 + 出瞳遮罩方向冒烟测试
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { mkdtempSync, writeFileSync } = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { setTimeout: sleep } = require('node:timers/promises');
const game = new URL(process.argv[2] || 'http://127.0.0.1:8123/');
let chrome;
async function endpoint() {
  const profile = mkdtempSync(path.join(os.tmpdir(), 'walden-lens-'));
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
  const errors = [];
  ws.addEventListener('message', ({ data }) => { const { method, params, sessionId: ev } = JSON.parse(data);
    if (ev === sid && method === 'Runtime.exceptionThrown')
      errors.push(params.exceptionDetails.exception?.description || params.exceptionDetails.text); });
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
    await read(`(()=>{ const key='kar98zf', md=moddedDef(key)||WPN_DEFS[key];
      player.slots[0]={key:key,def:md,mag:0,reserve:0,ammo:'',magLoaded:false};
      player.curSlot=0; player.curW=player.slots[0]; VM.state='idle';
      player.ads=false; VM.adsBlend=0; vmEquip(key,player.team); return true; })()`);
    await read('player.ads=true;');
    await sleep(2200);
    await read(`(()=>{ for(let i=0;i<10;i++) updateViewModel(0.12,player);
      player.vel.set(0,0,0); VM.adsBlend=1; updateViewModel(0.12,player); SCOPE.preRender(); return true; })()`);
    // 居中基准: uEyeOff 应接近 0
    const base = await read(`(()=>{ const s=SCOPE.state();
      return {offX:+s.mat.uniforms.uEyeOff.value.x.toFixed(3),offY:+s.mat.uniforms.uEyeOff.value.y.toFixed(3),
              eye:+s.eyeAlign.toFixed(3),lat:+s.eyeLat.toFixed(3)}; })()`);
    assert.ok(Math.abs(base.offX) < 0.12 && Math.abs(base.offY) < 0.12, '居中对准时 uEyeOff 应≈0: ' + JSON.stringify(base));
    assert.ok(base.eye > 0.95, '基准应贴眼: ' + JSON.stringify(base));
    await shot('outputs/qa_lens_center.png');
    // 强制侧偏 → uEyeOff 方向应跟随, 且左右方向相反
    const sw = await read(`(()=>{ const out=[];
      const cases=[{x:0.05,y:0.03,tag:'rightup'},{x:-0.05,y:-0.03,tag:'leftdown'}];
      for(const c of cases){
        VM.sway.position.x=c.x; VM.sway.position.y=c.y;
        SCOPE.preRender();
        const s=SCOPE.state();
        out.push({tag:c.tag, offX:+s.mat.uniforms.uEyeOff.value.x.toFixed(3),
                  offY:+s.mat.uniforms.uEyeOff.value.y.toFixed(3),
                  eye:+s.eyeAlign.toFixed(3),lat:+s.eyeLat.toFixed(3)});
      }
      VM.sway.position.x=0; VM.sway.position.y=0;
      return out; })()`);
    const [ru, ld] = sw;
    assert.ok(ru.offX > 0.05, '右偏时 uEyeOff.x 应为正: ' + JSON.stringify(ru));
    assert.ok(ld.offX < -0.05, '左偏时 uEyeOff.x 应为负: ' + JSON.stringify(ld));
    assert.ok(ru.offX * ld.offX < 0, '左右偏移方向应相反: ' + JSON.stringify(sw));
    assert.ok(ru.eye < 0.99 && ld.eye < 0.99, '侧偏时贴眼度应下降: ' + JSON.stringify(sw));
    // 分别截图: 遮罩位置应肉眼可见地跟着偏移方向走
    await read(`VM.sway.position.x=0.05; VM.sway.position.y=0.03; SCOPE.preRender();`);
    await sleep(60);
    await shot('outputs/qa_lens_off_right.png');
    await read(`VM.sway.position.x=-0.05; VM.sway.position.y=-0.03; SCOPE.preRender();`);
    await sleep(60);
    await shot('outputs/qa_lens_off_left.png');
    await read(`VM.sway.position.x=0; VM.sway.position.y=0; SCOPE.preRender();`);
    assert.deepEqual(errors, [], 'no runtime exceptions');
    console.log('PASS lensdist');
    console.log('  ① 居中 | offX='+base.offX+' offY='+base.offY+' | uEye='+base.eye);
    console.log('  ② 方向 | 右偏 offX='+ru.offX+' / 左偏 offX='+ld.offX+' | 遮罩跟随目镜-相机偏移');
    console.log('  ③ 截图 | qa_lens_center / qa_lens_off_right / qa_lens_off_left.png');
  } finally {
    await rpc('Target.disposeBrowserContext', { browserContextId }); ws.close(); if (chrome) chrome.kill();
  }
})().catch(e => { console.error('FAIL lensdist:', e.message); process.exitCode = 1; });
