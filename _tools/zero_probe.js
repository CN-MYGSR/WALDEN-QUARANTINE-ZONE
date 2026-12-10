'use strict';
// node _tools/zero_probe.js [game URL]
// 验证 2026-12-08 的归零机制 (js/71_zero.js + 18_ballistics):
//   ① 开镜后 V 调整归零距离 (每类武器有自己的刻度), HUD 显示归零读数
//   ② 不开镜时 V 仍是近战, 不会被归零吃掉
//   ③ 归零改变准星 Y: 倍率镜 uZero、红点分划下移、机瞄贴腮高度
//   ④ 玩家弹道有下坠, 归零角与 drop(Z) 一致 (理论命中)
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { mkdtempSync, writeFileSync } = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { setTimeout: sleep } = require('node:timers/promises');

const game = new URL(process.argv[2] || 'http://127.0.0.1:8123/');
let chrome;
async function browserEndpoint() {
  const profile = mkdtempSync(path.join(os.tmpdir(), 'walden-zero-'));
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
  const keyV = async type => page('Input.dispatchKeyEvent', {
    type, code: 'KeyV', key: 'v', windowsVirtualKeyCode: 86, nativeVirtualKeyCode: 86,
    text: type === 'keyDown' ? 'v' : undefined
  });
  const tapV = async () => { await keyV('keyDown'); await sleep(50); await keyV('keyUp'); await sleep(120); };
  const shot = async file => {
    const { data } = await page('Page.captureScreenshot', { format: 'png' });
    writeFileSync(path.join(process.cwd(), file), Buffer.from(data, 'base64'));
  };
  const hudZero = () => read(`(()=>{ updateWeaponGuide(player.curW);
    return {text:document.getElementById('zeroN').textContent, hidden:getComputedStyle(document.getElementById('zeroN')).display==='none'};\n  })()`);
  const scopeU = () => read(`(()=>{const s=SCOPE.state();return {uZero:+(s.mat.uniforms.uZero.value||0).toFixed(4),fov:+s.fov.toFixed(2),show:!!s.show};})()`);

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
    // 探针直接驱动输入层: 指针必须处于锁定状态, V 才会进战斗按键分支
    await read("pointerLocked=true; player.ads=false; VM.adsBlend=0; VM.state='idle'; player.meleeCd=0;");

    // ---------- ① 红点/机瞄: 开镜 V 调归零 ----------
    const base = await read('ZERO.debug()');
    assert.ok(base, 'M4 应支持归零: ' + JSON.stringify(base));
    assert.equal(base.klass, 'rifle');
    assert.equal(base.zero, 100, '步枪默认归零 100m');
    assert.deepEqual(base.ladder, [100, 200, 300, 400, 500]);
    const hud1 = await hudZero();
    assert.equal(hud1.text, '归零 100 m', 'HUD 应显示归零: ' + JSON.stringify(hud1));
    assert.equal(hud1.hidden, false);

    await read("player.ads=true;");
    await sleep(900);
    await tapV();
    const afterV = await read('ZERO.debug()');
    assert.equal(afterV.zero, 200, '开镜按 V 应加到 200m: ' + JSON.stringify(afterV));
    const hud2 = await hudZero();
    assert.equal(hud2.text, '归零 200 m');
    assert.notEqual(await read('VM.state'), 'melee', '开镜时 V 不应触发近战');
    await tapV();
    assert.equal((await read('ZERO.debug()')).zero, 300);
    await tapV();
    assert.equal((await read('ZERO.debug()')).zero, 400);
    // 机瞄: 归零应当把整枪(准星)在屏幕上往下带
    const iron = await read(`(()=>{ const o1=VM.ads.pos.y;
      const off=ZERO.ironOffset(player.curW, 0.27);
      return {off:+off.toFixed(5), posY:o1}; })()`);
    assert.ok(iron.off < -0.0005, '机瞄归零应为负的下移量: ' + JSON.stringify(iron));
    await shot('outputs/qa_zero_iron.png');

    // ---------- ② 不开镜: V 仍是近战 ----------
    await read("player.ads=false; VM.adsBlend=0; VM.state='idle'; player.meleeCd=0;");
    await sleep(350);
    const beforeMelee = (await read('ZERO.debug()')).zero;
    await tapV();
    const melee = await read(`({state:VM.state, zero:(ZERO.debug()||{}).zero, cd:player.meleeCd})`);
    assert.equal(melee.zero, beforeMelee, '不开镜时 V 不该改归零: ' + JSON.stringify(melee));
    assert.equal(melee.state, 'melee', '不开镜时 V 仍应近战: ' + JSON.stringify(melee));
    await read("VM.state='idle'");

    // ---------- ③ 倍率镜: 归零改变分划 Y ----------
    await read(`(()=>{ const key='kar98zf', md=moddedDef(key)||WPN_DEFS[key];
      player.slots[0]={key:key,def:md,mag:0,reserve:0,ammo:'',magLoaded:false};
      player.curSlot=0; player.curW=player.slots[0]; VM.state='idle';
      player.ads=false; VM.adsBlend=0; vmEquip(key,player.team); return true; })()`);
    await read("player.ads=true;");
    await sleep(2400);
    const sc1 = await read('ZERO.debug()');
    assert.equal(sc1.klass, 'sniper');
    assert.equal(sc1.zero, 300, '狙击默认归零 300m');
    assert.deepEqual(sc1.ladder, [100, 200, 300, 400, 600, 800]);
    const u300 = await scopeU();
    assert.ok(u300.uZero > 0, '倍率镜应把分划下移: ' + JSON.stringify(u300));
    await shot('outputs/qa_zero_scope300.png');
    await tapV(); await tapV(); await tapV();       // 300 → 400 → 600 → 800
    const sc2 = await read('ZERO.debug()');
    assert.equal(sc2.zero, 800);
    const u800 = await scopeU();
    assert.ok(u800.uZero > u300.uZero + 0.02, `800m 分划应更低: ${u300.uZero} → ${u800.uZero}`);
    await shot('outputs/qa_zero_scope800.png');

    // ---------- ④ 弹道: 下坠与归零角一致 ----------
    const ball = await read(`(()=>{ const w=player.curW;
      const out={coef:ZERO.dropCoef(w), h:ZERO.sightH(w), drop300:+ZERO.dropAt(w,300).toFixed(3), ang800:+ZERO.angleOf(w).toFixed(5)};
      // 理论: tan(归零角)*Z == 镜轴高度 h + drop(Z)
      out.match800=+(Math.tan(ZERO.angleOf(w))*800).toFixed(2);
      out.drop800=+ZERO.dropAt(w,800).toFixed(2);
      out.need800=+(ZERO.sightH(w)+ZERO.dropAt(w,800)).toFixed(2);
      return out; })()`);
    assert.ok(ball.coef > 0, '狙击应有下坠系数');
    assert.ok(Math.abs(ball.match800 - ball.need800) < 0.15,
      `归零角必须与 h+下坠匹配: ${JSON.stringify(ball)}`);

    // 弹道路径: 同一方向, 带下坠的落点必须比直线低 (h + drop(t))
    const path = await read(`(()=>{ const dir=camForward(), o=camera.position.clone();
      const wr=raycastWorld(o,dir,400); const t=wr?wr.dist:400;
      const k=ZERO.dropCoef(player.curW), h=ZERO.sightH(player.curW);
      const bp=ballisticPath(player,o.clone().setY(o.y-h),dir,k,400);
      const straight=o.clone().addScaledVector(dir,t);
      return {t:+t.toFixed(2), dy:+(bp.point.y-straight.y).toFixed(4),
              expect:+(-(h+k*t*t)).toFixed(4), endD:+bp.endD.toFixed(2)}; })()`);
    assert.ok(path.dy < -0.01, '弹道落点必须低于直线 (有下坠): ' + JSON.stringify(path));
    assert.ok(Math.abs(path.dy - path.expect) < 0.05,
      `落点下坠量应等于 h+k*t²: ${JSON.stringify(path)}`);

    // 开一枪, 确认弹道用了分段采样 (玩家子弹有下坠) 且不抛异常
    const shotRes = await read(`(()=>{ VM.state='idle'; player.fireT=0; player.meleeCd=1;
      try{ playerShoot(player.curW); return {ok:true}; }catch(e){ return {ok:false,err:String(e)}; } })()`);
    assert.equal(shotRes.ok, true, '玩家开火不应报错: ' + JSON.stringify(shotRes));
    await sleep(200);

    assert.deepEqual(errors, [], 'no runtime exceptions');
    console.log('PASS zero');
    console.log('  ① 归零 | 步枪 100→200→300→400 | HUD 「归零 200 m」| 机瞄下移 ' + iron.off.toFixed(4) + 'm');
    console.log('  ② 冲突 | 不开镜 V=近战 (' + melee.state + '), 不改归零');
    console.log('  ③ 倍率镜 | 300m uZero=' + u300.uZero + ' → 800m uZero=' + u800.uZero);
    console.log('  ④ 弹道 | drop800=' + ball.drop800 + 'm, tan(归零角)*800=' + ball.match800 + 'm');
  } finally {
    await rpc('Target.disposeBrowserContext', { browserContextId });
    socket.close();
    if (chrome) chrome.kill();
  }
}

run().catch(e => { console.error('FAIL zero:', e.message); process.exitCode = 1; });
