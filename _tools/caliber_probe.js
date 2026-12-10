'use strict';
// node _tools/caliber_probe.js [URL] — 按口径细分弹药/弹匣/迁移验收
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { mkdtempSync, writeFileSync } = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { setTimeout: sleep } = require('node:timers/promises');
const game = new URL(process.argv[2] || 'http://127.0.0.1:8123/');
let chrome;
async function endpoint() {
  const profile = mkdtempSync(path.join(os.tmpdir(), 'walden-cal-'));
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
    await waitFor('document.readyState==="complete"&&typeof el("deployBtn").onclick==="function"&&!el("deploy").classList.contains("hidden")');
    // 口径映射
    const cal = await read(`({
      m4:ammoCaliberOf('m4'), ak:ammoCaliberOf('ak74m'), kar:ammoCaliberOf('kar98'),
      thom:ammoCaliberOf('thompson'), m1911:ammoCaliberOf('m1911'), mosin:ammoCaliberOf('mosin'),
      deagle:ammoCaliberOf('deagle'), awm:ammoCaliberOf('awm'), mortar:ammoCaliberOf('mortar'),
      calCount:Object.keys(AMMO_CAL_META).length, packCount:AMMO_PACK_DEFS.length,
      m4Pack:AMMO_PACK_DEFS.filter(p=>p.cal==='556x45').map(p=>p.id),
      karPack:AMMO_PACK_DEFS.filter(p=>p.cal==='792x57').map(p=>p.id)
    })`);
    assert.equal(cal.m4, '556x45'); assert.equal(cal.ak, '545x39'); assert.equal(cal.kar, '792x57');
    assert.equal(cal.thom, '45acp'); assert.equal(cal.m1911, '45acp'); assert.equal(cal.mosin, '762x54r');
    assert.equal(cal.deagle, '50ae'); assert.equal(cal.awm, '338lm'); assert.equal(cal.mortar, 'mortar');
    assert.ok(cal.calCount >= 15, '口径数量: ' + cal.calCount);
    assert.deepEqual(cal.m4Pack, ['ammo_556x45_rip','ammo_556x45_std','ammo_556x45_pen','ammo_556x45_ap','ammo_556x45_apx']);
    assert.ok(cal.karPack.length >= 4, '毛瑟口径弹种: ' + cal.karPack.join(','));
    // 商店筛选
    const shop = await read(`(()=>{ const w={key:'m4',def:WPN_DEFS.m4}; const packs=AMMO_PACK_DEFS.filter(p=>p.cal===ammoCaliberOf(w.key));
      return {n:packs.length,cal:packs[0]&&packs[0].cal,name:packs[1]&&packs[1].name,rounds:packs[1]&&packs[1].rounds}; })()`);
    assert.equal(shop.n, 5); assert.equal(shop.cal, '556x45'); assert.ok(/5\.56/.test(shop.name));
    // 旧存档迁移: 通用步枪弹 → 主武器口径; 通用手枪弹 → 副武器口径
    const mig = await read(`(()=>{ const a=normalizeMeta({seeded:true,seed2:true,owned:{m4:1,ammo_std:2,ammo_m855:1},
        loot:{},loadout:{primary:'m4',secondary:'',ammo:['ammo_std','ammo_m855']}});
      const b=normalizeMeta({seeded:true,seed2:true,owned:{m1911:1,ammo_pistol_std:2,ammo_ap:1},
        loot:{},loadout:{primary:'m1911',secondary:'',ammo:['ammo_pistol_std']}});
      return {a:a.owned,b:b.owned,aAmmo:a.loadout.ammo,bAmmo:b.loadout.ammo}; })()`);
    assert.equal(mig.a.ammo_556x45_std, 2, '旧步枪弹应迁到 5.56: ' + JSON.stringify(mig.a));
    assert.equal(mig.a.ammo_556x45_pen, 1);
    assert.equal(mig.b.ammo_9x19_std, 2, '旧手枪弹应迁到 9x19: ' + JSON.stringify(mig.b));
    assert.ok(mig.aAmmo.every(k=>k.indexOf('ammo_556x45_')===0), 'loaded ammo keys: ' + JSON.stringify(mig.aAmmo));
    // 部署 + 弹匣口径
    await read(`(()=>{ META.mags['556x45']=(META.mags['556x45']||0)+3;
      META.loadout.mags['556x45']=2; if(typeof saveMeta==='function') saveMeta(); return true; })()`);
    await read("el('deployBtn').click()");
    await waitFor("player.deployed&&player.alive&&player.curW.key==='m4'");
    const mag = await read(`(()=>{ const w=player.curW,cal=MAGS.calOf(w); return {cal:cal,mg:MAGS.capOf(w),
      magsKeys:Object.keys(META.mags).filter(k=>META.mags[k]>0), load:META.loadout.mags[cal]||0,
      ammo:(player.slots[0]&&player.slots[0].ammo)||''}; })()`);
    assert.equal(mag.cal, '556x45', 'M4 弹匣口径: ' + JSON.stringify(mag));
    assert.ok(mag.magsKeys.indexOf('556x45') >= 0, '库存应有 5.56 弹匣: ' + JSON.stringify(mag.magsKeys));
    await read(`(()=>{ RUN.loot['ammo_556x45_std']=(RUN.loot['ammo_556x45_std']||0)+3; return true; })()`);
    assert.deepEqual(errors, [], 'no runtime exceptions');
    console.log('PASS caliber');
    console.log('  ① 口径 | m4=5.56 / ak=5.45 / kar=7.92×57 / thompson=.45 / mosin=7.62×54R / awm=.338');
    console.log('  ② 弹种 | ' + cal.calCount + ' 种口径, ' + cal.packCount + ' 个弹药盒 | 5.56: ' + cal.m4Pack.map(x=>x.replace('ammo_556x45_','')).join('/'));
    console.log('  ③ 迁移 | 旧 ammo_std→ammo_556x45_std | 旧手枪弹→ammo_9x19_std | 弹匣口径=' + mag.cal);
  } finally {
    await rpc('Target.disposeBrowserContext', { browserContextId }); ws.close(); if (chrome) chrome.kill();
  }
})().catch(e => { console.error('FAIL caliber:', e.message); process.exitCode = 1; });
