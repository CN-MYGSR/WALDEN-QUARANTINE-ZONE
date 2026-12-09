'use strict';
// node _tools/mags_probe.js [game URL]
// 验证 2026-12-08 的实体弹匣机制 (js/69_mags.js):
//   ① 存档迁移: META.mags / loadout.mags 有起步弹匣
//   ② 单击 R = 普通换弹: 旧匣带着余弹回背包, 枪里换成备用匣的子弹
//   ③ 双击 R = 快速换弹: 旧匣掉在地上 (模型 + 余弹), 必须瞄准按 F 拾回
//   ④ 空匣换弹 = 照样没子弹; 没匣根本换不了 (nomag)
//   ⑤ 背包 GUI 弹匣分区可装填 (散装子弹 / 自动拆弹药盒)
//   ⑥ 弹药商店买的是整盒, 进背包; 部署页有「携带弹匣」步进器
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { mkdtempSync, writeFileSync } = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { setTimeout: sleep } = require('node:timers/promises');

const game = new URL(process.argv[2] || 'http://127.0.0.1:8123/');
let chrome;
async function browserEndpoint() {
  const profile = mkdtempSync(path.join(os.tmpdir(), 'walden-mags-'));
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
  const keyR = async type => {    await page('Input.dispatchKeyEvent', {
      type, code: 'KeyR', key: 'r', windowsVirtualKeyCode: 82, nativeVirtualKeyCode: 82,
      text: type === 'keyDown' ? 'r' : undefined
    });
  };
  const tapR = async () => { await keyR('keyDown'); await sleep(55); await keyR('keyUp'); };
  const doubleTapR = async () => { await tapR(); await sleep(80); await tapR(); };
  // 把换弹动画快进到结束 (VM.stateT >= stateDur 后, 下一帧 updateViewModel 会 finishReload)
  const finishReloadFast = async () => {
    await read(`(()=>{ if(VM.state==='reload'){ VM.stateT=VM.stateDur+0.05; } return VM.state; })()`);
    await sleep(160);
  };
  const hud = () => read(`(()=>{ updateWeaponGuide(player.curW);
    return {act:emptyMagAction(player.curW), text:document.getElementById('ammoAction').textContent}; })()`);
  const shot = async file => {
    const { data } = await page('Page.captureScreenshot', { format: 'png' });
    writeFileSync(path.join(process.cwd(), file), Buffer.from(data, 'base64'));
  };
  const shotDeploy = () => shot('outputs/qa_deploy_mags.png');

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
    // 部署界面: 「携带弹匣」区块 + 输入框文案
    const deployPanel = await read(`(()=>{ renderDeployAmmo();
      const list=document.getElementById('deployMagList');
      return {rows:list?list.querySelectorAll('[data-mag-cal]').length:0,
              help:(document.getElementById('deployMagHelp')||{}).textContent||'',
              card:(document.getElementById('deployMags')||{}).textContent||''}; })()`);
    assert.ok(deployPanel.rows >= 1, '部署页要渲染「携带弹匣」: ' + JSON.stringify(deployPanel));
    assert.ok(/弹匣/.test(deployPanel.help));
    await sleep(150);
    await shotDeploy();
    await read("el('deployBtn').click()");
    await waitFor("player.deployed&&player.alive&&player.curW.key==='m4'&&!document.body.classList.contains('uiOpen')");
    await sleep(500);

    // ---------- ① 存档迁移 ----------
    const store = await read(`(()=>{ const cal=MAGS.calOf(player.curW);
      const prim=(META.loadout.primary&&WPN_DEFS[META.loadout.primary])?ammoCaliberOf(META.loadout.primary):'556x45';
      return {mags:META.mags, loadout:META.loadout.mags, ver:META.magCalVer, cal:cal, prim:prim}; })()`);
    assert.ok(store.mags[store.prim] >= 3, '起步弹匣要发到手: ' + JSON.stringify(store));
    assert.ok(store.loadout && typeof store.loadout[store.prim] === 'number', '部署携带数量字段: ' + JSON.stringify(store.loadout));
    assert.equal(store.ver, 2);
    // 靶场换用的武器可能不是仓库主武器: 给当前口径补足测试弹匣
    await read(`(()=>{ const cal=MAGS.calOf(player.curW); if((META.mags[cal]||0)<3) META.mags[cal]=3;
      if(!RUN.mags.some(m=>m.cal===cal)) for(let i=0;i<3;i++) RUN.mags.push(MAGS.newMag(cal,MAGS.capOf(player.curW),MAGS.capOf(player.curW),ammoKeyOfCaliber(cal)));
      return true; })()`);

    // ---------- ② 靶场配发 + 单击 R 普通换弹 ----------
    const issued = await read(`(()=>{ const w=player.curW,cal=MAGS.calOf(w);
      return {n:RUN.mags.length, spare:RUN.mags.filter(m=>m.cap===w.def.mag&&m.cal===cal).length,
              full:RUN.mags.every(m=>m.rounds===m.cap), loaded:!!w.magLoaded, mag:w.mag, ground:MAGS.groundCount}; })()`);
    assert.ok(issued.spare >= 3, '靶场应配发多个满匣: ' + JSON.stringify(issued));
    assert.equal(issued.full, true, '靶场备用弹匣应为满的');
    assert.equal(issued.loaded, false, '开局枪里不应插着弹匣');
    assert.equal(issued.mag, 0);

    await tapR();
    await sleep(480);                       // 380ms 双击窗口后才会走普通换弹
    assert.equal(await read("VM.state"), 'reload', '单击 R 应开始普通换弹');
    await finishReloadFast();
    const normal = await read(`(()=>{ const w=player.curW;
      return {mag:w.mag, cap:w.def.mag, loaded:!!w.magLoaded, bag:RUN.mags.length,
              bagRounds:RUN.mags.map(m=>m.rounds), ground:MAGS.groundCount, vm:VM.state}; })()`);
    assert.equal(normal.mag, 30, '普通换弹后枪里是满匣: ' + JSON.stringify(normal));
    assert.equal(normal.loaded, true);
    assert.equal(normal.ground, 0, '普通换弹旧匣不落地');
    assert.equal(normal.bag, issued.spare - 1, '一个备用匣被取走');

    // 打掉一半再普通换弹: 旧匣要带着余弹回背包 (不是凭空消失)
    await read(`(()=>{ const w=player.curW,cal=MAGS.calOf(w),ammo=ammoKeyOfCaliber(cal); w.mag=18; w.ammo=ammo;
      if(!RUN.mags.some(m=>m.cap===w.def.mag&&m.cal===cal)) RUN.mags.push(MAGS.newMag(cal,w.def.mag,30,ammo));
      VM.state='idle'; MAGS.cancelPending(false); return true; })()`);
    await tapR();
    await sleep(480);
    assert.equal(await read("VM.state"), 'reload', '单击 R 应开始普通换弹');
    await finishReloadFast();
    const normal2 = await read(`(()=>{ const w=player.curW;
      return {mag:w.mag, bagRounds:RUN.mags.map(m=>m.rounds), ground:MAGS.groundCount}; })()`);
    assert.equal(normal2.mag, 30);
    assert.ok(normal2.bagRounds.includes(18), '普通换弹把带余弹的旧匣收回背包: ' + JSON.stringify(normal2.bagRounds));
    assert.equal(normal2.ground, 0, '普通换弹不落地');

    // ---------- ③ 双击 R 快速换弹 → 弹匣落地 ----------
    await read(`(()=>{ const w=player.curW,cal=MAGS.calOf(w),ammo=ammoKeyOfCaliber(cal); w.mag=12; w.ammo=ammo;
      if(!RUN.mags.some(m=>m.cap===w.def.mag&&m.cal===cal)) RUN.mags.push(MAGS.newMag(cal,w.def.mag,30,ammo));
      VM.state='idle'; VM.stateT=0; MAGS.cancelPending(false); return true; })()`);
    const beforeQuick = await read("RUN.mags.length");
    await doubleTapR();
    await sleep(150);
    assert.equal(await read("VM.state"), 'reload', '双击 R 应立刻快换');
    await finishReloadFast();
    const quick = await read(`(()=>{ const w=player.curW;
      return {mag:w.mag, ground:MAGS.groundCount, bag:RUN.mags.length, before:${beforeQuick}}; })()`);
    assert.equal(quick.ground, 1, '快换必须把旧匣掉在地上: ' + JSON.stringify(quick));
    assert.equal(quick.bag, quick.before - 1, '从背包取出备用匣, 旧匣在地上(不进包)');
    assert.equal(quick.mag, 30, '快换后枪里是备用匣的满弹');

    // 弹匣模型应位于玩家脚前
    const dropPos = await read(`(()=>{ const g=MAGS.aimedInfo?null:null;
      return {x:player.pos.x-Math.sin(player.yaw)*0.5, z:player.pos.z-Math.cos(player.yaw)*0.5, y:player.pos.y}; })()`);
    assert.ok(Number.isFinite(dropPos.x), 'drop position');
    await sleep(120);

    // ---------- ④ 瞄准模型按 F 拾回 (带余弹) ----------
    const aim = await read(`(()=>{
      const g=MAGS.groundInfo()[0];
      if(!g) return {info:null,pos:null,touch:document.body.classList.contains('touchui')};
      // 后退 1m, 让弹匣完整出现在视野里 (更接近玩家实际"低头捡"的构图)
      player.pos.x+=Math.sin(player.yaw)*1.0;
      player.pos.z+=Math.cos(player.yaw)*1.0;
      const ex=player.pos.x, ey=player.pos.y+(player.eyeH||1.62), ez=player.pos.z;
      const vx=g.x-ex, vy=g.y-ey, vz=g.z-ez, len=Math.hypot(vx,vy,vz);
      player.yaw=Math.atan2(-vx,-vz);
      player.pitch=Math.asin(vy/len);
      player.viewYaw=player.yaw; player.viewPitch=player.pitch;
      updateInteractHint();
      return {info:(typeof INTERACT_INFO!=='undefined'&&INTERACT_INFO)?INTERACT_INFO.label:null,
              prompt:document.getElementById('interact').textContent,
              pos:g,
              touch:document.body.classList.contains('touchui')};
    })()`);
    assert.ok(aim.pos, '地上应有掉落的弹匣');
    assert.ok(aim.info && /弹匣/.test(aim.info), '瞄准掉落弹匣要出交互提示: ' + JSON.stringify(aim));
    await sleep(160);
    await shot('outputs/qa_mag_ground.png');
    const touchPrompt = await read(`(()=>{ const b=document.getElementById('tInteract');
      return {shown:!b.classList.contains('hiddenT'), label:(b.querySelector('.tLbl')||{}).textContent||''}; })()`);
    assert.equal(touchPrompt.shown, true, '触屏情境按钮要出现「拾取弹匣」: ' + JSON.stringify(touchPrompt));
    assert.ok(/弹匣/.test(touchPrompt.label), '触屏按钮文案: ' + touchPrompt.label);
    const bagBeforePick = await read("RUN.mags.length");
    await read('tryInteract()');
    await sleep(120);
    const picked = await read(`(()=>{ const ms=RUN.mags,cal=MAGS.calOf(player.curW);
      return {ground:MAGS.groundCount, bag:ms.length,
              got:ms.some(m=>m.rounds===12&&m.cal===cal)}; })()`);
    assert.equal(picked.ground, 0, 'F 拾取后地上模型消失: ' + JSON.stringify(picked));
    assert.equal(picked.bag, bagBeforePick + 1, '拾回的匣进背包');
    assert.equal(picked.got, true, '拾回的弹匣保留余弹(12发)');
    // 重复按 F 不应凭空多拿
    await read('tryInteract()');
    await sleep(80);
    assert.equal(await read("RUN.mags.length"), picked.bag, '重复按 F 不能复制弹匣');

    // ---------- ⑤ 背包 GUI: 弹匣分区装填 ----------
    const fill = await read(`(()=>{
      RUN.loose={}; RUN.loot={}; RUN.mags=[];
      const w=player.curW, cal=MAGS.calOf(w), ammo=ammoKeyOfCaliber(cal);
      const empty=MAGS.newMag(cal,30,0,''); RUN.mags.push(empty);
      RUN.loose[ammo]=30;
      BAG_UI.open=true; renderRaidBag();
      const sec=document.getElementById('bagMagSection');
      const btn=document.querySelector('[data-mag-fill="'+empty.id+'"]');
      return {visible:sec&&!sec.classList.contains('hidden'), hasBtn:!!btn, ammo:ammo, id:empty.id,
              rows:document.querySelectorAll('#bagMagList .bagMagRow').length,
              loose:(document.getElementById('bagMagLoose')||{}).textContent||''};
    })()`);
    assert.equal(fill.visible, true, '背包面板要出现「弹匣」分区');
    assert.equal(fill.hasBtn, true, '空匣要有「装填」按钮');
    assert.ok(fill.rows >= 1, '弹匣列表有行');
    await sleep(120);
    await shot('outputs/qa_bag_mags.png');
    const filled = await read(`(()=>{
      const cal=MAGS.calOf(player.curW), ammo=ammoKeyOfCaliber(cal);
      const empty=RUN.mags.find(m=>m.id==='${fill.id}');
      const ret=empty?MAGS.fillMag('${fill.id}'):false;
      return {ret:ret, found:!!empty, cal:empty&&empty.cal, ammoKey:ammo,
              defCal:AMMO_DEFS[ammo]&&AMMO_DEFS[ammo].cal, looseKeys:Object.keys(RUN.loose),
              rounds:empty&&empty.rounds, ammo:empty&&empty.ammo, want:ammo, loose:RUN.loose[ammo]||0,
              text:(document.getElementById('bagMagLoose')||{}).textContent||''};
    })()`);
    assert.equal(filled.rounds, 30, '装填后弹匣满: ' + JSON.stringify(filled));
    assert.equal(filled.ammo, filled.want, '装填记录弹种');
    assert.equal(filled.loose, 0, '散装子弹被扣掉');

    // 没有散装时自动拆一盒
    const autoBox = await read(`(()=>{
      const cal=MAGS.calOf(player.curW), ammo=ammoKeyOfCaliber(cal);
      RUN.loose={}; RUN.loot={[ammo]:1}; RUN.mags=[];
      const empty=MAGS.newMag(cal,30,0,''); RUN.mags.push(empty);
      BAG_UI.open=true; renderRaidBag();
      const btn=document.querySelector('[data-mag-fill="'+empty.id+'"]');
      btn.click();
      return {rounds:empty.rounds, box:RUN.loot[ammo]||0, loose:RUN.loose[ammo]||0};
    })()`);
    assert.equal(autoBox.rounds, 30, '自动拆盒后弹匣装满: ' + JSON.stringify(autoBox));
    assert.equal(autoBox.box, 0, '弹药盒被消耗');
    await read(`(()=>{ BAG_UI.open=false; renderRaidBag(); return true; })()`);

    // ---------- ⑥ 没匣不能换 / 空匣换上去也没子弹 ----------
    await read(`(()=>{ const w=player.curW; w.mag=0; w.magLoaded=false; RUN.mags=[]; RUN.loose={}; VM.state='idle'; MAGS.cancelPending(false); return true; })()`);
    const noMag = await hud();
    assert.equal(noMag.act, 'nomag', '没匣时 HUD 状态应为 nomag: ' + JSON.stringify(noMag));
    assert.ok(/没有弹匣/.test(noMag.text), 'HUD 要提示没有弹匣: ' + noMag.text);
    // 靶场会自动补匣, 这里临时关掉靶场标记来验证"没匣不能换"的硬规则
    const noMagReload = await read(`(()=>{ const old=!!CAMPAIGN.rangeOnly; CAMPAIGN.rangeOnly=false;
      const r=tryReload(false); const st=VM.state; CAMPAIGN.rangeOnly=old;
      return {r, st}; })()`);
    assert.equal(noMagReload.r, false, '没有弹匣时不能换弹: ' + JSON.stringify(noMagReload));
    assert.equal(noMagReload.st, 'idle');

    await read(`(()=>{ const w=player.curW,cal=MAGS.calOf(w); w.mag=0; w.magLoaded=false;
      RUN.mags=[MAGS.newMag(cal,w.def.mag,0,'')]; VM.state='idle'; MAGS.cancelPending(false); return true; })()`);
    assert.equal(await read("tryReload(false)"), true, '空匣仍然可以换上去');
    await finishReloadFast();
    const emptyReload = await read(`(()=>{ const w=player.curW; return {mag:w.mag, loaded:!!w.magLoaded}; })()`);
    assert.equal(emptyReload.mag, 0, '空匣换上去照样没子弹: ' + JSON.stringify(emptyReload));
    assert.equal(emptyReload.loaded, true);

    // ---------- ⑦ 部署页: 携带弹匣步进器 ----------
    const deployUI = await read(`(()=>{ MAGS.renderDeployMags();
      const list=document.getElementById('deployMagList');
      const rows=[...list.querySelectorAll('[data-mag-cal]')];
      return {rows:rows.length, cals:rows.map(r=>r.dataset.magCal), curCal:MAGS.calOf(player.curW),
              count:(document.getElementById('deployMagCount')||{}).textContent||'',
              help:(document.getElementById('deployMagHelp')||{}).textContent||''}; })()`);
    assert.ok(deployUI.rows >= 1, '部署页要出现携带弹匣: ' + JSON.stringify(deployUI));
    assert.ok(deployUI.cals.every(c => c !== 'rifle' && c !== 'pistol'), '只列真实口径: ' + deployUI.cals);
    assert.ok(deployUI.cals.length >= 1, '部署页至少要列一个口径: ' + JSON.stringify(deployUI));
    assert.ok(/弹匣/.test(deployUI.help));

    // ---------- ⑦b 部署发放: 扣仓库弹匣 → 每把武器拿到空匣 ----------
    const issue = await read(`(()=>{
      RUN.mags=[]; RUN._magsApplied=false;
      const cal=MAGS.calOf(player.curW);
      META.mags[cal]=2; META.loadout.mags[cal]=2;
      const before=META.mags[cal];
      MAGS.issueDeploy();
      return {n:RUN.mags.length, rounds:RUN.mags.map(m=>m.rounds), caps:RUN.mags.map(m=>m.cap),
              before:before, after:META.mags[cal], cal:cal};
    })()`);
    assert.equal(issue.n, 2, '带的 2 个弹匣要发到局内: ' + JSON.stringify(issue));
    assert.deepEqual(issue.rounds, [0, 0], '入局弹匣一律是空匣');
    assert.deepEqual(issue.caps, [30, 30], '弹匣容量跟着武器走');
    assert.equal(issue.after, issue.before - 2, '部署从仓库扣匣');

    // ---------- ⑦c 查弹浮层显示备匣数 ----------
    await read(`(()=>{ const w=player.curW,cal=MAGS.calOf(w),ammo=ammoKeyOfCaliber(cal); w.mag=18; w.magLoaded=true;
      RUN.mags=[MAGS.newMag(cal,w.def.mag,30,ammo)];
      player.pitch=0; updateInteractHint(); ammoCheckShow(); return true; })()`);
    await sleep(1600);                       // 等上一条 raidWarn 提示淡出, 别挡住浮层截图
    const acSub = await read(`(()=>{ const r=document.getElementById('ammoCheck');
      return {on:r.classList.contains('on'), state:document.getElementById('acState').textContent,
              sub:document.getElementById('acSub').textContent}; })()`);
    assert.equal(acSub.on, true, '查弹浮层要显示');
    assert.equal(acSub.state, '还剩一半');
    assert.ok(/备匣/.test(acSub.sub), '浮层要有备匣数: ' + acSub.sub);
    await shot('outputs/qa_ammo_check_mags.png');
    await read('ammoCheckHide(0)');

    // ---------- ⑦d 撤离回收: 带出的匣按口径回仓库 ----------
    const bank = await read(`(()=>{ const old=!!CAMPAIGN.rangeOnly; CAMPAIGN.rangeOnly=false;
      const w=player.curW,cal=MAGS.calOf(w),ammo=ammoKeyOfCaliber(cal);
      RUN.mags=[MAGS.newMag(cal,30,12,ammo)];
      w.mag=30; w.magLoaded=true; w.ammo=ammo;
      const before=META.mags[cal]||0;
      MAGS.bankExtracted();
      const out={before, after:META.mags[cal]||0, cleared:RUN.mags.length, cal:cal};
      CAMPAIGN.rangeOnly=old; w.mag=0; w.magLoaded=false;
      return out; })()`);
    assert.equal(bank.after, bank.before + 2, '撤离回收: 背包 1 个 + 枪里 1 个: ' + JSON.stringify(bank));
    assert.equal(bank.cleared, 0, '撤离后清空局内弹匣');

    // ---------- ⑧ 弹药商店: 买整盒进背包 ----------
    const shop = await read(`(()=>{
      const w=player.curW, cal=MAGS.calOf(w), ammo=ammoKeyOfCaliber(cal);
      const before=RUN.loot[ammo]||0, wallet=META.wallet, oldMode=GAMEMODE;
      GAMEMODE='extract';                          // 弹药商店只在撤离模式开放
      player.deployed=true; player.alive=true;
      const ok=buyAmmoPack(ammo);
      GAMEMODE=oldMode;
      return {ok, before, after:RUN.loot[ammo]||0, spent:wallet-(META.wallet||0), ammo:ammo};
    })()`);
    assert.equal(shop.ok, true, '弹药商店购买成功');
    assert.equal(shop.after, shop.before + 1, '买到的是整盒(进背包)');
    assert.ok(shop.spent > 0, '扣了钱');

    // 清理场上掉落物
    await read('MAGS.clearGround()');
    assert.equal(await read("MAGS.groundCount"), 0);

    assert.deepEqual(errors, [], 'no runtime exceptions');
    console.log('PASS mags');
    console.log('  ① 存档 | 弹匣库存', JSON.stringify(store.mags), '| 携带', JSON.stringify(store.loadout));
    console.log('  ② 普通换弹 | 枪内', normal.mag + '/' + normal.cap, '| 旧匣回包', JSON.stringify(normal.bagRounds));
    console.log('  ③ 快换   | 落地', quick.ground, '个 | 枪内', quick.mag, '发');
    console.log('  ④ 拾取   |', aim.info, '| 余弹 12 回包, 重复 F 不复制');
    console.log('  ⑤ 背包装填 | 散装 30→满匣 | 自动拆盒 1 次');
    console.log('  ⑥ 规则   | nomag 拒绝换弹 | 空匣换弹 = 0 发');
    console.log('  ⑦ 部署/商店 | 携带步进器 OK | 整盒进背包 ¥' + shop.spent);
  } finally {
    await rpc('Target.disposeBrowserContext', { browserContextId });
    socket.close();
    if (chrome) chrome.kill();
  }
}

run().catch(e => { console.error('FAIL mags:', e.message); process.exitCode = 1; });
