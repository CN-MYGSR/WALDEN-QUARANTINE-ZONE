'use strict';
/* ===== 75_bodyrules.js — 拟真部位规则 (2026-12-08) =====
   规则:
     · 腿部全黑 → 倒地 (单腿黑只严重减速)
     · 手臂全黑 → 不能持枪/装填/使用物品/搜刮/切枪/投雷 (连医疗品也不能用, 只能等 AI 队友)
     · 胸部全黑 → 倒地 (由 57_downed 的 goDown 接管)
     · 胃部全黑 → 饱食度清零
     · 头部全黑 → 直接死亡；但 77_headconcussion 会按超杀量先掷脑震荡倒地, 掷中则进入倒地而不是死亡
     · 手臂受伤 → 射击精度下降 (按双臂剩余血量线性)
     · 腿部受伤 → 移速下降 (tarkovSpeedMul 里按剩余血量平滑)
     · 胸部受伤 → 持续流血 (rollWounds 保证叠 bleed)
     · 胃部受伤 → 一次性降低饱食度 (rollWounds 按伤害扣)
   AI 队友治疗/救援会把全黑四肢恢复到 30%, 所以"手臂全黑"只能靠队友解除。
*/
const BODYRULES=(()=>{
  function B(){ return player&&player.body?player.body:null; }
  function ratio(keys){
    const b=B(); if(!b) return 1;
    let hp=0,max=0;
    for(const k of keys){ if(b[k]){ hp+=b[k].hp; max+=b[k].max; } }
    return max>0?clamp(hp/max,0,1):1;
  }
  function armsBlacked(){
    const b=B(); return !!(b&&((b.armL&&b.armL.hp<=0)||(b.armR&&b.armR.hp<=0)));
  }
  function legsBlacked(){
    const b=B(); return !!(b&&((b.legL&&b.legL.hp<=0)||(b.legR&&b.legR.hp<=0)));
  }
  // 手臂受伤: 准度惩罚 (双臂全黑时射击本来就被锁死)
  function spreadMul(){
    const r=ratio(['armL','armR']);
    let m=1+(1-r)*0.85;
    if(armsBlacked()) m*=1.6;
    return m;
  }
  // 腿部受伤: 移速惩罚 (0 血 → 0.55x, 满血 → 1x)
  function legSpeedMul(){
    const r=ratio(['legL','legR']);
    return 0.55+0.45*r;
  }
  function warn(msg){
    const now=(typeof nowT==='number')?nowT:performance.now()/1000;
    if(now-(warn._t||-99)<2.2) return;
    warn._t=now;
    if(typeof showScorePop==='function') showScorePop(msg);
  }
  function handsLocked(){
    if(!player||!player.alive||player.downed) return false;
    return armsBlacked();
  }
  function warnLocked(msg){
    if(typeof showScorePop==='function') showScorePop(msg||'手臂全黑 · 无法持枪/使用物品 · 等待医疗兵');
  }
  // 枪模暂时隐藏 (手断了拿不住枪); 手臂恢复后自动放回来
  let vmHidden=false;
  function setGunHidden(hide){
    if(typeof VM==='undefined'||!VM||!VM.root) return;
    if(hide){
      if(VM.root.visible){ VM.root.visible=false; vmHidden=true; }
    }else if(vmHidden){
      vmHidden=false;
      const busy=player&&(player.onMG||player.onMortar||player.onAT||player.onAA||player.onVehicle);
      if(!busy) VM.root.visible=true;
    }
  }
  function blockUse(msg){
    if(!handsLocked()) return false;
    warn(msg||'手臂全黑 · 无法持枪/使用物品 · 等待医疗兵');
    return true;
  }
  function cancelOngoingUse(){
    const p=player;
    if(!p||!handsLocked()) return;
    if(p.medUseT>0){
      p.medUseT=0; p.usingKind='';
      try{ if(typeof showScorePop==='function') showScorePop('手臂全黑 · 使用被打断'); }catch(e){}
    }
    if(p.ads) p.ads=false;
  }
  // 救援/治疗后: 把全黑的四肢/胸部恢复到 30%, 否则会立刻再次倒地
  function restoreBlackParts(s){
    if(!s||!s.body) return;
    const b=s.body;
    for(const k of ['head','legL','legR','armL','armR','thorax']){
      if(b[k]&&b[k].hp<=0){ b[k].hp=Math.max(1,b[k].max*0.3); if(s.blacked) s.blacked[k]=false; }
    }
    if(typeof tkSyncHp==='function') tkSyncHp(s);
    if(typeof tkSyncLegacy==='function') tkSyncLegacy(s);
  }
  // ---------- HUD ----------
  function updateHUD(){
    const el=document.getElementById('handsWarn');
    if(!el) return;
    const show=!!(player&&player.alive&&!player.downed&&armsBlacked());
    const txt='手臂全黑 · 无法持枪/使用物品 · 等待医疗兵';
    if(el._on!==show){ el._on=show; el.style.display=show?'block':'none'; }
    if(show&&el.textContent!==txt) el.textContent=txt;
  }
  function update(dt){
    const p=player;
    if(!p) return;
    if(handsLocked()){
      cancelOngoingUse();
      // 手断了不能开镜/架枪/低位持枪, 枪模暂时隐藏
      if(p.ads){ p.ads=false; if(typeof VM!=='undefined'&&VM) VM.adsBlend=0; warn('手臂全黑 · 无法开镜'); }
      if(p.braced) p.braced=false;
      if(p.carry==='low') p.carry='high';
      setGunHidden(true);
    }else setGunHidden(false);
    // 腿部全黑兜底: 正常由 onPartBlacked 触发, 这里防止别的路径漏掉
    if(p.alive&&!p.downed&&legsBlacked()&&typeof goDown==='function') goDown(p,null);
    updateHUD();
  }

  // ---------- 动作锁 ----------
  function hook(name,blocker){
    if(typeof window[name]!=='function') return;
    const orig=window[name];
    window[name]=function(){
      if(blocker.call(this)) return (name==='tryReload')?false:undefined;
      return orig.apply(this,arguments);
    };
  }
  // playerShoot / tryInteract / startUseAnim 等是全局 function 声明
  hook('playerShoot',function(){ return blockUse(); });
  hook('tryReload',function(){ return blockUse('手臂全黑 · 无法装填 · 等待医疗兵'); });
  hook('tryInteract',function(){ return blockUse('手臂全黑 · 无法操作物品'); });
  hook('switchSlot',function(){ return blockUse('手臂全黑 · 无法切枪'); });
  hook('startUseAnim',function(){ return blockUse('手臂全黑 · 无法使用物品'); });
  hook('useMedQuick',function(){ return blockUse(); });
  hook('useFoodQuick',function(){ return blockUse(); });
  hook('useLootFromBag',function(){ return blockUse(); });
  hook('bagEquipWeapon',function(){ return blockUse(); });
  hook('setCarryStance',function(){ return blockUse('手臂全黑 · 无法改变持枪姿势'); });
  // 投雷是玩家对象上的方法
  if(typeof player!=='undefined'&&player&&typeof player.releaseNade==='function'){
    const _n=player.releaseNade;
    player.releaseNade=function(){
      if(blockUse('手臂全黑 · 无法投掷')) return false;
      return _n.apply(this,arguments);
    };
  }
  // 救援: 救起后恢复全黑部位
  if(typeof reviveUnit==='function'){
    const _rv=reviveUnit;
    reviveUnit=function(s,byWhom){
      const r=_rv.apply(this,arguments);
      try{ if(r) restoreBlackParts(s); }catch(e){}
      return r;
    };
  }

  if(typeof updatePlayer==='function'){
    const _up=updatePlayer;
    updatePlayer=function(dt){
      const r=_up.apply(this,arguments);
      try{ update(dt); }catch(e){}
      return r;
    };
  }
  return {armsBlacked,legsBlacked,spreadMul,legSpeedMul,handsLocked,warnLocked,setGunHidden,restoreBlackParts,debug:function(){
    return {arms:+ratio(['armL','armR']).toFixed(2),legs:+ratio(['legL','legR']).toFixed(2),
            armsBlacked:armsBlacked(),legsBlacked:legsBlacked(),
            spread:+spreadMul().toFixed(2),legSpeed:+legSpeedMul().toFixed(2)};
  }};
})();
window.BODYRULES_DEBUG=BODYRULES;
