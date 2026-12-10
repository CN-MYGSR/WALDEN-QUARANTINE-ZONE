'use strict';
/* ===== 73_trauma.js — 气胸 / 踉跄 / 肌肉痉挛 (2026-12-08) =====
   气胸 (pneumothorax):
     · 胸部受到足量钝伤/枪伤后概率发生; 呼吸受限 —— 体力消耗更快、回复更慢、
       屏息撑不住(2.2s 强制松气), 并不定时咳嗽(镜头轻抖 + 压抑)
     · 不会自己好; 用医疗包/手术包处理后才解除 (treat='heal'/'black')
   踉跄 (stagger):
     · 单次被打掉 ≥14 总血 / 腿部 ≥8: 短暂失衡 0.5~1.2s —— 移速减半、
       禁止冲刺/起跳、镜头横滚+抖动、散布变大
   肌肉痉挛 (spasm):
     · 手臂受伤后不定时抽一下 (1.1~1.6s): 镜头高频抖动、散布显著变大;
       止痛药/吗啡可压制, 医疗包恢复手臂后也会减轻
   另: 删除受击方向指示器与红屏闪 —— 受击反馈只保留血渍/低血量暗角/抖动/音效
*/
const TRAUMA=(()=>{
  const CHIPS={pneumo:{label:'气胸 · 呼吸受限',cls:'pn'},stagger:{label:'踉跄',cls:'st'},
               spasm:{label:'手臂痉挛',cls:'sp'}};
  let chipCache='';

  function ensure(p){
    p=(p||player);
    if(!p) return null;
    if(!p.trauma) p.trauma={pneumo:0,pnSev:0,staggerT:0,staggerSev:0,spasmT:0,spasmNext:0,
                            spasmSev:0,armLoad:0,coughT:0,coughNext:0,breathT:0,treats:0};
    const t=p.trauma;
    t.pneumo=t.pneumo?1:0; t.pnSev=clamp(Number(t.pnSev)||0,0,1);
    t.staggerT=Math.max(0,Number(t.staggerT)||0); t.spasmT=Math.max(0,Number(t.spasmT)||0);
    return t;
  }
  function reset(p){ if(p) p.trauma=null; ensure(p); }
  function painK(p){
    const pk=(typeof painPower==='function')?painPower(p):0;
    return clamp(Number(pk)||0,0,1);
  }

  // ---------- 触发 ----------
  function startStagger(p,sev){
    const t=ensure(p); if(!t) return;
    if(t.staggerT>0.15) return;                     // 不叠加
    t.staggerT=clamp(0.5+sev*0.75,0.5,1.25);
    t.staggerSev=clamp(0.4+sev,0.4,1);
    p.sprinting=false; p.braced=false;
    try{ if(typeof addTrauma==='function') addTrauma(0.35); }catch(e){}
    try{ if(typeof showScorePop==='function') showScorePop('踉跄 · 失去重心'); }catch(e){}
    try{ if(typeof AudioSys!=='undefined'&&AudioSys.metalSlide) AudioSys.metalSlide(0.2,0.15,320,120); }catch(e){}
  }
  function startPneumo(p,sev){
    const t=ensure(p); if(!t||t.pneumo) return;
    t.pneumo=1; t.pnSev=clamp(0.35+sev*0.55,0.35,1); t.coughNext=(typeof nowT==='number'?nowT:0)+3+Math.random()*4;
    p.holdBreath=false; t.breathT=0;
    try{ if(typeof showScorePop==='function') showScorePop('气胸! 呼吸受限 · 需医疗包/手术包'); }catch(e){}
    try{ if(typeof addTrauma==='function') addTrauma(0.4); }catch(e){}
  }
  function startSpasm(p,sev){
    const t=ensure(p); if(!t) return;
    t.spasmT=Math.max(t.spasmT,1.05+Math.random()*0.5);
    t.spasmSev=clamp(0.35+sev,0.35,1);
    try{ if(typeof addTrauma==='function') addTrauma(0.12); }catch(e){}
  }
  function clearPneumo(){
    const t=ensure(player); if(!t) return false;
    const had=!!t.pneumo;
    t.pneumo=0; t.pnSev=0; t.coughT=0;
    if(had){ try{ if(typeof showScorePop==='function') showScorePop('气胸已处理 · 呼吸恢复'); }catch(e){} }
    return had;
  }
  function suppressSpasm(){
    const t=ensure(player); if(!t) return false;
    const had=t.spasmT>0||t.armLoad>0.25;
    t.spasmT=0; t.spasmNext=(typeof nowT==='number'?nowT:0)+14;
    return had;
  }

  // 受击观测: 由 applyPlayerBodyDamage 包装调用
  function onDamage(ev){
    const p=player;
    if(!p||!p.alive||p.downed||(typeof matchOver!=='undefined'&&matchOver)) return;
    const t=ensure(p); if(!t) return;
    const total=Math.max(0,ev.total||0), thorax=Math.max(0,ev.thorax||0),
          legs=Math.max(0,ev.legs||0), arms=Math.max(0,ev.arms||0);
    if(total<=0) return;
    // 踉跄: 中等以上单次伤害 / 腿伤
    if(t.staggerT<=0.1&&(total>=14||legs>=8)){
      const c=clamp(0.3+total/90,0.25,0.85);
      if(Math.random()<c) startStagger(p,clamp(total/55+legs/22,0.2,1));
    }
    // 气胸: 胸部贯穿/钝伤
    if(!t.pneumo&&thorax>=18){
      const c=clamp(0.18+thorax/140,0.15,0.6);
      if(Math.random()<c) startPneumo(p,clamp(thorax/70,0.2,1));
    }
    // 痉挛: 手臂受伤
    if(arms>=8){
      const c=clamp(0.2+arms/60,0.18,0.55);
      if(Math.random()<c&&t.spasmT<=0) startSpasm(p,clamp(arms/30,0.2,1));
    }
  }

  // ---------- 每帧 ----------
  function update(dt){
    const p=player;
    if(!p) return;
    if(!p.alive){ if(p.trauma){ p.trauma.staggerT=0; p.trauma.spasmT=0; p.trauma.pneumo=0; } writeChips(p); return; }
    const t=ensure(p); if(!t) return;
    const now=(typeof nowT==='number')?nowT:performance.now()/1000;
    t.staggerT=Math.max(0,t.staggerT-dt);
    t.spasmT=Math.max(0,t.spasmT-dt);
    // 手臂负荷: 手臂血量越低越容易抽
    let armLoad=0;
    if(p.body){
      let hp=0,max=0;
      for(const k of ['armL','armR']){ if(p.body[k]){ hp+=p.body[k].hp; max+=p.body[k].max; } }
      if(max>0) armLoad=clamp(1-hp/max,0,1);
    }
    armLoad=clamp(armLoad*(1-painK(p)*0.55),0,1);
    t.armLoad=armLoad;
    if(!t.spasmT&&armLoad>0.22&&now>=t.spasmNext){
      startSpasm(p,armLoad);
      t.spasmNext=now+7+Math.random()*6-armLoad*2;
    }
    // 气胸: 逐渐加重 + 咳嗽
    if(t.pneumo){
      t.pnSev=clamp(t.pnSev+dt*0.004,0,1);
      t.coughT=Math.max(0,t.coughT-dt);
      if(now>=t.coughNext){
        t.coughT=0.7;
        t.coughNext=now+4.5+Math.random()*4;
        try{ if(typeof addTrauma==='function') addTrauma(0.12+t.pnSev*0.1); }catch(e){}
        try{ if(typeof AudioSys!=='undefined'&&AudioSys.hurt) AudioSys.hurt(); }catch(e){}
      }
      // 屏息撑不住
      if(p.holdBreath){ t.breathT+=dt; if(t.breathT>2.2){ p.holdBreath=false; t.breathT=0; } }
      else t.breathT=Math.max(0,t.breathT-dt*2);
    }
    writeChips(p);
  }

  function writeChips(p){
    const el=document.getElementById('traumaHud');
    if(!el) return;
    const t=p&&p.trauma;
    const parts=[];
    if(t&&t.pneumo) parts.push('<span class="traumaChip pn">气胸 · 呼吸受限</span>');
    if(t&&t.staggerT>0) parts.push('<span class="traumaChip st">踉跄</span>');
    if(t&&t.spasmT>0) parts.push('<span class="traumaChip sp">手臂痉挛</span>');
    const html=parts.join('');
    if(html!==chipCache){ chipCache=html; el.innerHTML=html; el.style.display=html?'block':'none'; }
  }

  // ---------- 供其他系统读的系数 ----------
  function staggered(){ const t=player&&player.trauma; return !!(t&&t.staggerT>0); }
  function pneumoActive(){ const t=player&&player.trauma; return !!(t&&t.pneumo); }
  function speedMul(){
    const t=player&&player.trauma; if(!t) return 1;
    let m=1;
    if(t.staggerT>0) m*=0.5;
    if(t.pneumo) m*=0.88;
    return m;
  }
  function staminaDrainMul(){
    const t=player&&player.trauma; if(!t) return 1;
    let m=1;
    if(t.pneumo) m*=1.7;
    if(t.staggerT>0) m*=1.15;
    return m;
  }
  function staminaRegenMul(){
    const t=player&&player.trauma; if(!t) return 1;
    return t.pneumo?0.55:1;
  }
  function spreadMul(){
    const t=player&&player.trauma; if(!t) return 1;
    let m=1;
    if(t.spasmT>0) m*=1+0.9*t.spasmSev;
    if(t.staggerT>0) m*=1.25;
    return m;
  }
  function cameraOffsets(){
    const t=player&&player.trauma;
    if(!t) return {x:0,y:0,z:0};
    const now=(typeof nowT==='number')?nowT:performance.now()/1000;
    let x=0,y=0,z=0;
    if(t.staggerT>0){
      const k=t.staggerSev*Math.min(1,t.staggerT*1.7);
      z+=Math.sin(now*7.3)*0.022*k;
      x+=Math.sin(now*5.1+0.7)*0.012*k;
    }
    if(t.spasmT>0){
      const k=t.spasmSev*Math.min(1,t.spasmT*2.2);
      x+=(Math.sin(now*41)+Math.sin(now*67)*0.6)*0.0045*k;
      y+=(Math.sin(now*37+1.3)+Math.sin(now*59)*0.5)*0.0045*k;
      z+=Math.sin(now*29)*0.008*k;
    }
    if(t.pneumo&&t.coughT>0){
      const k=t.coughT/0.7;
      x+=Math.sin(now*31)*0.006*k; z+=Math.sin(now*23+0.5)*0.012*k;
    }
    return {x:x,y:y,z:z};
  }

  // ---------- 治疗 ----------
  function treatWithMed(key){
    const p=player; if(!p) return null;
    const done=[];
    if(key==='medkit'||key==='cms'){
      if(clearPneumo()) done.push('pneumo');
      if(p.trauma){ p.trauma.spasmT=0; p.trauma.spasmNext=(typeof nowT==='number'?nowT:0)+10; }
      if(key==='medkit'&&p.trauma) p.trauma.armLoad=Math.max(0,p.trauma.armLoad-0.35);
    }
    if(key==='painkiller'||key==='morphine'){
      if(suppressSpasm()) done.push('spasm');
    }
    return done;
  }
  function status(){
    const t=player&&player.trauma; if(!t) return [];
    const out=[];
    if(t.pneumo) out.push({id:'pneumo',label:'气胸',sev:t.pnSev});
    if(t.staggerT>0) out.push({id:'stagger',label:'踉跄',sev:t.staggerSev});
    if(t.spasmT>0) out.push({id:'spasm',label:'痉挛',sev:t.spasmSev});
    return out;
  }
  function debug(){
    const t=ensure(player);
    return {pneumo:!!(t&&t.pneumo),pnSev:+(t?t.pnSev:0).toFixed(2),stagger:!!(t&&t.staggerT>0),
            staggerT:+(t?t.staggerT:0).toFixed(2),spasm:!!(t&&t.spasmT>0),spasmT:+(t?t.spasmT:0).toFixed(2),
            armLoad:+(t?t.armLoad:0).toFixed(2),speed:+speedMul().toFixed(2),spread:+spreadMul().toFixed(2),
            stamDrain:+staminaDrainMul().toFixed(2),chips:(document.getElementById('traumaHud')||{}).textContent||''};
  }

  // ---------- 接线 ----------
  // ① 受击观测: 包 applyPlayerBodyDamage (38 的部位结算入口)
  if(typeof applyPlayerBodyDamage==='function'){
    const _apbd=applyPlayerBodyDamage;
    applyPlayerBodyDamage=function(amt,attacker,isHead,part){
      const p=player;
      let before=null;
      if(p&&p.body){ before={}; for(const k of ['thorax','head','stomach','armL','armR','legL','legR']) before[k]=p.body[k]?p.body[k].hp:0; }
      const r=_apbd.apply(this,arguments);
      try{
        if(p&&p.body){
          const ev={total:0,thorax:0,legs:0,arms:0};
          for(const k in before){
            const lost=Math.max(0,before[k]-(p.body[k]?p.body[k].hp:0));
            if(lost>0){ ev.total+=lost; if(k==='thorax') ev.thorax+=lost; if(k[0]==='l'&&k.indexOf('leg')===0) ev.legs+=lost; if(k[0]==='a') ev.arms+=lost; }
          }
          if(ev.total<=0) ev.total=Math.max(0,amt||0);
          onDamage(ev);
        }
      }catch(e){}
      return r;
    };
  }
  // ② 医疗品治疗: 包 finishMedUse 拿到用的什么药
  if(typeof bestMedIndex==='function'){
    // 气胸时 H 快速用药优先选医疗包/手术包 (否则 bestMedIndex 只看出血/肢体)
    const _bmi=bestMedIndex;
    bestMedIndex=function(){
      try{
        if(pneumoActive()&&player&&player.medItems){
          const i=player.medItems.findIndex(m=>m&&m.uses>0&&(m.key==='medkit'||m.key==='cms'));
          if(i>=0) return i;
        }
      }catch(e){}
      return _bmi.apply(this,arguments);
    };
  }
  if(typeof finishMedUse==='function'){
    const _fmu=finishMedUse;
    finishMedUse=function(){
      const p=player;
      const it=p&&p.medItems&&p._medIdx!==undefined?p.medItems[p._medIdx]:null;
      const key=it&&it.key;
      const r=_fmu.apply(this,arguments);
      try{ if(key) treatWithMed(key); }catch(e){}
      return r;
    };
  }
  // ③ 每帧 + 死亡/重开复位
  if(typeof updateHUD==='function'){
    const _uh=updateHUD;
    updateHUD=function(dt){
      const r=_uh.apply(this,arguments);
      try{ update(dt||0.016); }catch(e){}
      return r;
    };
  }
  if(typeof deployPlayer==='function'){
    const _dp=deployPlayer;
    deployPlayer=function(){
      try{ if(player) reset(player); }catch(e){}
      return _dp.apply(this,arguments);
    };
  }
  return {ensure,reset,onDamage,update,startStagger,startPneumo,startSpasm,clearPneumo,suppressSpasm,
          treatWithMed,staggered,pneumoActive,speedMul,staminaDrainMul,staminaRegenMul,spreadMul,
          cameraOffsets,status,debug,CHIPS};
})();
window.TRAUMA_DEBUG=TRAUMA;
