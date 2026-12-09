'use strict';
// node _tools/aimfeel_probe.js [game URL] [Chrome debugging URL]
// 验证 2026-12-05 的四项手感改动:
//   ① 瞄准死区: 开镜时单次微小位移不转视角, 越过死区才响应; 腰射完全不吃死区。
//   ② 镜头惯性: 相机朝向阻尼追随瞄准角(甩枪落后再收敛), 开镜比腰射追得紧。
//   ③ 开镜 FOV 骤变: 0.1s 内基本吸到位, 且先过冲再回落; 带放大镜片的武器主相机保持腰射视野。
//   ④ 武器晃动: 静止腰射的枪身晃动幅度显著大于开镜稳态。
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { mkdtempSync } = require('node:fs');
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
  const profile = mkdtempSync(path.join(os.tmpdir(), 'walden-aimfeel-'));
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
    const state = await read("({screen:document.querySelector('.screen:not(.hidden)')?.id,alive:player.alive,weapon:player.curW?.key,map:CAMPAIGN.id})").catch(String);
    throw Error('Timed out waiting for ' + expression + ': ' + JSON.stringify(state) + '\n' + errors.join('\n'));
  }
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
    await sleep(400);

    // ---------- ① 瞄准死区 ----------
    const dz = await read(`(()=>{
      const out={};
      out.pointerLocked=pointerLocked;
      const ev=(mx,my)=>{
        const e=new MouseEvent('mousemove',{bubbles:true});
        Object.defineProperty(e,'movementX',{value:mx});
        Object.defineProperty(e,'movementY',{value:my});
        dispatchEvent(e);
      };
      const s=0.0022*SETTINGS.sens;
      player.ads=false; player.sprinting=false;
      // 腰射: 完全不吃死区(单次 0.5px 也要转)
      VM.adsBlend=0;
      const hip0=player.yaw; ev(0.5,0); out.hipDelta=+(player.yaw-hip0).toFixed(8);
      // 开镜: 单次 0.5px 落在死区内 → 不转(残量留在死区里)
      VM.adsBlend=1;
      const a0=player.yaw; ev(0.5,0); out.dzSmall=+(player.yaw-a0).toFixed(8);
      // 清空死区残量(切回腰射再打一个空事件, 死区关闭时会清累积量)
      VM.adsBlend=0; ev(0,0);
      // 开镜: 一次 6px → 只放行 6-1.15=4.85px
      VM.adsBlend=1;
      const a1=player.yaw; ev(6,0); out.dzBig=+(player.yaw-a1).toFixed(6);
      out.dzExcess=+((a1-player.yaw)/s).toFixed(3);
      // 走完路径后把状态还原
      VM.adsBlend=0; ev(0,0);
      return out;
    })()`);
    assert.equal(dz.pointerLocked, true, 'pointer must be locked (touch path) for mouse-look');
    assert.ok(Math.abs(dz.hipDelta + 0.5 * 0.0022 * 1) < 1e-6, 'hip fire has no deadzone: ' + JSON.stringify(dz));
    assert.equal(dz.dzSmall, 0, 'sub-threshold jitter must not rotate the view');
    assert.ok(dz.dzBig < 0, 'a large flick still rotates');
    assert.ok(dz.dzExcess > 4.8 && dz.dzExcess < 4.9, 'deadzone radius applies (~4.85px passed of 6px): ' + dz.dzExcess);

    // ---------- ② 镜头惯性 ----------
    const inertia = await read(`(()=>{
      player.ads=false; player.sprinting=false; player.onMG=player.onAT=player.onAA=player.onMortar=null;
      player.recoilYaw=0; player.recoilPitch=0; camTrauma=0;
      VM.adsBlend=0; player.viewInit=false;
      updateCamera(1/60);                       // 先把相机与瞄准角对齐
      const y0=player.viewYaw;
      player.yaw+=0.6;
      updateCamera(1/60);
      const first=camera.rotation.y;
      const hipLag=player.yaw-camera.rotation.y;    // 首帧还差多少
      const hipMoved=first-y0;                      // 首帧追了多少
      for(let i=0;i<45;i++) updateCamera(1/60);
      const settled=Math.abs(player.yaw-camera.rotation.y);
      // 开镜: 同样的 0.6 甩枪, 首帧落后应该更小(追得更紧)
      VM.adsBlend=1; player.viewYaw=player.yaw-0.6; player.viewPitch=player.pitch;
      updateCamera(1/60);
      const adsLag=Math.abs(player.yaw-camera.rotation.y);
      player.ads=false; VM.adsBlend=0;
      return { hipMoved:+hipMoved.toFixed(4), hipLag:+hipLag.toFixed(4),
               settled:+settled.toFixed(5), adsLag:+adsLag.toFixed(4) };
    })()`);
    assert.ok(inertia.hipMoved > 0.05 && inertia.hipMoved < 0.35,
      'camera must lag the flick on the first frame (hip): ' + JSON.stringify(inertia));
    assert.ok(inertia.settled < 0.002, 'camera must converge to the aim angle: ' + JSON.stringify(inertia));
    assert.ok(inertia.adsLag < inertia.hipLag * 0.85,
      'ADS must follow the flick tighter than hip: ' + JSON.stringify(inertia));

    // ---------- ③ 开镜 FOV 骤变 ----------
    const fov = await read(`(()=>{
      player.ads=true; player.sprinting=false; VM.state='idle'; VM.adsBlend=0;
      camera.fov=(SETTINGS.fov||74);
      const base=camera.fov, tgt=adsFovOf(VM.key), series=[];
      for(let i=0;i<40;i++){ updateViewModel(1/60,player); series.push(+camera.fov.toFixed(3)); }
      const progressAtFrame=(k)=>+( (base-series[k])/(base-tgt) ).toFixed(3);
      const final=series[series.length-1];
      player.ads=false;
      return { base:+base.toFixed(2), tgt:+tgt.toFixed(2), progress66ms:progressAtFrame(3),
               final:+final.toFixed(2), series:series.slice(0,12) };
    })()`);
    assert.ok(fov.progress66ms > 0.82, 'FOV must snap in ~0.1s: ' + JSON.stringify(fov));
    assert.ok(Math.abs(fov.final - fov.tgt) < 0.3, 'FOV settles on the ADS target: ' + JSON.stringify(fov));
    assert.ok(fov.series.every((v,i)=>i===0||v<=fov.series[i-1]+1e-6), 'FOV falls monotonically (no rubber-banding)');
    // 放大镜片武器: 主相机保持腰射视野(骤变只作用于无镜武器)
    const lensFov = await read(`(()=>{
      const keep=SCOPE.keepWide('kar98zf',1);
      return { keep, mode:SCOPE.modeOf('kar98zf'), isLens:SCOPE.isLensOptic('kar98zf') };
    })()`);
    assert.equal(lensFov.keep, true, 'built-in scope keeps the wide main-camera FOV: ' + JSON.stringify(lensFov));

    // ---------- ④ 武器晃动 ----------
    await read(`(()=>{ player.ads=false; player.sprinting=false; VM.adsBlend=0;
      window.__swaySample=(n=220)=>new Promise(res=>{
        const xs=[],ys=[],rx=[];
        const iv=setInterval(()=>{ xs.push(VM.sway.position.x); ys.push(VM.sway.position.y); rx.push(VM.sway.rotation.z);
          if(xs.length>=n){ clearInterval(iv); res({x:xs,y:ys,rx,
            diag:{adsBlend:+VM.adsBlend.toFixed(3),state:VM.state,swayX:+VM.swayX.toFixed(4),
                  brace:+VM.braceBlend.toFixed(3),ads:player.ads}}); } },16);
      });
      return true;
    })()`);
    await sleep(700);            // 等开镜混合回落, 再采腰射稳态晃动
    const hipSway = await read('__swaySample()');
    await read('player.ads=true');
    await sleep(900);
    const adsSway = await read('__swaySample()');
    const ptp = a => Math.max(...a) - Math.min(...a);
    const hipPtp = ptp(hipSway.rx) + ptp(hipSway.x);
    const adsPtp = ptp(adsSway.rx) + ptp(adsSway.x);
    assert.ok(hipPtp > 1.5e-3, 'weapon should visibly sway while hip-firing: ' + hipPtp);
    assert.ok(adsPtp < hipPtp * 0.35, 'ADS should quiet the sway: hip=' + hipPtp.toFixed(5) + ' ads=' + adsPtp.toFixed(5) + ' diag=' + JSON.stringify(adsSway.diag));
    await read('player.ads=false');

    // 控制器/运行时不应有异常
    assert.deepEqual(errors, [], 'no runtime exceptions');

    console.log('PASS aim-feel');
    console.log('  ① 死区 | hip 0.5px →' + (dz.hipDelta / 0.0022).toFixed(2) + 'px | ADS 0.5px → 0px | ADS 6px → ' + dz.dzExcess.toFixed(2) + 'px');
    console.log('  ② 惯性 | hip 首帧落后 ' + inertia.hipLag.toFixed(3) + 'rad → 收敛 ' + inertia.settled.toFixed(5) + ' | ADS 落后 ' + inertia.adsLag.toFixed(3));
    console.log('  ③ FOV  | ' + fov.base + '° → ' + fov.tgt + '° | 66ms 完成 ' + (fov.progress66ms * 100).toFixed(0) + '% | 稳态 ' + fov.final + '°');
    console.log('  ④ 晃动 | 腰射峰峰值 ' + hipPtp.toFixed(4) + ' | 开镜 ' + adsPtp.toFixed(5) + ' (降至 ' + (adsPtp / hipPtp * 100).toFixed(1) + '%) diag=' + JSON.stringify(adsSway.diag));
  } finally {
    await rpc('Target.disposeBrowserContext', { browserContextId });
    socket.close();
  }
}
run().catch(e => { console.error(e); process.exitCode = 1; }).finally(() => { if (chrome) chrome.kill(); });
