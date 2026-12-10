'use strict';
// Verify that each equipped weapon gets the intended GLB shell.
const http=require('http'),path=require('path'),WS=require('./ws'),{spawn}=require('child_process');
const PORT=9906;
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const KEYS=process.argv.slice(2);
(async()=>{
 const ud=path.join(require('os').tmpdir(),'map_'+Date.now());
 const proc=spawn('C:/Program Files/Google/Chrome/Application/chrome.exe',['--headless=new','--remote-debugging-port='+PORT,'--user-data-dir='+ud,'--window-size=1280,760','--disable-gpu','--no-first-run','--no-default-browser-check','--enable-unsafe-swiftshader','--use-gl=angle','--use-angle=swiftshader','--mute-audio','about:blank'],{stdio:'ignore'});
 await sleep(2500); let list=null;
 for(let i=0;i<30;i++){try{list=await new Promise((res,rej)=>http.get('http://127.0.0.1:'+PORT+'/json/list',r=>{let d='';r.on('data',c=>d+=c);r.on('end',()=>res(JSON.parse(d)))}).on('error',rej));if(list&&list.length)break;}catch(e){await sleep(500)}}
 const page=(list||[]).find(t=>t.type==='page');
 const ws=new WS(page.webSocketDebuggerUrl,{perMessageDeflate:false});
 let id=0,pend={};
 ws.on('message',m=>{const j=JSON.parse(m);if(j.id&&pend[j.id])pend[j.id](j)});
 await new Promise(r=>ws.on('open',r));
 const rpc=(me,pa)=>new Promise(r=>{const i=++id;pend[i]=r;ws.send(JSON.stringify({id:i,method:me,params:pa||{}}))});
 const ev=async e=>{const o=await rpc('Runtime.evaluate',{expression:e,returnByValue:true,awaitPromise:true});if(o.result&&o.result.exceptionDetails)return 'EXC '+((o.result.exceptionDetails.exception||{}).description||'');return o.result&&o.result.result?o.result.result.value:JSON.stringify(o)};
 await rpc('Page.enable');await rpc('Runtime.enable');
 await rpc('Page.navigate',{url:'http://127.0.0.1:8123/index.html'}); await sleep(12000);
 await ev(`(function(){try{el('menu').classList.add('hidden');startMatch();showDeploy(false);selectedSpawn=-1;deployPlayer();return 'ok'}catch(e){return 'ERR '+e.message}})()`);
 await sleep(2000);
 for(let i=0;i<20;i++){ if(await ev('window.GUN_GLB&&window.GUN_GLB.ready')) break; await sleep(400); }
 const keys=KEYS.length?KEYS:JSON.parse(await ev(`JSON.stringify(Object.keys(WPN_DEFS))`));
 for(const k of keys){
   await ev(`window.__glbDbg=null`);
   await ev(`(function(){ try{ player.curW=player.curW||{}; player.curW.key='${k}'; }catch(e){} vmEquip('${k}',player.team); return 1; })()`);
   await sleep(220);
   const d=await ev(`JSON.stringify({vmKey:VM.key,model:(window.__glbDbg&&window.__glbDbg.id)||null})`);
   console.log(k, d);
 }
 ws.close();proc.kill();process.exit(0);
})().catch(e=>{console.error(e.stack||e.message);process.exit(1)});
