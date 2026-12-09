'use strict';
// 音频自检: 初始化 AudioSys, 依次触发每种程序化音效, 用 AnalyserNode 检查
// 是否真的产生了非静音波形, 并记录峰值/RMS。不是“听感”验收，但能抓出
// 断链、静音、异常和包络完全错误。
const http = require('http'), path = require('path'), WS = require('./ws'), { spawn } = require('child_process');
const PORT = 9891, URL = 'http://127.0.0.1:8123/index.html';
const sleep = ms => new Promise(r => setTimeout(r, ms));

(async () => {
  const ud = path.join(require('os').tmpdir(), 'audioprobe_' + Date.now());
  const proc = spawn('C:/Program Files/Google/Chrome/Application/chrome.exe', [
    '--headless=new', '--remote-debugging-port=' + PORT, '--user-data-dir=' + ud,
    '--window-size=800,600', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
    '--enable-unsafe-swiftshader', '--use-gl=angle', '--use-angle=swiftshader',
    '--mute-audio', '--autoplay-policy=no-user-gesture-required', 'about:blank'
  ], { stdio: 'ignore' });
  await sleep(2500);
  let list = null;
  for (let i = 0; i < 30; i++) {
    try { list = await new Promise((res, rej) => http.get('http://127.0.0.1:' + PORT + '/json/list', r => { let d = ''; r.on('data', c => d += c); r.on('end', () => res(JSON.parse(d))); }).on('error', rej)); if (list && list.length) break; } catch (e) { await sleep(500); }
  }
  const page = (list || []).find(t => t.type === 'page');
  const ws = new WS(page.webSocketDebuggerUrl, { perMessageDeflate: false });
  let id = 0; const pend = {};
  ws.on('message', m => { const j = JSON.parse(m); if (j.id && pend[j.id]) pend[j.id](j); });
  await new Promise(r => ws.on('open', r));
  const rpc = (me, pa) => new Promise(r => { const i = ++id; pend[i] = r; ws.send(JSON.stringify({ id: i, method: me, params: pa || {} })); });
  const ev = async e => {
    const o = await rpc('Runtime.evaluate', { expression: e, returnByValue: true, awaitPromise: true });
    if (o.result && o.result.exceptionDetails) return 'EXC ' + ((o.result.exceptionDetails.exception || {}).description || o.result.exceptionDetails.text || '').split('\n')[0];
    return o.result && o.result.result ? o.result.result.value : JSON.stringify(o);
  };
  await rpc('Page.enable'); await rpc('Runtime.enable');
  await rpc('Page.navigate', { url: URL });
  await sleep(10000);
  console.log('init:', await ev(`(function(){try{AudioSys.init(); const ac=AudioSys.ac(); const an=ac.createAnalyser(); an.fftSize=2048; AudioSys.masterOut().connect(an); window.__an=an; return JSON.stringify({state:ac.state, rate:ac.sampleRate, hasRev:!!ac.createConvolver});}catch(e){return 'ERR '+e.message}})()`));
  const measure = async (expr) => {
    const r = await ev(`(async function(){try{${expr}; await new Promise(r=>setTimeout(r,180)); const a=window.__an,buf=new Float32Array(a.fftSize); a.getFloatTimeDomainData(buf); let p=0,s=0; for(const x of buf){p=Math.max(p,Math.abs(x)); s+=x*x;} return JSON.stringify({peak:+p.toFixed(4),rms:+Math.sqrt(s/buf.length).toFixed(4)});}catch(e){return 'ERR '+e.message}})()`);
    return r;
  };
  const cases = [
    ['rifle', `AudioSys.gunshot('rifle',0,0)`],
    ['sniper', `AudioSys.gunshot('sniper',0,0)`],
    ['smg', `AudioSys.gunshot('smg',20,-0.4)`],
    ['pistol', `AudioSys.gunshot('pistol',0,0)`],
    ['mg-far', `AudioSys.gunshot('mg',120,0.5)`],
    ['explosion', `AudioSys.explosion(0)`],
    ['cannon', `AudioSys.cannon(30,0.2)`],
    ['footstep', `AudioSys.footstep(false,0)`],
    ['footstep-run', `AudioSys.footstep(true,0)`],
    ['metalSlide', `AudioSys.metalSlide(0.3,0.14,700,1500)`],
    ['click-ui', `AudioSys.click(2400,0.3,0.04)`],
    ['click-body', `AudioSys.click(520,0.4,0.06)`],
    ['ping', `AudioSys.ping()`],
    ['whizz', `AudioSys.whizz()`],
    ['ricochet', `AudioSys.ricochet(8)`],
    ['hurt', `AudioSys.hurt()`],
    ['hitmark-kill', `AudioSys.hitmarkSnd(true)`],
    ['nade-bounce', `AudioSys.nadeBounce(6)`],
    ['mortar', `AudioSys.mortarThunk(30)`],
  ];
  for (const [name, expr] of cases) console.log(name, await measure(expr));
  console.log('engine:', await ev(`(function(){try{const e=AudioSys.createEngine('tank'); e.update(60,0.2); setTimeout(()=>e.stop(),120); return 'ok';}catch(e){return 'ERR '+e.message}})()`));
  console.log('hearing:', await ev(`(function(){try{AudioSys.setHearing({range:67,amp:1.3,ambient:0.5}); const v=AudioSys.duckLevel(); AudioSys.setDuck(0.42); const d=AudioSys.duckLevel(); AudioSys.setDuck(1); AudioSys.setHearing(null); return JSON.stringify({base:v,ducked:d});}catch(e){return 'ERR '+e.message}})()`));
  ws.close(); proc.kill(); process.exit(0);
})().catch(e => { console.error(e.stack || e.message); process.exit(1); });
