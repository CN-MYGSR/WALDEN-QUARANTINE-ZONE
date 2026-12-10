'use strict';
// node _tools/ammo_probe.js [local game URL] [existing Chrome debugging URL]
// The probe owns its incognito context and leaves existing tabs and saves alone.
const assert = require('node:assert/strict');
const path = require('node:path');
const {spawn} = require('node:child_process');
const {setTimeout: sleep} = require('node:timers/promises');
const game = new URL(process.argv[2] || 'http://127.0.0.1:8123/');
let ownChrome;

async function debuggerUrl() {
  if(process.argv[3]){
    const version=await (await fetch(new URL('/json/version',process.argv[3]))).json();
    return version.webSocketDebuggerUrl;
  }
  const profile=path.join(__dirname,'..','outputs','ammo-probe-browser');
  ownChrome=spawn('C:/Program Files/Google/Chrome/Application/chrome.exe',
    ['--headless=new','--remote-debugging-port=0','--user-data-dir='+profile,'--no-first-run',
     '--no-default-browser-check','--mute-audio','about:blank'],{stdio:['ignore','ignore','pipe'],windowsHide:true});
  return new Promise((ok,fail)=>{
    const timer=setTimeout(()=>fail(Error('Chrome did not start its debugger')),20000);
    ownChrome.once('error',e=>{clearTimeout(timer);fail(e);});
    ownChrome.once('exit',()=>{clearTimeout(timer);fail(Error('Chrome exited before debugger became ready'));});
    ownChrome.stderr.on('data',chunk=>{
      const url=/DevTools listening on (ws:\/\/\S+)/.exec(String(chunk))?.[1];
      if(url){clearTimeout(timer);ok(url);}
    });
  });
}

async function run() {
  const socket = new WebSocket(await debuggerUrl());
  await new Promise((ok, fail) => { socket.onopen = ok; socket.onerror = fail; });
  let seq = 0;
  const pending = new Map();
  socket.onmessage = ({data}) => {
    const reply = JSON.parse(data), task = pending.get(reply.id);
    if (!task) return;
    pending.delete(reply.id);
    reply.error ? task.fail(Error(reply.error.message)) : task.ok(reply.result);
  };
  function rpc(method, params = {}, sessionId) {
    return new Promise((ok, fail) => {
      pending.set(++seq, {ok, fail});
      socket.send(JSON.stringify({id:seq, method, params, sessionId}));
    });
  }
  const {browserContextId} = await rpc('Target.createBrowserContext');
  try {
    const {targetId} = await rpc('Target.createTarget', {browserContextId, url:'about:blank'});
    const {sessionId} = await rpc('Target.attachToTarget', {targetId, flatten:true});
    const page = (method, params) => rpc(method, params, sessionId);
    async function read(expression) {
      const result = await page('Runtime.evaluate', {expression, returnByValue:true, userGesture:true});
      if (result.exceptionDetails) throw Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
      return result.result.value;
    }
    await page('Page.enable');
    await page('Network.enable');
    await page('Network.setBlockedURLs', {urls:['*://gamesvibe.app/*','*://vibe.lumigrav.space/*']});
    await page('Page.addScriptToEvaluateOnNewDocument', {source:
      "window.VibeHubWorkshop={beforeStart:Promise.resolve(),markGameReady(){}};" +
      "const frame=requestAnimationFrame.bind(window);window.requestAnimationFrame=f=>f.name==='loop'?0:frame(f);"
    });
    await page('Page.navigate', {url:new URL('index.html', game).href});
    const end = Date.now()+45000;
    while (!await read("document.readyState==='complete'&&typeof INVGRID!=='undefined'&&typeof el('startBtn').onclick==='function'").catch(()=>false)) {
      if (Date.now()>end) throw Error('game boot timed out');
      await sleep(100);
    }
    // Each assertion runs against the loaded game's definitions. Stepping the reload
    // completion directly keeps the test independent of rendering speed and bot AI.
    const scenarios = await read('('+checkScenarios.toString()+')()');
    for (const [label,actual,expected] of scenarios) {
      assert.deepEqual(actual,expected,label);
      console.log('PASS '+label);
    }
    console.log(scenarios.length+' ammunition checks passed');
  } finally {
    await rpc('Target.disposeBrowserContext',{browserContextId});
    socket.close();
  }
}

function checkScenarios() {
  const results=[];
  const check=(label,actual,expected)=>results.push([label,actual,expected]);
  const m1911Cal=ammoCaliberOf('m1911'), pistolAp=ammoCalKey(m1911Cal,ammoNearestTier(m1911Cal,4));
  const migrated=normalizeMeta({seeded:true,seed2:true,owned:{m1911:1,ammo_ap:2},loot:{ammo_ap:1},
    loadout:{primary:'m1911',ammo:['ammo_ap','']}});
  normalizeMeta(migrated);
  check('legacy handgun boxes and selection migrate once',
    [migrated.owned[pistolAp],migrated.loot[pistolAp],migrated.loadout.ammo[0],migrated.owned.ammo_ap||0],
    [2,1,pistolAp,0]);
  const rifleAp=ammoCalKey('556x45',ammoNearestTier('556x45',3));
  const legacyMixed=normalizeMeta({seeded:true,seed2:true,owned:{m4:1,m1911:1,ammo_m995:3},
    loadout:{primary:'m4',secondary:'m1911',ammo:['ammo_m995']}});
  check('old rifle stock retains its grade and quantity', [legacyMixed.owned[rifleAp],legacyMixed.loadout.ammo], [3,[rifleAp]]);
  check('all weapon families have compatible boxes', Object.keys(WPN_DEFS).every(k=>{
    const cal=ammoCaliberOf(k); return AMMO_DEFS[ammoKeyOfCaliber(cal)].cal===cal;
  }),true);
  check('weapons map to real calibers',
    ['m1911','glock18','mp5','m1carb','m4','mortar','kar98','mosin','ak74m'].map(ammoCaliberOf),
    ['45acp','9x19','9x19','30carb','556x45','mortar','792x57','762x54r','545x39']);
  const starterAmmo=ammoKeyOfCaliber(ammoCaliberOf(META.loadout.primary));
  if(!(META.owned[starterAmmo]>0||META.loot[starterAmmo]>0)) META.owned[starterAmmo]=1;
  META.loadout.ammo=[starterAmmo];
  const plan0=plannedAmmo();
  check('new loadout uses only matching starter stock',
    [!!plan0.length, plan0.every(k=>AMMO_DEFS[k].cal===ammoCaliberOf(META.loadout.primary))],[true,true]);
  buildDeployConsumables();
  const row=document.querySelector('#deployAmmoList [data-ammo-key]');
  const quickKey=row.dataset.ammoKey;
  const prepCash=META.wallet, prepStock=ammoStock(quickKey), prepPlan=plannedAmmo().length;
  row.querySelector('[data-ammo-buy]').click();
  check('deployment quick purchase charges once and adds one carried box',
    [META.wallet,ammoStock(quickKey),plannedAmmo().length],[prepCash-AMMO_DEFS[quickKey].price,prepStock+1,prepPlan+1]);
  Object.assign(META.owned,{m4:1,m1911:1,ammo_556x45_std:32,ammo_9x19_std:3});
  Object.assign(META.loadout,{primary:'m4',secondary:'m1911',pack:'packSmall',chest:'',ammo:Array(40).fill('ammo_556x45_std')});
  const cap=deployAmmoCapacity();
  check('overbooked loadout is bounded by pack size',plannedAmmo().length,cap);
  META.loadout.ammo=['ammo_556x45_std','ammo_556x45_std','ammo_556x45_std','ammo_9x19_std'];
  META.mags['556x45']=2; META.loadout.mags['556x45']=2;
  META.mags['9x19']=1; META.loadout.mags['9x19']=1;
  el('startBtn').click();
  consumeRaidStart(); selectedSpawn=-1; deployPlayer();
  check('deployment consumes only selected stock and keeps both chambers empty',
    [RUN.loot.ammo_556x45_std,RUN.loot.ammo_9x19_std,META.owned.ammo_556x45_std,META.owned.ammo_9x19_std,player.slots.map(w=>[w.mag,w.reserve])],
    [3,1,29,2,[[0,0],[0,0]]]);
  VM.state='idle'; const rifle=player.curW;
  // ---- 实体弹匣 (69_mags): 部署发空匣, 换弹换的是弹匣 ----
  check('部署按口径发下空弹匣', [RUN.mags.length>=2,RUN.mags.every(m=>m.rounds===0)],[true,true]);
  check('拆盒得到散装子弹(按弹种保存)', [loadAmmoFromBag('ammo_9x19_std'),bagCount('ammo_9x19_std'),RUN.loose.ammo_9x19_std||0],[true,0,30]);
  const complete=()=>{for(let i=0;i<100;i++) if(VM.state==='reload') updateViewModel(.05,player);};
  check('有备用匣才能换弹', [tryReload(false),VM.state],[true,'reload']);
  complete();
  check('备用匣是空的 → 换上去也没子弹', [rifle.mag,rifle.reserve],[0,0]);
  check('换弹后枪里插着弹匣', [!!rifle.magLoaded], [true]);
  RUN.mags=[]; VM.state='idle'; rifle.mag=0; rifle.magLoaded=false;
  check('没有弹匣时拒绝换弹', [tryReload(false),VM.state],[false,'idle']);
  const cash=META.wallet;
  switchSlot(1); VM.state='idle'; player._raidUseCdT=-99;
  check('弹药商店: 武器口径不符不卖', [buyAmmoPack('ammo_556x45_std'),META.wallet],[false,cash]);
  switchSlot(0); VM.state='idle'; player._raidUseCdT=-99;
  check('弹药商店: 买到的是一整盒(进背包)', [buyAmmoPack('ammo_556x45_std'),(RUN.loot.ammo_556x45_std||0)>=1,META.wallet<cash],[true,true,true]);
  RUN._loadoutApplied=false; RUN.loot={ammo_9x19_std:cap-3};
  META.owned.ammo_556x45_std=2; META.loot.ammo_556x45_std=4;
  META.loadout.ammo=Array(8).fill('ammo_556x45_std');
  applyDeployLoadout(); applyDeployLoadout();
  check('actual transfer respects free space, uses looted stock and never charges twice',
    [bagUsed(),bagCount('ammo_556x45_std'),META.owned.ammo_556x45_std,META.loot.ammo_556x45_std],[cap,3,0,3]);
  return results;
}

run().catch(error=>{console.error(error);process.exitCode=1;}).finally(()=>ownChrome?.kill());
