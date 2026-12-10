'use strict';
function addKillfeed(attacker,victim,isHead){
const kf=el('killfeed');
const div=document.createElement('div');
const an=attacker.isPlayer?'<span class="me">你</span>':`<span class="kf${attacker.team}">${attacker.name}</span>`;
const vn=victim.isPlayer?'<span class="me">你</span>':`<span class="kf${victim.team}">${victim.name}</span>`;
div.innerHTML=`${an} ${isHead?'☠':'✕'} ${vn}`;
kf.prepend(div);
while(kf.children.length>6) kf.lastChild.remove();
setTimeout(()=>{ div.style.opacity=0; setTimeout(()=>div.remove(),1000); },5200);
}
function addKillMsg(txt,team){
const m=el('msgC');
m.textContent=txt;
m.style.color=team===player.team?'#ffffff':'#ff8a7a';
m.style.opacity=1;
clearTimeout(m._t);
m._t=setTimeout(()=>m.style.opacity=0,2400);
}
let scorePopT=null;
function showScorePop(txt){
const s=el('scorePop');
s.textContent=txt; s.style.opacity=1;
clearTimeout(scorePopT);
scorePopT=setTimeout(()=>s.style.opacity=0,1400);
}
function onPlayerKill(victim,isHead){
player.score+=isHead?125:100;
player.lifeKills=(player.lifeKills||0)+1;
RUN.kills=(RUN.kills||0)+1;
showScorePop(isHead?'+125 爆头击杀 · 尸体可搜刮[F]':'+100 击杀 · 尸体可搜刮[F]');
// 2026-10-31: 命中反馈(hitmark 十字 + 命中音)已按需求删除, 只留击杀计分与提示
}
function onPlayerHit(sol,isHead){
// 2026-10-31: 命中反馈已删除 (原来在这里闪 #hitmark 十字 + AudioSys.hitmarkSnd)
// 保留空函数: 18_ballistics.js 每发子弹都会无条件调用它
}
function addDirHit(worldAng){
// 2026-12-08: 受击方向指示器已按需求删除 (只保留血渍/暗角/抖动/音效)
}
function updateScoreboard(){
const mk=(team,tb)=>{
const rows=[];
const list=combatants.filter(c=>c.team===team);
list.sort((a,b)=>(b.score||0)-(a.score||0));
for(const c of list){
rows.push(`<tr class="${c.isPlayer?'meRow':''}"><td>${c.isPlayer?'★ 你':c.name}</td><td>${c.kills||0}</td><td>${c.deaths||0}</td><td>${c.score||0}</td></tr>`);
}
el(tb).innerHTML=rows.join('');
};
mk(0,'sbL'); mk(1,'sbR');
}
const mmC=el('minimap').getContext('2d');
function drawMinimap(){
const S=190, half=S/2, range=90;
mmC.clearRect(0,0,S,S);
mmC.save();
mmC.beginPath(); mmC.arc(half,half,half-2,0,TAU); mmC.clip();
mmC.fillStyle='rgba(32,32,32,.9)'; mmC.fillRect(0,0,S,S);
const cx=player.alive?player.pos.x:0, cz=player.alive?player.pos.z:0;
const rot=player.alive?player.yaw:0;
const toMap=(x,z)=>{
let dx=x-cx, dz=z-cz;
const c=Math.cos(rot), s=Math.sin(rot);
const rx=dx*c-dz*s, rz=dx*s+dz*c;
return [half+rx/range*half, half+rz/range*half];
};
mmC.strokeStyle='rgba(150,150,150,.4)'; mmC.lineWidth=5;
if(CAMPAIGN.sineRoad){
mmC.beginPath();
for(let x=-155;x<=155;x+=10){
const [px,py]=toMap(x,3*Math.sin(x*0.02));
x===-155?mmC.moveTo(px,py):mmC.lineTo(px,py);
}
mmC.stroke();
}
for(const r of CAMPAIGN.roads){
mmC.beginPath();
const [ax,ay]=toMap(r[0],r[1]), [bx2,by2]=toMap(r[2],r[3]);
mmC.moveTo(ax,ay); mmC.lineTo(bx2,by2);
mmC.stroke();
}
for(const f of FLAGS){
const [px,py]=toMap(f.x,f.z);
mmC.beginPath(); mmC.arc(px,py,10,0,TAU);
mmC.fillStyle=f.owner===0?'rgba(90,140,220,.75)':f.owner===1?'rgba(220,110,90,.75)':'rgba(160,160,160,.6)';
mmC.fill();
if(f.capTeam!==-1&&f.cap>0.03){
mmC.beginPath(); mmC.arc(px,py,12,-HPI,-HPI+f.cap*TAU);
mmC.strokeStyle='#fff'; mmC.lineWidth=2; mmC.stroke();
}
mmC.fillStyle='#fff'; mmC.font='bold 11px sans-serif'; mmC.textAlign='center';
mmC.fillText(f.id,px,py+4);
}
if(typeof EXTRACT_POINTS!=='undefined'){
for(const ex of EXTRACT_POINTS){
const [px,py]=toMap(ex.x,ex.z);
mmC.fillStyle='#35e0a0';
mmC.beginPath(); mmC.moveTo(px,py-7); mmC.lineTo(px+7,py); mmC.lineTo(px,py+7); mmC.lineTo(px-7,py); mmC.closePath(); mmC.fill();
mmC.fillStyle='#2d2d2d'; mmC.font='bold 8px sans-serif'; mmC.fillText('撤',px,py+3);
}
}
if(typeof LOOT_CRATES!=='undefined'){
for(const lc of LOOT_CRATES){
if(lc.searched) continue;
const [px,py]=toMap(lc.x,lc.z);
mmC.fillStyle='#d8d8d8'; mmC.fillRect(px-2.5,py-2.5,5,5);
}
}
for(const s of soldiers){
if(!s.alive||s.onVehicle) continue;
const [px,py]=toMap(s.pos.x,s.pos.z);
if(px<0||py<0||px>S||py>S) continue;
if(s.team===player.team){
mmC.fillStyle='#7dd87d';
mmC.beginPath(); mmC.arc(px,py,2.5,0,TAU); mmC.fill();
} else if(nowT-s.lastFiredT<2.5){
mmC.fillStyle='#ff5040';
mmC.beginPath(); mmC.arc(px,py,3,0,TAU); mmC.fill();
}
}
for(const n of nades){
const [px,py]=toMap(n.pos.x,n.pos.z);
mmC.fillStyle='#ffffff'; mmC.fillRect(px-1.5,py-1.5,3,3);
}
// 小队标记
if((SQUAD.mode==='move'||SQUAD.mode==='guard')&&SQUAD.members.length){
const [px,py]=toMap(SQUAD.pos.x,SQUAD.pos.z);
mmC.fillStyle=SQUAD.mode==='guard'?'#7dd87d':'#ffd77a';
mmC.beginPath(); mmC.moveTo(px,py+5); mmC.lineTo(px-4,py-3); mmC.lineTo(px+4,py-3); mmC.closePath(); mmC.fill();
}
if(SQUAD.mode==='attack'&&SQUAD.target&&SQUAD.target.alive){
const [px,py]=toMap(SQUAD.target.pos.x,SQUAD.target.pos.z);
mmC.strokeStyle='#ff5040'; mmC.lineWidth=2;
mmC.beginPath(); mmC.arc(px,py,5,0,TAU); mmC.stroke();
mmC.beginPath(); mmC.moveTo(px-8,py); mmC.lineTo(px+8,py); mmC.moveTo(px,py-8); mmC.lineTo(px,py+8); mmC.stroke();
}
if(player.alive){
mmC.save();
mmC.translate(half,half);
mmC.fillStyle='#fff';
mmC.beginPath(); mmC.moveTo(0,-6); mmC.lineTo(4,5); mmC.lineTo(-4,5); mmC.closePath(); mmC.fill();
mmC.restore();
}
mmC.restore();
mmC.strokeStyle='rgba(210,210,210,.4)'; mmC.lineWidth=1.5;
mmC.beginPath(); mmC.arc(half,half,half-2,0,TAU); mmC.stroke();
}
const cpC=el('compass').getContext('2d');
function drawCompass(){
const W=cpC.canvas.clientWidth||460,H=34, dpr=Math.min(devicePixelRatio||1,2);
const pixels=Math.round(W*dpr);
if(cpC.canvas.width!==pixels||cpC.canvas.height!==Math.round(H*dpr)){
  cpC.canvas.width=pixels; cpC.canvas.height=Math.round(H*dpr);
  cpC.setTransform(dpr,0,0,dpr,0,0);
}
cpC.clearRect(0,0,W,H);
cpC.fillStyle='rgba(0,0,0,.35)'; cpC.fillRect(0,0,W,H);
const yaw=player.alive?player.yaw:0;
cpC.font='12px sans-serif'; cpC.textAlign='center';
const marks=[[0,'北'],[HPI,'西'],[Math.PI,'南'],[-HPI,'东'],[Math.PI/4,'西北'],[-Math.PI/4,'东北'],[Math.PI*0.75,'西南'],[-Math.PI*0.75,'东南']];
for(const [a,label] of marks){
let rel=angDiff(yaw,a);
if(Math.abs(rel)>1.2) continue;
const x=W/2-rel/1.2*(W/2);
cpC.fillStyle='rgba(255,255,255,.75)';
cpC.fillText(label,x,15);
}
for(const f of FLAGS){
const a=Math.atan2(player.pos.x-f.x,player.pos.z-f.z);
let rel=angDiff(yaw,a);
if(Math.abs(rel)>1.2) continue;
const x=W/2-rel/1.2*(W/2);
cpC.fillStyle=f.owner===0?'#8fc1ff':f.owner===1?'#ff9c8a':'#ccc';
cpC.font='bold 13px sans-serif';
cpC.fillText(f.id,x,30);
cpC.font='12px sans-serif';
}
if(typeof EXTRACT_POINTS!=='undefined'){
for(const ex of EXTRACT_POINTS){
const a=Math.atan2(player.pos.x-ex.x,player.pos.z-ex.z);
let rel=angDiff(yaw,a);
if(Math.abs(rel)>1.2) continue;
const x=W/2-rel/1.2*(W/2);
cpC.fillStyle='#35e0a0'; cpC.font='bold 13px sans-serif';
cpC.fillText('撤',x,30);
}
}
cpC.fillStyle='#ffd77a'; cpC.fillRect(W/2-1,0,2,4);
}
// ===== 大地图 (M键): 北向上全图, 全局态势 =====
const bmC=el('bigmap').getContext('2d');
function drawBigMap(){
const S=780, half=S/2;
const toM=(x,z)=>[half+x/(MAP_SIZE/2+10)*half, half+z/(MAP_SIZE/2+10)*half];
bmC.clearRect(0,0,S,S);
bmC.fillStyle='rgba(20,20,20,.97)'; bmC.fillRect(0,0,S,S);
// 网格
bmC.strokeStyle='rgba(140,140,140,.12)'; bmC.lineWidth=1;
for(let g=-MAP_HALF;g<=MAP_HALF;g+=50){
const [gx,gy]=toM(g,0);
bmC.beginPath(); bmC.moveTo(gx,0); bmC.lineTo(gx,S); bmC.stroke();
const [gx2,gy2]=toM(0,g);
bmC.beginPath(); bmC.moveTo(0,gy2); bmC.lineTo(S,gy2); bmC.stroke();
}
// 河流
if(RIVER){
bmC.strokeStyle='rgba(90,150,200,.4)'; bmC.lineWidth=6;
bmC.beginPath();
RIVER.pts.forEach(([rx,rz],i)=>{
const [px,py]=toM(rx,rz);
i===0?bmC.moveTo(px,py):bmC.lineTo(px,py);
});
bmC.stroke();
}
// 道路
bmC.strokeStyle='rgba(160,160,160,.5)'; bmC.lineWidth=5;
if(CAMPAIGN.sineRoad){
bmC.beginPath();
for(let x=-155;x<=155;x+=10){
const [px,py]=toM(x,3*Math.sin(x*0.02));
x===-155?bmC.moveTo(px,py):bmC.lineTo(px,py);
}
bmC.stroke();
}
for(const r of CAMPAIGN.roads){
bmC.beginPath();
const [ax,ay]=toM(r[0],r[1]), [bx2,by2]=toM(r[2],r[3]);
bmC.moveTo(ax,ay); bmC.lineTo(bx2,by2);
bmC.stroke();
}
// 战壕线
bmC.strokeStyle='rgba(150,150,150,.25)'; bmC.lineWidth=3;
for(const t of (CAMPAIGN.trench||[])){
bmC.beginPath();
const [ax,ay]=toM(t[0],t[1]), [bx2,by2]=toM(t[2],t[3]);
bmC.moveTo(ax,ay); bmC.lineTo(bx2,by2);
bmC.stroke();
}
// 基地
[0,1].forEach(t=>{
const [px,py]=toM(BASES[t].x,BASES[t].z);
bmC.fillStyle=t===0?'#4a70b0':'#b05a4a';
bmC.fillRect(px-9,py-9,18,18);
bmC.fillStyle='#fff'; bmC.font='bold 13px sans-serif'; bmC.textAlign='center';
bmC.fillText(TEAM_NAME[t][0],px,py+4);
});
// 旗点
for(const f of FLAGS){
const [px,py]=toM(f.x,f.z);
bmC.beginPath(); bmC.arc(px,py,15,0,TAU);
bmC.fillStyle=f.owner===0?'rgba(90,140,220,.85)':f.owner===1?'rgba(220,110,90,.85)':'rgba(150,150,150,.7)';
bmC.fill();
if(f.capTeam!==-1&&f.cap>0.03){
bmC.beginPath(); bmC.arc(px,py,18,-HPI,-HPI+f.cap*TAU);
bmC.strokeStyle='#fff'; bmC.lineWidth=3; bmC.stroke();
}
bmC.fillStyle='#fff'; bmC.font='bold 15px sans-serif'; bmC.textAlign='center';
bmC.fillText(f.id,px,py+5);
}
if(typeof EXTRACT_POINTS!=='undefined'){
for(const ex of EXTRACT_POINTS){
const [px,py]=toM(ex.x,ex.z);
bmC.fillStyle='#35e0a0'; bmC.beginPath(); bmC.arc(px,py,16,0,TAU); bmC.fill();
bmC.fillStyle='#2d2d2d'; bmC.font='bold 15px sans-serif'; bmC.fillText('撤',px,py+5);
}
}
if(typeof LOOT_CRATES!=='undefined'){
for(const lc of LOOT_CRATES){
if(lc.searched) continue;
const [px,py]=toM(lc.x,lc.z);
bmC.fillStyle='#d8d8d8'; bmC.fillRect(px-5,py-5,10,10);
}
}
// 士兵
for(const s of soldiers){
if(!s.alive||s.onVehicle) continue;
const [px,py]=toM(s.pos.x,s.pos.z);
if(s.team===player.team){
bmC.fillStyle='#7dd87d';
bmC.beginPath(); bmC.arc(px,py,3.5,0,TAU); bmC.fill();
} else if(nowT-s.lastFiredT<2.5){
bmC.fillStyle='#ff5040';
bmC.beginPath(); bmC.arc(px,py,4,0,TAU); bmC.fill();
}
}
// 手雷/爆点
for(const n of nades){
const [px,py]=toM(n.pos.x,n.pos.z);
bmC.fillStyle='#ffffff'; bmC.fillRect(px-2,py-2,4,4);
}
// 小队标记
if((SQUAD.mode==='move'||SQUAD.mode==='guard')&&SQUAD.members.length){
const [px,py]=toM(SQUAD.pos.x,SQUAD.pos.z);
bmC.fillStyle=SQUAD.mode==='guard'?'#7dd87d':'#ffd77a';
bmC.beginPath(); bmC.moveTo(px,py+9); bmC.lineTo(px-7,py-5); bmC.lineTo(px+7,py-5); bmC.closePath(); bmC.fill();
}
if(SQUAD.mode==='attack'&&SQUAD.target&&SQUAD.target.alive){
const [px,py]=toM(SQUAD.target.pos.x,SQUAD.target.pos.z);
bmC.strokeStyle='#ff5040'; bmC.lineWidth=3;
bmC.beginPath(); bmC.arc(px,py,9,0,TAU); bmC.stroke();
bmC.beginPath(); bmC.moveTo(px-13,py); bmC.lineTo(px+13,py); bmC.moveTo(px,py-13); bmC.lineTo(px,py+13); bmC.stroke();
}
// 玩家
if(player.alive){
const [px,py]=toM(player.pos.x,player.pos.z);
bmC.save();
bmC.translate(px,py);
bmC.rotate(-player.yaw);
bmC.fillStyle='#fff';
bmC.beginPath(); bmC.moveTo(0,-8); bmC.lineTo(6,7); bmC.lineTo(0,3); bmC.lineTo(-6,7); bmC.closePath(); bmC.fill();
bmC.restore();
}
// 图例/比分条
bmC.fillStyle='rgba(0,0,0,.55)'; bmC.fillRect(0,S-52,S,52);
const t0s=(!isFinite(tickets[0])||(GAMEMODE!=='conquest'&&DEF===0))?'∞':Math.ceil(tickets[0]);
const t1s=(!isFinite(tickets[1])||(GAMEMODE!=='conquest'&&DEF===1))?'∞':Math.ceil(tickets[1]);
bmC.textAlign='center'; bmC.font='bold 15px sans-serif';
bmC.fillStyle='#8fc1ff'; bmC.fillText(TEAM_NAME[0]+' '+t0s, half-140, S-22);
bmC.fillStyle='#ff9c8a'; bmC.fillText(t1s+' '+TEAM_NAME[1], half+140, S-22);
const mm=Math.floor(Math.max(0,matchTime)/60), ss2=Math.floor(Math.max(0,matchTime)%60);
bmC.fillStyle='#e8e8e8'; bmC.fillText(`${mm}:${ss2<10?'0':''}${ss2}`, half, S-22);
let modeLine='';
if(GAMEMODE==='assault') modeLine='攻防战 · 目标 '+FLAGS[Math.min(assaultIdx,FLAGS.length-1)].id+' 点';
else if(GAMEMODE==='demolition') modeLine='破袭战 · 补给库 '+DEPOTS.filter(d=>!d.destroyed).length+'/'+DEPOTS.length;
else if(GAMEMODE==='extract') modeLine='撤离行动 · 前往地图上绿色的「撤」字标记';
else modeLine='征服战 · 抢占全部旗点';
bmC.fillStyle='#b8b8b8'; bmC.font='13px sans-serif';
bmC.fillText(modeLine+' · '+CAMPAIGN.title, half, S-36);
const sm=SQUAD.members.length?SQUAD.members.filter(s=>s.alive).length:0;
const stxt=SQUAD.mode==='move'?'进攻标记':SQUAD.mode==='guard'?'驻守标记':SQUAD.mode==='attack'?'攻击指定目标':'跟随';
bmC.fillStyle='#ffd77a'; bmC.fillText('小队 '+sm+'/'+(SQUAD.members.length||0)+' · '+stxt, half, S-6);
}
function setHudText(node,value){
const text=value==null?'':String(value);
if(node.textContent!==text||node.childElementCount) node.textContent=text;
if(node._hudMarkup!==undefined) node._hudMarkup=undefined;
}
function setHudHTML(node,markup){
if(node._hudMarkup===markup) return;
node.innerHTML=markup;
node._hudMarkup=markup;
}
function emptyMagAction(w){
  if(!w||player.onVehicle||player.onMG||player.onAT||player.onAA||player.onMortar||!player.alive) return '';
  if(VM.state==='reload') return 'loading';
  // 实体弹匣: 有没有备用匣决定能不能换 (没匣 = nomag, 空匣 = reload-empty)
  if(typeof MAGS!=='undefined'&&MAGS.usesMag(w)) return MAGS.emptyAction(w)||'';
  if(w.mag>0) return '';
  if(w.reserve>0) return 'reload';
  if(ammoBoxForReload(w)) return 'unbox';
  return ammoShopCanOpen()?'buy':'find';
}
function updateWeaponGuide(w){
  const handheld=!!w&&!player.onVehicle&&!player.onMG&&!player.onAT&&!player.onAA&&!player.onMortar;
  const action=emptyMagAction(w);
  const panel=el('ammoPanel');
  panel.classList.toggle('hasRounds',handheld);
  const slot=player.curSlot===0?'主武器':'副武器';
  setHudText(el('wslot'),handheld?slot:'');
  // 归零读数 (71_zero): 开镜后按 V 调, 只在支持的武器上显示
  const zEl=el('zeroN');
  if(zEl){
    const z=(handheld&&typeof ZERO!=='undefined'&&ZERO.supported(w))?ZERO.zeroOf(w):0;
    const txt=z?('归零 '+z+' m'):'';
    if(zEl.textContent!==txt) zEl.textContent=txt;
  }
  const touch=document.body.classList.contains('touchui');
  const RL=keyLabelOf('reload');
  let message='';
  if(action==='loading') message='正在换弹…';
  else if(action==='nomag') message=touch?'没有弹匣 · 点换弹开背包装填':'没有弹匣 · 按 '+keyLabelOf('bag')+' 打开背包装填';
  else if(action==='reload-empty') message=touch?'备用弹匣是空的 · 点换弹开背包装填':'备用弹匣是空的 · 背包GUI里装填';
  else if(action==='reload') message=touch?'点换弹收回旧匣':'按 '+RL+' 换弹（旧匣收回）· 双击 '+RL+' 快换（掉匣）';
  else if(action==='unbox') message=touch?'点拆盒，自动装填':RL+' 拆盒装填';
  else if(action==='buy'||action==='find'){
    const family=AMMO_CAL_NAME[ammoCaliberOf(w.key)];
    message=action==='find'?'寻找'+family:'缺'+family+' · '+(touch?'点买弹':keyLabelOf('ammoShop')+' 买弹');
  }
  // 弹匣里还有子弹时不显示任何数字 —— 只教查弹/换弹手法 (67_ammocheck)
  else if(handheld) message=touch?'点换弹装匣 · 长按查弹':'按 '+RL+' 换弹 · 双击快换 · 按住查弹';
  setHudText(el('ammoAction'),message);
  if(touch) setHudText(el('tReload').querySelector('.tLbl'),action==='buy'?'买弹':(action==='nomag'||action==='reload-empty')?'装填':action==='unbox'?'拆盒':'换弹');
  // 枪况 (72_malf): 磨损/泥沙/抽壳钩损坏
  const cEl=el('condN');
  if(cEl){
    const ci=(handheld&&typeof MALF!=='undefined')?MALF.hudInfo(w):null;
    const txt=ci?('枪况 '+ci.cond+'%'+(ci.dirt>20?' · 泥沙 '+ci.dirt+'%':'')+(ci.extractor?' · 抽壳钩损坏':'')):'';
    if(cEl.textContent!==txt) cEl.textContent=txt;
  }
}
let hudSlowT=0;
function updateHUD(dt){
if(typeof zoomHudUpdate==='function') zoomHudUpdate();
// 当前弹种 (0 RIP / 1 普通 / 2 M855 / 3 M995 / 4 AP)
try{
  const at=el('ammoType');
  if(at){
    const w=player&&player.curW;
    const d=w&&AMMO_DEFS[w.ammo];
    const s=d&&(w.mag||w.reserve)?d.name:(w?AMMO_CAL_NAME[ammoCaliberOf(w.key)]:'');
    if(at.textContent!==s) at.textContent=s;
  }
}catch(e){}
const faceEl=el('faceInd');
if(faceEl){
  const on=!!(player&&player.deployed&&typeof RUN!=='undefined'&&RUN&&RUN.faceDown);
  if(on!==faceEl._on){ faceEl._on=on; faceEl.classList.toggle('hidden',!on); }
}
// 故障提示 (72_malf): 卡壳 / 排障进度 / 抽壳钩损坏
try{
  const mf=el('malfWarn');
  if(mf){
    let txt='', cls='';
    const cw=player&&player.curW;
    if(player&&player.clearing&&player.clearing.w===cw){
      txt='排障中… 剩余 '+Math.max(0,player.clearing.total-player.clearing.t).toFixed(1)+'s';
      cls='ok';
    }else if(cw&&cw.jam){
      txt='故障：'+cw.jam.label+' · '+cw.jam.hint+' · 按 '+keyLabelOf('malf')+' 排障';
      cls='bad';
    }else if(cw&&typeof MALF!=='undefined'&&MALF.cond(cw).extractor){
      txt='抽壳钩损坏 · 故障率升高 · 回仓库工作台维修';
      cls='warn';
    }
    if(mf._last!==txt+cls){
      mf._last=txt+cls;
      mf.textContent=txt;
      mf.className=(txt?'malfShow ':'hidden ')+cls;
    }
  }
}catch(e){}
const w=player.curW;
if(player.onVehicle&&player.onVehicle.kind==='plane'){
const t=player.onVehicle;
 const stallW=(!t.def.chopper&&!t.vtolOn&&t.speed<t.def.spd[0]*0.85)?' · <span style="color:#ff7a5a">失速!</span>':'';
setHudHTML(el('wmode'),'机体 '+Math.max(0,Math.round(t.hp/t.maxHp*100))+'% · 速度 '+Math.round(t.speed*4)+' · 油门 '+Math.round((t.throttle??0.8)*100)+'%'+stallW);
setHudText(el('magN'),Math.round(t.speed*3.6)+'km/h');
el('magN').style.color='#ffd77a';
setHudText(el('resN'),'高度 '+Math.round(t.pos.y)+'m');
 const bombTxt=t.def.bombs>0?' · 炸弹 ×'+t.bombs+' [右键/B]':'';
 const vtolTxt=t.def.vtol?(t.vtolOn?' · <span style="color:#7ad8ff">VTOL 悬停</span> [V 退出]':' · [V] 垂直起降'):'';
 const camTxt=player.planeView?' · 驾驶舱 [C 退出]':' · [C] 驾驶舱';
 setHudText(el('nadeN'),(t.def.chopper?'W/S 节流阀 · A/D 方向舵 · 鼠标俯仰':(t.vtolOn?'W/S 垂直升降 · A/D 偏航 · 鼠标姿态':'A/D 压坡转向 · Q/E 方向舵 · 鼠标拉杆'))+vtolTxt+camTxt+bombTxt);
} else if(player.onVehicle&&player.onVehicle.kind==='apc'&&player.playerSeat>=0){
// 运兵车乘客: 显示手中武器(可车内射击)
const t=player.onVehicle;
if(w){
setHudText(el('wname'),w.def.name+' · 搭乘'+t.name);
setHudText(el('wmode'),w.def.mode);
setHudText(el('magN'),w.mag);
el('magN').style.color=w.mag<=w.def.mag*0.25?'#e8836a':'#eee';
setHudText(el('resN'),w.reserve);
setHudText(el('nadeN'),'车况 '+Math.max(0,Math.round(t.hp/t.maxHp*100))+'% · F 下车');
}
} else if(player.onVehicle&&player.onVehicle.kind==='apc'){
const t=player.onVehicle;
setHudText(el('wname'),t.name);
setHudText(el('wmode'),'车况 '+Math.max(0,Math.round(t.hp/t.maxHp*100))+'%');
setHudText(el('magN'),Math.round(Math.abs(t.vel)*3.6*2.4)+'km/h');
el('magN').style.color='#ffd77a';
setHudText(el('resN'),'载员 '+(t.passengers.length+(t.playerSeat>=0?1:0))+'/'+(t.def.seats||6));
setHudText(el('nadeN'),'WASD 驾驶 · 附近步兵自动上车 · F 下车');
} else if(player.onVehicle){
const t=player.onVehicle;
setHudText(el('wname'),t.name);
setHudText(el('wmode'),'装甲 '+Math.max(0,Math.round(t.hp/t.maxHp*100))+'%');
setHudText(el('magN'),t.cannonCd<=0?'就绪':t.cannonCd.toFixed(1));
el('magN').style.color=t.cannonCd<=0?'#d8d8d8':'#e0e0e0';
setHudText(el('resN'),'');
setHudText(el('nadeN'),'主炮[左键] · 机枪[右键] · 视角[F]');
} else if(player.onAT){
setHudText(el('wname'),'57mm 反坦克炮');
setHudText(el('wmode'),'穿甲弹');
setHudText(el('magN'),player.onAT.cd<=0?'就绪':player.onAT.cd.toFixed(1));
el('magN').style.color=player.onAT.cd<=0?'#d8d8d8':'#e0e0e0';
setHudText(el('resN'),''); setHudText(el('nadeN'),'');
} else if(player.onAA){
setHudText(el('wname'),'防空炮');
setHudText(el('wmode'),'高爆弹');
setHudText(el('magN'),'∞');
el('magN').style.color='#ffd77a';
setHudText(el('resN'),''); setHudText(el('nadeN'),'');
} else if(w){
setHudText(el('wname'),player.onMG?'MG42 通用机枪':w.def.name);
setHudText(el('wmode'),player.onMG?'全自动':w.def.mode);
setHudText(el('magN'),player.onMG?'∞':w.mag);
setHudText(el('resN'),player.onMG?'':w.reserve);
el('magN').style.color=(!player.onMG&&w.mag<=Math.max(2,w.def.mag*0.25))?'#ff7060':'#eee';
if(hudSlowT<=dt){
const utility=[];
if(player.nadeCount) utility.push(keyLabelOf('nade')+' 手雷 ×'+player.nadeCount);
if(player.flashCount) utility.push(keyLabelOf('flash')+' 闪光 ×'+player.flashCount);
if(player.smokeCount) utility.push(keyLabelOf('smoke')+' 烟雾 ×'+player.smokeCount);
setHudText(el('nadeN'),utility.join(' · '));
}
} else {
setHudText(el('wname'),'未持武器');
for(const id of ['wmode','magN','resN','nadeN']) setHudText(el(id),'');
}
el('stamBar').style.width=(player.stamina*100)+'%';
// 人体状态图: 七部位按血量比例着色(白/黄/红/黑), 取代旧的四肢血条
if(typeof renderBodyFigure==='function') renderBodyFigure(!player.alive||!player.body);
// 低频HUD(10Hz): 小地图/罗盘/票数/旗帜状态, 减少每帧DOM与Canvas开销
hudSlowT-=dt;
if(hudSlowT<=0){
hudSlowT=0.1;
updateWeaponGuide(w);
const durability=player.armorMax?Math.round(player.armorDur||0)+'/'+Math.round(player.armorMax):'';
setHudText(el('armorHud'),player.armorDef?(TOUCHUI&&durability?'护甲耐久 '+durability:player.armorDef.name+(durability?' · '+durability:'')):'未穿护甲');
const exits=typeof EXTRACT_POINTS!=='undefined'&&EXTRACT_POINTS.length;
setHudText(el('lootHud'),GAMEMODE==='extract'&&exits?'最近撤离点 '+Math.round(Math.min(...EXTRACT_POINTS.map(p=>Math.hypot(player.pos.x-p.x,player.pos.z-p.z))))+' m':'');
{
const t0s=(!isFinite(tickets[0])||(GAMEMODE!=='conquest'&&DEF===0))?'∞':Math.ceil(tickets[0]);
const t1s=(!isFinite(tickets[1])||(GAMEMODE!=='conquest'&&DEF===1))?'∞':Math.ceil(tickets[1]);
let modeLine='';
if(GAMEMODE==='assault') modeLine=`<div style="font-size:11px;color:#ffd77a">攻防战 · 当前目标: ${FLAGS[Math.min(assaultIdx,FLAGS.length-1)].id} 点</div>`;
else if(GAMEMODE==='demolition') modeLine=`<div style="font-size:11px;color:#ffd77a">破袭战 · 剩余补给库: ${DEPOTS.filter(d=>!d.destroyed).length}/${DEPOTS.length}</div>`;
setHudHTML(el('tickets'),GAMEMODE==='extract'?'撤离倒计时':`<span class="tl">${TEAM_NAME[0]} ${t0s}</span> · <span class="tr">${t1s} ${TEAM_NAME[1]}</span>`+modeLine);
}
const mm=Math.floor(Math.max(0,matchTime)/60), ss2=Math.floor(Math.max(0,matchTime)%60);
setHudText(el('timeTxt'),`${mm}:${ss2<10?'0':''}${ss2}`);
el('timeTxt').classList.toggle('urgent',matchTime<60);
el('timeTxt').classList.toggle('hidden',!!CAMPAIGN.rangeOnly);
FLAGS.forEach((f,i)=>{
const fi=el('fi'+f.id);
fi.className=(f.owner===0?'f0':f.owner===1?'f1':'')+(f.capTeam!==-1&&f.cap>0.03?' fc':'');
});
drawMinimap();
drawCompass();
// 小队HUD
const sqEl=el('squadHUD');
if(SQUAD.members.length&&player.deployed){
const alive=SQUAD.members.filter(s=>s.alive).length;
sqEl.style.display='block';
const modeTxt=SQUAD.mode==='move'?'<b>进攻标记点</b>':SQUAD.mode==='guard'?'<b>驻守标记点</b>':SQUAD.mode==='attack'?'<b>集火目标</b>':'跟随中';
setHudHTML(sqEl,`小队 <b>${alive}/${SQUAD.members.length}</b> · ${modeTxt}`);
} else sqEl.style.display='none';
if(bigMapVisible&&typeof bigMapVisible==='function'&&bigMapVisible()) drawBigMap();
}
let inFlag=null;
if(player.alive) for(const f of FLAGS){ if(Math.hypot(player.pos.x-f.x,player.pos.z-f.z)<f.r) inFlag=f; }
const cp2=el('capPanel');
if(GAMEMODE!=='extract'&&inFlag&&(inFlag.capTeam!==-1&&inFlag.cap>0.02||inFlag.owner!==player.team)){
cp2.style.display='block';
setHudText(el('capLetter'),inFlag.id);
el('capBarFill').style.width=(inFlag.cap*100)+'%';
el('capBarFill').style.background=inFlag.capTeam===0?'#8fc1ff':'#ff9c8a';
setHudText(el('capTxt'),inFlag.capTeam===player.team?'正在占领…':(inFlag.capTeam===-1?(inFlag.owner===player.team?'我方控制':'站在旗点范围内占领'):'敌军正在占领!'));
} else cp2.style.display='none';
dmgFlash=0;   // 2026-12-08: 受击红屏闪已删除, 变量保留兼容旧写入
// 濒死暗角: 止痛药/吗啡生效期间疼痛被压制, 视觉压迫感同步减弱
// p.hp/p.maxHp 现在是"全身总血量"(上限440); 濒死暗角要看最危险的部位, 用 tkLowHpRatio
const hpPct=(typeof tkLowHpRatio==='function')?tkLowHpRatio(player):(player.alive?player.hp/(player.maxHp||100):0);
let lowA=player.alive&&hpPct<0.35?(1-hpPct/0.35)*0.85:0;
if(lowA>0&&typeof painPower==='function'){ const pk=painPower(player); if(pk>0) lowA*=Math.max(0.25,1-0.45*pk); }
el('lowOv').style.opacity=lowA;
el('supOv').style.opacity=player.suppressV*0.7;
nadeWarnT-=dt;
el('nadeWarn').style.display=nadeWarnT>0?'block':'none';
// 架枪状态指示
const bi=el('braceInd');
if(player.alive&&player.braced){ bi.style.display='block'; bi.className='on'; setHudText(bi,'▙ 已架枪'); }
else if(player.alive&&player.canBrace&&!player.prone&&!player.onVehicle){ bi.style.display='block'; bi.className=''; setHudText(bi,keyLabelOf('brace')+' 架枪'); }
else bi.style.display='none';
// 高低姿态持枪指示
const ci=el('carryInd');
if(player.alive&&player.carryLow&&!player.onVehicle&&!player.onMG&&!player.onAT&&!player.onAA&&!player.onMortar){
ci.style.display='block'; ci.className='low'; setHudText(ci,'低位持枪 · 滚轮向上抬枪');
} else ci.style.display='none';
// 战术手电指示 (状态由 15c_flashlight.updateFlashlight 每帧刷新)
const fi=el('flashInd');
if(fi){
if(player.alive&&!player.onVehicle&&typeof FLASH!=='undefined'&&FLASH.hasMod&&FLASH.on){
const _nm=(typeof FLASH.isLaser!=='undefined'&&FLASH.isLaser)?'激光指示器':'战术手电';
fi.style.display='block'; fi.className='on'; setHudText(fi,_nm+'已开启 · '+keyLabelOf('flashLight')+' 关闭');
} else fi.style.display='none';
}
// 手雷蓄力条 (状态由 24_input 的 nadeEquip/nadeCharge* 维护)
const ni=el('nadeInd');
if(ni){
if(player.alive&&VM.state==='nade'&&player.nadeHeld){
const c=clamp(player.nadeCharge||0,0,1);
ni.style.display='block'; ni.className=player.nadeCharging?'on':'';
setHudText(el('nadeIndTxt'),player.nadeCharging?('蓄力 '+Math.round(c*100)+'%'):(TOUCHUI?'手雷就位 · 按住手雷蓄力':'手雷就位 · 按住右键蓄力'));
el('nadeIndBar').style.width=(c*100).toFixed(1)+'%';
} else ni.style.display='none';
}
}
let respawnCd=0, selectedSpawn=0;
