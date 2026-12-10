'use strict';
// NPC 与玩家机制同步 (2026-12-09): 医疗 + 枪械
// 依赖: 19_bot, 38/57/75/77 (身体/倒地/脑震荡), 13/40 (真实口径弹药), 69/74 (弹匣/医疗)
// 说明: 保留 NPC 原有的简化部位/阵营逻辑, 只补"玩家已有但 NPC 缺失"的机制:
//   · 真实口径 + 有限备弹 + 弹匣消耗 (NPCGEAR.reload)
//   · 枪械故障: 连续射击后概率卡壳, 自动排障 1.4–2.8s
//   · 头部脑震荡: 伤害未超头部总血量时按伤害概率倒地; 超过直接死
//   · 医疗兵会给附近 NPC 队友治疗 (state=medicAlly)
const NPCGEAR=(()=>{
  const SEED=()=>Math.max(0,(typeof rand==='function'?rand(0,1):Math.random()));
  const CLAMP=(v,a,b)=>Math.max(a,Math.min(b,v));

  function pickAmmo(cal,tier){
    try{
      if(typeof ammoCalKey==='function'&&typeof AMMO_CAL_META==='object'){
        const m=AMMO_CAL_META[cal];
        if(m){
          const t=(typeof ammoNearestTier==='function')?ammoNearestTier(cal,tier):1;
          return ammoCalKey(cal,t);
        }
      }
    }catch(e){}
    return (typeof ammoKeyOfCaliber==='function')?ammoKeyOfCaliber(cal):'ammo_std';
  }

  function setupBot(bot){
    if(!bot||!bot.slots) return false;
    const tier=(bot.cls>=3)?3:1;
    for(const s of bot.slots){
      if(!s) continue;
      try{ if(!s.cal) s.cal=ammoCaliberOf(s.key); }catch(e){ s.cal='556x45'; }
      if(!s.ammo) s.ammo=pickAmmo(s.cal,tier);
      if(!Number.isFinite(s.reserve)) s.reserve=Math.max(30,(s.def&&s.def.reserve)||90);
      s.reserve=Math.max(0,Math.round(s.reserve));
    }
    if(bot.slots[0]) bot.ammoKey=bot.slots[0].ammo;
    if(bot.jamT==null) bot.jamT=0;
    if(bot.malfHeat==null) bot.malfHeat=0;
    if(bot.jamCount==null) bot.jamCount=0;
    if(bot.npcBleed==null) bot.npcBleed=0;
    return true;
  }

  // 换弹: 从该槽的备弹里扣, 不再凭空补满
  function reload(bot,idx){
    const s=bot&&bot.slots&&bot.slots[idx];
    if(!s) return 0;
    const cap=Math.max(0,(s.def&&s.def.mag)||0);
    const have=Math.max(0,s.reserve||0);
    const take=Math.min(cap,have);
    s.reserve=have-take;
    s.mag=take;
    if(idx===0) bot.mag=take; else bot.pMag=take;
    return take;
  }

  // 装填当前武器的口径弹 (供测试/复活/搜刮恢复)
  function fillAmmo(bot){
    if(!bot||!bot.slots) return false;
    setupBot(bot);
    for(const s of bot.slots){ if(s) s.mag=Math.max(0,(s.def&&s.def.mag)||0); }
    bot.mag=bot.slots[0]?bot.slots[0].mag:0;
    bot.pMag=bot.slots[1]?bot.slots[1].mag:0;
    return true;
  }

  // ---------- 劫持 setClass: 新刷出的 NPC 立即带真实口径/备弹 ----------
  try{
    if(typeof Bot==='function'&&Bot.prototype&&!Bot.prototype.__npcGearPatched){
      const old=Bot.prototype.setClass;
      Bot.prototype.setClass=function(){
        const r=old.apply(this,arguments);
        try{ setupBot(this); }catch(e){}
        return r;
      };
      Bot.prototype.__npcGearPatched=true;
    }
  }catch(e){}

  // ---------- 头部脑震荡 (NPC 也用 77 的同一套概率) ----------
  try{
    if(typeof Bot==='function'&&Bot.prototype&&typeof HEADCONCUSSION!=='undefined'&&!Bot.prototype.__npcHeadPatched){
      const oldDmg=Bot.prototype.damage, oldDie=Bot.prototype.die;
      Bot.prototype.damage=function(amt,attacker,isHead,part){
        if(!this.alive) return;
        if(attacker&&attacker!==this&&typeof unitBlocks==='function'&&unitBlocks(attacker,this)) return;
        let roll=null;
        if(isHead&&!this.downed){
          const hb=this.limbs?this.limbs.head:100;
          const ch=HEADCONCUSSION.chanceFor(amt,100);
          roll={success:ch>0&&Math.random()<ch,chance:ch};
          this._npcHeadRoll=roll;
        }
        const r=oldDmg.apply(this,arguments);
        const rr=this._npcHeadRoll;
        this._npcHeadRoll=null;
        if(this.alive&&rr&&rr.success&&isHead&&!this.downed){
          try{ if(typeof goDown==='function') goDown(this,attacker); }catch(e){}
        }
        // 头部黑掉但总血没死, 且没掷中脑震荡 → 按头部致命处理
        if(this.alive&&!this.downed&&this.limbs&&this.limbs.head<=0){
          try{ this.die(attacker,true); }catch(e){}
        }
        // 躯干/腿部受伤可能流血; NPC 会按现有脱战绷带逻辑自愈
        if(!isHead&&this.alive&&!this.downed&&(part==='torso'||part==='legs'||!part)&&Math.random()<0.14){
          this.npcBleed=Math.min(2.2,(this.npcBleed||0)+0.35);
          this.bleedAttacker=attacker||null;
        }
        return r;
      };
      Bot.prototype.die=function(attacker,isHead){
        const rr=this._npcHeadRoll;
        if(isHead&&rr&&rr.success&&this.alive){
          this._npcHeadRoll=null;
          this.alive=true;
          this.hp=Math.max(1,this.hp);
          if(this.limbs&&this.limbs.head<1) this.limbs.head=1;
          try{ if(typeof goDown==='function'){ goDown(this,attacker); return; } }catch(e){}
        }
        this._npcHeadRoll=null;
        return oldDie.apply(this,arguments);
      };
      Bot.prototype.__npcHeadPatched=true;
    }
  }catch(e){}

  // ---------- 枪械故障 + 弹种 ----------
  try{
    if(typeof Bot==='function'&&Bot.prototype&&!Bot.prototype.__npcGunPatched){
      const oldShoot=Bot.prototype.shootAt;
      Bot.prototype.shootAt=function(tgt,def2){
        const def=def2||this.def;
        if(!def||def.mortar||def.rocket) return oldShoot.apply(this,arguments);
        if(!this.slots) setupBot(this);
        const slot=(def2&&this.slots&&this.slots[1]&&def2===this.slots[1].def)?this.slots[1]:(this.slots&&this.slots[0]);
        if(slot){
          if(!slot.ammo) setupBot(this);
          if(slot.ammo) this.ammoKey=slot.ammo;
        }
        if(this.jamT>0) return false;
        const heat=CLAMP(this.malfHeat||0,0,1);
        const ch=0.0012+heat*0.0022;
        if(Math.random()<ch){
          this.jamT=1.4+SEED()*1.4;
          this.jamCount=(this.jamCount||0)+1;
          this.malfHeat=Math.min(1,(this.malfHeat||0)+0.35);
          try{ if(typeof AudioSys!=='undefined'&&AudioSys.click) AudioSys.click(420+SEED()*500,0.22,0.05); }catch(e){}
          return false;
        }
        this.malfHeat=Math.min(1,(this.malfHeat||0)+0.03);
        return oldShoot.apply(this,arguments);
      };
      Bot.prototype.__npcGunPatched=true;
    }
  }catch(e){}

  // ---------- 每帧: 故障恢复 / 流血 ----------
  try{
    if(typeof Bot==='function'&&Bot.prototype&&!Bot.prototype.__npcTickPatched){
      const oldUpdate=Bot.prototype.update;
      Bot.prototype.update=function(dt){
        if(this.jamT>0) this.jamT=Math.max(0,this.jamT-dt);
        if(this.malfHeat>0) this.malfHeat=Math.max(0,this.malfHeat-dt*0.06);
        if(this.npcBleed>0&&this.alive&&!this.downed){
          this.bleedAcc=(this.bleedAcc||0)+this.npcBleed*dt;
          if(this.bleedAcc>=1){
            const d=Math.floor(this.bleedAcc); this.bleedAcc-=d; this.hp-=d;
            if(this.hp<=0&&this.alive){ try{ this.die(this.bleedAttacker||null,false); }catch(e){} }
          }
        }
        return oldUpdate.apply(this,arguments);
      };
      Bot.prototype.__npcTickPatched=true;
    }
  }catch(e){}

  // ---------- 医疗兵治疗 NPC 队友 ----------
  function needsHealUnit(b){
    if(!b||!b.alive||b.downed) return false;
    if((b.hp||0)<65) return true;
    const L=b.limbs;
    return !!(L&&(L.head<45||L.arms<45||L.legs<45||L.torso<45));
  }

  function nearestWoundedAlly(self,maxD){
    if(typeof soldiers==='undefined'||!Array.isArray(soldiers)) return null;
    let best=null,bd=maxD||42;
    for(const s of soldiers){
      if(!s||s===self||s.isPlayer||!s.alive||s.downed||s.onVehicle) continue;
      if(s.team!==self.team) continue;
      if(s._npcMedic&&s._npcMedic!==self) continue;
      if(!needsHealUnit(s)) continue;
      const d=Math.hypot(s.pos.x-self.pos.x,s.pos.z-self.pos.z);
      if(d<bd){ bd=d; best=s; }
    }
    return best;
  }

  function endAllyMedic(self,msg,ok){
    const t=self&&self.medicAllyTarget;
    if(t&&t._npcMedic===self) t._npcMedic=null;
    if(self){
      self.medicAllyTarget=null; self.medicPhase=''; self.medicProg=0;
      if(self.state==='medicAlly') self.state='idle';
      if(ok) self.medicAllyCd=12;
    }
    if(msg&&ok&&typeof showScorePop==='function') showScorePop(msg);
  }

  try{
    if(typeof Bot==='function'&&Bot.prototype&&!Bot.prototype.tryStartMedicAlly){
      Bot.prototype.tryStartMedicAlly=function(engaged,distT){
        if(this.cls!==2||!this.alive||this.downed||this.onVehicle) return false;
        if(this.medicAllyCd>0||!(this.bandages>0)) return false;
        if(engaged&&distT<18) return false;
        if(this.state==='medic'||this.state==='medicAlly'||this.state==='rescue') return false;
        const t=nearestWoundedAlly(this,38);
        if(!t) return false;
        this.medicAllyTarget=t; t._npcMedic=this;
        this.medicPhase='move'; this.medicProg=0; this.state='medicAlly';
        this.setPathTo(t.pos.x,t.pos.z); this.repathT=1.0;
        return true;
      };
      Bot.prototype.medicTickAlly=function(dt){
        const t=this.medicAllyTarget;
        if(!t||!t.alive||t.downed||t.team!==this.team||!needsHealUnit(t)){
          endAllyMedic(this,'',false); return null;
        }
        if(this.medicAllyCd>0) this.medicAllyCd=Math.max(0,this.medicAllyCd-dt);
        const d=Math.hypot(t.pos.x-this.pos.x,t.pos.z-this.pos.z);
        if(d>2.4){
          this.medicPhase='move'; this.crouch=false;
          const yaw=this.followPath(dt);
          if(yaw===null&&this.repathT<=0){ this.setPathTo(t.pos.x,t.pos.z); this.repathT=0.8; }
          return {yaw:yaw===null?this.yaw:yaw,move:yaw!==null,speed:3.6};
        }
        this.medicPhase='heal'; this.crouch=true;
        if(this.faceTo) this.faceTo(V3(t.pos.x,this.pos.y,t.pos.z),dt,5);
        this.medicProg=(this.medicProg||0)+dt;
        if(this.mesh&&this.mesh.armR&&Math.random()<dt*6) this.mesh.armR.sh.userData.swing=0.3;
        if(this.medicProg>=3.0){
          t.hp=Math.min(100,t.hp+35);
          if(t.limbs) for(const k in t.limbs) t.limbs[k]=Math.min(100,t.limbs[k]+30);
          t.npcBleed=0;
          this.bandages=Math.max(0,(this.bandages||0)-1);
          endAllyMedic(this,'医疗兵已治疗 '+((t.name||'队友')),true);
        }
        return {yaw:this.yaw,move:false,speed:0};
      };
    }
  }catch(e){}

  // ---------- 复苏: NPC 被救起时恢复部位, 与玩家 75 restoreBlackParts 对齐 ----------
  try{
    if(typeof reviveUnit==='function'&&!window.__npcRevivePatched){
      const oldRev=reviveUnit;
      reviveUnit=function(s,by){
        const r=oldRev.apply(this,arguments);
        try{
          if(r&&s&&!s.isPlayer&&s.limbs){
            for(const k in s.limbs) s.limbs[k]=Math.max(30,s.limbs[k]||0);
            s.npcBleed=0; s.bleedAcc=0; s.jamT=0;
          }
        }catch(e){}
        return r;
      };
      window.__npcRevivePatched=true;
    }
  }catch(e){}

  // 现有单位补一次
  try{ if(typeof soldiers!=='undefined'&&Array.isArray(soldiers)) for(const b of soldiers) setupBot(b); }catch(e){}

  return {setupBot,reload,fillAmmo,needsHealUnit,nearestWoundedAlly,
    debug:function(){
      const bs=(typeof soldiers!=='undefined'&&Array.isArray(soldiers))?soldiers:[];
      return bs.filter(b=>b&&!b.isPlayer).map(b=>({
        name:b.name,team:b.team,cls:b.cls,hp:+((b.hp||0).toFixed(0)),state:b.state,
        cal:b.slots&&b.slots[0]&&b.slots[0].cal,ammo:b.slots&&b.slots[0]&&b.slots[0].ammo,
        reserve:b.slots&&b.slots[0]&&b.slots[0].reserve,jam:+(b.jamT||0).toFixed(1),
        bleed:+(b.npcBleed||0).toFixed(2),medT:b.medicAllyTarget&&b.medicAllyTarget.name
      }));
    }};
})();
window.NPCGEAR=NPCGEAR;
