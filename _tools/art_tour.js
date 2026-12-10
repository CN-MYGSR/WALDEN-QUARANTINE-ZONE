'use strict';
// Art-pass visual tour: forces clear weather, deploys, teleports the local
// player to a representative viewpoint and captures one PNG per map.
const http = require('http'), fs = require('fs'), path = require('path'), WS = require('./ws'), { spawn } = require('child_process');
const PORT = 9875, URL = 'http://127.0.0.1:8124/index.html';
const sleep = ms => new Promise(r => setTimeout(r, ms));

const MAPS = [
  { idx: 0, id: 'bfruins', pos: [-26, 18], yaw: Math.PI * 0.72 },
  { idx: 2, id: 'port', pos: [-24, -10], yaw: Math.PI * 0.5 },
  { idx: 3, id: 'airport', pos: [-30, 0], yaw: -Math.PI * 0.5 },
];

(async () => {
  const ud = path.join(require('os').tmpdir(), 'arttour_' + Date.now());
  const proc = spawn('C:/Program Files/Google/Chrome/Application/chrome.exe', [
    '--headless=new', '--remote-debugging-port=' + PORT, '--user-data-dir=' + ud,
    '--window-size=1280,720', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
    '--enable-unsafe-swiftshader', '--use-gl=angle', '--use-angle=swiftshader', '--mute-audio', 'about:blank'
  ], { stdio: 'ignore' });
  await sleep(2500);
  let list = null;
  for (let i = 0; i < 40; i++) {
    try {
      list = await new Promise((res, rej) => http.get('http://127.0.0.1:' + PORT + '/json/list', r => { let d = ''; r.on('data', c => d += c); r.on('end', () => res(JSON.parse(d))); }).on('error', rej));
      if (list && list.length) break;
    } catch (e) { await sleep(500); }
  }
  const page = (list || []).find(t => t.type === 'page');
  if (!page) { console.log('NO_PAGE'); proc.kill(); process.exit(1); }
  const ws = new WS(page.webSocketDebuggerUrl, { perMessageDeflate: false });
  let id = 0; const pend = {};
  ws.on('message', m => { const j = JSON.parse(m); if (j.id && pend[j.id]) pend[j.id](j); });
  await new Promise(r => ws.on('open', r));
  const rpc = (me, pa) => new Promise(r => { const i = ++id; pend[i] = r; ws.send(JSON.stringify({ id: i, method: me, params: pa || {} })); });
  const ev = async e => { const o = await rpc('Runtime.evaluate', { expression: e, returnByValue: true, awaitPromise: true }); return o.result && o.result.result ? o.result.result.value : JSON.stringify(o); };
  await rpc('Page.enable'); await rpc('Runtime.enable');
  await rpc('Page.addScriptToEvaluateOnNewDocument', { source: `localStorage.setItem('sf_autodeploy','1'); try{ Math.random=()=>0.02; }catch(e){}` });

  for (const m of MAPS) {
    await ev(`localStorage.setItem('sf_campaign','${m.idx}')`);
    await rpc('Page.navigate', { url: URL });
    await sleep(12000);
    await ev(`(function(){try{ if(el('menu')) el('menu').classList.add('hidden'); selectedSpawn=-1; deployPlayer(); return 'ok'; }catch(e){ return 'ERR '+e.message; }})()`);
    await sleep(1500);
    await ev(`(function(){try{ player.pos.x=${m.pos[0]}; player.pos.z=${m.pos[1]}; player.yaw=${m.yaw}; player.viewYaw=${m.yaw}; player.pitch=0; player.viewPitch=0; return 'tp'; }catch(e){ return 'ERR '+e.message; }})()`);
    await sleep(1800);
    const o = await rpc('Page.captureScreenshot', { format: 'png' });
    if (o.result && o.result.data) fs.writeFileSync(path.join(__dirname, '..', 'outputs', 'art_' + m.id + '.png'), Buffer.from(o.result.data, 'base64'));
    console.log('captured', m.id, await ev(`JSON.stringify({w:CAMPAIGN.id, weather:WEATHER, mode:WEATHER_MODE, x:Math.round(player.pos.x), z:Math.round(player.pos.z)})`));
  }
  ws.close(); try { proc.kill(); } catch (e) { }
  process.exit(0);
})().catch(e => { console.error(e.stack || e.message); process.exit(1); });
