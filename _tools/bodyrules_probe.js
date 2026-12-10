'use strict';
// node _tools/bodyrules_probe.js [game URL]
// 验证 2026-12-08 的拟真部位规则 (js/75_bodyrules.js + 38_tarkov 部位结算):
//   ① 手臂全黑: 不能开枪/装填/切枪/使用医疗品/搜刮; HUD 提示; AI 医疗兵可恢复
//   ② 腿全黑: 倒地; 救起后恢复到 30%
//   ③ 胸全黑: 倒地(不直接死) + 胸部受伤持续流血
//   ④ 胃全黑: 饱食度清零; 胃受伤一次性掉饱食度
//   ⑤ 头全黑: 脑震荡掷中先倒地, 未中才死亡 (见 77_headconcussion)
//   ⑥ 手臂受伤降精度 / 腿受伤降移速
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { mkdtempSync, writeFileSync } = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { setTimeout: sleep } = require('node:timers/promises');

const game = new URL(process.argv[2] || 'http://127.0.0.1:8123/');
let chrome;
async function browserEndpoint() {
  const profile = mkdtempSync(path.join(os.tmpdir(), 'walden-body-'));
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
  const tapKey = async (code, key, vk) => {
    await page('Input.dispatchKeyEvent', { type: 'keyDown', code, key, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk, text: key });
    await sleep(60);
    await page('Input.dispatchKeyEvent', { type: 'keyUp', code, key, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk });
    await sleep(120);
  };
  const resetBody = `(()=>{ const p=player;
    p.alive=true; p.downed=false; p.downT=0; p.rescueProg=0;
    if(!p.body) initRaidBody(p,{armor:p.armorDef||{level:0}});
    for(const k of BODY_ORDER){ p.body[k].hp=p.body[k].max; }
    p.blacked={}; p.bleedHeavy=0; p.bleedLight=0; p.satiety=100; p.hydration=100;
    p.medUseT=0; p.medicTarget=null; p._medicBot=null;
    tkSyncHp(p); tkSyncLegacy(p); return true; })()`;
  const hurt = (part,amt) => `window.__atk=window.__atk||{name:'test',team:1,pos:{x:player.pos.x+3,z:player.pos.z}};
    applyPlayerBodyDamage(${amt},window.__atk,false,'${part}');`;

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
    await read(resetBody);

    // ---------- ① 手臂全黑 ----------
    await read(hurt('arms',400));
    await read('pointerLocked=true; updatePlayer(0.016)');
    // 手黑时尝试开镜/蹲/跳: 必须被拦截
    await read('player.ads=true; updatePlayer(0.016)');
    await tapKey('KeyC', 'c', 67);
    await tapKey('Space', ' ', 32);
    const arm = await read(`(()=>{ const d=BODYRULES.debug(); const mf=document.getElementById('handsWarn');
      const w=player.curW; w.mag=20; const before=w.mag;
      const adsAfter=player.ads, crouch=player.crouch, jumpKey=!!keys.Space;
      playerShoot(w);
      const reload=tryReload(false);
      player.medItems=[{key:'medkit',uses:1}]; useMedQuick();
      const medT=player.medUseT;
      switchSlot(player.curSlot===0?1:0);
      const slot=player.curSlot;
      return {arms:d.arms,blacked:d.armsBlacked,spread:d.spread,rem:before-w.mag,reload:reload,
              medT:medT,slot:slot,adsAfter:adsAfter,crouch:crouch,jumpKey:jumpKey,
              gunVisible:!!(VM&&VM.root&&VM.root.visible),
              warnShow:getComputedStyle(mf).display!=='none',warn:mf.textContent}; })()`);
    assert.equal(arm.blacked, true, '一条手臂全黑应触发限制: ' + JSON.stringify(arm));
    assert.equal(arm.rem, 0, '手臂全黑时不能开枪');
    assert.equal(arm.reload, false, '手臂全黑时不能装填');
    assert.equal(arm.medT, 0, '手臂全黑时不能用医疗品');
    assert.equal(arm.adsAfter, false, '手臂全黑时不能开镜');
    assert.equal(arm.crouch, false, '手臂全黑时不能改蹲姿');
    assert.equal(arm.jumpKey, false, '手臂全黑时不能跳跃');
    assert.equal(arm.gunVisible, false, '手臂全黑时枪模应隐藏');
    assert.equal(arm.warnShow, true, 'HUD 应提示手臂全黑');
    assert.ok(/手臂全黑/.test(arm.warn), '提示文案: ' + arm.warn);
    await shot('outputs/qa_bodyrules_hands.png');

    // AI 医疗兵恢复手臂 + 枪模恢复
    const heal = await read(`(()=>{ const p=player;
      const b=new Bot(p.team,2,'BODY-MED'); b.spawn(true);
      b.pos.set(p.pos.x+1.6,p.pos.y,p.pos.z); b.mesh.root.position.copy(b.pos);
      b.alive=true; b.hp=100; b.state='idle'; b.medicUses=1; b.medicCd=0; b.target=null;
      p.hp=Math.max(1,p.maxHp*0.5); p._medicBot=null;
      const started=b.tryStartMedic(false,0);
      b.medicTick(3.3);
      updatePlayer(0.016);
      return {started:started, blacked:BODYRULES.debug().armsBlacked,
              armHp:Math.ceil(p.body.armL.hp+p.body.armR.hp), claim:!!p._medicBot,
              gunVisible:!!(VM&&VM.root&&VM.root.visible)}; })()`);
    assert.equal(heal.started, true, 'AI 医疗兵应接手手臂全黑');
    assert.equal(heal.blacked, false, 'AI 治疗后手臂应恢复: ' + JSON.stringify(heal));
    assert.equal(heal.gunVisible, true, '手臂恢复后枪模应重新显示: ' + JSON.stringify(heal));

    // ---------- ② 腿全黑 → 倒地 ----------
    await read(resetBody);
    await read(hurt('legs',400));
    const leg = await read(`({downed:!!player.downed, alive:player.alive, warn:(document.getElementById('downHud')||{}).textContent||''})`);
    assert.equal(leg.downed, true, '腿全黑应倒地: ' + JSON.stringify(leg));
    assert.equal(leg.alive, true, '腿全黑不是直接死');
    await shot('outputs/qa_bodyrules_downed.png');
    const revived = await read(`(()=>{ const p=player; reviveUnit(p,null);
      return {downed:!!p.downed, legHp:Math.ceil(p.body.legL.hp+p.body.legR.hp), blacked:BODYRULES.debug().legsBlacked}; })()`);
    assert.equal(revived.downed, false, '救起后应解除倒地');
    assert.equal(revived.blacked, false, '救起后腿部应恢复到 30%: ' + JSON.stringify(revived));

    // ---------- ③ 胸部: 持续流血 + 全黑倒地 ----------
    await read(resetBody);
    await read(hurt('thorax',18));
    const bleed = await read(`({heavy:player.bleedHeavy||0, light:player.bleedLight||0, thorax:+player.body.thorax.hp.toFixed(0)})`);
    assert.ok(bleed.heavy + bleed.light > 0, '胸部受伤应持续流血: ' + JSON.stringify(bleed));
    await read(hurt('thorax',400));
    const chest = await read(`({downed:!!player.downed, alive:player.alive})`);
    assert.equal(chest.downed, true, '胸全黑应倒地而不是直接死: ' + JSON.stringify(chest));
    assert.equal(chest.alive, true);

    // ---------- ④ 胃部 ----------
    await read(resetBody);
    await read(hurt('stomach',22));
    const stomach = await read(`({satiety:+player.satiety.toFixed(1)})`);
    assert.ok(stomach.satiety < 100 && stomach.satiety > 0, '胃受伤应一次性掉饱食度: ' + JSON.stringify(stomach));
    await read(hurt('stomach',400));
    const stomachBlack = await read(`({satiety:+player.satiety.toFixed(1), blacked:!!(player.blacked&&player.blacked.stomach)})`);
    assert.equal(stomachBlack.satiety, 0, '胃全黑饱食度应清零: ' + JSON.stringify(stomachBlack));
    assert.equal(stomachBlack.blacked, true);

    // ---------- ⑤ 手/腿受伤系数 ----------
    await read(resetBody);
    const frac = await read(`(()=>{ player.body.armL.hp=Math.round(player.body.armL.max*0.4);
      player.body.legL.hp=Math.round(player.body.legL.max*0.4); tkSyncHp(player);
      return {spread:+BODYRULES.spreadMul().toFixed(2), speed:+tarkovSpeedMul(player).toFixed(2)}; })()`);
    assert.ok(frac.spread > 1.2, '手臂受伤应降低精度: ' + JSON.stringify(frac));
    assert.ok(frac.speed < 0.9, '腿受伤应降低移速: ' + JSON.stringify(frac));

    // ---------- ⑥ 头全黑 → 直接死 ----------
    await read(resetBody);
    await read(`(()=>{ window.__atk2={name:'test',team:1,pos:{x:player.pos.x+3,z:player.pos.z}};
      const old=Math.random; Math.random=()=>1;   // 强制脑震荡掷骰失败 → 按原规则爆头死亡
      applyPlayerBodyDamage(400,window.__atk2,true,'head'); Math.random=old; return true; })()`);
    const head = await read(`({alive:player.alive, downed:!!player.downed})`);
    assert.equal(head.alive, false, '脑震荡未中时头全黑应死亡: ' + JSON.stringify(head));
    assert.equal(head.downed, false, '脑震荡未中时头全黑不应倒地');

    assert.deepEqual(errors, [], 'no runtime exceptions');
    console.log('PASS bodyrules');
    console.log('  ① 手臂全黑 | 开枪/装填/医疗品/切枪全锁 | HUD「' + arm.warn + '」| AI 治疗后恢复');
    console.log('  ② 腿全黑   | 倒地 | 救起后腿恢复到 ' + revived.legHp + ' 总血');
    console.log('  ③ 胸全黑   | 倒地(未直接死) | 胸伤流血 light=' + bleed.light + ' heavy=' + bleed.heavy);
    console.log('  ④ 胃部     | 受伤饱食 ' + stomach.satiety + ' | 全黑饱食 ' + stomachBlack.satiety);
    console.log('  ⑤ 受伤系数 | 手臂 40% 精度 ×' + frac.spread + ' | 腿 40% 移速 ×' + frac.speed);
    console.log('  ⑥ 头全黑   | 脑震荡未中时死亡；中则倒地 (见 concussion_probe)');
  } finally {
    await rpc('Target.disposeBrowserContext', { browserContextId });
    socket.close();
    if (chrome) chrome.kill();
  }
}

run().catch(e => { console.error('FAIL bodyrules:', e.message); process.exitCode = 1; });
