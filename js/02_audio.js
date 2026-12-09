'use strict';
// =====================================================================
// 程序化音效引擎 (Web Audio)
// ---------------------------------------------------------------------
// 这里不是采样播放器，也不是 MIDI 文件：所有枪声、脚步、金属、爆炸、
// UI 点击和环境底噪都由振荡器 + 噪声 + 滤波器实时合成。2026-12-07 的
// 改版把它从“单层振荡器提示音”升级成带瞬态/body/机械层/混响发送的
// 多层合成器；接口保持与旧版完全一致，所有调用点无需修改。
// =====================================================================
const AudioSys = (() => {
let ctx=null, master=null, comp=null, noiseBuf=null, duckG=null;
let sfxBus=null, ambBus=null, revSend=null, revReturn=null;
let inited=false;
// 听力档案 (由 29_menus 部署时按耳机写入, 见 HEADSET_DEFS)
//   range   脚步可听距离(米); 0 = 默认 40m
//   amp     脚步 / 开火声放大倍数
//   ambient 环境音保留比例, 越小越安静
let HEAR={ range:0, amp:1, ambient:1 };

// ---------- 基础工具 ----------
function init(){
if(inited) return; inited=true;
ctx = new (window.AudioContext||window.webkitAudioContext)();
comp = ctx.createDynamicsCompressor();
comp.threshold.value=-16; comp.knee.value=8; comp.ratio.value=5; comp.attack.value=0.002; comp.release.value=0.22;
master = ctx.createGain(); master.gain.value = SETTINGS.vol;
// 音效 duck 通道: 配音播放时只压低 comp(音效/环境), 人声走 master, 不受影响
duckG = ctx.createGain(); duckG.gain.value = 1;
comp.connect(duckG); duckG.connect(master); master.connect(ctx.destination);
sfxBus = ctx.createGain(); sfxBus.gain.value=1; sfxBus.connect(comp);
ambBus = ctx.createGain(); ambBus.gain.value = HEAR.ambient; ambBus.connect(comp);
const len = ctx.sampleRate*2;
noiseBuf = ctx.createBuffer(1,len,ctx.sampleRate);
const d = noiseBuf.getChannelData(0);
for(let i=0;i<len;i++) d[i]=Math.random()*2-1;
// 共享卷积混响: 1.6s 指数衰减 + 少量早期反射。所有枪声/爆炸/金属只发送
// 一部分信号进去，既是空间感，也让远处枪声不会变成一条干瘪的噪声。
const irLen = Math.floor(ctx.sampleRate*1.6);
const ir = ctx.createBuffer(2,irLen,ctx.sampleRate);
for(let ch=0;ch<2;ch++){
  const data=ir.getChannelData(ch);
  for(let i=0;i<irLen;i++){
    const t=i/irLen;
    const early=(i<ctx.sampleRate*0.09 && Math.random()<0.004)?(Math.random()*2-1)*0.8:0;
    data[i]=((Math.random()*2-1)*Math.pow(1-t,3.0)*0.9)+early;
  }
}
const conv=ctx.createConvolver(); conv.buffer=ir;
revSend=ctx.createGain(); revSend.gain.value=0.55;
revReturn=ctx.createGain(); revReturn.gain.value=0.45;
revSend.connect(conv); conv.connect(revReturn); revReturn.connect(comp);
startAmbient();
try{ if(ctx.state==='suspended') ctx.resume(); }catch(e){}
}
function setVol(v){ if(master) master.gain.value=v; }
function setDuck(k){ if(duckG) duckG.gain.value=clamp(k,0,1); }
function duckLevel(){ return duckG?duckG.gain.value:1; }
function ac(){ return ctx; }
function masterOut(){ return master; }
function resume(){ if(ctx&&ctx.state==='suspended') ctx.resume(); }
function noiseSrc(){ const s=ctx.createBufferSource(); s.buffer=noiseBuf; s.loop=true; return s; }
function spatial(dist, maxD=180, pw=2){
const g = clamp(1-dist/maxD,0,1);
return { gain: pw===3?g*g*g:g*g, lp: lerp(600, 12000, g) };
}
function amp(g, t, peak, attack, dec, sus=0.0001){
  const a=Math.max(0.0006, attack||0.002);
  g.gain.setValueAtTime(0.0001,t);
  g.gain.linearRampToValueAtTime(Math.max(0.0002,peak),t+a);
  if(dec>0) g.gain.exponentialRampToValueAtTime(Math.max(sus,0.0001),t+a+dec);
}
function sendRev(node, amount){
  if(!revSend||!amount || amount<=0) return;
  const g=ctx.createGain(); g.gain.value=amount;
  node.connect(g); g.connect(revSend);
}
function makeBus(dist=0, pan=0, maxD=240, pw=2){
  const sp=spatial(dist,maxD,pw);
  if(sp.gain<0.018) return null;
  const out=ctx.createGain(); out.gain.value=1;
  const lp=ctx.createBiquadFilter(); lp.type='lowpass'; lp.frequency.value=sp.lp; lp.Q.value=0.2;
  out.connect(lp);
  let tail=lp;
  if(ctx.createStereoPanner){
    const p=ctx.createStereoPanner(); p.pan.value=clamp(pan,-1,1);
    lp.connect(p); p.connect(comp); tail=p;
  } else lp.connect(comp);
  return { out, sp, tail };
}
function noiseHit(t, dur, type, freq, q, peak, dest, opt={}){
  if(!dest) return null;
  const src=noiseSrc();
  const f=ctx.createBiquadFilter(); f.type=type;
  f.frequency.setValueAtTime(Math.max(20,freq),t); if(q) f.Q.value=q;
  if(opt.freqEnd) f.frequency.exponentialRampToValueAtTime(Math.max(20,opt.freqEnd),t+Math.max(0.005,dur));
  const g=ctx.createGain(); amp(g,t,peak,opt.attack||0.0015,dur);
  src.connect(f); f.connect(g); g.connect(dest);
  src.start(t); src.stop(t+dur+0.04);
  if(opt.rev) sendRev(g,opt.rev);
  return g;
}
function oscHit(t, type, f0, f1, dur, peak, dest, opt={}){
  if(!dest) return null;
  const o=ctx.createOscillator(); o.type=type;
  o.frequency.setValueAtTime(Math.max(12,f0),t);
  if(f1) o.frequency.exponentialRampToValueAtTime(Math.max(12,f1),t+Math.max(0.01,dur));
  const g=ctx.createGain(); amp(g,t,peak,opt.attack||0.002,dur);
  o.connect(g); g.connect(dest);
  o.start(t); o.stop(t+dur+0.05);
  if(opt.rev) sendRev(g,opt.rev);
  return g;
}

// ---------- 枪声 ----------
// crack: 枪口激波高频, body: 低频推力, bodyDur: 低频衰减, mech: 枪机/闭锁,
// tail: 空间尾巴。不同枪的数值刻意拉开，避免所有枪都像同一把。
const GUNS={
  rifle:{ crack:5200, body:142, bodyDur:0.13, mech:0.18, mechF:2600, tail:0.55, v:0.95, maxD:240 },
  sniper:{ crack:4100, body:92,  bodyDur:0.24, mech:0.12, mechF:1900, tail:1.25, v:1.18, maxD:330 },
  smg:{ crack:6600, body:205, bodyDur:0.075,mech:0.22, mechF:3200, tail:0.34, v:0.62, maxD:170 },
  pistol:{ crack:7200, body:238, bodyDur:0.07, mech:0.25, mechF:3500, tail:0.4,  v:0.55, maxD:140 },
  mg:{ crack:4700, body:128, bodyDur:0.11, mech:0.16, mechF:2200, tail:0.7,  v:0.86, maxD:260 }
};
function gunshot(type, dist=0, pan=0){
  if(!inited) return; resume();
  const cfg=GUNS[type]||GUNS.rifle;
  const bus=makeBus(dist,pan,cfg.maxD,3);
  if(!bus) return;
  const t0=ctx.currentTime;
  const self=dist<1.5?1.28:1;
  const hear=HEAR.amp||1;
  const v=cfg.v*self*hear;
  const near=clamp(1-dist/90,0,1);
  // 1) 枪口激波 + 高频“啪”
  noiseHit(t0,0.05,'highpass',cfg.crack,0.6,v*0.9,bus.out,{attack:0.0008,rev:0.10});
  noiseHit(t0,0.085,'bandpass',cfg.crack*0.48,0.85,v*0.42,bus.out,{attack:0.001,rev:0.28});
  // 2) 低频推力
  oscHit(t0,'sine',cfg.body,Math.max(38,cfg.body*0.24),cfg.bodyDur,v*0.92,bus.out,{rev:0.22});
  noiseHit(t0,cfg.bodyDur*1.3,'lowpass',Math.max(180,cfg.body*4.2),0.6,v*0.58,bus.out,{attack:0.002,rev:0.18});
  // 3) 枪机/闭锁: 只给近处，远距离被空间吃掉
  if(near>0.12){
    noiseHit(t0+0.016,0.028,'bandpass',cfg.mechF,2.4,v*cfg.mech*near,bus.out,{attack:0.001,rev:0.04});
    oscHit(t0+0.017,'triangle',cfg.mechF*0.55,cfg.mechF*0.4,0.035,v*cfg.mech*0.22*near,bus.out,{rev:0.02});
  }
  // 4) 空间尾巴: 近处短、远处长
  const tailDur=cfg.tail*(0.55+(1-near)*0.8);
  noiseHit(t0+0.025,tailDur,'lowpass',Math.min(1400,cfg.body*7),0.45,v*0.14,bus.out,{attack:0.04,rev:0.7});
  // 5) 远处双拍回声 (保留旧版“旷野枪声”的层次，但只做两层轻量)
  if(dist>55){
    const far=clamp((dist-55)/220,0,1);
    for(let i=0;i<2;i++){
      noiseHit(t0+0.07+far*0.16+i*0.11,0.16,'lowpass',lerp(1100,260,far)*(1-i*0.3),0.5,v*0.10*(1-i*0.3),bus.out,{attack:0.02,rev:0.5});
    }
  }
  sendRev(bus.out,0.16+(1-near)*0.18);
}

// ---------- 爆炸 / 炮击 ----------
function explosion(dist=0){
  if(!inited) return;
  const bus=makeBus(dist,0,460,2); if(!bus) return;
  const t0=ctx.currentTime;
  const hear=HEAR.ambient||1;
  oscHit(t0,'sine',78,22,0.95,1.25*bus.sp.gain*hear,bus.out,{rev:0.55});
  noiseHit(t0,0.06,'highpass',1600,0.6,0.45*bus.sp.gain*hear,bus.out,{attack:0.001,rev:0.15});
  noiseHit(t0,1.15,'lowpass',2600,0.4,0.95*bus.sp.gain*hear,bus.out,{attack:0.015,rev:0.65,freqEnd:140});
  noiseHit(t0+0.02,0.5,'bandpass',700,0.5,0.32*bus.sp.gain*hear,bus.out,{attack:0.01,rev:0.4});
  // 碎片与土块: 几颗短促的颗粒
  for(let i=0;i<5;i++){
    noiseHit(t0+0.06+Math.random()*0.55,0.05+Math.random()*0.06,'bandpass',rand(700,2400),1.6,rand(0.04,0.12)*bus.sp.gain*hear,bus.out,{rev:0.25});
  }
  sendRev(bus.out,0.35);
}
function cannon(dist=0,pan=0){
  if(!inited) return; resume();
  const bus=makeBus(dist,pan,560,2); if(!bus) return;
  const t0=ctx.currentTime;
  const v=bus.sp.gain*(HEAR.ambient||1);
  oscHit(t0,'sine',92,24,0.8,1.7*v,bus.out,{rev:0.5});
  noiseHit(t0,0.06,'highpass',1300,0.7,0.6*v,bus.out,{attack:0.001,rev:0.2});
  noiseHit(t0,1.05,'lowpass',4200,0.35,1.25*v,bus.out,{attack:0.012,rev:0.6,freqEnd:150});
  noiseHit(t0+0.03,0.4,'bandpass',620,0.55,0.45*v,bus.out,{rev:0.35});
  sendRev(bus.out,0.4);
}
function mortarThunk(dist=0){
  if(!inited) return;
  const bus=makeBus(dist,0,320,2); if(!bus) return;
  const t0=ctx.currentTime;
  const v=bus.sp.gain;
  oscHit(t0,'sine',168,48,0.22,0.85*v,bus.out,{rev:0.2});
  noiseHit(t0,0.08,'lowpass',900,0.6,0.5*v,bus.out,{attack:0.002,rev:0.12});
  noiseHit(t0+0.012,0.12,'bandpass',1250,3.2,0.18*v,bus.out,{rev:0.18});
}
function flakPop(dist=0){
  if(!inited) return;
  const bus=makeBus(dist,0,320,2); if(!bus) return;
  const t0=ctx.currentTime;
  const v=bus.sp.gain*(HEAR.ambient||1);
  noiseHit(t0,0.035,'highpass',2200,0.7,0.55*v,bus.out,{attack:0.001,rev:0.15});
  noiseHit(t0,0.34,'lowpass',1600,0.5,0.48*v,bus.out,{attack:0.006,freqEnd:300,rev:0.35});
  for(let i=0;i<3;i++) noiseHit(t0+0.03+i*0.04,0.04,'bandpass',rand(900,2000),2,0.05*v,bus.out,{rev:0.15});
}

// ---------- 脚步 / 移动 ----------
function stepSurface(){
  if(THEME.lab) return { thump:76, noise:1050, q:0.8, grain:2, grainF:2100, cloth:0.02 };
  if(THEME.snow) return { thump:92, noise:720, q:0.9, grain:5, grainF:2600, cloth:0.012 };
  if(WEATHER==='rain'||WEATHER==='storm') return { thump:86, noise:520, q:1.1, grain:3, grainF:1700, cloth:0.016 };
  if(CAMPAIGN.layout==='port') return { thump:82, noise:640, q:0.9, grain:4, grainF:2300, cloth:0.014 };
  return { thump:88, noise:560, q:1.0, grain:3, grainF:2000, cloth:0.012 };
}
function footstep(run=false, dist=0){
  if(!inited) return;
  // 戴耳机时: 可听距离拉到耳机标称值, 且用线性衰减 —— 让标称范围真的能用满
  const maxD=HEAR.range>0?HEAR.range:40;
  const sp=HEAR.range>0?spatial(dist,maxD,1):spatial(dist,maxD);
  if(sp.gain<0.025) return;
  const t0=ctx.currentTime;
  const s=stepSurface();
  const v=(run?0.19:0.115)*sp.gain*HEAR.amp;
  // 脚跟落地: 低频 + 低频噪声
  oscHit(t0,'sine',s.thump,Math.max(42,s.thump*0.62),run?0.075:0.055,v*0.75,sfxBus,{rev:0.06});
  noiseHit(t0,run?0.09:0.07,'lowpass',s.noise,s.q,v*0.8,sfxBus,{attack:0.003,rev:0.08});
  // 鞋底/碎石颗粒
  const grains=run?s.grain+2:s.grain;
  for(let i=0;i<grains;i++){
    noiseHit(t0+0.006+Math.random()*(run?0.055:0.035),0.018+Math.random()*0.02,'bandpass',s.grainF*rand(0.7,1.5),1.8,v*rand(0.08,0.18),sfxBus,{rev:0.04});
  }
  // 裤腿/装备布料
  noiseHit(t0+0.01,0.06,'highpass',3000,0.7,v*s.cloth,sfxBus,{attack:0.01,rev:0.03});
}
function whizz(){
  if(!inited) return;
  const bus=makeBus(0,rand(-0.4,0.4),999,0); if(!bus) return;
  const t0=ctx.currentTime;
  noiseHit(t0,0.16,'bandpass',5200,4,0.24,bus.out,{attack:0.012,freqEnd:1100,rev:0.18});
  noiseHit(t0+0.01,0.12,'highpass',2600,0.7,0.08,bus.out,{attack:0.02,rev:0.12});
}
function ricochet(dist){
  if(!inited) return;
  const bus=makeBus(dist,rand(-0.5,0.5),100,2); if(!bus) return;
  const t0=ctx.currentTime;
  const v=bus.sp.gain*HEAR.ambient;
  oscHit(t0,'sine',rand(2600,3800),rand(680,980),0.22,0.15*v,bus.out,{rev:0.35});
  oscHit(t0+0.006,'triangle',rand(3900,5200),rand(1100,1600),0.12,0.05*v,bus.out,{rev:0.3});
}

// ---------- 金属 / 交互 ----------
function click(freq=2200, vol=0.25, dur=0.03){
  if(!inited) return;
  const t0=ctx.currentTime;
  const bus=makeBus(0,0,999,0); if(!bus) return;
  const f=clamp(freq,80,12000);
  // 高频机械 tick: 极短噪声 + 小三角波，替代旧版“纯正弦 beep”
  noiseHit(t0,Math.max(0.012,dur),'bandpass',f,3.8,vol*0.72,bus.out,{attack:0.0008,rev:0.03});
  if(f<1100){
    oscHit(t0,'sine',Math.max(55,f*0.32),Math.max(38,f*0.2),Math.max(0.07,dur*2.2),vol*0.55,bus.out,{rev:0.05});
    noiseHit(t0,0.055,'lowpass',750,1,vol*0.35,bus.out,{attack:0.002,rev:0.04});
  } else {
    oscHit(t0,'triangle',f*0.5,f*0.4,Math.max(0.025,dur*1.3),vol*0.16,bus.out,{rev:0.02});
  }
}
function metalSlide(vol=0.2,dur=0.12,f0=900,f1=1600){
  if(!inited) return;
  const t0=ctx.currentTime;
  const bus=makeBus(0,0,999,0); if(!bus) return;
  noiseHit(t0,dur,'bandpass',f0,1.8,vol*0.6,bus.out,{attack:dur*0.16,freqEnd:f1,rev:0.07});
  // 金属共振模: 三个非整数倍泛音让声音像“钢件”而不是“噪声扫频”
  [1,2.37,4.12].forEach((r,i)=>{
    const f=f0*r;
    oscHit(t0+i*0.004,'sine',f,Math.max(60,f*0.92),Math.max(0.05,dur*(1.2-i*0.22)),vol*(0.22/(i+1)),bus.out,{rev:0.12});
  });
}
function ping(){
  if(!inited) return;
  const t0=ctx.currentTime;
  const bus=makeBus(0,rand(-0.2,0.2),999,0); if(!bus) return;
  [0,1,2].forEach((i)=>{
    const f=[5200,7800,10400][i]*rand(0.985,1.015);
    oscHit(t0+i*0.004,'sine',f,f*0.998,0.55/(i+1),0.12/(i+1),bus.out,{rev:0.55});
  });
}

// ---------- 战斗反馈 / 受伤 ----------
function hurt(){
  if(!inited) return;
  const t0=ctx.currentTime;
  const bus=makeBus(0,0,999,0); if(!bus) return;
  // 胸腔闷响 + 短促耳鸣，压低高频，和 UI 点击区分开
  oscHit(t0,'sine',160,62,0.2,0.25,bus.out,{rev:0.12});
  noiseHit(t0,0.16,'lowpass',420,0.7,0.18,bus.out,{attack:0.003,rev:0.08});
  oscHit(t0+0.02,'sine',5600,5200,0.35,0.035,bus.out,{rev:0.25});
}
function hitmarkSnd(kill){
  if(!inited) return;
  const t0=ctx.currentTime;
  const bus=makeBus(0,0,999,0); if(!bus) return;
  if(kill){
    oscHit(t0,'sine',220,85,0.14,0.5,bus.out,{rev:0.12});
    noiseHit(t0,0.045,'bandpass',3400,1.4,0.28,bus.out,{attack:0.001,rev:0.08});
    [920,1380].forEach((f,i)=>oscHit(t0+0.03+i*0.065,'triangle',f,f*0.995,0.24,0.22,bus.out,{rev:0.2}));
  } else {
    noiseHit(t0,0.035,'bandpass',1100,3.2,0.16,bus.out,{attack:0.001,rev:0.04});
  }
}
function nadeBounce(dist){
  if(!inited) return;
  const bus=makeBus(dist,rand(-0.3,0.3),60,2); if(!bus) return;
  const t0=ctx.currentTime;
  noiseHit(t0,0.04,'bandpass',620,2.4,0.28*bus.sp.gain,bus.out,{attack:0.001,rev:0.05});
  oscHit(t0,'triangle',380,240,0.06,0.12*bus.sp.gain,bus.out,{rev:0.04});
}

// ---------- 载具引擎 ----------
// ---------- 采样音频 (2026-12-09): 背包内物品碰撞等真实录音 ----------
// 首次播放时才 fetch+decode, 之后缓存 buffer; 失败静默降级, 不影响程序化音效。
const sampleCache=new Map();
function loadSample(url){
  if(!inited||!ctx||!url) return Promise.resolve(null);
  if(sampleCache.has(url)) return sampleCache.get(url);
  const p=fetch(url,{cache:'force-cache'})
    .then(r=>{ if(!r.ok) throw Error('sample '+r.status); return r.arrayBuffer(); })
    .then(ab=>new Promise((ok,fail)=>ctx.decodeAudioData(ab,ok,fail)))
    .catch(()=>null);
  sampleCache.set(url,p);
  return p;
}
function sample(url,vol=0.2,opt={}){
  if(!inited||!ctx) return;
  const bus=makeBus(opt.dist||0,opt.pan||0,opt.maxD||60,2); if(!bus) return;
  loadSample(url).then(buf=>{
    if(!buf) return;
    const src=ctx.createBufferSource(); src.buffer=buf;
    src.playbackRate.value=clamp(opt.rate||1,0.5,1.8);
    const g=ctx.createGain(); g.gain.value=clamp(vol,0,1);
    src.connect(g); g.connect(bus.out);
    if(opt.rev) sendRev(g,opt.rev);
    src.start();
  }).catch(()=>{});
}

function createEngine(kind){
  const e={ nodes:null, kind };
  e.update=(freq,vol)=>{
    if(!inited){ return; }
    if(!e.nodes){
      const osc=ctx.createOscillator();
      osc.type=kind==='plane'?'sawtooth':'triangle';
      const osc2=ctx.createOscillator();
      osc2.type='sawtooth'; osc2.detune.value=kind==='plane'?18:8;
      const lp=ctx.createBiquadFilter(); lp.type='lowpass'; lp.frequency.value=kind==='plane'?900:340;
      const g=ctx.createGain(); g.gain.value=0;
      const n=noiseSrc();
      const bp=ctx.createBiquadFilter(); bp.type='bandpass'; bp.frequency.value=kind==='plane'?900:420; bp.Q.value=0.7;
      const ng=ctx.createGain(); ng.gain.value=kind==='plane'?0.025:0.018;
      osc.connect(lp); osc2.connect(lp); lp.connect(g); g.connect(comp);
      n.connect(bp); bp.connect(ng); ng.connect(comp);
      osc.start(); osc2.start(); n.start();
      e.nodes={osc,osc2,g,lp,n,ng};
    }
    const t0=ctx.currentTime;
    e.nodes.osc.frequency.setTargetAtTime(freq,t0,0.12);
    e.nodes.osc2.frequency.setTargetAtTime(freq*0.5,t0,0.12);
    e.nodes.g.gain.setTargetAtTime(clamp(vol,0,0.4),t0,0.12);
    e.nodes.ng.gain.setTargetAtTime(clamp(vol,0,0.4)*(kind==='plane'?0.08:0.05),t0,0.2);
  };
  e.stop=()=>{ if(e.nodes){ try{ e.nodes.g.gain.setTargetAtTime(0,ctx.currentTime,0.1); e.nodes.ng.gain.setTargetAtTime(0,ctx.currentTime,0.1); }catch(err){} } };
  return e;
}

// ---------- 环境底噪 ----------
function startAmbient(){
  // 风/空气底噪
  const n=noiseSrc(); const lp=ctx.createBiquadFilter(); lp.type='lowpass'; lp.frequency.value=260;
  const g=ctx.createGain(); g.gain.value=0.048;
  const lfo=ctx.createOscillator(); lfo.frequency.value=0.11;
  const lg=ctx.createGain(); lg.gain.value=80;
  lfo.connect(lg); lg.connect(lp.frequency);
  n.connect(lp); lp.connect(g); g.connect(ambBus); n.start(); lfo.start();
  // 较低一层的宽频空气层，让风声不是一条“嘶”声
  const n2=noiseSrc(); const bp2=ctx.createBiquadFilter(); bp2.type='bandpass'; bp2.frequency.value=700; bp2.Q.value=0.5;
  const g2=ctx.createGain(); g2.gain.value=0.014;
  const p2=ctx.createStereoPanner?ctx.createStereoPanner():null;
  n2.connect(bp2); bp2.connect(g2);
  if(p2){ p2.pan.value=-0.25; g2.connect(p2); p2.connect(ambBus); } else g2.connect(ambBus);
  n2.start();
  // 室内设施的低频嗡鸣
  if(THEME.lab){
    [50,100].forEach((f,i)=>{
      const o=ctx.createOscillator(); o.type='sine'; o.frequency.value=f;
      const og=ctx.createGain(); og.gain.value=i?0.008:0.018;
      o.connect(og); og.connect(ambBus); o.start();
    });
  }
  // 雨声环境层
  if(WEATHER==='rain'||WEATHER==='storm'){
    const rn=noiseSrc();
    const rl=ctx.createBiquadFilter(); rl.type='bandpass'; rl.frequency.value=1500; rl.Q.value=0.35;
    const rg=ctx.createGain(); rg.gain.value=WEATHER==='storm'?0.08:0.055;
    rn.connect(rl); rl.connect(rg); rg.connect(ambBus); rn.start();
    const rn2=noiseSrc();
    const rl2=ctx.createBiquadFilter(); rl2.type='lowpass'; rl2.frequency.value=500;
    const rg2=ctx.createGain(); rg2.gain.value=0.03;
    rn2.connect(rl2); rl2.connect(rg2); rg2.connect(ambBus); rn2.start();
  }
  // 远处机枪对射: 断续的闷响连射
  setInterval(()=>{ if(Math.random()<0.45) distantMG(); }, 4600);
  // 鸟鸣: 只有户外主题且非地下
  setInterval(()=>{ if(Math.random()<0.55) bird(); }, 2400);
  setTimeout(bird,1200);
  // 港口雾笛 / 远处雷声 / 工业轰鸣
  if(CAMPAIGN.layout==='port') setInterval(()=>{ if(Math.random()<0.5) foghorn(); }, 36000);
  if(CAMPAIGN.layout==='airport') setInterval(()=>{ if(Math.random()<0.4) jetPass(); }, 32000);
}
function distantMG(){
  if(!ctx) return;
  const t0=ctx.currentTime;
  const nCnt=randi(5,14), gap=rand(0.07,0.11);
  const vol=rand(0.025,0.06);
  const f=rand(460,820);
  const panV=rand(-0.8,0.8);
  const bus=ctx.createGain(); bus.gain.value=1;
  const lp=ctx.createBiquadFilter(); lp.type='lowpass'; lp.frequency.value=1100;
  const panN=ctx.createStereoPanner?ctx.createStereoPanner():null;
  bus.connect(lp);
  if(panN){ panN.pan.value=panV; lp.connect(panN); panN.connect(ambBus); } else lp.connect(ambBus);
  for(let i=0;i<nCnt;i++){
    const t=t0+i*gap*rand(0.9,1.1);
    noiseHit(t,0.055,'lowpass',f,0.6,vol,bus,{attack:0.003,rev:0.1});
    oscHit(t,'triangle',f*0.35,f*0.28,0.05,vol*0.35,bus,{rev:0.06});
  }
}
function bird(){
  if(!ctx||THEME.birds===false) return;
  const t0=ctx.currentTime;
  const o=ctx.createOscillator(); o.type='sine';
  const o2=ctx.createOscillator(); o2.type='sine';
  const g=ctx.createGain(); g.gain.value=0;
  let out=g;
  if(ctx.createStereoPanner){
    const pan=ctx.createStereoPanner();
    pan.pan.value=rand(-0.85,0.85);
    g.connect(pan); pan.connect(ambBus);
  } else g.connect(ambBus);
  o.connect(g); o2.connect(g);
  const nCh=randi(2,5);
  const dist=rand(0.4,1);
  let t=t0+0.03;
  for(let i=0;i<nCh;i++){
    const f=rand(2300,3900);
    o.frequency.setValueAtTime(f,t);
    o.frequency.exponentialRampToValueAtTime(f*rand(1.12,1.42),t+rand(0.035,0.08));
    o2.frequency.setValueAtTime(f*1.5,t);
    o2.frequency.exponentialRampToValueAtTime(f*rand(1.7,2.1),t+rand(0.035,0.08));
    if(Math.random()<0.4) o.frequency.exponentialRampToValueAtTime(f*rand(0.85,0.95),t+rand(0.09,0.13));
    g.gain.setValueAtTime(0,t);
    g.gain.linearRampToValueAtTime(rand(0.01,0.026)*dist,t+0.018);
    g.gain.exponentialRampToValueAtTime(0.0001,t+rand(0.09,0.16));
    t+=rand(0.11,0.28);
  }
  o.start(t0); o.stop(t+0.3);
  o2.start(t0); o2.stop(t+0.3);
}
function foghorn(){
  if(!ctx) return;
  const t0=ctx.currentTime;
  const bus=ctx.createGain(); bus.gain.value=0.30;
  const lp=ctx.createBiquadFilter(); lp.type='lowpass'; lp.frequency.value=420;
  const pan=ctx.createStereoPanner?ctx.createStereoPanner():null;
  bus.connect(lp);
  if(pan){ pan.pan.value=rand(-0.7,0.7); lp.connect(pan); pan.connect(ambBus); } else lp.connect(ambBus);
  [92,138].forEach((f,i)=>oscHit(t0,'sine',f,f*0.995,2.4,0.10/(i+1),bus,{attack:0.5,rev:0.4}));
  noiseHit(t0,0.9,'lowpass',240,0.6,0.035,bus,{attack:0.4,rev:0.25});
}
function jetPass(){
  if(!ctx) return;
  const t0=ctx.currentTime;
  const bus=ctx.createGain(); bus.gain.value=0.12;
  const pan=ctx.createStereoPanner?ctx.createStereoPanner():null;
  if(pan){ pan.pan.value=rand(-0.8,0.8); bus.connect(pan); pan.connect(ambBus); } else bus.connect(ambBus);
  noiseHit(t0,3.0,'bandpass',rand(500,900),0.7,0.04,bus,{attack:0.7,rev:0.5,freqEnd:2200});
}

// 耳机: 写入听力档案 (传 null / 空对象 = 摘掉耳机, 恢复默认)
function setHearing(p){
  HEAR={ range:(p&&p.range)||0, amp:(p&&p.amp)||1, ambient:(p&&p.ambient)||1 };
  if(ambBus) ambBus.gain.value = HEAR.ambient;
}

return { init, gunshot, explosion, click, metalSlide, ping, footstep, whizz, ricochet, hurt, hitmarkSnd, nadeBounce, cannon, flakPop, createEngine, setVol, setDuck, duckLevel, ac, masterOut, resume, mortarThunk, setHearing, sample, loadSample };
})();
