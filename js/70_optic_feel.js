'use strict';
/* ===== 70_optic_feel.js — 红点 / 全息分划的"视差漂移" (2026-12-08) =====
   需求:
     · 红点(T-1/反射镜)与全息(EXPS-3)要有可见的准星点/环
     · 眼睛不在光轴上(腰射/歪头/晃动/呼吸)时, 准星在镜片窗口里漂
     · 开镜对准后收敛到只剩轻微呼吸漂移 (拟真视差, 与出瞳距同一套逻辑)
   实现:
     · 14b/68 在瞄具模型上登记 userData.reticleLens={pos,w,h,kind}
     · 这里在镜片位置挂一块加色混合的小平面(CanvasTexture 画点/环)
     · 每帧把 vmCamera(原点)换算到枪局部坐标, 用眼睛相对镜片的横向偏移算漂移
   注意:
     · 分划属于瞄具玻璃, 不是 HUD; 关镜/放下枪时跟着枪一起离开画面
     · 不写 DOM、不每帧 new 纹理, 只在 vmEquip 时重建一次
*/
const OPTIC_FEEL=(()=>{
  let cur=null;                       // {mesh,spec,gun,key,driftX,driftY}
  let texDot=null, texHolo=null;
  const _gq=new THREE.Quaternion(), _iq=new THREE.Quaternion(), _q=new THREE.Quaternion();
  const _gp=new THREE.Vector3(), _eyeLocal=new THREE.Vector3(), _rel=new THREE.Vector3();

  function tex(kind){
    if(kind==='dot'&&texDot) return texDot;
    if(kind==='holo'&&texHolo) return texHolo;
    const c=document.createElement('canvas'); c.width=c.height=128;
    const g=c.getContext('2d');
    g.clearRect(0,0,128,128);
    const cx=64, cy=64;
    function halo(r){
      // 深色外圈: 亮背景(白墙/红靶心)上也能看清分划
      const h=g.createRadialGradient(cx,cy,r*0.62,cx,cy,r);
      h.addColorStop(0,'rgba(0,0,0,0)');
      h.addColorStop(0.55,'rgba(0,0,0,0.42)');
      h.addColorStop(1,'rgba(0,0,0,0)');
      g.fillStyle=h; g.beginPath(); g.arc(cx,cy,r,0,Math.PI*2); g.fill();
    }
    if(kind==='holo'){
      // 全息: 外环 + 中心点 (EOTech 风格), 红环带暗边
      halo(42);
      g.strokeStyle='rgba(0,0,0,0.55)'; g.lineWidth=11;
      g.beginPath(); g.arc(cx,cy,27,0,Math.PI*2); g.stroke();
      g.strokeStyle='rgba(255,72,56,1)'; g.lineWidth=6;
      g.beginPath(); g.arc(cx,cy,27,0,Math.PI*2); g.stroke();
      g.strokeStyle='rgba(255,72,56,0.40)'; g.lineWidth=2;
      g.beginPath(); g.arc(cx,cy,39,0,Math.PI*2); g.stroke();
      g.fillStyle='rgba(0,0,0,0.55)'; g.beginPath(); g.arc(cx,cy,12,0,Math.PI*2); g.fill();
      const grd=g.createRadialGradient(cx,cy,0,cx,cy,10);
      grd.addColorStop(0,'rgba(255,232,220,1)');
      grd.addColorStop(0.45,'rgba(255,92,74,1)');
      grd.addColorStop(1,'rgba(255,62,48,0)');
      g.fillStyle=grd; g.beginPath(); g.arc(cx,cy,10,0,Math.PI*2); g.fill();
    }else{
      // 红点: 黑边光晕 + 亮核 (加色混合会在白墙上消失, 所以用普通混合)
      halo(34);
      g.fillStyle='rgba(0,0,0,0.6)'; g.beginPath(); g.arc(cx,cy,15,0,Math.PI*2); g.fill();
      const grd=g.createRadialGradient(cx,cy,0,cx,cy,14);
      grd.addColorStop(0,'rgba(255,240,232,1)');
      grd.addColorStop(0.30,'rgba(255,96,78,1)');
      grd.addColorStop(0.72,'rgba(255,52,38,0.92)');
      grd.addColorStop(1,'rgba(255,44,32,0)');
      g.fillStyle=grd; g.beginPath(); g.arc(cx,cy,14,0,Math.PI*2); g.fill();
    }
    const t=new THREE.CanvasTexture(c);
    if('colorSpace' in t) t.colorSpace=THREE.SRGBColorSpace;
    t.anisotropy=2;
    if(kind==='dot') texDot=t; else texHolo=t;
    return t;
  }

  function detach(){
    if(cur&&cur.mesh){
      if(cur.mesh.parent) cur.mesh.parent.remove(cur.mesh);
      try{ cur.mesh.geometry.dispose(); cur.mesh.material.dispose(); }catch(e){}
    }
    cur=null;
  }

  // SCOPE.attachLens 之后调用: 只给 mode 2 (红点/全息) 且有分划挂点的瞄具建点
  function attach(parts,key){
    detach();
    if(typeof SCOPE==='undefined'||typeof vmCamera==='undefined') return false;
    if(!parts||!parts.gun) return false;
    const mode=(typeof SCOPE.modeOf==='function')?SCOPE.modeOf(key):0;
    const spec=parts.gun.userData&&parts.gun.userData.reticleLens;
    if(mode!==2||!spec) return false;
    const mat=new THREE.MeshBasicMaterial({
      map:tex(spec.kind||'dot'), transparent:true, opacity:0.95,
      depthTest:false, depthWrite:false, side:THREE.DoubleSide
    });
    const mesh=new THREE.Mesh(new THREE.PlaneGeometry(1,1),mat);
    mesh.position.copy(spec.pos);
    mesh.scale.set(spec.w||0.024,spec.h||0.02,1);
    mesh.renderOrder=31;
    mesh.frustumCulled=false;
    parts.gun.add(mesh);
    cur={mesh:mesh,spec:spec,gun:parts.gun,key:key,driftX:0,driftY:0};
    return true;
  }

  function tick(){
    if(!cur) return;
    const gun=cur.gun, spec=cur.spec, mesh=cur.mesh;
    if(!gun.parent){ detach(); return; }
    // 面向视模型相机 (与目镜 quad 同一套算法)
    gun.getWorldQuaternion(_gq);
    _iq.copy(_gq).invert();
    _q.copy(_iq).multiply(vmCamera.quaternion);
    mesh.quaternion.copy(_q);

    const ads=(typeof VM!=='undefined')?clamp(VM.adsBlend||0,0,1):0;
    const hip=1-ads;
    // vmCamera 固定在原点: 把"眼睛"换算到枪局部坐标, 再减去镜片位置
    gun.getWorldPosition(_gp);
    _eyeLocal.copy(_gp).negate().applyQuaternion(_iq);
    _rel.copy(_eyeLocal).sub(spec.pos);
    const t=(typeof nowT==='number')?nowT:(performance.now()/1000);
    const swayX=(typeof VM!=='undefined'&&VM.sway)?VM.sway.position.x:0;
    const swayY=(typeof VM!=='undefined'&&VM.sway)?VM.sway.position.y:0;
    const spd=(typeof player!=='undefined'&&player&&player.vel)?Math.hypot(player.vel.x,player.vel.z):0;
    const gait=clamp(spd/6,0,1);

    // 视差: 眼睛偏轴越远, 分划相对窗口偏得越多 (开镜对正后基本归零)
    const par=0.10+hip*0.16;
    let dx=clamp(-_rel.x*par,-0.0075,0.0075);
    let dy=clamp(-_rel.y*par,-0.0075,0.0075);
    // 呼吸/手抖/走动: 开镜后仍保留一点点, 不破坏归零但能看出"活着"
    const breathe=0.00052*(1-ads*0.55);
    dx+=Math.sin(t*1.7)*breathe+swayX*0.055;
    dy+=Math.cos(t*2.3+0.7)*breathe*0.85+swayY*0.055;
    dx+=Math.sin(t*7.1)*0.00040*gait;
    dy+=Math.cos(t*6.3)*0.00034*gait;
    // 不飘出玻璃窗口
    const maxX=(spec.w||0.024)*0.30, maxY=(spec.h||0.02)*0.30;
    dx=clamp(dx,-maxX,maxX); dy=clamp(dy,-maxY,maxY);
    // 视差漂移 (不含归零) 单独记录, 调试/探针可区分"在飘"和"归零下移"
    const driftX=dx, driftY=dy;
    // 归零: 分划在镜片里整体下移 (与 71_zero 的弹道角一致)
    let zeroY=0;
    if(typeof ZERO!=='undefined'&&ZERO.supported&&ZERO.supported(player&&player.curW)){
      zeroY=ZERO.reticleOffset(player.curW,_rel.length());
      dy+=zeroY;
      const zmax=(spec.h||0.02)*0.50;
      dy=clamp(dy,-zmax,zmax);
    }
    cur.driftX=driftX; cur.driftY=driftY; cur.zeroY=zeroY;
    mesh.position.set(spec.pos.x+dx,spec.pos.y+dy,spec.pos.z);
    // 眼睛离镜片越远/越偏轴 → 点变暗、轻微张开 (出瞳外的散射)
    const eyeDist=_rel.length();                 // 眼睛到镜片的距离 (不是到枪口)
    const cone=clamp((eyeDist-0.18)/0.45,0,1);
    const dim=1-clamp((1-ads)*0.25+cone*0.35,0,0.6);
    mesh.material.opacity=0.95*dim;
    const sc=1+cone*0.4;
    mesh.scale.set((spec.w||0.024)*sc,(spec.h||0.02)*sc,1);
  }

  function debug(){
    if(!cur) return null;
    const wp=cur.mesh.getWorldPosition(new THREE.Vector3());
    const nd=wp.clone().project(vmCamera);
    return {kind:cur.spec.kind,key:cur.key,dx:cur.driftX,dy:cur.driftY,zeroY:cur.zeroY||0,
            visible:!!cur.mesh.visible,opacity:+cur.mesh.material.opacity.toFixed(3),
            pos:[+cur.mesh.position.x.toFixed(4),+cur.mesh.position.y.toFixed(4),+cur.mesh.position.z.toFixed(4)],
            screen:[+nd.x.toFixed(3),+nd.y.toFixed(3),+nd.z.toFixed(3)],
            ads:+(typeof VM!=='undefined'?(VM.adsBlend||0):0).toFixed(3)};
  }

  function init(){
    if(typeof SCOPE==='undefined'||typeof vmCamera==='undefined') return;
    const _attach=SCOPE.attachLens;
    SCOPE.attachLens=function(parts,key){
      const r=_attach.apply(SCOPE,arguments);
      try{ attach(parts,key); }catch(e){ console.warn('[optic] attach',e); }
      return r;
    };
    const _pre=SCOPE.preRender;
    SCOPE.preRender=function(){
      const r=_pre.apply(SCOPE,arguments);
      try{ tick(); }catch(e){ console.warn('[optic] tick',e); }
      return r;
    };
  }
  init();

  return {attach:attach,tick:tick,debug:debug,detach:detach,mesh:()=>cur&&cur.mesh};
})();
