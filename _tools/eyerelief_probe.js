'use strict';
// node _tools/eyerelief_probe.js [URL] — 出瞳距精度 + 移动时出瞳距 + ADS 边缘畸变
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { mkdtempSync, writeFileSync } = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { setTimeout: sleep } = require('node:timers/promises');

const game = new URL(process.argv[2] || 'http://127.0.0.1:8123/');
let chrome;
async function endpoint() {
  const profile = mkdtempSync(path.join(os.tmpdir(), 'walden-eye-'));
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
    const st = await read(`(()=>{ const s=SCOPE.state();
      return {eyeDist:+s.eyeDist.toFixed(4),relief:+(s.eyeRelief||0).toFixed(3),align:+s.eyeAlign.toFixed(3),
              move:+((s.eyeMove||0)).toFixed(4),lat:+((s.eyeLat||0)).toFixed(4),uEye:+s.mat.uniforms.uEye.value.toFixed(3),
              adsDist:SCOPE.adsDist()}; })()`);
    assert.ok(Math.abs(st.eyeDist - st.adsDist) < 0.012, '静止开镜出瞳距应≈0.30: ' + JSON.stringify(st));
    assert.ok(st.relief > 0.97 && st.align > 0.97, '静止开镜应对准: ' + JSON.stringify(st));
    // 侧向偏移: 轴向出瞳距不应被欧氏距离带偏
    const lat = await read(`(()=>{ const oldX=VM.sway.position.x, oldY=VM.sway.position.y;
      VM.sway.position.x=0.05; VM.sway.position.y=0.03;
      SCOPE.preRender(); const s=SCOPE.state();
      const out={eyeDist:+s.eyeDist.toFixed(4),lat:+s.eyeLat.toFixed(4),ang:+s.eyeAng.toFixed(4),align:+s.eyeAlign.toFixed(3)};
      VM.sway.position.x=oldX; VM.sway.position.y=oldY; return out; })()`);
    assert.ok(lat.lat > 0.02, '侧偏时横向偏移应可测: ' + JSON.stringify(lat));
    assert.ok(Math.abs(lat.eyeDist - st.eyeDist) < 0.006, '轴向出瞳距不应被侧偏虚增: ' + JSON.stringify(lat));
    // 移动: 速度 + 步伐相位应让出瞳距周期变化
    const move = await read(`(()=>{ player.vel.set(0,0,2.6);
      const arr=[];
      for(let i=0;i<20;i++){ VM.bobT=i*0.28; SCOPE.preRender(); const s=SCOPE.state();
        arr.push({relief:+(s.eyeRelief||0).toFixed(3),move:+((s.eyeMove||0)).toFixed(4),eye:+s.eyeAlign.toFixed(3)}); }
      player.vel.set(0,0,0); VM.adsBlend=1; SCOPE.preRender();
      const rel=arr.map(a=>a.relief), mv=arr.map(a=>a.move);
      return {minRelief:Math.min(...rel),maxRelief:Math.max(...rel),minEye:Math.min(...arr.map(a=>a.eye)),
              moveAmp:Math.max(...mv)-Math.min(...mv),first:arr[0],mid:arr[8]}; })()`);
    assert.ok(move.moveAmp > 0.004, '移动时应有出瞳距摆动: ' + JSON.stringify(move));
    assert.ok(move.minRelief < 0.97, '移动时出瞳距应对准度下降: ' + JSON.stringify(move));
    assert.ok(move.maxRelief > 0.99, '一个步伐周期内应能回到贴眼: ' + JSON.stringify(move));
    await shot('outputs/qa_scope_ads_edge.png');
    assert.deepEqual(errors, [], 'no runtime exceptions');
    console.log('PASS eyerelief');
    console.log('  ① 精度 | eyeDist=' + st.eyeDist + ' (design ' + st.adsDist + ') | relief=' + st.relief + ' | uEye=' + st.uEye);
    console.log('  ② 侧偏 | lat=' + lat.lat + ' | 轴向 eyeDist=' + lat.eyeDist + ' 不被虚增');
    console.log('  ③ 移动 | 出瞳距摆动 ' + move.moveAmp.toFixed(4) + 'm | relief ' + move.minRelief + '~' + move.maxRelief);
  } finally {
    await rpc('Target.disposeBrowserContext', { browserContextId }); ws.close(); if (chrome) chrome.kill();
  }
})().catch(e => { console.error('FAIL eyerelief:', e.message); process.exitCode = 1; });
