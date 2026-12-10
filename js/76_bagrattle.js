'use strict';
// 背包内物品碰撞声 (2026-12-09)
// 依赖: 02_audio (AudioSys.sample/loadSample), 25_player_update (玩家脚步),
//       RUN.loot / RUN.loose / RUN.mags (背包内容), 41_raidloot (itemWeightOf)
// 行为: 玩家在地面移动、背包里有物品时, 每次脚步按载重概率触发一段真实录音的碰撞声。
const BAGRATTLE=(()=>{
  const S1='assets/sfx/bag_rattle_1.mp3';
  const S2='assets/sfx/bag_rattle_2.mp3';
  let cool=0, lastAt=0, plays=0, rolls=0, lastVol=0;

  function contents(){
    let n=0,w=0;
    try{
      if(typeof RUN!=='object'||!RUN) return {n:0,w:0};
      const loot=RUN.loot||{};
      for(const k in loot){
        const c=+loot[k]||0; if(c<=0) continue;
        n+=c;
        const iw=(typeof itemWeightOf==='function')?itemWeightOf(k):0.4;
        w+=c*(Number(iw)||0.4);
      }
      const loose=RUN.loose||{};
      for(const k in loose){
        const c=+loose[k]||0; if(c<=0) continue;
        n+=c/24;                 // 散装子弹按"一小把"估算
        w+=c*0.012;              // 单发约 12g
      }
      if(Array.isArray(RUN.mags)) w+=RUN.mags.length*0.35;
    }catch(e){}
    return {n:n,w:w};
  }

  function chance(p){
    const c=contents();
    if(c.n<=0||c.w<=0.01) return 0;
    const load=Math.min(1,c.w/8+c.n/30);
    let ch=0.08+0.42*load;
    if(p.sprinting) ch*=1.35;
    if(p.crouch) ch*=0.70;
    if(p.prone) ch*=0.40;
    if(p.ads) ch*=0.85;
    return Math.max(0.04,Math.min(0.70,ch));
  }

  function play(run,force){
    const p=(typeof player!=='undefined'&&player)?player:null;
    if(!p||!p.deployed||!p.alive||p.onGround===false) return false;
    if(p.onVehicle||p.chute||p.onMG||p.onAT||p.onAA||p.onMortar) return false;
    const c=contents();
    if(c.n<=0||c.w<=0.01) return false;
    const ch=chance(p);
    if(!force&&Math.random()>ch) return false;
    const now=performance.now()/1000;
    if(!force&&now<cool) return false;
    cool=now+0.75; lastAt=now;
    const load=Math.min(1,c.w/8+c.n/30);
    let vol=0.05+0.14*load;
    if(run) vol*=1.22;
    if(p.crouch) vol*=0.78;
    if(p.prone) vol*=0.55;
    if(p.sprinting) vol*=1.12;
    vol=Math.max(0.045,Math.min(0.28,vol));
    lastVol=vol; plays++;
    const url=(Math.random()<0.5)?S1:S2;
    try{
      if(typeof AudioSys!=='undefined'&&AudioSys.sample){
        AudioSys.sample(url,vol,{rate:0.92+Math.random()*0.16,pan:(Math.random()*2-1)*0.18,dist:0,rev:0.04,maxD:40});
      }
    }catch(e){}
    return true;
  }

  function onStep(run){
    rolls++;
    play(!!run,false);
  }

  function install(){
    try{
      if(typeof AudioSys==='undefined'||!AudioSys.footstep) return false;
      const orig=AudioSys.footstep;
      AudioSys.footstep=function(run,dist){
        const r=orig.apply(this,arguments);
        try{ if((dist||0)<=0.01) onStep(!!run); }catch(e){}
        return r;
      };
      return true;
    }catch(e){ return false; }
  }

  function preload(){
    try{
      if(typeof AudioSys!=='undefined'&&AudioSys.loadSample){
        AudioSys.loadSample(S1); AudioSys.loadSample(S2);
      }
    }catch(e){}
  }

  // 部署时预热采样; 不改变部署结果
  try{
    if(typeof window.deployPlayer==='function'){
      const dep=window.deployPlayer;
      window.deployPlayer=function(){
        const r=dep.apply(this,arguments);
        try{ setTimeout(preload,0); }catch(e){}
        return r;
      };
    }
  }catch(e){}

  install();

  return {
    install:install, preload:preload, contents:contents, chance:chance,
    debugStep:function(run,force){ rolls++; return play(!!run,!!force); },
    stats:function(){ return {plays:plays,rolls:rolls,lastAt:lastAt,lastVol:lastVol}; },
    state:function(){ return {s1:S1,s2:S2}; }
  };
})();
window.BAGRATTLE=BAGRATTLE;
