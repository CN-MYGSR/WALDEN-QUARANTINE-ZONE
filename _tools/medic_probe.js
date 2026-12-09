'use strict';
// node _tools/medic_probe.js [game URL]
// 验证 2026-12-08 的队友治疗 (js/74_medic.js):
//   ① F 交互提示: 靠近受伤友军出现「治疗 队友」
//   ② 玩家治疗: 医疗包读条 3s, 完成才消耗, 队友回血
//   ③ AI 医疗兵状态机: decide → medic(move) → medic(heal) → 治疗玩家 + 清气胸
//   ④ 同一时间只允许一名医疗兵接手; 交战近身时不抢治疗
//   ⑤ HUD 治疗读条
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { mkdtempSync, writeFileSync } = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { setTimeout: sleep } = require('node:timers/promises');

const game = new URL(process.argv[2] || 'http://127.0.0.1:8123/');
let chrome;
async function browserEndpoint() {
  const profile = mkdtempSync(path.join(os.tmpdir(), 'walden-medic-'));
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

    // 生成一个友军医疗兵, 放在玩家旁边
    const spawnAlly = await read(`(()=>{ if(window.__testMedic){ const i=soldiers.indexOf(__testMedic); if(i>=0) soldiers.splice(i,1); }
      const b=new Bot(player.team,2,'MEDIC-1');
      b.spawn(true);
      b.pos.set(player.pos.x+1.8,player.pos.y,player.pos.z);
      b.mesh.root.position.copy(b.pos);
      b.alive=true; b.hp=50; b.limbs={head:100,arms:45,torso:80,legs:60};
      b.state='idle'; b.medicUses=2; b.medicCd=0; b.target=null; b.stunT=8;
      window.__testMedic=b;
      return {name:b.name,team:b.team,cls:b.cls,alive:b.alive}; })()`);
    assert.equal(spawnAlly.team, await read('player.team'), '测试医疗兵应与玩家同队: ' + JSON.stringify(spawnAlly));
    await sleep(100);

    // ---------- ① F 提示 ----------
    const hint = await read(`(()=>{ updateInteractHint(); const el=document.getElementById('interact');
      return {label:INTERACT_INFO&&INTERACT_INFO.label, html:el.innerHTML, display:el.style.display}; })()`);
    assert.equal(hint.label, '治疗队友', '靠近受伤友军应出现治疗提示: ' + JSON.stringify(hint));
    assert.ok(/治疗/.test(hint.html), '提示应含「治疗」: ' + hint.html);

    // ---------- ② 玩家治疗队友 ----------
    const start = await read(`(()=>{ player.medItems=[{key:'medkit',uses:2}]; player.bandages=2;
      tryInteract();
      return {target:player.medicTarget&&player.medicTarget.name, kit:player.medicKit&&player.medicKit.kind,
              total:player.medicTotal}; })()`);
    assert.equal(start.target, 'MEDIC-1', 'F 应开始治疗队友: ' + JSON.stringify(start));
    assert.equal(start.kit, 'med', '有医疗包时应优先用医疗包');
    await read('MEDIC.update(1.5)');
    const mid = await read(`(()=>{ const el=document.getElementById('healHud');
      return {pct:+((player.medicProg||0)/(player.medicTotal||3)).toFixed(2), shown:getComputedStyle(el).display!=='none',
              text:el.textContent}; })()`);
    assert.equal(mid.shown, true, 'HUD 应显示治疗读条: ' + JSON.stringify(mid));
    assert.ok(mid.pct > 0.3 && mid.pct < 0.8, '读条进度应到一半左右: ' + mid.pct);
    await shot('outputs/qa_medic_heal.png');
    await read('MEDIC.update(2.0)');
    const done = await read(`(()=>{ const b=__testMedic;
      return {hp:+b.hp.toFixed(0), limbs:b.limbs.arms, uses:(player.medItems[0]&&player.medItems[0].uses)||0,
              target:!!player.medicTarget}; })()`);
    assert.equal(done.target, false, '治疗完成应清空目标');
    assert.ok(done.hp > 70, '队友应回血: ' + JSON.stringify(done));
    assert.equal(done.uses, 1, '应消耗 1 次医疗包: ' + JSON.stringify(done));

    // ---------- ③ AI 医疗兵状态机 ----------
    await read(`(()=>{ const p=player; if(!p.body) initRaidBody(p,{armor:p.armorDef||{level:0}});
      for(const k of BODY_ORDER){ const pt=p.body[k]; pt.hp=Math.min(pt.hp,pt.max*0.4); }
      tkSyncHp(p); p.bleedHeavy=1;
      TRAUMA.reset(p); TRAUMA.startPneumo(p,0.8);
      const b=__testMedic; b.hp=100; b.limbs={head:100,arms:100,torso:100,legs:100}; b.stunT=0;
      b.pos.set(p.pos.x+5.0,p.pos.y,p.pos.z); b.mesh.root.position.copy(b.pos);
      b.target=null; b.lastSeenT=-99; b.state='idle'; b.medicUses=2; b.medicCd=0; p._medicBot=null;
      window.__preHp=p.hp;
      return {needs:MEDIC.playerNeedsHeal(), preHp:p.hp}; })()`);
    const decided = await read(`(()=>{ const b=__testMedic; b.decide();
      return {state:b.state,target:b.medicTarget&&b.medicTarget.name,phase:b.medicPhase,
              claim:player._medicBot&&player._medicBot.name,uses:b.medicUses}; })()`);
    assert.equal(decided.state, 'medic', 'AI 应进入 medic 状态: ' + JSON.stringify(decided));
    assert.equal(decided.phase, 'move', '玩家在 5m 外时先移动');
    assert.equal(decided.claim, 'MEDIC-1', '接手医疗兵应登记在 player._medicBot');
    // 重复决策不能重置读条
    const progKeep = await read(`(()=>{ const b=__testMedic; b.medicProg=1.5; b.medicPhase='heal';
      b.decide(); return {prog:b.medicProg,state:b.state}; })()`);
    assert.equal(progKeep.prog, 1.5, '重复 decide 不应重置治疗读条: ' + JSON.stringify(progKeep));
    assert.equal(progKeep.state, 'medic');
    // 另一名医疗兵不能抢
    await read(`(()=>{ const b2=new Bot(player.team,2,'MEDIC-2'); b2.spawn(true);
      b2.pos.set(player.pos.x+4,player.pos.y,player.pos.z); b2.alive=true; b2.hp=100; b2.state='idle';
      b2.medicUses=1; b2.medicCd=0; window.__testMedic2=b2; return true; })()`);
    assert.equal(await read('__testMedic2.tryStartMedic(false,0)'), false, '同一时间只允许一名医疗兵接手');
    // 贴身读条 → 治疗玩家
    await read(`(()=>{ const b=__testMedic,p=player;
      b.pos.set(p.pos.x+1.5,p.pos.y,p.pos.z); b.mesh.root.position.copy(b.pos);
      return b.medicTick(3.3); })()`);
    const healed = await read(`(()=>{ const p=player,d=MEDIC.debug(),td=TRAUMA.debug();
      return {hp:+p.hp.toFixed(0),pre:+(window.__preHp||0).toFixed(0),pneumo:td.pneumo,claim:d.claim,state:__testMedic.state,
              uses:__testMedic.medicUses,healHud:(document.getElementById('healHud')||{}).textContent||''}; })()`);
    assert.ok(healed.hp > healed.pre + 20, 'AI 医疗兵应给玩家回血: ' + JSON.stringify(healed));
    assert.equal(healed.pneumo, false, 'AI 医疗兵应一并处理气胸');
    assert.equal(healed.claim, null, '治疗后应释放接手标记');
    assert.equal(healed.state, 'idle', '治疗完应回 idle');
    assert.equal(healed.uses, 1, '医疗兵次数应减 1');

    // 交战近身时不去治疗
    await read(`(()=>{ const b=__testMedic2,p=player;
      b.target={pos:{x:p.pos.x+3,y:p.pos.y,z:p.pos.z},alive:true}; b.lastSeenT=nowT;
      b.medicUses=2; b.medicCd=0; b.state='idle'; p._medicBot=null; p.hp=200;
      return true; })()`);
    assert.equal(await read('__testMedic2.tryStartMedic(true,8)'), false, '敌人贴近时先战斗, 不抢治疗');

    assert.deepEqual(errors, [], 'no runtime exceptions');
    console.log('PASS medic');
    console.log('  ① F 提示 | 「' + hint.label + '」');
    console.log('  ② 玩家治疗 | 医疗包读条 3s, 队友 50→' + done.hp + ' 血, 消耗 1 次');
    console.log('  ③ AI 状态机 | idle→medic(move)→medic(heal)→idle | 玩家 ' + healed.pre + '→' + healed.hp + ' 血, 气胸已处理');
    console.log('  ④ 抢占/交战 | 单医疗兵接手 | 交火近身不治疗');
  } finally {
    await rpc('Target.disposeBrowserContext', { browserContextId });
    socket.close();
    if (chrome) chrome.kill();
  }
}

run().catch(e => { console.error('FAIL medic:', e.message); process.exitCode = 1; });
