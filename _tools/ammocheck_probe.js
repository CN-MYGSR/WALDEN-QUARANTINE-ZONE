'use strict';
// node _tools/ammocheck_probe.js [game URL] [Chrome debugging URL]
// 验证 2026-12-08 的弹药 HUD 改动 (js/67_ammocheck.js):
//   ① HUD 不再显示弹匣/备弹数字 (只留武器名/模式与操作提示)
//   ② 按住 R(触屏长按换弹键) 弹出浮动近似状态: 满/几乎满了/还剩一半/快要空了/基本空了/空
//   ③ 双击 R(触屏点按换弹键) 触发换弹
//   ④ 浮层里不出现任何具体数字, 松手/失焦/面板打开时收起
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { mkdtempSync, writeFileSync } = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { setTimeout: sleep } = require('node:timers/promises');

const game = new URL(process.argv[2] || 'http://127.0.0.1:8123/');
let chrome;
async function browserEndpoint() {
  if (process.argv[3]) {
    const version = await (await fetch(new URL('/json/version', process.argv[3]))).json();
    return version.webSocketDebuggerUrl;
  }
  const profile = mkdtempSync(path.join(os.tmpdir(), 'walden-ammocheck-'));
  chrome = spawn('C:/Program Files/Google/Chrome/Application/chrome.exe', [
    '--headless=new', '--remote-debugging-port=0', '--user-data-dir=' + profile,
    '--window-size=1200,800', '--mute-audio', 'about:blank'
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
    const { method, params, sessionId: eventSession } = JSON.parse(data);
    if (eventSession === sessionId && method === 'Runtime.exceptionThrown')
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
  const key = async (type, code) => {
    const vk = code === 'KeyR' ? 82 : 0;
    await page('Input.dispatchKeyEvent', {
      type, code, key: 'r', windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk,
      text: type === 'keyDown' ? 'r' : undefined
    });
  };

  const { browserContextId } = await rpc('Target.createBrowserContext');
  try {
    const { targetId } = await rpc('Target.createTarget', { browserContextId, url: 'about:blank' });
    ({ sessionId } = await rpc('Target.attachToTarget', { targetId, flatten: true }));
    await page('Page.enable');
    await page('Runtime.enable');
    await page('Emulation.setFocusEmulationEnabled', { enabled: true });
    await page('Emulation.setDeviceMetricsOverride', { width: 960, height: 540, deviceScaleFactor: 1, mobile: true });
    await page('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
    await page('Network.enable');
    await page('Network.setBlockedURLs', { urls: ['*://gamesvibe.app/*', '*://vibe.lumigrav.space/*'] });
    await page('Page.addScriptToEvaluateOnNewDocument', { source: `
      localStorage.setItem('sf_campaign','6'); localStorage.setItem('sf_range','1'); localStorage.setItem('sf_autodeploy','1');
      localStorage.setItem('sf_rangeWpn','m4'); localStorage.setItem('sf_touch','1');
      window.VibeHubWorkshop={beforeStart:Promise.resolve(),markGameReady(){}};
    ` });
    await page('Page.navigate', { url: game.href });
    await waitFor('document.readyState==="complete"&&typeof el("deployBtn").onclick==="function"&&!el("deploy").classList.contains("hidden")');
    await read("el('deployBtn').click()");
    await waitFor("player.deployed&&player.alive&&player.curW.key==='m4'&&!document.body.classList.contains('uiOpen')");
    await sleep(500);

    // ---------- ① 近似档位划分 ----------
    const th = await read(`(()=>{
      const t=(mag,cap)=>{ const s=ammoCheckStateOf({mag,def:{mag:cap}}); return s&&{label:s.label,segs:s.segs,tone:s.tone}; };
      return { full:t(30,30), almost:t(26,30), half:t(18,30), low:t(8,30), almostEmpty:t(3,30), empty:t(0,30) };
    })()`);
    assert.deepEqual(th.full, { label: '满', segs: 6, tone: 'full' });
    assert.deepEqual(th.almost, { label: '几乎满了', segs: 5, tone: 'full' });
    assert.deepEqual(th.half, { label: '还剩一半', segs: 3, tone: 'normal' });
    assert.deepEqual(th.low, { label: '快要空了', segs: 2, tone: 'low' });
    assert.deepEqual(th.almostEmpty, { label: '基本空了', segs: 1, tone: 'low' });
    assert.deepEqual(th.empty, { label: '空', segs: 0, tone: 'empty' });

    // ---------- ② HUD 不再显示弹匣/备弹数字 ----------
    const hud = await read(`(()=>{
      const w=player.curW;
      w.mag=17; w.reserve=90;
      updateHUD(0.1); updateWeaponGuide(w);
      const rounds=[...document.querySelectorAll('#ammoPanel .rounds')];
      return {
        hasRounds:document.getElementById('ammoPanel').classList.contains('hasRounds'),
        displays:rounds.map(r=>getComputedStyle(r).display),
        magText:document.getElementById('magN').textContent,
        resText:document.getElementById('resN').textContent,
        hint:document.getElementById('ammoAction').textContent,
        wname:document.getElementById('wname').textContent
      };
    })()`);
    assert.equal(hud.hasRounds, true, 'handheld weapon must switch ammoPanel into hasRounds');
    assert.deepEqual(hud.displays, ['none', 'none'], '弹匣/备弹读数必须隐藏: ' + JSON.stringify(hud));
    assert.ok(!/17|90/.test(hud.hint), 'HUD 提示不得泄露具体弹药数: ' + hud.hint);
    assert.ok(/查弹/.test(hud.hint), 'HUD 提示要教玩家怎么查弹: ' + hud.hint);
    assert.equal(hud.wname, 'M4 卡宾枪', '武器名保留: ' + hud.wname);

    // 桌面端提示文案: 鼠标/键盘层 (body 没有 touchui 时) 必须教玩家「长按查弹 / 双击换弹」
    const deskHint = await read(`(()=>{
      document.body.classList.remove('touchui');
      updateWeaponGuide(player.curW);
      const t=document.getElementById('ammoAction').textContent;
      document.body.classList.add('touchui');
      updateWeaponGuide(player.curW);
      return t;
    })()`);
    assert.ok(/查弹/.test(deskHint) && /双击/.test(deskHint), '桌面端 HUD 提示: ' + deskHint);
    assert.ok(!/[0-9]/.test(deskHint), '桌面端提示也不含数字: ' + deskHint);

    const shot = async file => {
      const { data } = await page('Page.captureScreenshot', { format: 'png' });
      writeFileSync(path.join(process.cwd(), file), Buffer.from(data, 'base64'));
    };
    await read(`(()=>{ player.curW.mag=18; ammoCheckCancel(); updateHUD(0.1); return true; })()`);
    await sleep(120);
    await shot('outputs/qa_hud_no_ammo.png');
    // 桌面布局 (没有 touchui 时右下角只留武器名/模式/查弹提示, 不再有弹匣读数)
    await read(`(()=>{ document.body.classList.remove('touchui'); updateHUD(0.1); return true; })()`);
    await sleep(150);
    await shot('outputs/qa_hud_desktop.png');
    await read(`(()=>{ document.body.classList.add('touchui'); updateHUD(0.1); return true; })()`);
    await sleep(120);

    // ---------- ③ 按住 R 查弹浮层 ----------
    const hold = await read(`(()=>{
      const w=player.curW; w.reserve=90;
      pointerLocked=true;
      return { locked:pointerLocked, hiddenClass:document.getElementById('ammoCheck').classList.contains('hidden') };
    })()`);
    assert.equal(hold.locked, true);
    assert.equal(hold.hiddenClass, true, '未按住时浮层必须是 hidden');

    const seen = [];
    for (const [mag, label] of [[30, '满'], [26, '几乎满了'], [18, '还剩一半'], [8, '快要空了'], [3, '基本空了'], [0, '空']]) {
      const r = await read(`(()=>{
        player.curW.mag=${mag};
        const ok=ammoCheckShow();
        const root=document.getElementById('ammoCheck');
        const segs=[...root.querySelectorAll('#acBar i')];
        return { ok, state:document.getElementById('acState').textContent,
                 tone:document.getElementById('acState').dataset.tone,
                 on:segs.filter(s=>s.classList.contains('on')).length, total:segs.length,
                 onClass:root.classList.contains('on'), hidden:root.classList.contains('hidden'),
                 name:document.getElementById('acName').textContent,
                 text:root.textContent };
      })()`);
      assert.equal(r.ok, true, 'ammoCheckShow 应该成功: ' + mag);
      assert.equal(r.state, label, `mag=${mag} 应显示「${label}」: ` + JSON.stringify(r));
      assert.equal(r.onClass, true);
      assert.equal(r.hidden, false);
      assert.equal(r.total, 6);
      assert.ok(!/[0-9]/.test(r.state), '浮层只给近似值, 不出现数字: ' + r.state);
      assert.ok(/M4/.test(r.name));
      seen.push(label + ':' + r.on + '/' + r.total + ':' + r.tone);
      await read('ammoCheckHide(0)');
    }

    // 键盘按住 R → 浮层出现; 松手 → 收起
    await read(`(()=>{ player.curW.mag=18; player.curW.reserve=90; ammoCheckCancel(); VM.state='idle'; return true; })()`);
    await key('keyDown', 'KeyR');
    await sleep(350);
    const heldOpen = await read(`(()=>{const r=document.getElementById('ammoCheck');
      return { on:r.classList.contains('on'), hidden:r.classList.contains('hidden'), state:document.getElementById('acState').textContent };})()`);
    assert.equal(heldOpen.on, true, '按住 R 350ms 后浮层必须显示: ' + JSON.stringify(heldOpen));
    assert.equal(heldOpen.hidden, false);
    assert.equal(heldOpen.state, '还剩一半');
    await shot('outputs/qa_ammo_check_hold.png');
    await key('keyUp', 'KeyR');
    await sleep(300);
    const afterUp = await read(`(()=>{const r=document.getElementById('ammoCheck');
      return { on:r.classList.contains('on'), hidden:r.classList.contains('hidden') };})()`);
    assert.equal(afterUp.on, false, '松手后浮层淡出');
    assert.equal(afterUp.hidden, true, '松手后浮层收起: ' + JSON.stringify(afterUp));
    const afterHoldState = await read("VM.state");
    assert.equal(afterHoldState, 'idle', '长按查弹不得触发换弹: ' + afterHoldState);

    // ---------- ④ 双击 R 快速换弹 ----------
    await read(`(()=>{ const w=player.curW; w.mag=6; w.reserve=90; VM.state='idle'; ammoCheckCancel(); return true; })()`);
    await key('keyDown', 'KeyR');
    await sleep(70);
    await key('keyUp', 'KeyR');
    await sleep(70);
    await key('keyDown', 'KeyR');
    await sleep(70);
    await key('keyUp', 'KeyR');
    await sleep(120);
    const dbl = await read(`({state:VM.state,dur:+VM.stateDur.toFixed(2),mag:player.curW.mag})`);
    assert.equal(dbl.state, 'reload', '双击 R 必须开装填: ' + JSON.stringify(dbl));
    assert.ok(dbl.dur > 0, '装填时长取自武器定义: ' + dbl.dur);

    // 单次点按 R 不换弹 (只有双击才换)
    await read(`(()=>{ VM.state='idle'; player.curW.mag=6; ammoCheckCancel(); return true; })()`);
    await key('keyDown', 'KeyR');
    await sleep(80);
    await key('keyUp', 'KeyR');
    await sleep(60);
    assert.equal(await read("VM.state"), 'idle', '单次短按 R 不能换弹');
    await sleep(600);   // 超过双击窗口, 保证下一次点按是"新的一下"
    await read(`(()=>{ VM.state='idle'; ammoCheckCancel(); return true; })()`);

    // ---------- ⑤ 触屏: 长按「换弹」键查弹 / 点按换弹 (真实触摸事件) ----------
    // 注意: pressAct/releaseAct 在 31_touch 的闭包里, 全局拿不到 —— 只能打真实触摸事件。
    async function touchStartReload() {
      const p = await read(`(()=>{const b=document.getElementById('tReload');const r=b.getBoundingClientRect();
        return {x:Math.round(r.left+r.width/2),y:Math.round(r.top+r.height/2),v:!b.classList.contains('hiddenT')};})()`);
      assert.equal(p.v, true, '对局中「换弹」触屏按钮必须可见');
      await page('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: p.x, y: p.y, id: 7 }] });
    }
    const touchEndReload = () => page('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });

    await read(`(()=>{ player.curW.mag=3; player.curW.reserve=90; VM.state='idle'; ammoCheckCancel(); return true; })()`);
    await touchStartReload();
    await sleep(350);
    const touchHoldMid = await read(`(()=>{const r=document.getElementById('ammoCheck');
      return { on:r.classList.contains('on'), hidden:r.classList.contains('hidden'),
               state:document.getElementById('acState').textContent, vm:VM.state };})()`);
    assert.equal(touchHoldMid.on, true, '触屏长按必须查弹: ' + JSON.stringify(touchHoldMid));
    assert.equal(touchHoldMid.hidden, false);
    assert.equal(touchHoldMid.state, '基本空了');
    assert.equal(touchHoldMid.vm, 'idle', '触屏长按不得换弹: ' + touchHoldMid.vm);
    await touchEndReload();
    await sleep(250);
    const touchHold = await read(`(()=>{const r=document.getElementById('ammoCheck');
      return { on:r.classList.contains('on'), hidden:r.classList.contains('hidden'),
               state:document.getElementById('acState').textContent, vm:VM.state, mag:player.curW.mag };})()`);
    assert.equal(touchHold.on, false, '触屏松手收起浮层');
    assert.equal(touchHold.hidden, true);
    assert.equal(touchHold.vm, 'idle', '触屏长按松手也不换弹: ' + touchHold.vm);

    await read(`(()=>{ player.curW.mag=4; player.curW.reserve=90; VM.state='idle'; ammoCheckCancel(); return true; })()`);
    await touchStartReload();
    await sleep(60);
    await touchEndReload();
    await sleep(150);
    const touchTap = await read(`({vm:VM.state,mag:player.curW.mag,panel:document.getElementById('ammoCheck').classList.contains('on')})`);
    assert.equal(touchTap.vm, 'reload', '触屏点按换弹键必须装填: ' + JSON.stringify(touchTap));
    assert.equal(touchTap.panel, false, '点按换弹不该弹查弹浮层');

    // 触屏函数契约 (67_ammocheck 暴露的全局入口)
    await read(`(()=>{ VM.state='idle'; player.curW.mag=8; ammoCheckCancel(); return true; })()`);
    const contract = await read(`(()=>{
      const down=ammoCheckTouchDown();
      const tapUp=ammoCheckTouchUp();      // 没等到 200ms → 没展示, 返回 false(调用方该换弹)
      const down2=ammoCheckTouchDown();
      return {down,tapUp,down2};
    })()`);
    assert.equal(contract.down, true);
    assert.equal(contract.tapUp, false, '短按不应吞掉换弹');
    await sleep(260);
    const holdUp = await read('ammoCheckTouchUp()');
    assert.equal(holdUp, true, '长按已展示浮层, 松手必须吞掉换弹');
    assert.equal(await read("document.getElementById('ammoCheck').classList.contains('on')"), false);

    // ---------- ⑥ 面板打开时不弹 / 死亡后不残留 ----------
    const blocked = await read(`(()=>{
      const out={};
      BAG_UI.open=true;
      out.bagBlocked=ammoCheckShow();
      BAG_UI.open=false;
      out.normal=ammoCheckShow();
      ammoCheckHide(0);
      return out;
    })()`);
    assert.equal(blocked.bagBlocked, false, '背包打开时不得弹查弹浮层');
    assert.equal(blocked.normal, true, '关掉背包后可以正常查弹');

    await read(`(()=>{ VM.state='idle'; ammoCheckShow(); player.alive=false; updateHUD(0.016); return true; })()`);
    await sleep(150);
    const deadHide = await read(`(()=>{const r=document.getElementById('ammoCheck');
      return { on:r.classList.contains('on'), hidden:r.classList.contains('hidden') };})()`);
    assert.equal(deadHide.on, false, '死亡后浮层必须收起');
    await read("player.alive=true");

    assert.deepEqual(errors, [], 'no runtime exceptions');
    console.log('PASS ammo-check');
    console.log('  ① 档位 | ' + seen.join(' | '));
    console.log('  ② HUD  | 读数 display=' + hud.displays.join('/') + ' | 提示: ' + hud.hint);
    console.log('  ③ 键盘 | 长按 350ms → on | 松手 → hidden | 长按不换弹');
    console.log('  ④ 双击 | VM.state=' + dbl.state + ' (dur ' + dbl.dur + 's) | 单次短按 → idle');
    console.log('  ⑤ 触屏 | 长按查弹(' + touchHold.state + ')/不换弹 | 点按换弹 → ' + touchTap.vm + ' | 契约 ' + JSON.stringify(contract) + '/' + holdUp);
  } finally {
    await rpc('Target.disposeBrowserContext', { browserContextId });
    socket.close();
    if (chrome) chrome.kill();
  }
}

run().catch(e => { console.error('FAIL ammo-check:', e.message); process.exitCode = 1; });
