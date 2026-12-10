'use strict';
// node _tools/trauma_probe.js [game URL]
// 验证 2026-12-08 的创伤机制 (js/73_trauma.js):
//   ① 受击指示器已删除 (无 #dirHits/#dmgOv, addDirHit 不再生成节点)
//   ② 气胸: 触发、体力消耗/屏息压制、医疗包治疗
//   ③ 踉跄: 减速/镜头横滚/自动恢复
//   ④ 肌肉痉挛: 散布与镜头抖动、止痛药压制
//   ⑤ 真实 player.damage 路径能触发 (applyPlayerBodyDamage 包装)
//   ⑥ HUD 状态胶囊显示
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { mkdtempSync, writeFileSync } = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { setTimeout: sleep } = require('node:timers/promises');

const game = new URL(process.argv[2] || 'http://127.0.0.1:8123/');
let chrome;
async function browserEndpoint() {
  const profile = mkdtempSync(path.join(os.tmpdir(), 'walden-trauma-'));
  chrome = spawn('C:/Program Files/Google/Chrome/Application/chrome.exe', [
    '--headless=new', '--remote-debugging-port=0', '--user-data-dir=' + profile,
    '--window-size=1280,720', '--mute-audio', '--enable-unsafe-swiftshader', 'about:blank'
  ], { stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true });
  return new Promise((resolve, reject) => {
    let log = '';
    chrome.stderr.on('data', chunk => {
      log += chunk;
      const address = log.match(/DevTools listening on (ws:\/\/[^\s]+)/);
      if (address) resolve(address[1]);
    });
    chrome.once('error', reject);
    chrome.once('exit', code => reject(Error('Chrome exited ' + code)));
  });
}

async function run() {
  const socket = new WebSocket(await browserEndpoint());
  await new Promise((ok, fail) => { socket.onopen = ok; socket.onerror = fail; });
  let seq = 0, sessionId;
  const pending = new Map();
  socket.onmessage = ({ data }) => {
    const { id, result, error } = JSON.parse(data);
    if (!pending.has(id)) return;
    const { ok, fail, timer } = pending.get(id);
    pending.delete(id);
    clearTimeout(timer);
    error ? fail(Error(error.message)) : ok(result);
  };
  function rpc(method, params = {}, session) {
    return new Promise((ok, fail) => {
      const id = ++seq;
      const timer = setTimeout(() => { pending.delete(id); fail(Error('Timed out: ' + method)); }, 45000);
      pending.set(id, { ok, fail, timer });
      socket.send(JSON.stringify({ id, method, params, sessionId: session }));
    });
  }
  const page = (method, params) => rpc(method, params, sessionId);
  const read = async expression => {
    const r = await page('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true, userGesture: true });
    if (r.exceptionDetails) throw Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
    return r.result.value;
  };
  const errors = [];
  socket.addEventListener('message', ({ data }) => {
    const { method, params, sessionId: ev } = JSON.parse(data);
    if (ev === sessionId && method === 'Runtime.exceptionThrown')
      errors.push(params.exceptionDetails.exception?.description || params.exceptionDetails.text);
  });
  async function waitFor(expression) {
    const stop = Date.now() + 40000;
    while (Date.now() < stop) {
      if (await read(expression).catch(() => false)) return;
      await sleep(120);
    }
    throw Error('Timed out waiting for ' + expression + '\n' + errors.join('\n'));
  }
  const shot = async file => {
    const { data } = await page('Page.captureScreenshot', { format: 'png' });
    writeFileSync(path.join(process.cwd(), file), Buffer.from(data, 'base64'));
  };

  const { browserContextId } = await rpc('Target.createBrowserContext');
  try {
    const { targetId } = await rpc('Target.createTarget', { browserContextId, url: 'about:blank' });
    ({ sessionId } = await rpc('Target.attachToTarget', { targetId, flatten: true }));
    await page('Page.enable');
    await page('Runtime.enable');
    await page('Emulation.setFocusEmulationEnabled', { enabled: true });
    await page('Emulation.setDeviceMetricsOverride', { width: 1280, height: 720, deviceScaleFactor: 1, mobile: false });
    await page('Network.enable');
    await page('Network.setBlockedURLs', { urls: ['*://gamesvibe.app/*', '*://vibe.lumigrav.space/*'] });
    await page('Page.addScriptToEvaluateOnNewDocument', { source: `
      localStorage.setItem('sf_campaign','6'); localStorage.setItem('sf_range','1'); localStorage.setItem('sf_autodeploy','1');
      localStorage.setItem('sf_rangeWpn','m4'); localStorage.setItem('sf_touch','0');
      window.VibeHubWorkshop={beforeStart:Promise.resolve(),markGameReady(){}};
    ` });
    await page('Page.navigate', { url: game.href });
    await waitFor('document.readyState==="complete"&&typeof el("deployBtn").onclick==="function"&&!el("deploy").classList.contains("hidden")');
    await read("el('deployBtn').click()");
    await waitFor("player.deployed&&player.alive&&player.curW.key==='m4'");
    await sleep(500);

    // ---------- ① 受击指示器已删除 ----------
    const ind = await read(`(()=>{ const before=document.querySelectorAll('.dirHit').length;
      addDirHit(1.2);
      return {dirHits:!!document.getElementById('dirHits'),dmg:!!document.getElementById('dmgOv'),
              before:before,after:document.querySelectorAll('.dirHit').length}; })()`);
    assert.equal(ind.dirHits, false, '#dirHits 应已删除');
    assert.equal(ind.dmg, false, '#dmgOv 应已删除');
    assert.equal(ind.after, ind.before, 'addDirHit 不应再生成指示器');

    // ---------- ② 气胸 ----------
    await read("TRAUMA.reset(player); TRAUMA.startPneumo(player,0.7); updateHUD(0.016);");
    const pn = await read('TRAUMA.debug()');
    assert.equal(pn.pneumo, true, '气胸应触发: ' + JSON.stringify(pn));
    assert.ok(/气胸/.test(pn.chips), 'HUD 应显示气胸: ' + pn.chips);
    assert.ok(pn.stamDrain > 1.4, '气胸应加快体力消耗: ' + pn.stamDrain);
    await read("player.stamina=1; player.holdBreath=true; for(let i=0;i<16;i++) TRAUMA.update(0.2);");
    const breath = await read(`({hold:!!player.holdBreath, drain:TRAUMA.staminaDrainMul()})`);
    assert.equal(breath.hold, false, '气胸应把屏息强制打断');
    assert.ok(breath.drain > 1.4, '屏息/冲刺体力消耗系数应提高: ' + JSON.stringify(breath));
    // 医疗包治疗 (气胸时 H 快速用药应优先选医疗包)
    const medPick = await read(`(()=>{ player.medItems=[{key:'painkiller',uses:1},{key:'medkit',uses:1}];
      const i=bestMedIndex(); player._medIdx=i; finishMedUse(); updateHUD(0.016);
      return {picked:i, pneumo:TRAUMA.debug().pneumo}; })()`);
    assert.equal(medPick.picked, 1, '气胸时快速用药应优先选医疗包: ' + JSON.stringify(medPick));
    const cured = await read('TRAUMA.debug()');
    assert.equal(cured.pneumo, false, '医疗包应处理气胸');
    assert.ok(!/气胸/.test(cured.chips), 'HUD 气胸应消失: ' + cured.chips);

    // ---------- ③ 踉跄 ----------
    await read("TRAUMA.reset(player); TRAUMA.startStagger(player,0.9); updateHUD(0.016);");
    const st = await read(`(()=>{ const d=TRAUMA.debug();
      const _n=nowT; let mr=0,mp=0;
      for(let i=0;i<28;i++){ nowT=i*0.021; const o=TRAUMA.cameraOffsets(); mr=Math.max(mr,Math.abs(o.z)); mp=Math.max(mp,Math.abs(o.x)); }
      nowT=_n;
      return {d:d,roll:+mr.toFixed(4),pitch:+mp.toFixed(4)}; })()`);
    assert.equal(st.d.stagger, true, '踉跄应触发');
    assert.ok(st.d.speed < 0.7, '踉跄应减速: ' + st.d.speed);
    assert.ok(Math.abs(st.roll) > 0.002, '踉跄应有镜头横滚: ' + JSON.stringify(st));
    await read('TRAUMA.update(2.0)');
    assert.equal((await read('TRAUMA.debug()')).stagger, false, '踉跄应自动恢复');

    // ---------- ④ 肌肉痉挛 ----------
    await read("TRAUMA.startSpasm(player,0.8); updateHUD(0.016);");
    const sp = await read(`(()=>{ const d=TRAUMA.debug();
      const _n=nowT; let mx=0;
      for(let i=0;i<48;i++){ nowT=i*0.013; const o=TRAUMA.cameraOffsets(); mx=Math.max(mx,Math.abs(o.x),Math.abs(o.y)); }
      nowT=_n;
      return {d:d,shake:+mx.toFixed(4)}; })()`);
    assert.equal(sp.d.spasm, true, '痉挛应触发');
    assert.ok(sp.d.spread > 1.4, '痉挛应显著加散布: ' + sp.d.spread);
    assert.ok(sp.shake > 0.002, '痉挛应有镜头抖动: ' + JSON.stringify(sp));
    // 止痛药压制
    await read("player.medItems=[{key:'painkiller',uses:1}]; player._medIdx=0; finishMedUse(); TRAUMA.update(0.016);");
    assert.equal((await read('TRAUMA.debug()')).spasm, false, '止痛药应压制痉挛');

    // ---------- ⑤ 真实受击路径 ----------
    const real = await read(`(()=>{ TRAUMA.reset(player);
      if(!player.body) initRaidBody(player,{armor:player.armorDef||{level:0}});
      const _r=Math.random; Math.random=()=>0;
      try{
        player.damage(55,{name:'test',team:1,pos:{x:player.pos.x+3,z:player.pos.z}},false,'thorax');
        player.damage(20,{name:'test',team:1,pos:{x:player.pos.x+3,z:player.pos.z}},false,'arms');
      }
      finally{ Math.random=_r; }
      const d=TRAUMA.debug();
      return {pn:d.pneumo,st:d.stagger,sp:d.spasm,hp:player.hp}; })()`);
    assert.equal(real.pn, true, '胸部受击应能触发气胸: ' + JSON.stringify(real));
    assert.equal(real.st, true, '受击应能触发踉跄');
    assert.equal(real.sp, true, '受击应能触发痉挛');

    // ---------- ⑥ HUD 截图 ----------
    await read(`(()=>{ TRAUMA.reset(player); TRAUMA.startPneumo(player,0.8);
      TRAUMA.startStagger(player,0.9); TRAUMA.startSpasm(player,0.9); updateHUD(0.016); return true; })()`);
    await sleep(250);
    const hud = await read(`(()=>{ const el=document.getElementById('traumaHud');
      return {text:el.textContent, shown:getComputedStyle(el).display!=='none'}; })()`);
    assert.equal(hud.shown, true, '创伤 HUD 应显示');
    assert.ok(/气胸/.test(hud.text) && /踉跄/.test(hud.text) && /痉挛/.test(hud.text), '三个状态都要显示: ' + hud.text);
    await shot('outputs/qa_trauma_hud.png');

    assert.deepEqual(errors, [], 'no runtime exceptions');
    console.log('PASS trauma');
    console.log('  ① 指示器 | #dirHits/#dmgOv 已删除, addDirHit 不再生成箭头');
    console.log('  ② 气胸   | 体力消耗 ×' + pn.stamDrain + ' | 屏息被打断 | 医疗包治愈');
    console.log('  ③ 踉跄   | 减速 ×' + st.d.speed + ' | 镜头横滚 ' + st.roll + ' | 自动恢复');
    console.log('  ④ 痉挛   | 散布 ×' + sp.d.spread + ' | 抖动 ' + sp.shake + ' | 止痛药压制');
    console.log('  ⑤ 实战   | 真实 player.damage 触发气胸/踉跄/痉挛');
  } finally {
    await rpc('Target.disposeBrowserContext', { browserContextId });
    socket.close();
    if (chrome) chrome.kill();
  }
}

run().catch(e => { console.error('FAIL trauma:', e.message); process.exitCode = 1; });
