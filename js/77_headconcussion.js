'use strict';
// 头部脑震荡倒地 (2026-12-09)
// 依赖: 38_tarkov (damageBodyPart 调用 tryDown), 57_downed (goDown), 75_bodyrules (救起恢复黑肢)
// 规则: 头部致命伤 (扣盔后伤害 > 命中前头部血量) 时按超杀量概率转为倒地, 而不是立即死亡。
//       超杀越多 (伤害 - 头盔减伤 - 头部当前血量) 概率越大; 失败仍按原规则死亡。
const HEADCONCUSSION=(()=>{
  const BASE=0.05, SLOPE=0.60, CAP=0.78;
  let last=null, triggers=0;

  function hpMax(){
    try{ return (typeof BODY_DEFS!=='undefined'&&BODY_DEFS.head)?BODY_DEFS.head.hp:35; }
    catch(e){ return 35; }
  }
  // dmg 是已经扣过头盔/面罩减伤后的最终头部伤害。
  // 规则: dmg > 头部总血量 → 直接死亡; 否则按 dmg/头部总血量 算脑震荡概率。
  function chanceFor(dmg,headMax){
    const max=Math.max(1,Number(headMax)||hpMax());
    const d=Math.max(0,Number(dmg)||0);
    if(d<=0||d>max) return 0;               // 超过头部总血量 = 直接死, 不给倒地
    const ratio=Math.min(1,d/max);
    return clamp(BASE+SLOPE*ratio,0,CAP);
  }

  function headMaxOf(u){
    if(!u) return hpMax();
    if(u.isPlayer) return hpMax();
    if(u.limbs) return 100;          // NPC 部位血量用 0-100
    return hpMax();
  }

  function tryDown(p,dmg,headBefore,attacker){
    if(!p||!p.alive||p.downed) return false;
    const maxHead=headMaxOf(p);
    const ch=chanceFor(dmg,maxHead);
    last={unit:p.isPlayer?'player':'npc',dmg:+Number(dmg||0).toFixed(2),
          headBefore:+Number(headBefore||0).toFixed(2),headMax:maxHead,chance:+ch.toFixed(3)};
    if(ch<=0) return false;                 // 伤害超过头部总血量 → 交给正常死亡流程
    if(Math.random()>=ch) return false;
    if(typeof goDown!=='function') return false;
    triggers++;
    p.concussionT=Math.max(8,p.concussionT||0);
    try{ goDown(p,attacker); }catch(e){ return false; }
    try{
      if(p.isPlayer&&typeof showScorePop==='function') showScorePop('头部重击 · 脑震荡倒地');
      if(typeof AudioSys!=='undefined'){
        if(AudioSys.ping) AudioSys.ping();
        else if(AudioSys.click) AudioSys.click(180,0.3,0.2);
      }
      if(typeof shakeHit==='function') shakeHit(0.8,true);
    }catch(e){}
    return true;
  }

  return {tryDown:tryDown,chanceFor:chanceFor,hpMax:hpMax,
          debug:function(){ return {last:last,triggers:triggers}; }};
})();
window.HEADCONCUSSION=HEADCONCUSSION;
