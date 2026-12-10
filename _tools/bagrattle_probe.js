'use strict';
// node _tools/bagrattle_probe.js [URL] — 背包物品碰撞声验收
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { mkdtempSync } = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { setTimeout: sleep } = require('node:timers/promises');
const game = new URL(process.argv[2] || 'http://127.0.0.1:8123/');
let chrome;
async function endpoint() {
  const profile = mkdtempSync(path.join(os.tmpdir(), 'walden-bagr-'));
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
    await waitFor('document.readyState==="complete"&&typeof BAGRATTLE!=="undefined"&&!el("deploy").classList.contains("hidden")');
    // 资源可访问
    const asset = await read(`fetch('assets/sfx/bag_rattle_1.mp3',{cache:'no-store'}).then(r=>({ok:r.ok,status:r.status,type:r.headers.get('content-type')||''}))`);
    assert.equal(asset.ok, true, '音频资源应可访问: ' + JSON.stringify(asset));
    await read("el('deployBtn').click()");
    await waitFor("player.deployed&&player.alive&&player.curW.key==='m4'");
    await sleep(300);
    const decoded = await read(`AudioSys.loadSample('assets/sfx/bag_rattle_1.mp3').then(b=>b?{dur:b.duration,ch:b.numberOfChannels,sr:b.sampleRate}:null)`);
    assert.ok(decoded && decoded.dur > 0.5, '采样应成功解码: ' + JSON.stringify(decoded));
    // 捕获播放调用
    const captured = await read(`(()=>{ window.__bagSamples=[]; const orig=AudioSys.sample;
      AudioSys.sample=function(url,vol,opt){ window.__bagSamples.push({url:url,vol:vol,opt:opt||{}}); return; };
      return true; })()`);
    assert.equal(captured, true);
    const empty = await read(`(()=>{ RUN.loot={}; RUN.loose={}; RUN.mags=[];
      return {c:BAGRATTLE.contents(),played:BAGRATTLE.debugStep(false,true),samples:window.__bagSamples.length}; })()`);
    assert.equal(empty.c.n, 0); assert.equal(empty.played, false); assert.equal(empty.samples, 0, '空背包不应出声');
    const loaded = await read(`(()=>{ RUN.loot={medkit:3,ammo_556x45_std:2,water:2};
      const c=BAGRATTLE.contents(); BAGRATTLE.debugStep(false,true);
      const s=window.__bagSamples.slice(-1)[0]||{};
      return {n:c.n,w:c.w,url:s.url,vol:s.vol,rate:s.opt&&s.opt.rate,ch:BAGRATTLE.chance(player),stats:BAGRATTLE.stats()}; })()`);
    assert.ok(loaded.n >= 5 && loaded.w > 1, '背包内容应被统计: ' + JSON.stringify(loaded));
    assert.ok(/assets\/sfx\/bag_rattle_[12]\.mp3$/.test(loaded.url || ''), '应播放背包碰撞采样: ' + JSON.stringify(loaded));
    assert.ok(loaded.vol > 0.04 && loaded.vol < 0.3, '音量应在合理范围: ' + loaded.vol);
    assert.ok(loaded.rate >= 0.9 && loaded.rate <= 1.1, '播放速率应有随机变化: ' + loaded.rate);
    // 真实脚步钩子: 强制命中, 等待冷却后走一步
    const hooked = await read(`(()=>{ const before=window.__bagSamples.length;
      const old=Math.random; Math.random=()=>0;
      player.onGround=true;
      return new Promise(ok=>{ setTimeout(()=>{ AudioSys.footstep(false,0); Math.random=old;
        setTimeout(()=>ok({added:window.__bagSamples.length-before,stats:BAGRATTLE.stats()}),80); },1000); }); })()`);
    assert.equal(hooked.added, 1, '玩家脚步应触发一次碰撞声: ' + JSON.stringify(hooked));
    assert.deepEqual(errors, [], 'no runtime exceptions');
    console.log('PASS bagrattle');
    console.log('  ① 内容 | 医疗×3 + 弹药盒×2 + 水×2 → 载重 '+loaded.w.toFixed(2)+'kg, 概率 '+(loaded.ch*100).toFixed(0)+'% 每步');
    console.log('  ② 播放 | '+loaded.url+' | vol '+loaded.vol.toFixed(3)+' | rate '+loaded.rate.toFixed(2));
    console.log('  ③ 空包 | 不发声；非空 | 脚步钩子命中');
  } finally {
    await rpc('Target.disposeBrowserContext', { browserContextId }); ws.close(); if (chrome) chrome.kill();
  }
})().catch(e => { console.error('FAIL bagrattle:', e.message); process.exitCode = 1; });
