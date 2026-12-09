'use strict';
const http=require('http'),fs=require('fs'),path=require('path'),WS=require('./ws'),{spawn}=require('child_process');
const PORT=9901,URL=process.argv[2],OUT=process.argv[3]; const sleep=ms=>new Promise(r=>setTimeout(r,ms));
(async()=>{
 const ud=path.join(require('os').tmpdir(),'sheet_'+Date.now());
 const proc=spawn('C:/Program Files/Google/Chrome/Application/chrome.exe',['--headless=new','--remote-debugging-port='+PORT,'--user-data-dir='+ud,'--window-size=1300,800','--disable-gpu','--no-first-run','--no-default-browser-check','--enable-unsafe-swiftshader','--use-gl=angle','--use-angle=swiftshader','--mute-audio','about:blank'],{stdio:'ignore'});
 await sleep(2500); let list=null;
 for(let i=0;i<30;i++){try{list=await new Promise((res,rej)=>http.get('http://127.0.0.1:'+PORT+'/json/list',r=>{let d='';r.on('data',c=>d+=c);r.on('end',()=>res(JSON.parse(d)))}).on('error',rej));if(list&&list.length)break;}catch(e){await sleep(500)}}
 const page=(list||[]).find(t=>t.type==='page');
 const ws=new WS(page.webSocketDebuggerUrl,{perMessageDeflate:false});
 let id=0,pend={};
 ws.on('message',m=>{const j=JSON.parse(m);if(j.id&&pend[j.id])pend[j.id](j);if(j.method==='Runtime.exceptionThrown')console.error('EXC',(j.params.exceptionDetails.exception||{}).description||j.params.exceptionDetails.text)});
 await new Promise(r=>ws.on('open',r));
 const rpc=(me,pa)=>new Promise(r=>{const i=++id;pend[i]=r;ws.send(JSON.stringify({id:i,method:me,params:pa||{}}))});
 const ev=async e=>{const o=await rpc('Runtime.evaluate',{expression:e,returnByValue:true});return o.result&&o.result.result?o.result.result.value:JSON.stringify(o)};
 await rpc('Page.enable');await rpc('Runtime.enable');
 await rpc('Page.navigate',{url:URL});
 for(let i=0;i<60;i++){await sleep(500);if(await ev('window.__ready===true'))break;}
 await sleep(600);
 // Save the composited data URL (labels included)
 const dataUrl=await ev('window.__png||""');
 if(dataUrl&&dataUrl.startsWith('data:image/png')){
   fs.writeFileSync(OUT,Buffer.from(dataUrl.split(',')[1],'base64'));
   console.log('saved(composited)',OUT,fs.statSync(OUT).size);
 }else{
   const o=await rpc('Page.captureScreenshot',{format:'png'});
   if(o.result&&o.result.data)fs.writeFileSync(OUT,Buffer.from(o.result.data,'base64'));
   console.log('saved(screenshot)',OUT);
 }
 ws.close();proc.kill();process.exit(0);
})().catch(e=>{console.error(e.stack||e.message);process.exit(1)});
