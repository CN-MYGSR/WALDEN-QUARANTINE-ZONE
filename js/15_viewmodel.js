'use strict';
const VM = {
root:new THREE.Group(), sway:new THREE.Group(), inner:new THREE.Group(),
gunParts:null, arms:null, nadeM:null, knifeM:null, bandageM:null, grabitemM:null, reloadRocket:null,
key:null, state:'idle', stateT:0, stateDur:0,
recoilP:0, recoilV:0, kickZ:0, kickV:0,
swayX:0, swayY:0, bobT:0, lastStepSide:1,
adsBlend:0, sprintBlend:0, crouchO:0,
obstructionBlend:0, obstructionTarget:0, obstructionPitch:0, obstructionCheck:0,
ads:{ pos:V3(0,-0.077,-0.3), rot:V3(0,0,0) },
muzzleFlash:null, muzzleLight:null,
};
vmScene.add(VM.root); VM.root.add(VM.sway); VM.sway.add(VM.inner);
const VM_OBSTRUCTION_DIR=new THREE.Vector3();
let vmObstructionErrorLogged=false;
function updateWeaponObstruction(dt,p){
  try{
    const parts=VM.gunParts;
    const blockedState=['melee','nade','build','grab','bandage'].includes(VM.state);
    const eligible=!!(p&&p.alive&&p.deployed&&!p.onVehicle&&!p.onMG&&!p.onAT&&!p.onAA&&!p.onMortar&&parts&&parts.gun&&parts.gun.visible&&!blockedState);
    if(eligible){
      VM.obstructionCheck-=dt;
      if(VM.obstructionCheck<=0){
        VM.obstructionCheck=0.055;
        const muzzleZ=parts.muzzle&&Number.isFinite(parts.muzzle.z)?Math.abs(parts.muzzle.z):0.62;
        const reach=clamp(0.42+muzzleZ,0.68,1.65);
        camera.getWorldDirection(VM_OBSTRUCTION_DIR);
        const hit=raycastWorld(camera.position,VM_OBSTRUCTION_DIR,reach+0.08);
        VM.obstructionTarget=hit?clamp((reach+0.08-hit.dist)/0.34,0,1):0;
      }
    }else{
      VM.obstructionCheck=0;
      VM.obstructionTarget=0;
    }
    const rate=VM.obstructionTarget>VM.obstructionBlend?18:8;
    VM.obstructionBlend=dampF(VM.obstructionBlend,VM.obstructionTarget,rate,dt);
    VM.obstructionPitch=clamp(p&&Number.isFinite(p.pitch)?p.pitch:0,-0.95,0.95)*VM.obstructionBlend*0.62;
  }catch(e){
    VM.obstructionTarget=0;
    VM.obstructionBlend=dampF(VM.obstructionBlend,0,8,dt);
    VM.obstructionPitch=0;
    if(!vmObstructionErrorLogged){vmObstructionErrorLogged=true;console.error('Weapon obstruction update failed',e);}
  }
}
{
const mat=new THREE.SpriteMaterial({map:PT.flash,transparent:true,opacity:0,blending:THREE.AdditiveBlending,depthWrite:false});
VM.muzzleFlash=new THREE.Sprite(mat); VM.muzzleFlash.scale.setScalar(0.16);
VM.inner.add(VM.muzzleFlash);
VM.muzzleLight=new THREE.PointLight(0xffc070,0,3);
VM.inner.add(VM.muzzleLight);
}
const HIP={ pos:V3(0.17,-0.185,-0.38), rot:V3(0.02,0.03,0) };
const HIP_PISTOL={ pos:V3(0.15,-0.16,-0.32), rot:V3(0.02,0.02,0) };
const HIP_ROCKET={ pos:V3(0.15,-0.14,-0.56), rot:V3(0.02,0.04,0) };
function adsPoseFor(key){
const d=WPN_DEFS[key];
if(d.rocket) return { pos:V3(0.052,-0.148,-0.3), rot:V3(0,0,0) };
if(d.atRifle) return { pos:V3(0.05,-0.105,-0.28), rot:V3(0,0.05,0) }; // 反坦克枪: 顶部弹匣挡视线, 侧偏机瞄(同火箭筒)
if(d.scoped) return { pos:V3(0,-0.085,-0.22), rot:V3(0,0,0) };
if(d.pistol) return { pos:V3(0,-0.077,-0.24), rot:V3(0,0,0) };
if(key==='mp40') return { pos:V3(0,-0.062,-0.26), rot:V3(0,0,0) };
if(key==='stg44') return { pos:V3(0,-0.076,-0.26), rot:V3(0,0,0) };
if(key==='thompson') return { pos:V3(0,-0.071,-0.26), rot:V3(0,0,0) };
if(key==='bar') return { pos:V3(0,-0.078,-0.26), rot:V3(0,0,0) };
if(key==='kar98'||key==='m1903') return { pos:V3(0,-0.075,-0.3), rot:V3(0,0,0) };
return { pos:V3(0,-0.077,-0.3), rot:V3(0,0,0) };
}
// 机瞄模型离镜头太近时，照门和枪机的低模几何会放大成一整块黑墙，
// 尤其是手枪和冲锋枪。ADS 只把非光学瞄具的视模型向前推远，
// 不改变真实相机、弹道或准星投射；这样准星仍在屏幕中心，但枪体不会堵住目标。
//
// 病因说明(2026-09 复修): 光靠"往前推固定距离"治不干净 —— 各枪长度差很多,
// 长枪的枪托/枪机尾部在 ADS 时能落到离镜头 0.1m 出头, 透视放大后依然糊成中央黑块。
// 现在改成双保险: ① 基础推远量加大; ② 换枪时实测枪身+双臂的包围盒, 反算出 ADS 目标深度的下界
// (VM.adsZLimit), 取"更远的那个"作为 ADS 稳态深度 —— 保证枪上任何一点离镜头都 >= VM_ADS_MIN_CLEAR。
// 注意是约束"目标深度"而不是事后钳制 root.z: 后者会在开镜过渡中产生可见跳变。
const VM_ADS_MIN_CLEAR=0.28;
function adsViewDepth(d,key){
if(d.scoped) return 0;       // 光学镜 ADS 后由 scopeOv 接管，保持原有镜内遮罩逻辑
// 基础推远量 (历史实测: 0.14 时枪体暗块已明显收缩, 但 0.20 只对短枪够用, 长枪枪托仍会顶到脸前)
let push = d.rocket ? 0.16 : (d.atRifle ? 0.22 : 0.30);
// 改装瞄具(反射/2倍/夜视)在 addModVisuals 里把 ADS 锚点朝镜头拉近了 0.05~0.06,
// 这里补回同样的距离, 否则一装镜, 镜筒又会贴到镜头上重新糊成黑块。
try{
  if(key && typeof effectiveOptic==='function'){
    const op=effectiveOptic(key);
    if(op && op!=='optic_iron') push += 0.06;
  }
}catch(e){}
return push;
}
// 换枪时实测: 在"ADS 姿态"下(横向/纵向偏移照实施加, 只把 z 归零), 找出会落进
// 屏幕中央视野走廊的那些部件, 取其中离镜头最近的那个深度 zMaxCenter。
// 推导: 该部件离镜头最近时世界 z = VM.root.position.z + zMaxCenter, 要求 <= -VM_ADS_MIN_CLEAR,
//       即 root.z <= -(VM_ADS_MIN_CLEAR + zMaxCenter)。返回的就是这个下界 (VM.adsZLimit)。
// 为什么不量整把枪: 枪托/背带在 ADS 时本来就贴着腮帮子(离眼十几厘米), 把它算进去会把
//       整把枪推到 0.7m 开外, 准星反而小得看不清。真正病因只有"中央那一条"被放大。
// 注意: 必须自己遍历并跳过 visible===false 的部件 —— Box3.setFromObject 会把隐藏几何
//       也算进去, 火箭筒的待装填弹(初始 z≈0.78)会把推远量顶到夸张的数值。
const VM_ADS_CENTER_X=0.06, VM_ADS_CENTER_Y=0.06;
function _vmAccumCenterZ(obj,acc){
if(!obj||obj.visible===false) return;
if(obj.isMesh&&obj.geometry){
try{
if(!obj.geometry.boundingBox) obj.geometry.computeBoundingBox();
const bb=obj.geometry.boundingBox;
if(bb){
const b=bb.clone().applyMatrix4(obj.matrixWorld);
const hitX=(b.min.x<=VM_ADS_CENTER_X&&b.max.x>=-VM_ADS_CENTER_X);
const hitY=(b.min.y<=VM_ADS_CENTER_Y&&b.max.y>=-VM_ADS_CENTER_Y);
if(hitX&&hitY&&b.max.z>acc.z){ acc.z=b.max.z; acc.hit=true; }
}
}catch(e){}
}
if(obj.children) for(let i=0;i<obj.children.length;i++) _vmAccumCenterZ(obj.children[i],acc);
}
function measureAdsZLimit(){
const g=VM.gunParts&&VM.gunParts.gun;
if(!g||typeof THREE==='undefined'||!THREE.Box3) return null;
const rp=VM.root.position.clone(), rr=VM.root.rotation.clone();
const sp=VM.sway.position.clone(), sr=VM.sway.rotation.clone();
VM.root.position.set((VM.ads&&VM.ads.pos)?VM.ads.pos.x:0,(VM.ads&&VM.ads.pos)?VM.ads.pos.y:0,0);
VM.root.rotation.set(0,0,0);
VM.sway.position.set(0,0,0); VM.sway.rotation.set(0,0,0);
VM.root.updateMatrixWorld(true);
const acc={z:-Infinity,hit:false};
try{
_vmAccumCenterZ(g,acc);
if(VM.arms){ _vmAccumCenterZ(VM.arms.L,acc); _vmAccumCenterZ(VM.arms.R,acc); }
}catch(e){}
VM.root.position.copy(rp); VM.root.rotation.copy(rr);
VM.sway.position.copy(sp); VM.sway.rotation.copy(sr);
VM.root.updateMatrixWorld(true);
if(!acc.hit||!isFinite(acc.z)) return null;
return -(VM_ADS_MIN_CLEAR+acc.z);
}
const vmTeamGear=[];
function disposeVmGun(gun){
// 枪模构造器创建各部件的几何和局部材质，vmMats 与纹理还供场景人物共用。
const shared=new Set(Object.values(vmMats));
const owned=new Set();
gun.traverse(part=>{
  if(!part.isMesh) return;
  owned.add(part.geometry);
  if(!shared.has(part.material)) owned.add(part.material);
});
for(const resource of owned) resource.dispose();
}
function vmEquip(key,team){
VM.key=key;
const previousGun=VM.gunParts&&VM.gunParts.gun;
VM.inner.clear();
VM.inner.scale.setScalar(1);
VM.inner.add(VM.muzzleFlash); VM.inner.add(VM.muzzleLight);
VM.gunParts=buildGunModel(key);
// 双摄像机: 在目镜位置挂一块采样镜内 RT 的平面 (放下枪也一直渲染)
if(typeof SCOPE!=='undefined'&&SCOPE.attachLens) SCOPE.attachLens(VM.gunParts,key);
if(previousGun) disposeVmGun(previousGun);
VM.inner.add(VM.gunParts.gun);
const gear=vmTeamGear[team]||(vmTeamGear[team]={arms:buildArms(team),nade:buildNadeModel(team)});
VM.arms=gear.arms;
VM.arms.L.visible=VM.arms.R.visible=true;
if(VM.arms.L.userData.wrap) VM.arms.L.userData.wrap.visible=false;
VM.inner.add(VM.arms.L); VM.inner.add(VM.arms.R);
VM.nadeM=gear.nade; VM.nadeM.visible=false; VM.inner.add(VM.nadeM);
if(!VM.knifeM) VM.knifeM=buildKnife();
VM.knifeM.visible=false; VM.inner.add(VM.knifeM);
if(!VM.bandageM) VM.bandageM=buildBandage();
VM.bandageM.visible=false; VM.inner.add(VM.bandageM);
if(!VM.grabitemM) VM.grabitemM=buildGrabItem();
VM.grabitemM.visible=false; VM.inner.add(VM.grabitemM);
if(!VM.hammerM) VM.hammerM=buildHammer();
VM.hammerM.visible=false; VM.inner.add(VM.hammerM);
if(VM.gunParts.reloadRocket) VM.reloadRocket=VM.gunParts.reloadRocket; else VM.reloadRocket=null;
VM.ads=(VM.gunParts.anchors&&VM.gunParts.anchors.ads)||adsPoseFor(key);
// 2026-10-31: 镜内渲染之后枪模不再隐藏, 但自带镜的枪原来的 ADS 锚点只有 0.22m ——
// 那么近的时候机匣被透视放成一整块黑疙瘩, 完全看不出是把枪。只改 z 把枪推远
// (y 仍由 sightAnchor 决定 → 镜筒依旧落在屏幕中心), 枪身/枪管/枪托才看得清。
if(VM.ads&&VM.ads.pos&&(WPN_DEFS[key]||{}).scoped){
VM.ads={pos:V3(VM.ads.pos.x,VM.ads.pos.y,-0.46),rot:VM.ads.rot};
}
// ===== 机瞄自动校准 =====
// 问题: 各枪的 ads 锚点高度是手填的, 与枪模型里真正的准星顶(前准星/照门)常常差
// 0.005~0.015 世界单位。因为相机射线恒指屏幕正中, 这点差值会让开镜后"瞄具偏高、
// 准星看起来偏低"(实测 m1911/g17/mp40/stg44/ak74m/m4/kar98 普遍偏高 10~12px)。
// 方案: 模型建好后, 用一个不可见的测量探针锚定到准星顶, 读取其局部 Y,
//       据此把 ads.pos.y 修正为 -(准星Y), 使开镜时准星精确落在屏幕中心。
// 带瞄镜(scoped)的武器不参与(其 ads 锚点对准的是镜筒, 由瞄准镜覆盖层负责)。
if(VM.ads&&VM.ads.pos&&!(WPN_DEFS[key]||{}).scoped&&!(WPN_DEFS[key]||{}).mortar){
const sa=VM.gunParts&&VM.gunParts.sightAnchor;
if(sa&&isFinite(sa.y)){
// sa.y = 准星顶在枪局部坐标下的高度; ads.pos.y 应等于其相反数
const want=-sa.y;
const dy=want-VM.ads.pos.y;
if(Math.abs(dy)>0.0005){
VM.ads={pos:V3(VM.ads.pos.x,VM.ads.pos.y+dy,VM.ads.pos.z),rot:VM.ads.rot};
}
VM.ads._calibrated=true;
}
}
VM.state='draw'; VM.stateT=0; VM.stateDur=0.45;
positionHands(key);
// 换枪时算一次 ADS 深度上限 (见 measureAdsZLimit 的推导), 之后每帧只做一次比较
VM.adsZLimit=null;
try{ VM.adsZLimit=measureAdsZLimit(); }catch(e){}
AudioSys.metalSlide(0.18,0.1,700,1400);
}
function buildBandage(){
const g=new THREE.Group();
const mat=new THREE.MeshLambertMaterial({color:0xece4d0});
// 绷带卷: 短粗圆柱(轴向z) + 垂下的布条
const roll=new THREE.Mesh(new THREE.CylinderGeometry(0.026,0.026,0.05,12),mat);
roll.rotation.z=HPI; g.add(roll);
const core=new THREE.Mesh(new THREE.CylinderGeometry(0.012,0.012,0.054,8),new THREE.MeshLambertMaterial({color:0xcfc4a8}));
core.rotation.z=HPI; g.add(core);
const tail=bx(mat,0.004,0.07,0.028, 0,-0.055,0.012,g);
tail.rotation.x=0.25;
return g;
}
function buildGrabItem(){
const g=new THREE.Group();
const b=new THREE.Mesh(new THREE.BoxGeometry(0.08,0.06,0.04),new THREE.MeshLambertMaterial({color:0x8a7a5a}));
g.add(b);
bx(vmMats.wood,0.06,0.015,0.03, 0,0.035,0,g);
return g;
}
function buildHammer(){
const g=new THREE.Group();
bx(vmMats.wood,0.022,0.24,0.022, 0,-0.05,0, g);
bx(vmMats.gun,0.045,0.05,0.1, 0,0.075,0, g);
bx(vmMats.gunL,0.024,0.024,0.026, 0,0.075,0.062, g);
return g;
}
function positionHands(key){
// 锚点系统: 每把枪定义了自己的握持位(握把/护木), 手部精确贴合
const A=VM.gunParts&&VM.gunParts.anchors;
if(A&&A.rHand&&A.lHand){
VM.arms.R.position.copy(A.rHand.pos); VM.arms.R.rotation.set(A.rHand.rot.x,A.rHand.rot.y,A.rHand.rot.z);
VM.arms.L.position.copy(A.lHand.pos); VM.arms.L.rotation.set(A.lHand.rot.x,A.lHand.rot.y,A.lHand.rot.z);
return;
}
const d=WPN_DEFS[key];
if(d.rocket){
VM.arms.R.position.set(0.01,-0.09,0.16); VM.arms.R.rotation.set(0.35,0,0);
VM.arms.L.position.set(-0.02,-0.1,-0.12); VM.arms.L.rotation.set(0.3,-0.05,0);
} else if(d.pistol){
VM.arms.R.position.set(0.015,-0.06,0.13); VM.arms.R.rotation.set(0.25,0,0);
VM.arms.L.position.set(-0.03,-0.08,0.1); VM.arms.L.rotation.set(0.3,0.25,0);
} else {
VM.arms.R.position.set(0.02,-0.07,0.2); VM.arms.R.rotation.set(0.32,0,0);
VM.arms.L.position.set(-0.015,-0.075,-0.2); VM.arms.L.rotation.set(0.28,-0.1,0);
}
}
function ss(t,a,b){ const x=clamp((t-a)/(b-a),0,1); return x*x*(3-2*x); }
function pulse(t,a,b,c){ return t<b? ss(t,a,b) : 1-ss(t,b,c); }
let vmSndFlags={};
function vmPlayOnce(id,fn){ if(!vmSndFlags[id]){ vmSndFlags[id]=true; fn(); } }
function updateViewModel(dt,player){
const vmReferenceHemi=Math.max(0.01,THEME.hemi[2]*WFX.hemi);
const vmAmbientHemi=(NIGHT?NIGHT_HEMI[2]:THEME.hemi[2]*MAP_DIM)*WFX.hemi;
const vmLightScale=clamp(Math.min(hemi.intensity,vmAmbientHemi)/vmReferenceHemi,0.06,1);
vmHemiLight.intensity=0.9*vmLightScale;
vmDirectionalLight.intensity=1.6*vmLightScale;
const d=WPN_DEFS[VM.key]||{};
const w=player.curW;
VM.stateT+=dt;
const t=VM.stateT, T=VM.stateDur, nt=T>0?clamp(t/T,0,1):1;
const adsTgt=(player.ads&&(VM.state==='idle'||VM.state==='fire'||VM.state==='bolt'))?1:0;
// 开镜速度: 默认 1/14 秒时间常数; 若武器定义了 adsTime(如 CQB 平衡后的狙击枪), 按其换算。
// k = 4.6 / adsTime  →  adsTime 秒时完成约 99% 的开镜过渡。
const adsK = d.adsTime>0 ? clamp(4.6/d.adsTime, 2, 26) : 14;
VM.adsBlend=dampF(VM.adsBlend,adsTgt,adsK,dt);
const sprTgt=(player.sprinting&&VM.state==='idle')?1:0;
VM.sprintBlend=dampF(VM.sprintBlend,sprTgt,8,dt);
updateWeaponObstruction(dt,player);
// ===== 高低姿态持枪混合 =====
// 低位持枪: 枪身下沉 + 枪口下压(rotation.x 增大) + 向左下收拢, 呈"警戒行军"姿态。
// ADS / 架枪 / 趴下 时强制回高位(否则瞄具无法对齐眼睛)。
const carryLowTgt=((player.carry==='low')&&!player.ads&&!player.braced&&!player.prone&&VM.state!=='melee')?1:0;
VM.carryBlend=dampF(VM.carryBlend||0,carryLowTgt,7,dt);
const lb=VM.carryBlend*(1-VM.adsBlend);
const hip=d.rocket?HIP_ROCKET:(d.pistol?HIP_PISTOL:HIP);
// 2026-11-18 「枪身和瞄具遮罩同时放大同倍率」:
// 放大瞄具开镜时整个视模型等比放大 lensMag 倍, 并把目镜推到 SCOPE.adsDist() 处,
// 目镜在屏幕上正好占 frac*屏高 —— 遮罩就是目镜本身, 枪身与遮罩同步放大,
// 不会再出现"遮罩巨大、枪身很小"的割裂。放大倍率由目镜半径反算(见 63_scope.sightScale)。
let lensMag=1, adsX=VM.ads.pos.x, adsY=VM.ads.pos.y;
let adsPosZ=VM.ads.pos.z-adsViewDepth(d,VM.key);
if(typeof SCOPE!=='undefined'&&SCOPE&&SCOPE.sightScale&&SCOPE.isLensOptic(VM.key)){
  const _L=VM.gunParts&&VM.gunParts.gun&&VM.gunParts.gun.userData.scopeLens;
  if(_L){
    lensMag=SCOPE.sightScale(VM.key,_L.r);
    if(lensMag>1.001){
      // 目镜中心必须落在屏幕正中: root = -(m * 目镜局部坐标), z 再退到 ADS_DIST
      adsX=-_L.pos.x*lensMag;
      adsY=-_L.pos.y*lensMag;
      adsPosZ=-SCOPE.adsDist()-_L.pos.z*lensMag;
    }
  }
}
// ADS 稳态最小净空: 取"基础推远量"与"实测净空要求"里更远的一个。
// 直接约束目标深度(而不是事后钳制 root.z)才不会在过渡中产生跳变。
// 光学镜(d.scoped)不参与; 放大瞄具由上面的目镜定位接管, 也不参与。
if(lensMag<=1.001&&!d.scoped&&VM.adsZLimit!=null&&adsPosZ>VM.adsZLimit) adsPosZ=VM.adsZLimit;
// 归零 (71_zero): 机瞄/机瞄类瞄具靠"整枪贴腮高度"体现 Y 轴归零;
// 倍率镜与红点/全息的分划由 63/70 在镜片内部下移, 枪身不跟着动。
if(lensMag<=1.001&&typeof ZERO!=='undefined'&&ZERO.supported&&ZERO.supported(player.curW)&&
   (typeof SCOPE==='undefined'||!SCOPE.modeOf||SCOPE.modeOf(VM.key)===0)){
  adsY+=ZERO.ironOffset(player.curW,adsPosZ);
}
// 放大瞄具过渡: 位置先就位(e^0.65)、倍率后跟上(e^1.5), 避免中途把放大的机匣顶到镜头里
const _adsP=(lensMag>1.001)?Math.pow(VM.adsBlend,0.65):VM.adsBlend;
const px=lerp(hip.pos.x,adsX,_adsP);
const py=lerp(hip.pos.y,adsY,_adsP);
const pz=lerp(hip.pos.z,adsPosZ,_adsP);
let rx=lerp(hip.rot.x,VM.ads.rot.x,VM.adsBlend);
let ry=lerp(hip.rot.y,VM.ads.rot.y,VM.adsBlend);
let rz=0;
rx+=VM.sprintBlend*(d.rocket?0.85:0.5); ry+=VM.sprintBlend*(d.rocket?0.15:0.55); rz-=VM.sprintBlend*(d.rocket?0.05:0.25);
let ox=VM.sprintBlend*(d.rocket?-0.02:-0.04), oy=VM.sprintBlend*(d.rocket?-0.1:-0.05), oz=VM.sprintBlend*(d.rocket?0.06:0.06);
// 蹲/趴/腾空/架设 姿态混合
VM.crouchBlend=dampF(VM.crouchBlend||0,player.crouch?1:0,8,dt);
VM.proneBlend=dampF(VM.proneBlend||0,player.prone?1:0,6,dt);
VM.airBlend=dampF(VM.airBlend||0,player.onGround?0:1,9,dt);
VM.braceBlend=dampF(VM.braceBlend||0,player.braced?1:0,10,dt);
const adsC=1-VM.adsBlend, cb=VM.crouchBlend*adsC, pb=VM.proneBlend, ab=VM.airBlend;
oy-=cb*0.014+pb*0.03*adsC; oz+=cb*0.018+pb*0.03*adsC; rz+=cb*0.05+pb*0.1*adsC; ox-=pb*0.015*adsC;
oy+=ab*0.018; rx-=ab*0.09; rz-=ab*0.04; oz+=ab*0.012;
// 架枪: 枪身沉降贴住支点, 略微外压
const bb=VM.braceBlend;
oz-=bb*0.03; oy-=bb*0.014; rz+=bb*0.028; rx+=bb*0.01; ox+=bb*0.006;
// ===== 低位持枪姿态偏移 =====
// 下压枪口(rx+), 枪身下沉(oy-), 略微后收(oz+)并内收(ox-), 形成"低姿戒备"
if(lb>0.001){
  rx+=lb*(d.rocket?0.30:0.34);      // 枪口明显下压
  ry+=lb*(d.pistol?-0.10:-0.14);    // 枪身内旋(指向斜下前方)
  rz-=lb*0.10;
  oy-=lb*(d.rocket?0.045:0.055);
  oz+=lb*0.03;
  ox-=lb*(d.pistol?0.03:0.045);
}
rz+=player.leanT*0.07*(1-VM.adsBlend*0.5); ox+=player.leanT*0.012;
const speed2d=Math.hypot(player.vel.x,player.vel.z);
const moving=speed2d>0.5&&player.onGround;
const bobRate=player.sprinting?11:(player.prone?3:player.crouch?5:7.4);
if(moving) VM.bobT+=dt*bobRate*clamp(speed2d/4.2,0.4,1.6);
const bobA=(moving?1:0)*(player.sprinting?1.7:1)*(1-VM.adsBlend*0.82);
ox+=Math.sin(VM.bobT)*0.011*bobA;
oy+=(-Math.abs(Math.cos(VM.bobT))*0.012+Math.sin(VM.bobT*2)*0.003)*bobA;
rz+=Math.sin(VM.bobT)*0.012*bobA;
const brT=performance.now()*0.001;
const handSway=(typeof weaponAimSwayMul==="function")?weaponAimSwayMul(w):1;
const breathMul=((player.holdBreath&&player.ads)?0.12:1)*(1-VM.braceBlend*0.75)*(1-VM.proneBlend*0.5)*handSway;
oy+=Math.sin(brT*1.4)*0.0022*(1-VM.adsBlend*0.5)*breathMul;
rx+=Math.sin(brT*1.4+0.5)*0.0018*breathMul;
VM.swayX=dampF(VM.swayX,clamp(player.mouseDX,-40,40),10,dt);
VM.swayY=dampF(VM.swayY,clamp(player.mouseDY,-40,40),10,dt);

const swAmt=0.0011*(1-VM.adsBlend*0.75)*(1-bb)*handSway;
// 常态: 枪随视角拖拽; 架枪: 以前端支点为轴摆动(枪口定住, 枪托随视角甩动)
VM.sway.position.x=-VM.swayX*swAmt+VM.swayX*0.00042*bb*handSway;
VM.sway.position.y=VM.swayY*swAmt*0.8;
VM.sway.rotation.y=-VM.swayX*0.0012*bb*handSway;
VM.sway.rotation.z=-VM.swayX*0.0006*(1-VM.adsBlend*0.6)*(1-bb*0.8)*handSway;
VM.sway.rotation.x=VM.swayY*0.0007*(1-VM.adsBlend*0.6)*(1-bb*0.5)*handSway;
// ===== 武器晃动 (2026-12-05) =====
// ① 呼吸/疲劳漂移: 慢频呼吸主导 + 少量高频手抖; 屏息/架枪/趴下明显压低, 体力越低越明显。
// ② 视线滞后: 甩枪时枪口晚于视线到位(aimLag = swayX/Y 再滞后一层), 有惯性但很快收敛。
// ③ 移动惯性: 横向速度让枪身侧倾, 纵向速度让枪口轻抬头/下沉。
// ④ 开镜过渡微颤: adsBlend 的变化速率在抬枪/收枪瞬间给一点抖动, 让动作不僵硬。
// 全部作用在 VM.sway 组上, 并随 adsBlend 衰减 —— 开镜稳态时几乎归零, 不破坏瞄具归零。
const swayQ=(1-VM.adsBlend*0.86)*(1-bb*0.7)*(1-(VM.proneBlend||0)*0.55)*handSway;
const fatigue=0.68+0.32*(1-clamp((player&&player.stamina!=null)?player.stamina:1,0,1));
const idleA=breathMul*swayQ*fatigue;
VM.sway.position.x+=Math.sin(brT*0.36)*0.0050*idleA;
VM.sway.position.y+=(Math.sin(brT*0.36+1.1)*0.0034+Math.sin(brT*2.1+2.3)*0.0013)*idleA;
VM.sway.rotation.z+=Math.cos(brT*0.29+2.1)*0.0032*idleA;
VM.sway.rotation.x+=Math.sin(brT*0.36+0.7)*0.0025*idleA;
VM.aimLagX=dampF(VM.aimLagX||0,VM.swayX,4.5,dt);
VM.aimLagY=dampF(VM.aimLagY||0,VM.swayY,4.5,dt);
const lagA=(1-VM.adsBlend*0.8)*(1-bb*0.75)*handSway;
VM.sway.rotation.y-=VM.aimLagX*0.00085*lagA;
VM.sway.rotation.x+=VM.aimLagY*0.00070*lagA;
VM.sway.position.y+=VM.aimLagY*0.00016*lagA;
const latV=player.vel.x*Math.cos(player.yaw)-player.vel.z*Math.sin(player.yaw);
const moveA=(1-VM.adsBlend*0.72)*(player.onGround?1:0.35)*handSway;
VM.sway.rotation.z+=clamp(-latV*0.011,-0.028,0.028)*moveA;
VM.sway.position.x+=clamp(latV*0.0032,-0.018,0.018)*moveA;
VM.sway.rotation.x+=clamp(-player.vel.y*0.0018,-0.02,0.02)*moveA;
const adsVel=(VM.adsBlend-(VM._adsPrevBlend||0))/Math.max(dt,1e-4);
VM._adsPrevBlend=VM.adsBlend;
const raiseA=clamp(adsVel,-8,8)*(1-bb*0.5)*handSway;
VM.sway.rotation.x+=raiseA*0.0016;
VM.sway.rotation.z+=raiseA*0.0011;
oy-=player.landDip*0.05; rx+=player.landDip*0.12;
VM.recoilV+=(-VM.recoilP*260-VM.recoilV*18)*dt;
VM.recoilP+=VM.recoilV*dt;
VM.kickV+=(-VM.kickZ*220-VM.kickV*16)*dt;
VM.kickZ+=VM.kickV*dt;
rx+=VM.recoilP; oz+=VM.kickZ;
const g=VM.gunParts;
let handLOverride=null, handROverride=null;
if(g.bolt&&!g.boltHandle) g.bolt.position.z=g.bolt.userData.z0??(g.bolt.userData.z0=g.bolt.position.z);
if(g.mag){ g.mag.userData.p0??(g.mag.userData.p0=g.mag.position.clone()); }
if(VM.state==='draw'){
const k=1-ss(nt,0,1);
oy-=k*0.25; rx+=k*0.9; rz+=k*0.3;
if(nt>=1) VM.state='idle';
}
else if(VM.state==='melee'){
const k=pulse(nt,0,0.35,1);
VM.knifeM.visible=true; g.gun.visible=false;
VM.arms.L.visible=false;
VM.knifeM.position.set(0.1-k*0.22,-0.12+k*0.06,-0.25-k*0.28);
VM.knifeM.rotation.set(-k*1.1,0.3-k*0.5,k*0.4);
handROverride={pos:V3(0.1-k*0.2,-0.16+k*0.05,-0.1-k*0.2),rot:V3(0.4-k*1.0,0,0)};
if(nt>0.3) vmPlayOnce('meleeHit',()=>player.doMeleeHit());
if(nt>=1){ VM.state='idle'; VM.knifeM.visible=false; g.gun.visible=true; VM.arms.L.visible=true; vmSndFlags={}; }
}
else if(VM.state==='nade'){
VM.nadeM.visible=true; g.gun.visible=false;
if(player.nadeHeld){
const k=ss(Math.min(t,0.3),0,0.3);
// 蓄力: 手随蓄力向后拉, 给"要扔多远"一个直观反馈
const c=clamp(player.nadeCharge||0,0,1);
const bk=ss(c,0,1)*0.16;
VM.nadeM.position.set(0.14-bk*0.22,-0.12+k*0.04-bk*0.10,-0.3+k*0.05+bk*0.5);
VM.nadeM.rotation.set(c*0.5,0,0);
handROverride={pos:V3(0.13-bk*0.18,-0.15-bk*0.07,-0.22+bk*0.45),rot:V3(0.5+c*0.8,0,0)};
handLOverride={pos:V3(-0.1,-0.2,-0.2),rot:V3(0.3,0,0)};
} else {
const k=nt;
const back=pulse(k,0,0.3,0.55), fwd=ss(k,0.35,0.6);
VM.nadeM.position.set(0.14+back*0.1,-0.08+back*0.16-fwd*0.1,-0.3+back*0.25-fwd*0.55);
VM.nadeM.visible=k<0.55;
handROverride={pos:V3(0.13+back*0.08,-0.12+back*0.14-fwd*0.18,-0.18+back*0.2-fwd*0.35),rot:V3(0.5+back*1.2-fwd*2.2,0,0)};
if(k>0.5) vmPlayOnce('nadeThrow',()=>player.releaseNade());
if(nt>=1){ VM.state='idle'; g.gun.visible=true; VM.nadeM.visible=false; vmSndFlags={}; }
}
}
  else if(VM.state==='reload'){
    const k=nt;
    const dip=pulse(k,0,0.15,0.92);
    if(!d.rocket){ rx+=dip*0.32; ry+=dip*0.18; oy-=dip*0.05; rz+=dip*0.1; }
    if(d.rocket){
      // 火箭筒装填: 筒身前倾抬起露出尾部开口 -> 右手取弹对准尾口 -> 沿轴线推入 -> 拍筒
      const tip=pulse(k,0.04,0.22,0.8);
      rx+=tip*0.5; ry-=tip*0.06; rz+=tip*0.06; oz-=tip*0.14; oy-=tip*0.02;
      const rr=g.reloadRocket;
      const fetch=ss(k,0.16,0.42);
      const insert=ss(k,0.46,0.68);
      if(rr){
        rr.visible=k>0.14&&k<0.72;
        rr.position.set(
          lerp(0.2,0,fetch),
          lerp(-0.24,0.058,fetch),
          lerp(0.78,0.64,fetch)-insert*0.4
        );
        rr.rotation.set(lerp(0.55,0,fetch),0,lerp(-0.3,0,fetch));
      }
      if(k>0.16) vmPlayOnce('rrk1',()=>AudioSys.metalSlide(0.14,0.12,400,900));
      if(k>0.46) vmPlayOnce('rrk2',()=>AudioSys.metalSlide(0.18,0.16,600,1200));
      if(k>0.66) vmPlayOnce('rrk3',()=>AudioSys.click(1100,0.3,0.05));
      if(k>0.78) vmPlayOnce('rrk4',()=>AudioSys.metalSlide(0.2,0.08,1400,700));
      handLOverride={pos:V3(-0.04,-0.09,-0.24),rot:V3(0.42,0,0)};
      if(k<0.74&&rr){
        handROverride={pos:V3(rr.position.x+0.015,rr.position.y-0.05,rr.position.z+0.13),rot:V3(-0.5+fetch*0.15-insert*0.25,0,0)};
      } else {
        const pat=Math.max(0,Math.sin((k-0.74)*24))*ss(k,0.74,0.78)*(1-ss(k,0.88,0.96));
        handROverride={pos:V3(0.05,-0.04-pat*0.05,-0.1),rot:V3(-0.2-pat*0.5,0,0)};
      }
    } else if(d.enbloc){
if(g.bolt){ g.bolt.position.z=(g.bolt.userData.z0)+pulse(k,0.05,0.2,0.85)*0.08; }
const cs2=(g.anchors&&g.anchors.clipSlot)||V3(0,0.05,-0.04);
vmPlayOnce('r1',()=>{});
if(k>0.1) vmPlayOnce('r2',()=>AudioSys.metalSlide(0.25,0.09,1000,1800));
if(g.clip){
g.clip.visible=k>0.25&&k<0.62;
const ins=ss(k,0.3,0.6);
g.clip.position.set(cs2.x,cs2.y+(1-ins)*0.1,cs2.z);
}
if(k>0.28&&k<0.62) handROverride={pos:V3(cs2.x+0.025,cs2.y-0.03+(1-ss(k,0.3,0.6))*0.1,cs2.z+0.01),rot:V3(-0.5,0,0)};
if(k>0.58) vmPlayOnce('r3',()=>AudioSys.click(1500,0.3,0.04));
if(k>0.8) vmPlayOnce('r4',()=>AudioSys.metalSlide(0.3,0.07,1400,900));
} else if(d.type==='bolt'){
const bo=pulse(k,0.05,0.22,0.78);
const cs2=(g.anchors&&g.anchors.clipSlot)||V3(0,0.05,0);
if(g.boltHandle) g.boltHandle.rotation.z=bo*-1.1;
if(g.bolt) g.bolt.position.z=(g.bolt.userData.z0??0.05)+pulse(k,0.12,0.3,0.72)*0.09;
if(k>0.08) vmPlayOnce('r1',()=>AudioSys.metalSlide(0.22,0.1,800,1500));
if(g.clip){
g.clip.visible=k>0.3&&k<0.62;
const ins=ss(k,0.34,0.58);
g.clip.position.set(cs2.x,cs2.y+(1-ins)*0.09,cs2.z);
}
if(k>0.32&&k<0.64) handROverride={pos:V3(cs2.x+0.025,cs2.y-0.02+(1-ss(k,0.34,0.58))*0.09,cs2.z+0.015),rot:V3(-0.5,0,0)};
if(k>0.56) vmPlayOnce('r2',()=>AudioSys.click(1300,0.28,0.04));
if(k>0.78) vmPlayOnce('r3',()=>AudioSys.metalSlide(0.25,0.09,1500,800));
} else {
const p0=g.mag?g.mag.userData.p0:null;
const mw=(g.anchors&&g.anchors.magWell)||V3(0,-0.1,-0.13);
const out=pulse(k,0.08,0.3,0.34), inn=ss(k,0.42,0.66);
if(g.mag&&p0){
g.mag.position.set(p0.x, p0.y-out*0.18-(1-inn)*(k>0.36?0.18:0), p0.z+out*0.03);
g.mag.visible=!(k>0.34&&k<0.4);
}
if(k>0.1) vmPlayOnce('r1',()=>AudioSys.click(900,0.22,0.04));
if(k>0.3) vmPlayOnce('r2',()=>AudioSys.metalSlide(0.15,0.08,600,300));
if(k>0.62) vmPlayOnce('r3',()=>AudioSys.click(1400,0.3,0.05));
if(k>0.74){
const ch=pulse(k,0.74,0.84,0.96);
if(g.bolt) g.bolt.position.z=(g.bolt.userData.z0??0)+ch*0.07;
if(g.slide) g.slide.position.z=g.slide.userData.z0+ch*0.055;
vmPlayOnce('r4',()=>AudioSys.metalSlide(0.3,0.1,1200,700));
}
// 左手跟随弹匣井: 拔匣下拉 → 插新匣推入
if(k>0.06&&k<0.7) handLOverride={pos:V3(mw.x-0.012,mw.y-0.025-out*0.15-(1-inn)*(k>0.36?0.15:0),mw.z+0.02),rot:V3(0.5,mw.x<-0.03?0.5:0,0)};
else if(k>=0.7&&k<0.97){
const bh2=(g.anchors&&g.anchors.boltHand);
handLOverride=bh2?{pos:V3(bh2.x-0.01,bh2.y-0.015,bh2.z+0.04),rot:V3(0.3,0,0)}:{pos:V3(0.02,-0.02,-0.05),rot:V3(0.3,0,0)};
}
}
if(nt>=1){ VM.state='idle'; vmSndFlags={}; player.finishReload(); }
}
else if(VM.state==='bolt'){
const k=nt;
rx+=pulse(k,0,0.3,1)*0.14; ry+=pulse(k,0,0.3,1)*0.1;
oy-=pulse(k,0,0.3,1)*0.02;
if(g.boltHandle) g.boltHandle.rotation.z=pulse(k,0.02,0.2,0.85)*-1.1;
if(g.bolt) g.bolt.position.z=(g.bolt.userData.z0??0.05)+pulse(k,0.18,0.4,0.72)*0.09;
// 右手真实抓握拉机柄
{
const bh=(g.anchors&&g.anchors.boltHand)||V3(0.05,0.02,0.07);
const pull=pulse(k,0.18,0.4,0.72)*0.09;
handROverride={pos:V3(bh.x+0.012,bh.y-0.025+pulse(k,0.02,0.25,0.9)*0.02,bh.z+0.05+pull),rot:V3(-0.35,0,0.2)};
}
if(k>0.05) vmPlayOnce('b1',()=>AudioSys.click(1100,0.2,0.03));
if(k>0.3) vmPlayOnce('b2',()=>{
AudioSys.metalSlide(0.22,0.08,900,1600);
const cp=camera.position.clone().add(camForward().multiplyScalar(0.4)).add(camRight().multiplyScalar(0.15));
spawnCasing(cp,camRight(),V3(0,1,0));
});
if(k>0.65) vmPlayOnce('b3',()=>AudioSys.metalSlide(0.22,0.08,1600,900));
if(k>0.88) vmPlayOnce('b4',()=>AudioSys.click(1300,0.22,0.03));
      if(nt>=1){ VM.state='idle'; vmSndFlags={}; }
    }
    else if(VM.state==='bandage'){
      VM.bandageM.visible=true; g.gun.visible=false;
      VM.reloadRocket&&(VM.reloadRocket.visible=false);
      const bk=nt;
      // 整体抬高到视野中部, 避免包扎动作太低几乎看不见
      oy+=0.03; rx+=0.05;
      // 左前臂横抬在胸前, 右手持绷带卷绕臂缠绕
      const armPos=V3(-0.125,-0.038,-0.05), armRotY=1.2;
      handLOverride={pos:armPos,rot:V3(0.12,armRotY,0.08)};
      // 前臂轴向与缠绕平面
      const ax=-Math.sin(armRotY), az=-Math.cos(armRotY);
      const raise=ss(bk,0,0.1);
      // 绷带缠在前臂皮肤段上: 白色包扎环随进度变宽
      let wrap=VM.arms.L.userData.wrap;
      if(!wrap){
        wrap=new THREE.Mesh(new THREE.CylinderGeometry(0.05,0.05,0.1,10),new THREE.MeshLambertMaterial({color:0xece4d0}));
        wrap.rotation.x=HPI; wrap.position.set(0,0,-0.06);
        VM.arms.L.add(wrap); VM.arms.L.userData.wrap=wrap;
      }
      const prog=ss(bk,0.12,0.88);
      wrap.visible=bk>0.14;
      wrap.scale.set(1,0.22+prog*0.78,1);
      // 绷带卷绕手臂做圆周运动(3圈), 同时沿臂向手腕推进
      const phi=prog*TAU*3;
      const along=0.03+prog*0.05;
      const cx=armPos.x+ax*along, cy=armPos.y+0.005, cz=armPos.z+az*along;
      const ux=-az, uz=ax;
      const R=0.055;
      VM.bandageM.position.set(
        cx+(Math.sin(phi)*ux)*R,
        cy+Math.cos(phi)*R*raise,
        cz+(Math.sin(phi)*uz)*R
      );
      VM.bandageM.rotation.order='YXZ';
      VM.bandageM.rotation.set(phi,armRotY+HPI,0);
      // 右手跟随绷带卷
      handROverride={pos:V3(VM.bandageM.position.x+0.035,VM.bandageM.position.y-0.055,VM.bandageM.position.z+0.05),rot:V3(0.3+Math.cos(phi)*0.25,-0.2,0)};
      if(bk>0.12) vmPlayOnce('bd1',()=>AudioSys.metalSlide(0.07,0.14,320,520));
      if(bk>0.4) vmPlayOnce('bd2',()=>AudioSys.metalSlide(0.06,0.13,300,480));
      if(bk>0.66) vmPlayOnce('bd3',()=>AudioSys.metalSlide(0.06,0.13,340,500));
      if(bk>0.9) vmPlayOnce('bd4',()=>AudioSys.click(900,0.2,0.04));
      // 被打断(受击)提前收起
      const interrupted=player.bandaging<=0&&bk<0.9;
      if(nt>=1||interrupted){
        VM.state='idle'; g.gun.visible=true; VM.bandageM.visible=false;
        wrap.visible=false; vmSndFlags={};
      }
    }
    else if(VM.state==='grab'){
      VM.grabitemM.visible=true; g.gun.visible=false;
      VM.reloadRocket&&(VM.reloadRocket.visible=false);
      const gk=nt;
      const reach=pulse(gk,0,0.3,0.55), back=ss(gk,0.35,0.6);
      VM.grabitemM.position.set(0.02,-0.02-reach*0.15+back*0.05,-0.14-reach*0.25+back*0.15);
      VM.grabitemM.rotation.set(0,gk*1.6,0);
      handROverride={pos:V3(0.1+reach*0.1,-0.06-reach*0.14,-0.1-reach*0.28+back*0.2),rot:V3(0.3+reach*0.8,0,0)};
      handLOverride={pos:V3(-0.04,-0.08,-0.22),rot:V3(0.4,0,0)};
      if(gk>0.45) vmPlayOnce('grab',()=>player.doGrabResolve());
      if(nt>=1){ VM.state='idle'; g.gun.visible=true; VM.grabitemM.visible=false; vmSndFlags={}; }
    }
    else if(VM.state==='build'){
      // 工程锤击建造: 右手抡锤反复敲击, 结束后工事落成
      if(!VM.hammerM){ VM.hammerM=buildHammer(); VM.inner.add(VM.hammerM); }
      VM.hammerM.visible=true; g.gun.visible=false;
      VM.reloadRocket&&(VM.reloadRocket.visible=false);
      const cyc=(VM.stateT*2.6)%1;
      const swing=cyc<0.45? ss(cyc,0.05,0.45) : 1-ss(cyc,0.45,0.72);
      VM.hammerM.position.set(0.09,-0.16+swing*0.2,-0.22);
      VM.hammerM.rotation.set(-0.35-swing*1.05,0.3,0.15);
      handROverride={pos:V3(0.09,-0.17+swing*0.18,-0.14),rot:V3(-0.2-swing*0.95,0.15,0)};
      handLOverride={pos:V3(-0.06,-0.13,-0.2),rot:V3(0.35,0,0)};
      rx+=0.12; oy-=0.02;
      const ki=Math.floor(VM.stateT*2.6);
      if(cyc>0.72) vmPlayOnce('bk'+ki,()=>{
        AudioSys.click(rand(420,560),0.4,0.07);
        AudioSys.metalSlide(0.08,0.05,900,400);
        const pb=player.pendingBuild;
        if(pb){
          const gy2=heightAt(pb.tx,pb.tz);
          for(let i2=0;i2<2;i2++) spawnP(PT.dirt,pb.tx+rand(-0.9,0.9),gy2+rand(0.15,0.5),pb.tz+rand(-0.9,0.9),rand(-0.5,0.5),rand(0.5,1.2),rand(-0.5,0.5),rand(0.2,0.35),0.6,rand(0.4,0.7),0.8,2);
        }
      });
      // 被打断或中途取消
      if(!player.pendingBuild&&nt<1){
        VM.state='idle'; g.gun.visible=true; VM.hammerM.visible=false; vmSndFlags={};
      } else if(nt>=1){
        VM.state='idle'; g.gun.visible=true; VM.hammerM.visible=false; vmSndFlags={};
        engBuildExec(player);
      }
    }
    // 架枪锚定: 支点(护木前端)固定在世界中, 枪身始终指向准星方向,
    // 转动视角时枪绕支点平移摆动; 机瞄时偏移消退, 照门准星自然对齐屏幕中心
    if(VM.braceBlend>0.01&&player.braceYaw!==undefined){
      const pin=VM.braceBlend*(1-VM.adsBlend);
      const rel=clamp(angDiff(player.braceYaw,player.yaw),-0.8,0.8);
      ox+=-Math.sin(rel)*0.45*pin;
      oz+=(Math.cos(rel)-1)*0.45*pin;
    }
    // 摄像机坐标上抬(视模型距镜头约0.4米, 1080p下约0.015世界单位)
    // 修正: 该抬高必须随开镜淡出。原先无条件施加, 导致开镜时整枪被抬高约 10~30px,
    // 瞄具落到屏幕中心之上, 于是"准星看起来偏低"(实测偏差 10~11px @1366x768)。
    // 现在乘 (1-adsBlend): 腰射时保留抬枪手感, 开镜时机瞄严格对齐准星。
    const VM_RAISE_Y=0.015*(1-VM.adsBlend);
    VM.root.position.set(px+ox,py+oy+VM_RAISE_Y,pz+oz+VM.obstructionBlend*0.12);
VM.root.rotation.set(rx+VM.obstructionPitch,ry,rz);
// 放大瞄具: 整把枪(含手臂)与遮罩同倍率放大; 腰射/非放大瞄具保持 1
{
  const _scl=lerp(1,lensMag,(lensMag>1.001)?Math.pow(VM.adsBlend,1.5):VM.adsBlend);
  if(Math.abs(VM.inner.scale.x-_scl)>1e-4) VM.inner.scale.setScalar(_scl);
}
positionHands(VM.key);
if(handLOverride){ VM.arms.L.position.copy(handLOverride.pos); VM.arms.L.rotation.set(handLOverride.rot.x,handLOverride.rot.y,handLOverride.rot.z); }
if(handROverride){ VM.arms.R.position.copy(handROverride.pos); VM.arms.R.rotation.set(handROverride.rot.x,handROverride.rot.y,handROverride.rot.z); }
VM.muzzleFlash.material.opacity*=Math.pow(0.0001,dt);
VM.muzzleLight.intensity*=Math.pow(0.0001,dt);
if(VM.gunParts.rocketTip&&player.curW) VM.gunParts.rocketTip.visible=player.curW.mag>0;
// 2026-10-31: 镜内渲染之后**不再隐藏枪模** —— 旧逻辑是为了躲开黑圆遮罩(镜内什么都看不到,
// 留着枪只挡视线)。现在镜片是最后画的, 会把镜筒前端盖住, 视觉上就是"从镜筒里看出去",
// 枪身/手应该留在画面里(用户反馈"开镜了枪模咋也没了")。
VM.inner.visible=true;
// 基础 FOV 来自设置 (默认 74); 开镜 FOV 含瞄具倍率(见 14b 的 adsFovOf)。
// ⚠️ 有放大的瞄具(内建镜 / 2×4× 改件)开镜时主相机**保持腰射视野** —— 放大交给
// 63_scope 的镜内渲染, 否则整屏放大 + 黑圆遮罩就是"一眼假"的旧做法。
const _baseFov=(SETTINGS&&SETTINGS.fov)||74;
const _lens=(typeof SCOPE!=='undefined'&&SCOPE&&typeof SCOPE.keepWide==='function')
  ? SCOPE.keepWide(VM.key,VM.adsBlend) : false;
const _adsFovTgt=(typeof adsFovOf==='function')?adsFovOf(VM.key):((d.adsFov||60)*(_baseFov/BASE_FOV_74));
// ===== 开镜 FOV 骤变 (2026-12-05) =====
// 枪身姿态仍按 adsBlend 平滑过渡; FOV 单独用更陡的曲线(前 ~80ms 吸到位) + 更紧的阻尼,
// 让开镜那一下是"视野啪一下收进来", 而不是慢慢变焦。收镜同样快速放出。
// 有放大镜片的武器主相机保持腰射视野(放大交给 63_scope), 不参与骤变。
const fovB=_lens?1:1-Math.pow(1-clamp(VM.adsBlend,0,1),4.0);   // 先快后慢, 比枪身姿态更快到位
let tgtFov=_lens?_baseFov:lerp(_baseFov,_adsFovTgt,fovB);
if(player.sprinting) tgtFov+=4*VM.sprintBlend;
camera.fov=dampF(camera.fov,tgtFov,50,dt);   // 时间常数 ~20ms, 开镜 0.1s 内基本完成骤变
camera.updateProjectionMatrix();
}
function vmFireKick(){
const d=WPN_DEFS[VM.key];
VM.recoilV+=d.recoil*(3.2+rand(-0.4,0.4));
VM.kickV+=d.kick*22;
VM.muzzleFlash.position.copy(VM.gunParts.muzzle);
VM.muzzleFlash.material.opacity=1;
VM.muzzleFlash.material.rotation=rand(0,TAU);
// 视模型开镜时整体放大, 枪口焰要按倍率反算局部尺寸, 否则会变成一团盖屏火球
const _flashK=1/Math.max(1,(VM.inner&&VM.inner.scale&&VM.inner.scale.x)||1);
VM.muzzleFlash.scale.setScalar(rand(0.12,0.2)*(d.snd==='sniper'?1.5:1)*_flashK);
VM.muzzleLight.position.copy(VM.gunParts.muzzle);
VM.muzzleLight.intensity=2.2;
}
const _fwd=V3(), _rgt=V3(), _upv=V3(0,1,0);
function camForward(){ camera.getWorldDirection(_fwd); return _fwd.clone(); }
function camRight(){ camera.getWorldDirection(_fwd); _rgt.crossVectors(_fwd,_upv).normalize(); return _rgt.clone(); }
