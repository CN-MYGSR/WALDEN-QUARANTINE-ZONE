'use strict';
// node _tools/npc_parity_probe.js [URL] — NPC 医疗/枪械同步验收
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { mkdtempSync } = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { setTimeout: sleep } = require('node:timers/promises');
const game = new URL(process.argv[2] || 'http://127.0.0.1:8123/');
let chrome;
async function endpoint() {
  const profile = mkdtempSync(path.join(os.tmpdir(), 'walden-npc-'));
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
    await waitFor('document.readyState==="complete"&&typeof NPCGEAR!=="undefined"&&!el("deploy").classList.contains("hidden")');
    await read("el('deployBtn').click()");
    await waitFor("player.deployed&&player.alive&&player.curW.key==='m4'");
    await sleep(300);
    // ① 真实口径 + 有限备弹 + 换弹消耗
    const gear = await read(`(()=>{ const b=new Bot(0,0,'GEARTEST'); b.setClass('m4');
      const s=b.slots[0], out={cal:s.cal,ammo:s.ammo,reserve:s.reserve,loaded:s.mag};
      s.reserve=5; s.mag=0; b.mag=0;
      out.take1=NPCGEAR.reload(b,0); out.mag1=b.mag; out.res1=s.reserve;
      out.take2=NPCGEAR.reload(b,0); out.mag2=b.mag; out.res2=s.reserve;
      return out; })()`);
    assert.equal(gear.cal, '556x45', 'NPC 应使用真实口径: ' + JSON.stringify(gear));
    assert.ok(/^ammo_556x45_/.test(gear.ammo), 'NPC 弹种应口径化: ' + JSON.stringify(gear));
    assert.equal(gear.take1, 5); assert.equal(gear.mag1, 5); assert.equal(gear.res1, 0);
    assert.equal(gear.take2, 0); assert.equal(gear.mag2, 0, '没有备弹不能再凭空补满');
    // ② 枪械故障: 高热量 + 强制随机 → 卡壳, 之后自动排障
    const jam = await read(`(()=>{ const b=new Bot(0,0,'JAMTEST'); b.setClass('m4'); b.jamT=0; b.malfHeat=1;
      const old=Math.random; Math.random=()=>0;
      const fired=b.shootAt({pos:{x:0,y:0,z:0}}, b.def); Math.random=old;
      const t0=b.jamT; b.update(2.0); return {fired:fired,jamT:+t0.toFixed(2),after:+(b.jamT||0).toFixed(2)}; })()`);
    assert.equal(jam.fired, false, '卡壳时不应打出子弹');
    assert.ok(jam.jamT > 0, '应进入卡壳状态: ' + JSON.stringify(jam));
    assert.equal(jam.after, 0, 'NPC 应自动排障');
    // ③ 头部脑震荡: 40 伤（未超 100）强制命中 → 倒地; 150 伤 → 直接死
    const head = await read(`(()=>{ const b=new Bot(0,0,'HEADTEST'); b.setClass('m4'); b.team=1;
      b.hp=100; b.limbs={head:100,arms:100,torso:100,legs:100}; b.downed=false; b.alive=true;
      const old=Math.random; Math.random=()=>0;
      b.damage(40,player,true,'head'); Math.random=old;
      const downed=!!b.downed, alive=b.alive, hp=+b.hp.toFixed(0), headHp=b.limbs&&b.limbs.head;
      let revived=null;
      if(downed) revived=reviveUnit(b,null);
      const deadB=new Bot(0,0,'DEADTEST'); deadB.setClass('m4'); deadB.team=1; deadB.hp=100; deadB.alive=true;
      deadB.limbs={head:100,arms:100,torso:100,legs:100}; deadB.downed=false;
      const old2=Math.random; Math.random=()=>0;
      deadB.damage(150,player,true,'head'); Math.random=old2;
      return {downed:downed,alive:alive,hp:hp,headHp:headHp,revived:!!revived,
              revLimbs:revived&&b.limbs,deadAlive:deadB.alive,deadDowned:!!deadB.downed}; })()`);
    assert.equal(head.alive, true); assert.equal(head.downed, true, '40 伤应脑震荡倒地: ' + JSON.stringify(head));
    assert.equal(head.revived, true);
    assert.ok(head.revLimbs && head.revLimbs.head >= 30, 'NPC 救起应恢复部位: ' + JSON.stringify(head.revLimbs));
    assert.equal(head.deadAlive, false, '150 伤超过头部总血量应直接死: ' + JSON.stringify(head));
    assert.equal(head.deadDowned, false);
    // ④ 医疗兵治疗 NPC 队友
    const medic = await read(`(()=>{ const med=new Bot(0,0,'MEDTEST'); med.setClass(2); med.alive=true; med.downed=false;
      const ally=new Bot(0,0,'ALLYTEST'); ally.setClass(0);
      med.pos.set(0,0,0); ally.pos.set(1.0,0,0); ally.hp=40;
      ally.limbs={head:80,arms:20,torso:60,legs:40}; ally.downed=false; ally.alive=true;
      soldiers.push(med,ally);
      med.medicAllyCd=0; med.bandages=2;
      const near=NPCGEAR.nearestWoundedAlly(med,38);
      const started=med.tryStartMedicAlly(false,999);
      med.medicProg=0;
      const mv=med.medicTickAlly(3.2);
      return {started:started,state:med.state,hp:+ally.hp.toFixed(0),cls:med.cls,
              near:near&&near.name,cd:med.medicAllyCd,arms:ally.limbs.arms,target:med.medicAllyTarget&&med.medicAllyTarget.name,
              bandages:med.bandages,done:+(med.medicProg||0).toFixed(1)}; })()`);
    assert.equal(medic.started, true, '医疗兵应接手 NPC 队友: ' + JSON.stringify(medic));
    assert.equal(medic.state, 'idle', '治疗完成后应结束状态');
    assert.ok(medic.hp >= 70 && medic.arms >= 50, '队友应被治疗: ' + JSON.stringify(medic));
    assert.equal(medic.bandages, 1, '应消耗一次医疗兵绷带');
    assert.deepEqual(errors, [], 'no runtime exceptions');
    console.log('PASS npc_parity');
    console.log('  ① 枪械 | '+gear.cal+' · '+gear.ammo+' | 弹匣 '+gear.loaded+' 发 · 备弹 '+gear.reserve+' | 换弹消耗 '+gear.take1+' → 再换 '+gear.take2);
    console.log('  ② 故障 | 强制卡壳 '+jam.jamT+'s → 自动排障 '+jam.after+'s');
    console.log('  ③ 头部 | 40伤→脑震荡倒地/救起部位恢复 '+head.revLimbs.head+' | 150伤→直接死');
    console.log('  ④ 医疗 | 医疗兵治疗队友 HP '+medic.hp+' · 手臂 '+medic.arms+' · 绷带 '+medic.bandages);
  } finally {
    await rpc('Target.disposeBrowserContext', { browserContextId }); ws.close(); if (chrome) chrome.kill();
  }
})().catch(e => { console.error('FAIL npc_parity:', e.message); process.exitCode = 1; });
