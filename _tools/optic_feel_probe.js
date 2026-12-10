'use strict';
// node _tools/optic_feel_probe.js [game URL]
// 验证 2026-12-08 的瞄具手感改动:
//   ① 红点(T-1)/全息(EXPS-3) 镜片上有分划, 腰射时随眼位漂移
//   ② 开镜对准后分划收敛 (只剩轻微呼吸)
//   ③ 放大镜 PiP: 腰射时 eyeAlign≈0 / uAds≈0 (扭曲+豆形遮黑), 开镜后 uEye/uAds≈1
//   ④ 着色器无编译/运行期报错
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { mkdtempSync, writeFileSync } = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { setTimeout: sleep } = require('node:timers/promises');

const game = new URL(process.argv[2] || 'http://127.0.0.1:8123/');
let chrome;
async function browserEndpoint() {
  const profile = mkdtempSync(path.join(os.tmpdir(), 'walden-optic-'));
  chrome = spawn('C:/Program Files/Google/Chrome/Application/chrome.exe', [
    '--headless=new', '--remote-debugging-port=0', '--user-data-dir=' + profile,
    '--window-size=1200,800', '--mute-audio', '--enable-unsafe-swiftshader', 'about:blank'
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
  const exceptions = [], consoleErrors = [];
  socket.addEventListener('message', ({ data }) => {
    const { method, params, sessionId: evSession } = JSON.parse(data);
    if (evSession !== sessionId) return;
    if (method === 'Runtime.exceptionThrown')
      exceptions.push(params.exceptionDetails.exception?.description || params.exceptionDetails.text);
    if (method === 'Runtime.consoleAPICalled' && params.type === 'error')
      consoleErrors.push(params.args.map(a => a.value || a.description || '').join(' '));
  });
  async function waitFor(expression) {
    const stop = Date.now() + 40000;
    while (Date.now() < stop) {
      if (await read(expression).catch(() => false)) return;
      await sleep(120);
    }
    throw Error('Timed out waiting for ' + expression + '\n' + exceptions.join('\n'));
  }
  const shot = async file => {
    const { data } = await page('Page.captureScreenshot', { format: 'png' });
    writeFileSync(path.join(process.cwd(), file), Buffer.from(data, 'base64'));
  };
  const equipOptic = optic => read(`(()=>{
    setModChoice('m4','optic','${optic}');
    player.ads=false; VM.adsBlend=0; VM.state='idle';
    vmEquip('m4',player.team);
    return true; })()`);
  const equipScoped = key => read(`(()=>{
    const md=moddedDef('${key}')||WPN_DEFS['${key}'];
    player.slots[0]={key:'${key}',def:md,mag:0,reserve:0,ammo:'',magLoaded:false};
    player.curSlot=0; player.curW=player.slots[0];
    player.ads=false; VM.adsBlend=0; VM.state='idle';
    vmEquip('${key}',player.team);
    return true; })()`);
  const scopeState = () => read(`(()=>{ const s=SCOPE.state();
    return {show:!!s.show, mode:s.mode, eye:+s.eyeAlign.toFixed(3), dist:+s.eyeDist.toFixed(3),
            ads:+s.mat.uniforms.uAds.value.toFixed(3), uEye:+s.mat.uniforms.uEye.value.toFixed(3),
            lensVisible:!!(s.lens&&s.lens.visible)}; })()`);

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

    // ---------- ① 红点 T-1: 分划存在 + 腰射漂移 ----------
    await equipOptic('optic_t1');
    await sleep(500);
    const t1 = await read(`(()=>{const d=OPTIC_FEEL.debug();return d;})()`);
    assert.ok(t1, 'T-1 应该生成红点分划');
    assert.equal(t1.kind, 'dot');
    await read("player.ads=false; VM.adsBlend=0;");
    await sleep(400);
    const hip1 = await read('OPTIC_FEEL.debug()');
    await sleep(350);
    const hip2 = await read('OPTIC_FEEL.debug()');
    const hipMag = Math.abs(hip1.dx) + Math.abs(hip1.dy);
    assert.ok(hip1.visible, '腰射时红点应可见');
    assert.ok(hipMag > 0.0002, '腰射时红点应偏离窗口中心: ' + JSON.stringify(hip1));
    assert.ok(Math.abs(hip1.dx - hip2.dx) + Math.abs(hip1.dy - hip2.dy) > 1e-5, '红点应随时间漂移: ' + JSON.stringify([hip1, hip2]));
    await shot('outputs/qa_reddot_hip.png');

    // ---------- ② 开镜后收敛 ----------
    await read("player.ads=true;");
    await sleep(1100);
    const t1ads = await read('OPTIC_FEEL.debug()');
    const adsMag = Math.abs(t1ads.dx) + Math.abs(t1ads.dy);
    assert.ok(t1ads.ads > 0.92, '开镜混合应到位: ' + JSON.stringify(t1ads));
    assert.ok(adsMag < hipMag * 0.55, `开镜后分划应明显收敛 (hip ${hipMag.toFixed(5)} → ads ${adsMag.toFixed(5)})`);
    assert.ok(adsMag > 0, '开镜后仍保留轻微呼吸漂移');
    await shot('outputs/qa_reddot_ads.png');

    // ---------- ③ 全息 EXPS-3 ----------
    await equipOptic('optic_exps3');
    await sleep(600);
    await read("player.ads=true;");
    await sleep(1000);
    const holo = await read('OPTIC_FEEL.debug()');
    assert.ok(holo && holo.kind === 'holo', 'EXPS-3 应该是全息分划: ' + JSON.stringify(holo));
    assert.ok(holo.visible);
    await shot('outputs/qa_holo_ads.png');

    // ---------- ③b 反射镜 (WW2 红点) 也应该是透明窗 + 红点 ----------
    await equipOptic('optic_reflex');
    await sleep(600);
    await read("player.ads=true;");
    await sleep(1000);
    const reflex = await read('OPTIC_FEEL.debug()');
    assert.ok(reflex && reflex.kind === 'dot', '反射镜应有红点分划: ' + JSON.stringify(reflex));
    await shot('outputs/qa_reflex_ads.png');

    // ---------- ④ 放大镜 PiP: 腰射扭曲 / 开镜清晰 (出瞳距) ----------
    await equipScoped('kar98zf');
    await read("player.ads=false; VM.adsBlend=0;");
    await sleep(700);
    const scopeHip = await scopeState();
    assert.equal(scopeHip.mode, 1, 'kar98zf 是放大镜片');
    assert.equal(scopeHip.show, true, '镜片应在画面里 (腰射也能看到扭曲画面)');
    assert.ok(scopeHip.ads < 0.2, '腰射 uAds 应接近 0: ' + JSON.stringify(scopeHip));
    assert.ok(scopeHip.uEye < 0.35, '腰射时眼睛不在出瞳, uEye 应很低: ' + JSON.stringify(scopeHip));
    await shot('outputs/qa_scope_hip.png');

    await read("player.ads=true;");
    await sleep(1300);
    const scopeAds = await scopeState();
    assert.ok(scopeAds.ads > 0.9, '开镜 uAds 应到位: ' + JSON.stringify(scopeAds));
    assert.ok(scopeAds.uEye > 0.75, '开镜后眼睛进入眼点, uEye 应高: ' + JSON.stringify(scopeAds));
    assert.ok(scopeAds.eye > scopeHip.eye + 0.4, '出瞳对齐度必须显著改善');
    await shot('outputs/qa_scope_ads.png');

    // 过渡帧: 半开镜应是"部分遮黑 + 更强畸变"的中间态
    await read("player.ads=false; VM.adsBlend=0;");
    await sleep(250);
    await read("player.ads=true;");
    await sleep(300);
    const scopeMid = await scopeState();
    assert.ok(scopeMid.ads > 0.05 && scopeMid.ads < 0.95, '过渡帧应在开镜过程中: ' + JSON.stringify(scopeMid));
    await shot('outputs/qa_scope_transition.png');

    // ---------- ⑤ 无着色器/运行期报错 ----------
    assert.deepEqual(exceptions, [], 'no runtime exceptions');
    const shaderErrs = consoleErrors.filter(s => /shader|WebGLProgram|GLSL/i.test(s));
    assert.deepEqual(shaderErrs, [], 'no shader compile errors: ' + shaderErrs.join('\n'));

    console.log('PASS optic-feel');
    console.log('  ① 红点 | 腰射偏移 ' + hipMag.toFixed(5) + ' m, 随时间漂移 ' +
      (Math.abs(hip1.dx - hip2.dx) + Math.abs(hip1.dy - hip2.dy)).toFixed(5));
    console.log('  ② 开镜 | 偏移 ' + adsMag.toFixed(5) + ' (收敛到 ' + Math.round(adsMag / hipMag * 100) + '%)');
    console.log('  ③ 全息 | ' + holo.kind + ' 分划可见, 开镜漂移 ' + (Math.abs(holo.dx) + Math.abs(holo.dy)).toFixed(5));
    console.log('  ④ 镜内 | 腰射 uAds=' + scopeHip.ads + ' uEye=' + scopeHip.uEye +
      ' → 开镜 uAds=' + scopeAds.ads + ' uEye=' + scopeAds.uEye + ' | 过渡 uAds=' + scopeMid.ads);
  } finally {
    await rpc('Target.disposeBrowserContext', { browserContextId });
    socket.close();
    if (chrome) chrome.kill();
  }
}

run().catch(e => { console.error('FAIL optic-feel:', e.message); process.exitCode = 1; });
