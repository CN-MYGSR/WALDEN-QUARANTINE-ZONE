'use strict';
// node _tools/malf_probe.js [game URL]
// 验证 2026-12-08 的武器故障机制 (js/72_malf.js):
//   ① 故障状态: 卡壳后不能开火/换弹, HUD 出故障提示与枪况
//   ② G 排障: 有排障耗时, 完成后恢复射击; 抽壳钩损伤保留到仓库维修
//   ③ H 仍是用药 (不卡壳时)
//   ④ 过热/弹匣弹簧随射击累积, 过热增加散布
//   ⑤ 仓库维修: 花钱清零磨损/泥沙/抽壳钩, 工作台出维修行
//   ⑥ 撤离写回枪况到 META
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { mkdtempSync, writeFileSync } = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { setTimeout: sleep } = require('node:timers/promises');

const game = new URL(process.argv[2] || 'http://127.0.0.1:8123/');
let chrome;
async function browserEndpoint() {
  const profile = mkdtempSync(path.join(os.tmpdir(), 'walden-malf-'));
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
  const key = async (code, keyChar, vk) => {
    await page('Input.dispatchKeyEvent', {
      type: 'keyDown', code, key: keyChar, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk, text: keyChar
    });
    await sleep(60);
    await page('Input.dispatchKeyEvent', {
      type: 'keyUp', code, key: keyChar, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk
    });
    await sleep(120);
  };
  const tapG = () => key('KeyG', 'g', 71);
  const tapH = () => key('KeyH', 'h', 72);
  const shot = async file => {
    const { data } = await page('Page.captureScreenshot', { format: 'png' });
    writeFileSync(path.join(process.cwd(), file), Buffer.from(data, 'base64'));
  };
  const hudText = () => read(`(()=>{ updateHUD(0.016); updateWeaponGuide(player.curW);
    const mf=document.getElementById('malfWarn');
    return {malf:mf.textContent, malfVisible:!mf.classList.contains('hidden')&&mf.className.indexOf('hidden')<0,
            cond:(document.getElementById('condN')||{}).textContent||''}; })()`);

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
    // ---------- 工作台维护界面截图 (部署前, 从菜单正常打开) ----------
    await read(`(()=>{ if(typeof META.wpnWear!=='object'||Array.isArray(META.wpnWear)) META.wpnWear={};
      META.wpnWear['m1911']={wear:0.62,dirt:0.38,extractor:true,repairs:0}; META.wallet=5000;
      el('deploy').classList.add('hidden'); el('menu').classList.remove('hidden');
      showMenuPanel('mArmory','workbench'); return true; })()`);
    await sleep(700);
    await read(`(()=>{ const b=document.querySelector('[data-malf-repair]'); if(b) b.scrollIntoView({block:'center'}); return true; })()`);
    await sleep(350);
    const wbPanel = await read(`(()=>{ const r=document.querySelector('[data-malf-repair]');
      const arm=document.getElementById('mArmory');
      return {found:!!r, shown:!!(arm&&!arm.classList.contains('hidden')),
              text:r?r.parentElement.textContent.replace(/\\s+/g,' ').slice(0,120):''}; })()`);
    assert.equal(wbPanel.found, true, '工作台应渲染维修按钮: ' + JSON.stringify(wbPanel));
    assert.equal(wbPanel.shown, true, '工作台面板应显示');
    await shot('outputs/qa_malf_workbench.png');
    await read(`(()=>{ el('menu').classList.add('hidden'); el('deploy').classList.remove('hidden');
      META.wpnWear['m4']={wear:0,dirt:0,extractor:false,repairs:0}; return true; })()`);
    await sleep(200);
    await read("el('deployBtn').click()");
    await waitFor("player.deployed&&player.alive&&player.curW.key==='m4'");
    await sleep(500);
    await read("pointerLocked=true; player.ads=false; VM.state='idle'; MALF.setForce(true);");

    // ---------- ① 基础状态 + 卡壳封锁 ----------
    assert.equal(await read("keyLabelOf('malf')"), 'G', '排障键应为 G');
    assert.equal(await read("keyLabelOf('flashLight')"), 'T', '手电/激光应改为 T');
    const base = await read('MALF.hudInfo(player.curW)');
    assert.ok(base && base.cond === 100 && !base.extractor, '新枪枪况应满: ' + JSON.stringify(base));
    const label = await read("MALF.forceJam('spring')");
    assert.ok(/弹簧/.test(label), '弹簧故障标签: ' + label);
    await sleep(300);
    const hud1 = await hudText();
    assert.equal(hud1.malfVisible, true, '故障提示应显示: ' + JSON.stringify(hud1));
    assert.ok(/弹簧/.test(hud1.malf) && /G/.test(hud1.malf) && /排障/.test(hud1.malf), '提示要含故障/按键: ' + hud1.malf);
    assert.ok(/枪况/.test(hud1.cond), 'HUD 显示枪况: ' + hud1.cond);
    const block = await read(`(()=>{ const w=player.curW; w.mag=20;
      const before=w.mag; playerShoot(w);
      const reload=tryReload(false);
      return {before:before, after:w.mag, reload:reload, jam:!!w.jam}; })()`);
    assert.equal(block.after, block.before, '卡壳时扣扳机不应消耗弹药');
    assert.equal(block.reload, false, '卡壳时不能换弹');
    assert.equal(block.jam, true);
    await shot('outputs/qa_malf_jam.png');

    // ---------- ② G 排障 ----------
    await tapG();
    const clearing = await read(`({clearing:!!player.clearing, jam:!!player.curW.jam, type:player.clearing&&player.clearing.type})`);
    assert.equal(clearing.clearing, true, 'G 应开始排障: ' + JSON.stringify(clearing));
    assert.equal(clearing.jam, true, '排障过程中卡壳还在');
    await read('MALF.update(2.0)');                 // 快进排障
    const cleared = await read(`({jam:!!player.curW.jam, clearing:!!player.clearing})`);
    assert.equal(cleared.jam, false, '排障完成应解除卡壳');
    assert.equal(cleared.clearing, false);

    // ---------- ③ H 仍是用药 (不卡壳时) ----------
    await read("window.__healSpy=0; window.__origHeal=InputActions.bandage; InputActions.bandage=function(){window.__healSpy++;};");
    await tapH();
    const heal = await read(`(()=>{ const n=window.__healSpy; InputActions.bandage=window.__origHeal;
      return {n:n, jam:!!player.curW.jam, clearing:!!player.clearing}; })()`);
    assert.equal(heal.n, 1, '不卡壳时 H 仍应走用药: ' + JSON.stringify(heal));
    assert.equal(heal.jam, false);
    assert.equal(heal.clearing, false, 'H 不应触发排障');

    // 卡壳时按 H 也不该排障 (排障只认 G)
    await read("MALF.forceJam('primer');");
    await read("window.__healSpy=0; window.__origHeal=InputActions.bandage; InputActions.bandage=function(){window.__healSpy++;};");
    await tapH();
    const hJam = await read(`(()=>{ const n=window.__healSpy; InputActions.bandage=window.__origHeal;
      return {n:n, jam:!!player.curW.jam, clearing:!!player.clearing}; })()`);
    assert.equal(hJam.jam, true, 'H 不会排障, 卡壳还在');
    assert.equal(hJam.clearing, false);
    await read('MALF.clearInstant();');

    // ---------- ④ 抽壳钩断裂 (排障不能修好) ----------
    await read("player.bandaging=0; VM.state='idle'; MALF.forceJam('extractor',true);");
    await read("MALF.tryClear(); MALF.update(3.0);");
    const ex = await read(`(()=>{ const c=MALF.cond(player.curW); return {extractor:c.extractor,jam:!!player.curW.jam}; })()`);
    assert.equal(ex.jam, false, '抽壳钩卡壳可以排掉');
    assert.equal(ex.extractor, true, '但抽壳钩损坏要留到仓库维修');
    await sleep(250);
    const hud2 = await hudText();
    assert.ok(/抽壳钩损坏/.test(hud2.malf), 'HUD 应提示抽壳钩损坏: ' + hud2.malf);

    // ---------- ⑤ 过热 / 弹簧累积 / 散布惩罚 ----------
    const grow = await read(`(()=>{ const w=player.curW;
      w.mag=30; w.heat=0; w.magSpring=0;
      for(let i=0;i<30;i++) MALF.onShot(w);
      const hot={heat:+w.heat.toFixed(3), spring:+w.magSpring.toFixed(3), spread:+MALF.spreadMul(w).toFixed(3)};
      MALF.update(1.0);
      hot.cooled=+w.heat.toFixed(3);
      return hot; })()`);
    assert.ok(grow.heat > 0.3 && grow.heat > grow.cooled, '连续射击应升温并自然冷却: ' + JSON.stringify(grow));
    assert.ok(grow.spring > 0.05, '弹匣弹簧会疲劳: ' + JSON.stringify(grow));
    assert.ok(grow.spread > 1.05, '过热应加散布: ' + JSON.stringify(grow));

    // ---------- ⑥ 仓库维修 ----------
    const repair = await read(`(()=>{ META.wallet=5000;
      META.wpnWear['m4']={wear:0.8,dirt:0.5,extractor:true,repairs:0};
      const before=MALF.repairInfo('m4');
      const res=MALF.repair('m4');
      const after=MALF.repairInfo('m4');
      return {before:before, res:res, after:after, wallet:META.wallet}; })()`);
    assert.ok(repair.before.need && repair.before.cost > 800, '维修应报价且含抽壳钩: ' + JSON.stringify(repair.before));
    assert.equal(repair.res.ok, true, '维修应成功: ' + JSON.stringify(repair.res));
    assert.equal(repair.after.need, false, '维修后无需再修');
    assert.equal(repair.after.extractor, false);
    assert.equal(repair.wallet, 5000 - repair.before.cost, '扣费正确');

    // ---------- ⑨ 工作台维护行 (DOM) ----------
    const wb = await read(`(()=>{ ARMORY_TAB='workbench'; WORKBENCH_KEY='m4';
      const html=MALF.workbenchHTML();
      return {has:html.indexOf('武器维护')>=0, repairBtn:html.indexOf('data-malf-repair')>=0,
              good:html.indexOf('维护良好')>=0, html:html}; })()`);
    assert.equal(wb.has, true, '工作台要出维修行: ' + JSON.stringify(wb.has));
    assert.equal(wb.repairBtn, true, '要有维修按钮');
    assert.equal(wb.good, true, '修好后显示维护良好');

    // ---------- ⑧ 撤离写回 ----------
    const bank = await read(`(()=>{ const w=player.curW;
      w.cond={wear:0.33,dirt:0.22,extractor:false};
      MALF.bankCondition();
      const r=META.wpnWear['m4'];
      return {wear:+r.wear.toFixed(2), dirt:+r.dirt.toFixed(2)}; })()`);
    assert.equal(bank.wear, 0.33, '枪况应写回 META: ' + JSON.stringify(bank));
    assert.equal(bank.dirt, 0.22);

    assert.deepEqual(errors, [], 'no runtime exceptions');
    console.log('PASS malf');
    console.log('  ① 卡壳 | HUD「' + hud1.malf + '」| 枪况「' + hud1.cond + '」| 开火/换弹被封锁');
    console.log('  ② 排障 | G 开始 → 快进完成 | 卡壳解除');
    console.log('  ③ 按键 | G=排障(' + 'G' + ') / T=手电 / H=用药(开始包扎)');
    console.log('  ④ 抽壳钩 | 卡壳可排, 损坏保留: extractor=' + ex.extractor);
    console.log('  ⑤ 累积 | heat ' + grow.heat + '→' + grow.cooled + ' | spring ' + grow.spring + ' | 散布 ×' + grow.spread);
    console.log('  ⑥ 维修 | ¥' + repair.before.cost + ' → 枪况 100% / 抽壳钩正常 / 余额 ¥' + repair.wallet);
  } finally {
    await rpc('Target.disposeBrowserContext', { browserContextId });
    socket.close();
    if (chrome) chrome.kill();
  }
}

run().catch(e => { console.error('FAIL malf:', e.message); process.exitCode = 1; });
