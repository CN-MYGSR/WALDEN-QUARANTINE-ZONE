'use strict';
/* ===== 72_malf.js — 武器故障 / 排障 / 仓库维修 (2026-12-08) =====
   故障类型:
     · 弹匣弹簧疲劳 (spring) —— 供弹不到位
     · 底火问题     (primer) —— 击针空响, 哑火
     · 过热与泥沙   (mud/heat) —— 连续射击过热、趴地进沙卡滞
     · 抽壳钩断裂   (extractor) —— 弹壳卡在抛壳口, 排障只能退出当前卡壳,
                                  抽壳钩本体要回仓库维修才能修好
   规则:
     · 开火按概率触发; 触发后枪卡住, 不能射击/换弹, 必须按 G 排障 (H 仍是用药)
     · 排障需要时间 (1.1~2.2s), 完成前不能开火; 切枪会取消排障但卡壳留在原枪上
     · 枪况持久化在 META.wpnWear[key]={wear,dirt,extractor}; 局内条件在 w.cond
     · 撤离/排障完成写回 META; 工作台可花货币维修 (降低故障率 + 解除抽壳钩损坏)
     · 靶场/剧情借装不故障 (练习不被卡)
*/
const MALF=(()=>{
  const TYPES={
    spring:   {label:'弹匣弹簧疲劳', hint:'供弹不到位',        clear:1.4},
    primer:   {label:'底火问题',     hint:'击针空响，哑火',    clear:1.1},
    extractor:{label:'抽壳钩卡壳',   hint:'弹壳卡在抛壳口',    clear:2.2},
    mud:      {label:'泥沙卡滞',     hint:'枪机被泥沙卡住',    clear:1.8},
    heat:     {label:'过热卡壳',     hint:'枪管过热，弹壳粘连',clear:1.6}
  };
  let forceOn=false;

  // ---------- 持久化 ----------
  function store(){
    if(!META.wpnWear||typeof META.wpnWear!=='object'||Array.isArray(META.wpnWear)) META.wpnWear={};
    return META.wpnWear;
  }
  function rec(key){
    const s=store();
    let r=s[key];
    if(!r||typeof r!=='object') r=s[key]={wear:0,dirt:0,extractor:false,repairs:0};
    r.wear=clamp(Number(r.wear)||0,0,1);
    r.dirt=clamp(Number(r.dirt)||0,0,1);
    r.extractor=!!r.extractor;
    r.repairs=Math.max(0,Math.round(Number(r.repairs)||0));
    return r;
  }
  function cond(w){
    if(!w) return null;
    if(!w.cond){
      const r=rec(w.key);
      w.cond={wear:r.wear,dirt:r.dirt,extractor:r.extractor};
    }
    return w.cond;
  }
  function enabled(){
    if(forceOn) return true;
    if(typeof CAMPAIGN!=='undefined'&&CAMPAIGN&&CAMPAIGN.rangeOnly) return false;
    if(typeof usesLoanKit==='function'&&usesLoanKit()) return false;
    return true;
  }
  function jammed(w){ return !!(w&&w.jam); }
  function currentJam(){ const w=(typeof player!=='undefined'&&player)?player.curW:null; return (w&&w.jam)||null; }
  function pct(n){ return Math.round(clamp(n,0,1)*100); }

  // ---------- 概率 ----------
  function chance(w,c,spring){
    const heatExcess=Math.max(0,(w.heat||0)-0.72);
    let p=0.0011
      +c.wear*0.006
      +c.dirt*0.011
      +heatExcess*0.035
      +(spring||0)*0.006
      +(c.extractor?0.075:0);
    return clamp(p,0,0.35);
  }
  function rollType(w,c){
    const heat=Math.max(0,(w.heat||0)-0.78);
    const spring=w.magSpring||0;
    const entries=[
      ['spring',0.45+spring*2.2],
      ['primer',0.35+c.dirt*0.6],
      ['mud',0.20+c.dirt*2.6],
      ['heat',0.15+heat*6.0],
      ['extractor',c.extractor?2.6:0.25+c.wear*0.5]
    ];
    let total=0; for(const e of entries) total+=e[1];
    let r=Math.random()*total;
    for(const e of entries){ r-=e[1]; if(r<=0) return e[0]; }
    return entries[0][0];
  }
  function setJam(w,type,broken){
    const t=TYPES[type]||TYPES.spring;
    w.jam={type:type,label:t.label,hint:t.hint,clear:t.clear||1.4,broken:!!broken};
    if(broken&&type==='extractor') w.jam.label='抽壳钩断裂';
    // 每次故障都会让枪况/泥沙更差, 这样仓库维修才有意义
    const co=cond(w);
    co.wear=clamp(co.wear+0.004,0,1);
    if(type==='mud') co.dirt=clamp(co.dirt+0.03,0,1);
    else co.dirt=clamp(co.dirt+0.004,0,1);
    if(typeof player!=='undefined'&&player&&player.clearing&&player.clearing.w===w) player.clearing=null;
    try{
      if(typeof AudioSys!=='undefined'){
        AudioSys.click(420,0.2,0.06);
        if(AudioSys.metalSlide) AudioSys.metalSlide(0.22,0.1,650,260);
      }
    }catch(e){}
  }
  // 开火前调用: 触发故障返回 true (本次不发射)
  function tryMalfunction(w){
    if(!w||w.jam||!enabled()) return false;
    if(w.def&&(w.def.mortar||w.def.rocket||w.def.atRifle)) return false;  // 单发/曲射不参与
    const c=cond(w);
    const p=chance(w,c,w.magSpring||0);
    if(p<=0||Math.random()>=p) return false;
    const type=rollType(w,c);
    // 抽壳钩只有一部分故障会真的把钩子打断; 已经损坏的钩子每次卡壳都算断裂
    const broken=(type==='extractor') ? (c.extractor||Math.random()<0.28) : false;
    // 哑火/抛壳故障会吃掉一发弹 (空响/卡住的弹壳)
    if(type==='primer'||type==='extractor') w.mag=Math.max(0,(w.mag||0)-1);
    setJam(w,type,broken);
    if(broken) c.extractor=true;
    return true;
  }
  // 有卡壳时扣扳机: 提示一次
  function onTriggerBlocked(w){
    if(!w||!w.jam) return;
    const now=(typeof nowT==='number')?nowT:performance.now()/1000;
    if(now-(w._jamHintT||-99)<1.6) return;
    w._jamHintT=now;
    try{ if(typeof AudioSys!=='undefined') AudioSys.click(300,0.2,0.05); }catch(e){}
  }
  function onShot(w){
    if(!w||!w.def||w.def.mortar||w.def.rocket||w.def.atRifle) return;
    const c=cond(w);
    c.wear=clamp(c.wear+0.000035,0,1);
    w.heat=clamp((w.heat||0)+(w.def&&w.def.type==='auto'?0.020:0.035),0,1.3);
    w.magSpring=clamp((w.magSpring||0)+0.0045,0,1);
    w.shots=(w.shots||0)+1;
  }
  // 过热带来的散布惩罚 (连续扫射越打越散)
  function spreadMul(w){
    const h=(w&&w.heat)||0;
    return 1+Math.max(0,h-0.45)*1.1;
  }

  // ---------- 排障 (G) ----------
  function tryClear(){
    if(typeof player==='undefined'||!player||!player.alive||!player.deployed) return false;
    const w=player.curW;
    if(!w||!w.jam) return false;
    if(player.clearing) return true;
    player.clearing={w:w,t:0,total:w.jam.clear||1.4,broken:!!w.jam.broken};
    try{ if(typeof AudioSys!=='undefined'&&AudioSys.metalSlide) AudioSys.metalSlide(0.25,0.2,600,220); }catch(e){}
    return true;
  }
  function finishClear(pl){
    const c=pl.clearing; pl.clearing=null;
    if(!c) return;
    const w=c.w;
    if(w&&w.jam) w.jam=null;
    if(c.broken&&w){ const co=cond(w); co.extractor=true; }
    try{
      if(typeof AudioSys!=='undefined'){
        if(AudioSys.metalSlide) AudioSys.metalSlide(0.3,0.12,1400,820);
        AudioSys.click(1600,0.2,0.04);
      }
    }catch(e){}
    if(typeof showScorePop==='function')
      showScorePop(c.broken?'已排除卡壳 · 抽壳钩断裂，回仓库维修':'排障完成');
    bankOne(w);
  }
  function update(dt){
    if(typeof player==='undefined'||!player) return;
    if(!player.alive){ if(player.clearing) player.clearing=null; return; }
    for(const w of (player.slots||[])){
      if(w) w.heat=clamp((w.heat||0)-0.16*dt,0,1.3);
    }
    if(player.clearing&&player.clearing.w===player.curW&&player.curW&&player.curW.jam){
      player.clearing.t+=dt;
      if(player.clearing.t>=player.clearing.total) finishClear(player);
    }
    // 趴地匍匐: 枪里慢慢进沙
    if(player.alive&&player.deployed&&player.prone&&player.curW){
      const spd=Math.hypot(player.vel.x,player.vel.z);
      if(spd>0.4){ const c=cond(player.curW); c.dirt=clamp(c.dirt+0.0022*dt,0,1); }
    }
    if(player.clearing&&player.curW!==player.clearing.w) player.clearing=null;
  }

  // ---------- 写回 / 维修 ----------
  function bankOne(w){
    if(!w||typeof WPN_DEFS==='undefined'||!WPN_DEFS[w.key]) return;
    if(!enabled()) return;
    const c=cond(w); if(!c) return;
    const r=rec(w.key);
    r.wear=c.wear; r.dirt=c.dirt; r.extractor=c.extractor;
    if(typeof saveMeta==='function') saveMeta();
  }
  function bankCondition(){
    if(typeof player==='undefined'||!player) return;
    for(const w of (player.slots||[])) bankOne(w);
  }
  function repairInfo(key){
    if(!key) return null;
    const r=rec(key);
    const need=(r.wear>0.005||r.dirt>0.005||r.extractor);
    const cost=Math.round(80+r.wear*520+r.dirt*260+(r.extractor?900:0));
    return {key:key,wear:r.wear,dirt:r.dirt,extractor:r.extractor,
            cond:100-pct(r.wear),need:need,cost:need?cost:0,repairs:r.repairs||0};
  }
  function repair(key){
    const info=repairInfo(key);
    if(!info) return {ok:false,reason:'没有可维修的武器'};
    if(!info.need) return {ok:false,reason:'维护良好，无需维修'};
    if((META.wallet||0)<info.cost) return {ok:false,reason:'货币不足 · 需要 ¥'+info.cost};
    META.wallet-=info.cost;
    const r=rec(key); r.wear=0; r.dirt=0; r.extractor=false; r.repairs++;
    if(typeof saveMeta==='function') saveMeta();
    try{ if(typeof AudioSys!=='undefined'&&AudioSys.metalSlide) AudioSys.metalSlide(0.35,0.2,500,1200); }catch(e){}
    return {ok:true,cost:info.cost};
  }
  function repairLabel(info){
    if(!info) return '';
    if(!info.need) return '维护良好，无需维修';
    return '枪况 '+info.cond+'% · 泥沙 '+pct(info.dirt)+'% · 抽壳钩 '+(info.extractor?'损坏':'正常');
  }
  // 工作台维修行 (38 的 renderWorkbenchRows 末尾追加)
  function workbenchHTML(){
    if(typeof ARMORY_TAB==='undefined'||ARMORY_TAB!=='workbench') return '';
    const key=(typeof WORKBENCH_KEY==='string'&&WORKBENCH_KEY)?WORKBENCH_KEY:
      ((META.loadout&&META.loadout.primary)||'');
    if(!key||typeof WPN_DEFS==='undefined'||!WPN_DEFS[key]) return '';
    const info=repairInfo(key);
    const note=info.need?('维修费 ¥'+formatMoney(info.cost)+' · 维修后故障率下降'):'维护良好，无需维修';
    return '<div class="arRow wbMalfRow"><div class="arBody"><div class="arName">武器维护</div>'
      +'<div class="arDesc">'+repairLabel(info)+'</div>'
      +'<div class="arOwned">'+note+'</div></div>'
      +'<button class="optBtn arBtn" data-malf-repair="'+key+'" '+(info.need?'':'disabled')+'>'
      +(info.need?'维修':'无需维修')+'</button></div>';
  }

  // ---------- HUD ----------
  function hudInfo(w){
    if(!w) return null;
    const c=cond(w);
    const clearing=(typeof player!=='undefined'&&player&&player.clearing&&player.clearing.w===w&&w.jam);
    return {
      cond:100-pct(c.wear), dirt:pct(c.dirt), extractor:!!c.extractor,
      jam:w.jam?w.jam.label:null, jamHint:w.jam?w.jam.hint:'',
      clearing:!!clearing,
      clearLeft:clearing?Math.max(0,player.clearing.total-player.clearing.t):0
    };
  }

  // ---------- 调试 ----------
  function setForce(on){ forceOn=!!on; }
  function forceJam(type,broken){
    const w=(typeof player!=='undefined'&&player)?player.curW:null;
    if(!w) return null;
    setJam(w,type,broken);
    const c=cond(w);
    if(broken) c.extractor=true;
    return w.jam.label;
  }
  function clearInstant(){
    const w=(typeof player!=='undefined'&&player)?player.curW:null;
    if(w&&w.jam){ w.jam=null; if(typeof player!=='undefined'&&player) player.clearing=null; }
  }

  // ---------- 接线 ----------
  function init(){
    // 撤离: 把局内枪况写回存档 (须在 mergeRunLoot 清空 RUN 之前)
    if(typeof mergeRunLoot==='function'){
      const _merge=mergeRunLoot;
      mergeRunLoot=function(loot){
        try{ bankCondition(); }catch(e){}
        return _merge.apply(this,arguments);
      };
    }
    // 工作台: 武器维护行 + 维修按钮
    if(typeof renderWorkbenchRows==='function'){
      const _rwr=renderWorkbenchRows;
      renderWorkbenchRows=function(){
        const html=_rwr.apply(this,arguments);
        try{ return html+workbenchHTML(); }catch(e){ return html; }
      };
    }
    if(typeof bindWorkbench==='function'){
      const _bw=bindWorkbench;
      bindWorkbench=function(){
        const r=_bw.apply(this,arguments);
        try{
          for(const btn of document.querySelectorAll('[data-malf-repair]')){
            if(btn._malfBound) continue;
            btn._malfBound=true;
            btn.onclick=function(){
              const res=repair(btn.dataset.malfRepair);
              if(!res.ok){ if(typeof showScorePop==='function') showScorePop(res.reason||'维修失败'); return; }
              if(typeof showScorePop==='function') showScorePop('维修完成 · 支出 ¥'+formatMoney(res.cost));
              if(typeof saveMeta==='function') saveMeta();
              if(typeof renderArmory==='function') renderArmory('workbench');
            };
          }
        }catch(e){}
        return r;
      };
    }
    // 存档归一化
    try{ store(); }catch(e){}
    // 部署/重生: 清掉上一局排障状态 (卡壳在新建的槽位上本来就不存在)
    if(typeof deployPlayer==='function'){
      const _dp=deployPlayer;
      deployPlayer=function(){
        try{ if(typeof player!=='undefined'&&player) player.clearing=null; }catch(e){}
        return _dp.apply(this,arguments);
      };
    }
  }
  init();

  return {
    enabled:enabled, cond:cond, jammed:jammed, currentJam:currentJam,
    tryMalfunction:tryMalfunction, onTriggerBlocked:onTriggerBlocked, onShot:onShot, spreadMul:spreadMul,
    tryClear:tryClear, update:update, hudInfo:hudInfo, repairInfo:repairInfo, repair:repair,
    bankCondition:bankCondition, workbenchHTML:workbenchHTML,
    setForce:setForce, forceJam:forceJam, clearInstant:clearInstant,
    types:TYPES
  };
})();
