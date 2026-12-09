'use strict';
/* ===== 67_ammocheck.js — 按住 R 查弹 / 双击 R 快速换弹 (2026-12-08) =====
   需求:
     ① HUD 不再显示弹匣/备弹数字 (见 css #ammoPanel.hasRounds .rounds)
     ② 按住 R: 浮动提示给出近似弹药状态 (满/几乎满了/还剩一半/快要空了/基本空了/空)
     ③ 双击 R: 触发换弹
     ④ 触屏同样适用: 长按「换弹」键查弹, 点按换弹 (31_touch pressAct/releaseAct)
   设计:
     · 只读 player.curW.mag 与 def.mag, 不改弹药数据
     · 开火/自动换弹/装填仍走原链路 (tryReload / loadAmmoFromBag)
     · 面板打开、死亡、比赛结束、失焦时强制收起浮层
*/
const AMMO_CHECK={held:false,shown:false,touchHold:false,double:false,downT:0,lastTap:0,tapTimer:0,timer:0,hideT:0,open:false};
const AMMO_CHECK_LABELS={
  full:'满', almost:'几乎满了', half:'还剩一半',
  low:'快要空了', almostEmpty:'基本空了', empty:'空'
};
function ammoCheckStateOf(w){
  if(!w) return null;
  const cap=Math.max(1,Math.round((w.def&&w.def.mag)||w.mag||1));
  const n=Math.max(0,Math.round(w.mag||0));
  let label=AMMO_CHECK_LABELS.empty, tone='empty', segs=0;
  if(n>0){
    const f=n/cap;
    if(f>=1) { label=AMMO_CHECK_LABELS.full; tone='full'; segs=6; }
    else if(f>=0.8) { label=AMMO_CHECK_LABELS.almost; tone='full'; segs=5; }
    else if(f>=0.4) { label=AMMO_CHECK_LABELS.half; tone='normal'; segs=3; }
    else if(f>=0.2) { label=AMMO_CHECK_LABELS.low; tone='low'; segs=2; }
    else { label=AMMO_CHECK_LABELS.almostEmpty; tone='low'; segs=1; }
  }
  return {label:label,tone:tone,segs:segs};
}
// 背包/搜刮/弹药商店/药品轮盘打开时不该弹浮层 —— 会挡住面板
function ammoCheckPanelOpen(){
  if(typeof BAG_UI!=='undefined'&&BAG_UI&&BAG_UI.open) return true;
  if(typeof LOOT_UI!=='undefined'&&LOOT_UI&&LOOT_UI.open) return true;
  if(typeof AMMO_UI!=='undefined'&&AMMO_UI&&AMMO_UI.open) return true;
  if(typeof medWheelIsOpen==='function'&&medWheelIsOpen()) return true;
  return false;
}
function ammoCheckShow(){
  try{
    if(typeof player==='undefined'||!player||!player.alive||typeof matchOver!=='undefined'&&matchOver) return false;
    if(ammoCheckPanelOpen()) return false;
    if(player.onMG||player.onAT||player.onAA||player.onMortar) return false;
    const w=player.curW; if(!w) return false;
    const st=ammoCheckStateOf(w); if(!st) return false;
    const root=document.getElementById('ammoCheck'); if(!root) return false;
    const nm=document.getElementById('acName');
    const sv=document.getElementById('acState');
    const hint=document.getElementById('acHint');
    if(nm) nm.textContent=w.def?w.def.name:'';
    if(sv){ sv.textContent=st.label; sv.dataset.tone=st.tone; }
    if(hint) hint.textContent=(typeof TOUCHUI!=='undefined'&&TOUCHUI)
      ?'长按查弹 · 点按换弹 · 弹匣在背包「弹匣」里装填'
      :'按住 R 查弹 · 单击 R 换弹 · 双击 R 快换（弹匣落地）';
    // 实体弹匣: 备匣数与散装子弹 (69_mags)
    const sub=document.getElementById('acSub');
    if(sub){
      const mi=(typeof MAGS!=='undefined'&&MAGS.hudInfo)?MAGS.hudInfo(w):null;
      let txt='';
      if(mi){
        txt='备匣 '+(mi.spareAll||0)+' 个';
        if(mi.ammoName) txt+=' · '+mi.ammoName;
        if(!mi.hasMag) txt+=' · 枪里没弹匣';
      }
      if(sub.textContent!==txt) sub.textContent=txt;
    }
    root.dataset.tone=st.tone;
    const segs=root.querySelectorAll('#acBar i');
    for(let i=0;i<segs.length;i++) segs[i].classList.toggle('on',i<st.segs);
    clearTimeout(AMMO_CHECK.hideT);
    root.classList.remove('hidden');
    void root.offsetWidth;                 // 让过渡从 opacity:0 开始
    root.classList.add('on');
    AMMO_CHECK.open=true;
    return true;
  }catch(e){
    try{ console.warn('[ammoCheck] show',e); }catch(e2){}
    return false;
  }
}
function ammoCheckHide(delay){
  try{
    const root=document.getElementById('ammoCheck'); if(!root) return;
    clearTimeout(AMMO_CHECK.hideT);
    root.classList.remove('on');
    AMMO_CHECK.open=false;
    AMMO_CHECK.hideT=setTimeout(()=>{ try{ root.classList.add('hidden'); }catch(e){} }, Math.max(0,delay==null?120:delay));
  }catch(e){}
}
function ammoCheckCancel(){
  AMMO_CHECK.held=false; AMMO_CHECK.shown=false; AMMO_CHECK.touchHold=false; AMMO_CHECK.double=false;
  clearTimeout(AMMO_CHECK.timer); AMMO_CHECK.timer=0;
  clearTimeout(AMMO_CHECK.tapTimer); AMMO_CHECK.tapTimer=0;
  clearTimeout(AMMO_CHECK.hideT); AMMO_CHECK.hideT=0;
  AMMO_CHECK.lastTap=0;
  ammoCheckHide(0);
}
// 能否查弹: 活着、没结算、没开面板(浮层会挡住面板)
function ammoCheckCanUse(){
  if(typeof player==='undefined'||!player||!player.alive) return false;
  if(typeof matchOver!=='undefined'&&matchOver) return false;
  if(ammoCheckPanelOpen()) return false;
  return true;
}
// 按住开始计时: 200ms 后弹出浮层 (立即松手=一次点按, 不弹)
function ammoCheckHoldStart(){
  AMMO_CHECK.downT=performance.now();
  AMMO_CHECK.held=true; AMMO_CHECK.shown=false;
  clearTimeout(AMMO_CHECK.timer);
  AMMO_CHECK.timer=setTimeout(()=>{
    try{ if(AMMO_CHECK.held){ AMMO_CHECK.shown=true; ammoCheckShow(); } }catch(e){}
  },200);
}
// 松手: 返回 true 表示这次是"长按查弹"(已经看过浮层), 调用方不该再换弹
function ammoCheckHoldStop(){
  AMMO_CHECK.held=false;
  clearTimeout(AMMO_CHECK.timer); AMMO_CHECK.timer=0;
  const shown=AMMO_CHECK.shown;
  AMMO_CHECK.shown=false;
  if(shown) ammoCheckHide(120);
  return shown;
}
// 键位层调用: R 按下 / 抬起 (桌面)
// 单击 R = 普通换弹 (旧匣收回背包); 双击 R = 快速换弹 (旧匣掉地上, 按 F 拾取)
function ammoCheckKeyDown(){
  if(!ammoCheckCanUse()) return false;
  const now=performance.now();
  // 双击: 第二次按下立刻快换, 并取消还在等待的普通换弹
  if(AMMO_CHECK.lastTap&&now-AMMO_CHECK.lastTap<340){
    clearTimeout(AMMO_CHECK.tapTimer); AMMO_CHECK.tapTimer=0;
    AMMO_CHECK.lastTap=0; AMMO_CHECK.double=true;
    try{ if(typeof tryReload==='function') tryReload(true); }catch(e){}
    return true;
  }
  AMMO_CHECK.lastTap=now;
  ammoCheckHoldStart();
  return true;
}
function ammoCheckKeyUp(){
  if(!AMMO_CHECK.held&&!AMMO_CHECK.double) return false;
  if(AMMO_CHECK.double){                                   // 双击的第二下: 不查弹也不换弹
    AMMO_CHECK.double=false; AMMO_CHECK.held=false;
    clearTimeout(AMMO_CHECK.timer); AMMO_CHECK.timer=0;
    AMMO_CHECK.shown=false;
    return true;
  }
  const shown=ammoCheckHoldStop();
  const now=performance.now();
  if(shown){ AMMO_CHECK.lastTap=0; return true; }          // 长按查弹, 不换弹
  if(now-AMMO_CHECK.downT<260){
    // 单击: 延迟 380ms 执行普通换弹, 给"双击"留判定窗口
    clearTimeout(AMMO_CHECK.tapTimer);
    AMMO_CHECK.tapTimer=setTimeout(function(){
      AMMO_CHECK.tapTimer=0; AMMO_CHECK.lastTap=0;
      try{ if(typeof tryReload==='function') tryReload(false); }catch(e){}
    },380);
  } else {
    AMMO_CHECK.lastTap=0;
  }
  return true;
}
// 触屏调用: 按住换弹键查弹 / 点按换弹 (31_touch pressAct+releaseAct)
function ammoCheckTouchDown(){
  if(!ammoCheckCanUse()) return false;
  AMMO_CHECK.lastTap=0;                                    // 触屏不做双击判定, 免得和点按换弹打架
  clearTimeout(AMMO_CHECK.tapTimer); AMMO_CHECK.tapTimer=0;
  ammoCheckHoldStart();
  AMMO_CHECK.touchHold=true;
  return true;
}
function ammoCheckTouchUp(){
  if(!AMMO_CHECK.touchHold) return false;
  AMMO_CHECK.touchHold=false;
  return ammoCheckHoldStop();                              // true = 长按查弹, 调用方不再换弹
}
// 每帧兜底: 死亡/切图/开面板时立即收起
if(typeof updateHUD==='function'){
  const _ammoCheckHUD=updateHUD;
  updateHUD=function(dt){
    try{
      if(AMMO_CHECK.open){
        const bad=(typeof player==='undefined'||!player||!player.alive||(typeof matchOver!=='undefined'&&matchOver)||
          !player.curW||ammoCheckPanelOpen());
        if(bad) ammoCheckCancel();
      }
    }catch(e){}
    return _ammoCheckHUD.apply(this,arguments);
  };
}
addEventListener('blur',()=>{ try{ ammoCheckCancel(); }catch(e){} });
