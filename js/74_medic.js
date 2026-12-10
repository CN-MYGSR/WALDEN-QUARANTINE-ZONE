'use strict';
/* ===== 74_medic.js — 队友治疗 (F) + AI 医疗兵状态机 (2026-12-08) =====
   玩家侧:
     · 靠近受伤的友军 AI(2.6m 内) 按 F 开始治疗, 需要医疗包/手术包或绷带
     · 治疗读条 2.0s(绷带)/3.0s(医疗包), 走远/目标倒地会中断; 完成才消耗药品
    AI 侧 (状态机):
     · idle/战斗 → medic(move) 向玩家移动 → medic(heal) 贴身读条 3.2s → idle
     · 只在玩家明显受伤(总血<78% / 四肢<65 / 气胸 / 出血)且附近无近战威胁时启动
     · 每名医疗兵每局 2 次, 冷却 30s; 同一时间只允许一名医疗兵接手(player._medicBot)
     · 会一并处理气胸与手臂痉挛 (与 73_trauma 联动)
*/
const MEDIC=(()=>{
  let hudCache='';

  function aliveAlly(b){
    return !!(b&&b!==player&&!b.isPlayer&&b.alive&&!b.downed&&!b.onVehicle&&b.team===player.team);
  }
  function needsHealUnit(b){
    if(!b) return false;
    const hpMax=(b.hpMul?100*b.hpMul:100);
    if((b.hp||0)<Math.min(85,hpMax-8)) return true;
    if(b.limbs){
      for(const k in b.limbs) if(b.limbs[k]<70) return true;
    }
    return false;
  }
  function playerNeedsHeal(p){
    p=p||player;
    if(!p||!p.alive||p.downed) return false;
    const maxHp=p.maxHp||100;
    if((p.hp||0)<maxHp*0.78) return true;
    if(p.body){
      for(const k of ['armL','armR','legL','legR']) if(p.body[k]&&p.body[k].hp/p.body[k].max<0.65) return true;
    }
    if(p.bleedHeavy>0||p.bleedLight>0) return true;
    if(typeof TRAUMA!=='undefined'&&TRAUMA.pneumoActive&&TRAUMA.pneumoActive()) return true;
    return false;
  }
  function nearestAllyNear(x,z,r){
    let best=null,bd=r||2.6;
    for(const b of soldiers){
      if(!aliveAlly(b)||!needsHealUnit(b)) continue;
      if(typeof isHostileUnit==='function'&&isHostileUnit(player,b)) continue;
      const d=Math.hypot(b.pos.x-x,b.pos.z-z);
      if(d<bd){ bd=d; best=b; }
    }
    return best;
  }
  // 玩家可用的治疗品: 优先医疗包/手术包, 否则绷带
  function bestHealKit(){
    const p=player;
    if(p.medItems){
      for(let i=0;i<p.medItems.length;i++){
        const it=p.medItems[i];
        if(it&&it.uses>0&&(it.key==='medkit'||it.key==='cms')&&(typeof MED_DEFS==='undefined'||MED_DEFS[it.key])) return {kind:'med',idx:i};
      }
    }
    if(p.bandages>0) return {kind:'bandage'};
    return null;
  }
  function cancelHeal(msg){
    const p=player;
    if(p.medicTarget&&msg&&typeof showScorePop==='function') showScorePop(msg);
    p.medicTarget=null; p.medicProg=0; p.medicKit=null;
  }
  // F 交互: 开始给队友治疗
  function tryHeal(){
    const p=player;
    if(!p||!p.alive||p.downed) return false;
    if(p.onVehicle||p.onMG||p.onAT||p.onAA||p.onMortar) return false;
    if(p.medicTarget) return true;
    const t=nearestAllyNear(p.pos.x,p.pos.z,2.6);
    if(!t) return false;
    const kit=bestHealKit();
    if(!kit){
      if(typeof showScorePop==='function') showScorePop('需要医疗包/手术包或绷带才能治疗队友');
      return true;
    }
    p.medicTarget=t; p.medicProg=0; p.medicKit=kit;
    p.medicTotal=kit.kind==='med'?3.0:2.0;
    if(typeof showScorePop==='function') showScorePop('治疗中 · 保持靠近 '+(t.name||'队友'));
    try{ if(typeof AudioSys!=='undefined'&&AudioSys.metalSlide) AudioSys.metalSlide(0.2,0.2,420,760); }catch(e){}
    return true;
  }
  function consumeKit(p){
    const kit=p.medicKit;
    if(!kit) return;
    if(kit.kind==='med'){
      const it=p.medItems&&p.medItems[kit.idx];
      if(it){ it.uses--; if(it.uses<=0) p.medItems.splice(kit.idx,1); }
    }else if(kit.kind==='bandage'){
      p.bandages=Math.max(0,(p.bandages||0)-1);
    }
  }
  function healAllyUnit(b,amount,limb){
    if(!b) return;
    const hpMax=(b.hpMul?100*b.hpMul:100);
    b.hp=Math.min(hpMax,(b.hp||0)+amount);
    if(b.limbs) for(const k in b.limbs) b.limbs[k]=Math.min(100,b.limbs[k]+limb);
    b.bandageT=0; b.medkitT=0;
    if(b.mesh&&b.mesh.armR) b.mesh.armR.sh.userData.swing=0.35;
  }

  // 每帧: 玩家治疗读条 + HUD
  function update(dt){
    const p=player;
    if(!p) return;
    if(p.medicTarget){
      const t=p.medicTarget;
      if(!aliveAlly(t)||t.downed){ cancelHeal('治疗中断 · 队友已倒下'); }
      else{
        const d=Math.hypot(t.pos.x-p.pos.x,t.pos.z-p.pos.z);
        if(d>3.0) cancelHeal('治疗中断 · 离队友太远');
        else{
          p.medicProg=(p.medicProg||0)+dt;
          if(p.medicProg>=p.medicTotal){
            const med=p.medicKit&&p.medicKit.kind==='med';
            healAllyUnit(t,med?45:20,med?35:15);
            consumeKit(p);
            const nm=t.name||'队友';
            cancelHeal(null);
            if(typeof showScorePop==='function') showScorePop('已治疗 '+nm);
            try{ if(typeof AudioSys!=='undefined'&&AudioSys.metalSlide) AudioSys.metalSlide(0.25,0.12,900,1300); }catch(e){}
          }
        }
      }
    }
    // HUD: 玩家治疗队友 / AI 医疗兵治疗玩家
    const el=document.getElementById('healHud');
    if(el){
      let title='',pct=0;
      const bot=p._medicBot;
      if(p.medicTarget){
        title='正在治疗 '+(p.medicTarget.name||'队友');
        pct=Math.min(1,(p.medicProg||0)/(p.medicTotal||3));
      }else if(bot&&bot.alive&&bot.state==='medic'&&bot.medicTarget===p){
        title='医疗兵治疗中';
        pct=bot.medicPhase==='heal'?Math.min(1,(bot.medicProg||0)/3.2):0;
        if(bot.medicPhase!=='heal') title='医疗兵正在赶来';
      }
      const key=title+'|'+Math.round(pct*100);
      if(key!==hudCache){
        hudCache=key;
        if(title){
          el.innerHTML='<div class="hhTitle">'+title+'</div><div class="hhBar"><i style="width:'+Math.round(pct*100)+'%"></i></div>';
          el.style.display='block';
        }else el.style.display='none';
      }
    }
  }

  // ---------- AI 医疗兵状态机 ----------
  function endMedic(bot,msg){
    if(!bot) return;
    bot.state='idle'; bot.medicProg=0; bot.medicPhase='';
    if(player._medicBot===bot) player._medicBot=null;
    if(msg&&typeof showScorePop==='function') showScorePop(msg);
  }
  if(typeof Bot!=='undefined'){
    Bot.prototype.tryStartMedic=function(engaged,distT){
      if(!this.alive||this.downed||this.onVehicle||this.prone||this.isBoss) return false;
      if(this.team!==player.team) return false;
      if(!player.alive||player.downed) return false;
      if(engaged&&distT<22) return false;                 // 近战威胁优先
      if(this.medicUses===undefined){ this.medicUses=2; this.medicCd=0; }
      if(this.medicCd>0||this.medicUses<=0) return false;
      // 已经在治疗/赶往目标: 不要每 0.35s 重置读条进度
      if(this.state==='medic'&&this.medicTarget===player) return true;
      if(!playerNeedsHeal()){ this.medicTarget=null; return false; }
      const claim=player._medicBot;
      if(claim&&claim!==this&&claim.alive&&claim.state==='medic') return false;
      const d=Math.hypot(player.pos.x-this.pos.x,player.pos.z-this.pos.z);
      if(d>45) return false;
      player._medicBot=this;
      this.medicTarget=player; this.medicProg=0; this.medicPhase='move';
      this.state='medic'; this.crouch=false;
      if(!this.path||this.repathT<=0){ this.setPathTo(player.pos.x,player.pos.z); this.repathT=1.2; }
      if(nowT-(this._medicCallT||-99)>12){
        this._medicCallT=nowT;
        if(typeof showScorePop==='function') showScorePop('医疗兵正在赶来');
      }
      return true;
    };
    Bot.prototype.medicTick=function(dt){
      const p=this.medicTarget;
      if(!p||p!==player||!p.alive||p.downed){ endMedic(this); return null; }
      this.medicCd=Math.max(0,(this.medicCd||0)-dt);
      if(!playerNeedsHeal()){ endMedic(this,'医疗兵：你看起来没事了'); return null; }
      const d=Math.hypot(p.pos.x-this.pos.x,p.pos.z-this.pos.z);
      if(d>2.1){
        this.medicPhase='move'; this.crouch=false;
        const yaw=this.followPath(dt);
        if(yaw===null&&this.repathT<=0){ this.setPathTo(p.pos.x,p.pos.z); this.repathT=0.8; }
        return {yaw:yaw===null?this.yaw:yaw,move:yaw!==null,speed:3.6};
      }
      this.medicPhase='heal'; this.crouch=true;
      if(this.faceTo) this.faceTo(V3(p.pos.x,this.pos.y,p.pos.z),dt,5);
      this.medicProg=(this.medicProg||0)+dt;
      if(this.mesh&&this.mesh.armR&&Math.random()<dt*6) this.mesh.armR.sh.userData.swing=0.3;
      if(this.medicProg>=3.2){
        if(typeof healPlayerAll==='function') healPlayerAll(45);
        p.bleedHeavy=0; p.bleedLight=0;
        // 双手/双腿/胸部全黑也由医疗兵处理 (玩家自己不能用医疗品)
        if(typeof BODYRULES!=='undefined'&&BODYRULES.restoreBlackParts) BODYRULES.restoreBlackParts(p);
        if(typeof TRAUMA!=='undefined'){
          if(TRAUMA.clearPneumo) TRAUMA.clearPneumo();
          if(TRAUMA.suppressSpasm) TRAUMA.suppressSpasm();
        }
        this.medicUses=Math.max(0,(this.medicUses||1)-1);
        endMedic(this,'医疗兵已为你治疗 · 剩余 '+this.medicUses+' 次');
      }
      return {yaw:this.yaw,move:false,speed:0};
    };
  }

  function debug(){
    const p=player;
    return {
      player:{hp:+(p.hp||0).toFixed(0),needs:playerNeedsHeal(),medTarget:p.medicTarget?(p.medicTarget.name||'ally'):null,
              prog:+((p.medicProg||0)/Math.max(0.01,p.medicTotal||3)).toFixed(2),kit:p.medicKit&&p.medicKit.kind},
      claim:p._medicBot?(p._medicBot.name||'bot'):null,
      bots:soldiers.filter(b=>b&&b!==p&&b.team===p.team&&!b.isPlayer).map(b=>({
        name:b.name,state:b.state,phase:b.medicPhase||'',prog:+((b.medicProg||0)/3.2).toFixed(2),
        uses:b.medicUses,cd:+(b.medicCd||0).toFixed(1)}))
    };
  }
  function reset(){ if(player){ player._medicBot=null; player.medicTarget=null; player.medicProg=0; player.medicKit=null; } }

  // ---------- 接线 ----------
  if(typeof updatePlayer==='function'){
    const _up=updatePlayer;
    updatePlayer=function(dt){
      const r=_up.apply(this,arguments);
      try{ update(dt); }catch(e){}
      return r;
    };
  }
  if(typeof deployPlayer==='function'){
    const _dp=deployPlayer;
    deployPlayer=function(){
      try{ reset(); }catch(e){}
      return _dp.apply(this,arguments);
    };
  }
  return {tryHeal,update,nearestAllyNear,playerNeedsHeal,bestHealKit,debug,reset,endMedic};
})();
window.MEDIC_DEBUG=MEDIC;
