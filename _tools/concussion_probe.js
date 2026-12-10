'use strict';
// node _tools/concussion_probe.js [URL] — 头部脑震荡倒地概率验收
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { mkdtempSync } = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { setTimeout: sleep } = require('node:timers/promises');
const game = new URL(process.argv[2] || 'http://127.0.0.1:8123/');
let chrome;
async function endpoint() {
  const profile = mkdtempSync(path.join(os.tmpdir(), 'walden-conc-'));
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
    await waitFor('document.readyState==="complete"&&typeof HEADCONCUSSION!=="undefined"&&!el("deploy").classList.contains("hidden")');
    await read("el('deployBtn').click()");
    await waitFor("player.deployed&&player.alive&&player.curW.key==='m4'");
    await sleep(300);
    const curve = await read(`(()=>{ const h=BODY_DEFS.head.hp;
      return {h:h, d10:+HEADCONCUSSION.chanceFor(10,h).toFixed(3),
              d20:+HEADCONCUSSION.chanceFor(20,h).toFixed(3),
              d30:+HEADCONCUSSION.chanceFor(30,h).toFixed(3),
              d35:+HEADCONCUSSION.chanceFor(35,h).toFixed(3),
              over36:HEADCONCUSSION.chanceFor(36,h), zero:HEADCONCUSSION.chanceFor(0,h)}; })()`);
    assert.equal(curve.zero, 0, '0 伤害不应触发: ' + JSON.stringify(curve));
    assert.equal(curve.over36, 0, '超过头部总血量应直接死, 不给倒地: ' + JSON.stringify(curve));
    assert.ok(curve.d10 > 0 && curve.d20 > curve.d10 && curve.d30 > curve.d20 && curve.d35 > curve.d30, '伤害越高概率应单调增加: ' + JSON.stringify(curve));
    // 未超过头部总血量 + 强制命中: 脑震荡倒地, 保留生命
    const hit = await read(`(()=>{ player.body.head.hp=35; player.body.head.max=35; player.blacked.head=false;
      const old=Math.random; Math.random=()=>0;
      damageBodyPart('head',20,null,true); Math.random=old;
      return {alive:player.alive,downed:!!player.downed,head:player.body.head.hp,
              downT:player.downT&&+player.downT.toFixed(1),debug:HEADCONCUSSION.debug(),
              hud:(document.getElementById('downHud')||{}).textContent||''}; })()`);
    assert.equal(hit.alive, true, '脑震荡应保留生命: ' + JSON.stringify(hit));
    assert.equal(hit.downed, true, '应进入倒地: ' + JSON.stringify(hit));
    assert.equal(hit.head, 15, '20 伤害后头应剩 15: ' + JSON.stringify(hit));
    assert.ok(hit.debug.triggers >= 1, '应记录触发: ' + JSON.stringify(hit.debug));
    assert.ok(/脑\s*震\s*荡/.test(hit.hud), '倒 HUD 应显示脑震荡: ' + hit.hud);
    // 救起后仍活着, 头部不应保持全黑
    const revived = await read(`(()=>{ const r=reviveUnit(player,null);
      return {r:r,alive:player.alive,downed:!!player.downed,head:player.body.head.hp,
              blacked:!!(player.blacked&&player.blacked.head),downT:player.downT}; })()`);
    assert.equal(revived.r, true); assert.equal(revived.downed, false); assert.equal(revived.alive, true);
    assert.ok(revived.head >= 1 && !revived.blacked, '救起后头部应可用: ' + JSON.stringify(revived));
    // 未超总血量 + 概率失败: 只吃伤害, 不倒地
    const miss = await read(`(()=>{ const old=Math.random; Math.random=()=>0.999;
      player.body.head.hp=35; player.body.head.max=35; player.blacked.head=false;
      damageBodyPart('head',10,null,true); Math.random=old;
      return {alive:player.alive,downed:!!player.downed,head:player.body.head.hp}; })()`);
    assert.equal(miss.alive, true, '未超总血且概率不中不应死: ' + JSON.stringify(miss));
    assert.equal(miss.downed, false); assert.equal(miss.head, 25);
    // 超过头部总血量: 即使强制命中骰子也必须直接死
    const dead = await read(`(()=>{ const old=Math.random; Math.random=()=>0;
      player.body.head.hp=35; player.body.head.max=35; player.blacked.head=false;
      damageBodyPart('head',36,null,true); Math.random=old;
      return {alive:player.alive,downed:!!player.downed,head:player.body.head.hp,debug:HEADCONCUSSION.debug()}; })()`);
    assert.equal(dead.alive, false, '超过总血量应直接死亡: ' + JSON.stringify(dead));
    assert.equal(dead.downed, false, '超过总血量不应倒地: ' + JSON.stringify(dead));
    assert.deepEqual(errors, [], 'no runtime exceptions');
    console.log('PASS concussion');
    console.log('  ① 概率 | 头部 '+curve.h+' 血: 10伤 '+Math.round(curve.d10*100)+'% · 20伤 '+Math.round(curve.d20*100)+'% · 30伤 '+Math.round(curve.d30*100)+'% · 35伤 '+Math.round(curve.d35*100)+'% · >35伤 直接死');
    console.log('  ② 触发 | 20 伤（未超头部总血）→ 脑震荡倒地 + 保留生命；救起后头部 '+(revived.head).toFixed(1));
    console.log('  ③ 直接死 | 36 伤 > 头部总血 '+curve.h+' → 不掷骰、立即死亡');
  } finally {
    await rpc('Target.disposeBrowserContext', { browserContextId }); ws.close(); if (chrome) chrome.kill();
  }
})().catch(e => { console.error('FAIL concussion:', e.message); process.exitCode = 1; });
