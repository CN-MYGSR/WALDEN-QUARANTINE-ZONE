'use strict';
/* ===== 71_zero.js — 归零 (BZO) 机制 (2026-12-08) =====
   需求:
     · 玩家自己预估距离 → 开镜后按 V 调整归零距离
     · 归零改变"准星 Y 坐标": 倍率镜分划、红点/全息分划、机瞄贴腮高度都会随归零下移
     · 配合真实的弹道下坠: 在归零距离上, 把准星压到目标上就能命中
   原理:
     · 每种枪按类别给一个下坠系数 k (米/米²): drop(D)=k*D²
     · 归零 Z 时, 视线需要抬高 atan(k*Z) 才能让弹道在 Z 处落回瞄准线;
       所以准星相对屏幕中心下移同样的角度 —— 玩家把下移后的准星对到目标上, 弹道正好命中。
     · 玩家子弹走 18_ballistics 的抛物线段采样 (每 10m 一段); NPC 仍走原来的直射线。
   注意:
     · 归零值存在武器槽 w.zero 上 (0 表示不支持), 换枪各自独立, 不写 META。
     · 迫击炮/载具/固定武器不参与归零。
*/
const ZERO=(()=>{
  const CLASSES={
    pistol:{coef:0.00012, h:0.030, def:25,  ladder:[25,50,75,100]},
    smg:   {coef:0.00008, h:0.040, def:50,  ladder:[50,100,150,200]},
    rifle: {coef:0.000045,h:0.060, def:100, ladder:[100,200,300,400,500]},
    sniper:{coef:0.000030,h:0.060, def:300, ladder:[100,200,300,400,600,800]},
    mg:    {coef:0.000060,h:0.070, def:100, ladder:[100,200,300,400]}
  };
  function classOf(w){
    const d=w&&w.def; if(!d) return null;
    if(d.mortar||d.rocket||d.atRifle) return null;
    if(d.scoped||d.type==='bolt') return 'sniper';
    if(d.pistol) return 'pistol';
    if(d.snd==='smg') return 'smg';
    if(d.snd==='mg') return 'mg';
    return 'rifle';
  }
  function meta(w){
    const c=classOf(w);
    return c?CLASSES[c]:null;
  }
  function supported(w){ return !!meta(w); }
  function ensure(w){
    const m=meta(w); if(!m) return 0;
    if(!Number.isFinite(w.zero)||w.zero<=0) w.zero=m.def;
    return w.zero;
  }
  function zeroOf(w){ return ensure(w); }
  function ladderOf(w){ const m=meta(w); return m?m.ladder:[]; }
  function dropCoef(w){ const m=meta(w); return m?m.coef:0; }
  // 照门/镜轴高出枪膛的高度: 近距离子弹会先低 h, 不会"零 100m 打 30m 反而偏高"
  function sightH(w){ const m=meta(w); return m?m.h:0.05; }
  function dropAt(w,range){ const k=dropCoef(w); return k*Math.max(0,range)*Math.max(0,range); }
  // 归零角: 视线需要抬高的角度 (rad) —— 在归零距离上让 (h + k*Z²) 被抬角抵消
  function angleOf(w){
    const z=ensure(w); if(!z) return 0;
    return Math.atan((sightH(w)+dropAt(w,z))/z);
  }
  // 倍率镜: 分划在镜片里下移的归一化量 (q.y 单位, 镜片半径=1)
  function scopeOffset(w,fovDeg){
    const fov=Number(fovDeg)||60;
    const t=Math.tan(fov*Math.PI/360);
    if(!(t>1e-4)) return 0;
    return Math.tan(angleOf(w))/t;
  }
  // 红点/全息: 分划在镜片平面上相对光轴的下移量 (米)
  function reticleOffset(w,eyeDist){
    const d=Math.max(0.05,Number(eyeDist)||0.3);
    return -Math.tan(angleOf(w))*d;
  }
  // 机瞄: 把整枪/贴腮高度下移, 让前准星在屏幕上落在归零角上 (米)
  function ironOffset(w,adsDist){
    const d=Math.max(0.05,Math.abs(Number(adsDist)||0.27));
    return -Math.tan(angleOf(w))*d;
  }
  function canCycle(){
    if(typeof player==='undefined'||!player||!player.alive||!player.deployed) return false;
    if(typeof matchOver!=='undefined'&&matchOver) return false;
    if(player.onVehicle||player.onMG||player.onAT||player.onAA||player.onMortar) return false;
    if(typeof VM==='undefined') return false;
    if(!(player.ads||VM.adsBlend>0.35)) return false;       // 必须开镜后才能调
    return supported(player.curW);
  }
  function cycle(){
    if(!canCycle()) return null;
    const w=player.curW, m=meta(w), lad=m.ladder;
    ensure(w);
    let idx=lad.indexOf(w.zero);
    if(idx<0){ // 旧值不在刻度上: 取不大于它的最近一档
      idx=0;
      for(let i=0;i<lad.length;i++) if(lad[i]<=w.zero) idx=i;
    }
    w.zero=lad[(idx+1)%lad.length];
    if(typeof AudioSys!=='undefined'&&AudioSys.click) AudioSys.click(1500,0.25,0.05);
    if(typeof showScorePop==='function') showScorePop('归零 '+w.zero+' m');
    return w.zero;
  }
  // V 键入口: 返回 true 表示这次 V 被归零消费 (不再触发近战)
  function tryKey(){
    if(!canCycle()) return false;
    cycle();
    return true;
  }
  // 调试/探针
  function debug(){
    const w=(typeof player!=='undefined'&&player)?player.curW:null;
    if(!w||!supported(w)) return null;
    const z=zeroOf(w);
    return {key:w.key,klass:classOf(w),zero:z,ladder:ladderOf(w).slice(),
            coef:dropCoef(w),drop100:+dropAt(w,100).toFixed(3),drop300:+dropAt(w,300).toFixed(3),
            angle:+angleOf(w).toFixed(5)};
  }
  return {supported,supportedClass:classOf,zeroOf,ensure,ladderOf,dropCoef,dropAt,sightH,angleOf,
          scopeOffset,reticleOffset,ironOffset,canCycle,cycle,tryKey,debug};
})();
