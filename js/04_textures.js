'use strict';
// ===================== SVG 矢量纹理管线 =====================
// svgTex(): 将手工设计的 SVG 矢量图光栅化为 CanvasTexture。
// 同步返回纹理(先填充底色占位), SVG 光栅化完成后自动刷新, 不阻塞加载流程。
function makeTex(w,h,fn,repX=1,repY=1){
const c=document.createElement('canvas'); c.width=w; c.height=h;
fn(c.getContext('2d'),w,h);
const t=new THREE.CanvasTexture(c);
t.wrapS=t.wrapT=THREE.RepeatWrapping; t.repeat.set(repX,repY);
t.colorSpace=THREE.SRGBColorSpace; t.anisotropy=4;
return t;
}
function speckle(g,w,h,n,c0,c1,smin,smax){
for(let i=0;i<n;i++){
g.fillStyle=Math.random()<.5?c0:c1;
g.globalAlpha=rand(.08,.4);
const s=rand(smin,smax);
g.fillRect(rand(0,w),rand(0,h),s,s);
}
g.globalAlpha=1;
}
function svgTex(w,h,body,repX=1,repY=1,base='#888'){
const c=document.createElement('canvas'); c.width=w; c.height=h;
const g=c.getContext('2d');
if(base){ g.fillStyle=base; g.fillRect(0,0,w,h); }
const t=new THREE.CanvasTexture(c);
t.wrapS=t.wrapT=THREE.RepeatWrapping; t.repeat.set(repX,repY);
t.colorSpace=THREE.SRGBColorSpace; t.anisotropy=4;
const svg='<svg xmlns="http://www.w3.org/2000/svg" width="'+w+'" height="'+h+'" viewBox="0 0 '+w+' '+h+'">'+body+'</svg>';
const img=new Image();
img.onload=()=>{ g.clearRect(0,0,w,h); g.drawImage(img,0,0,w,h); t.needsUpdate=true; };
img.src='data:image/svg+xml;charset=utf-8,'+encodeURIComponent(svg);
return t;
}
// 确定性伪随机(纹理每次加载一致)
function texRng(seed){ let s=seed>>>0; return ()=>{ s=(s*1664525+1013904223)>>>0; return s/4294967296; }; }
// 噪声滤镜片段: 叠加在底色上的颗粒/污渍层
function svgGrain(id,freq,oct,seed){
return `<filter id="${id}" x="-5%" y="-5%" width="110%" height="110%">`+
`<feTurbulence type="fractalNoise" baseFrequency="${freq}" numOctaves="${oct}" seed="${seed}" stitchTiles="stitch" result="t"/>`+
`<feColorMatrix in="t" type="matrix" values="0 0 0 0 0.5, 0 0 0 0 0.5, 0 0 0 0 0.5, 0.8 0.8 0.8 0 0" result="g"/>`+
`</filter>`;
}
// A one-pixel albedo keeps each surface its own colour while its local scan decodes.
const PBR_DIR = 'assets/materials/pbr/';
function surfaceMap(file, tileMeters, base, colorSpace = THREE.SRGBColorSpace, repX = 1, repY = 1) {
  const texture = makeTex(1, 1, ctx => {
    ctx.fillStyle = base;
    ctx.fillRect(0, 0, 1, 1);
  });
  texture.userData.tileMeters = tileMeters;
  texture.colorSpace = colorSpace;
  texture.repeat.set(repX, repY);
  const image = new Image();
  image.onload = () => {
    texture.image = image;
    texture.needsUpdate = true;
  };
  image.src = PBR_DIR + file + '.webp';
  return texture;
}
// Every environment surface now ships an albedo + OpenGL normal + roughness
// triplet. The texture set is shared by every material that uses it, so a wall
// and a kerb still line up on the same metric tile.
function surfaceSet(name, tileMeters, base, repX = 1, repY = 1) {
  const set = {
    tileMeters,
    map: surfaceMap(name + '_diff', tileMeters, base, THREE.SRGBColorSpace, repX, repY),
    normal: surfaceMap(name + '_nor', tileMeters, '#8080ff', THREE.NoColorSpace, repX, repY),
    rough: surfaceMap(name + '_rough', tileMeters, '#ffffff', THREE.NoColorSpace, repX, repY)
  };
  return set;
}
function setSetRepeat(set, repX, repY) {
  set.map.repeat.set(repX, repY);
  set.normal.repeat.set(repX, repY);
  set.rough.repeat.set(repX, repY);
}
function pbrMat(set, opts = {}) {
  // This scene uses a cheap hemispheric fill rather than a full probe rig.
  // Capping metalness keeps back-lit steel from reading as a black silhouette
  // while still giving the sky reflection somewhere to land.
  const metalness = Math.min(opts.metalness !== undefined ? opts.metalness : 0, 0.32);
  const mat = new THREE.MeshStandardMaterial({
    map: set.map,
    normalMap: set.normal,
    roughnessMap: set.rough,
    roughness: opts.roughness !== undefined ? opts.roughness : 0.92,
    metalness,
    color: opts.color !== undefined ? opts.color : 0xffffff,
    vertexColors: !!opts.vertexColors,
    transparent: !!opts.transparent,
    opacity: opts.opacity !== undefined ? opts.opacity : 1,
    alphaTest: opts.alphaTest || 0,
    side: opts.side || THREE.FrontSide,
    depthWrite: opts.depthWrite !== false
  });
  const ns = opts.normalScale !== undefined ? opts.normalScale : 0.8;
  mat.normalScale.set(ns, ns);
  mat.envMapIntensity = opts.envMapIntensity !== undefined ? opts.envMapIntensity : (metalness > 0.2 ? 1.6 : 1.0);
  return mat;
}
function applySet(mat, set) {
  mat.map = set.map;
  mat.normalMap = set.normal;
  mat.roughnessMap = set.rough;
  mat.needsUpdate = true;
}

const TEX = {};
const GROUND_REP = (MAP_SIZE + 40) / 2.0;
// ---------- 地面: 真实扫描的枯草 / 雪 / 泥地 ----------
TEX.grassSet = surfaceSet('grass', 2.0, '#6b7a48', GROUND_REP, GROUND_REP);
TEX.grass = TEX.grassSet.map;
TEX.snowSet = surfaceSet('snow', 2.0, '#eef1f5', GROUND_REP, GROUND_REP);
TEX.snowGround = TEX.snowSet.map;
TEX.dirtSet = surfaceSet('dirt', 1.3, '#7a6a4e', 8, 8);
TEX.dirt = TEX.dirtSet.map;
// Scale is the measured width of the photographed patch, in metres.
TEX.brickSet = surfaceSet('brick', 2.0, '#77564b');
TEX.brick = TEX.brickSet.map;
TEX.plasterSet = surfaceSet('plaster', 1.8, '#aea297');
TEX.plaster = TEX.plasterSet.map;
TEX.stoneSet = surfaceSet('stone', 3.0, '#827e72');
TEX.stone = TEX.stoneSet.map;
TEX.woodSet = surfaceSet('wood', 2.0, '#705b4b');
TEX.wood = TEX.woodSet.map;
TEX.woodDark = TEX.wood;
// ---------- 沙袋: 粗麻布扫描 + 缝线 ----------
TEX.sandbagSet = surfaceSet('sandbag', 0.55, '#9a8a62', 2, 2);
TEX.sandbag = TEX.sandbagSet.map;
// ---------- 金属: 磨损钢板 + 划痕 + 锈斑 ----------
TEX.metalSet = surfaceSet('metal', 2.0, '#5a5f56');
TEX.metal = TEX.metalSet.map;
// ---------- 树皮: 纵向沟壑 ----------
TEX.barkSet = surfaceSet('bark', 1.0, '#5d4c36', 1, 2);
TEX.bark = TEX.barkSet.map;
// ---------- 树叶: 多层叶簇(带透明) ----------
TEX.leaves=(function(){
const R=texRng(121); let leaves='';
for(let i=0;i<380;i++){
const x=R()*256,y=R()*256;
const d=Math.hypot(x-128,y-128); if(d>118) continue;
const gg=85+R()*38;
leaves+=`<ellipse cx="${x.toFixed(0)}" cy="${y.toFixed(0)}" rx="${(5+R()*9).toFixed(0)}" ry="${(3+R()*7).toFixed(0)}" fill="rgb(${(gg*0.72)|0},${gg|0},${(gg*0.5)|0})" opacity="${(0.5+R()*0.5).toFixed(2)}" transform="rotate(${(R()*180).toFixed(0)} ${x.toFixed(0)} ${y.toFixed(0)})"/>`;
}
for(let i=0;i<70;i++){
const x=R()*256,y=R()*256;
const d=Math.hypot(x-128,y-128); if(d>110) continue;
const gg=110+R()*30;
leaves+=`<ellipse cx="${x.toFixed(0)}" cy="${y.toFixed(0)}" rx="${(3+R()*5).toFixed(0)}" ry="${(2+R()*4).toFixed(0)}" fill="rgb(${(gg*0.75)|0},${gg|0},${(gg*0.48)|0})" opacity="${(0.55+R()*0.45).toFixed(2)}" transform="rotate(${(R()*180).toFixed(0)} ${x.toFixed(0)} ${y.toFixed(0)})"/>`;
}
return svgTex(256,256,leaves,1,1,null);
})();
// ---------- 瓦顶: 陶瓦扫描 ----------
TEX.roofSet = surfaceSet('roof', 2.5, '#6e4438', 2, 2);
TEX.roof = TEX.roofSet.map;
// ---------- 干草: 定向草秆 ----------
TEX.hay=(function(){
const R=texRng(141); let strands='';
for(let i=0;i<330;i++){
const x=R()*256,y=R()*256,l=8+R()*18,a=(R()-0.5)*0.9;
const rr=150+R()*40, gg=130+R()*30, bb=70+R()*25;
strands+=`<line x1="${x.toFixed(0)}" y1="${y.toFixed(0)}" x2="${(x+Math.cos(a)*l).toFixed(0)}" y2="${(y+Math.sin(a)*l*0.4).toFixed(0)}" stroke="rgb(${rr|0},${gg|0},${bb|0})" stroke-width="${(0.8+R()*1).toFixed(1)}" opacity="${(0.5+R()*0.4).toFixed(2)}"/>`;
}
const body=
`<defs>${svgGrain('hn','0.3','2',28)}</defs>`+
`<rect width="256" height="256" fill="#a8915a"/>`+strands+
`<rect width="256" height="256" filter="url(#hn)" opacity="0.12" style="mix-blend-mode:multiply"/>`;
return svgTex(256,256,body,2,2,'#b09a58');
})();
// ---------- 履带: 橡胶垫块 + 导齿 ----------
TEX.track=(function(){
let t='';
for(let y=0;y<128;y+=16){
t+=`<rect x="4" y="${y+2}" width="120" height="10" rx="2" fill="#3d3e36"/>`+
`<rect x="4" y="${y+2}" width="120" height="3" rx="1.5" fill="#4c4e44" opacity="0.8"/>`+
`<rect x="12" y="${y+4}" width="104" height="4" fill="#23241f"/>`+
`<rect x="58" y="${y+11}" width="12" height="5" fill="#1c1d18"/>`;
}
const body=`<rect width="128" height="128" fill="#2e2f2a"/>`+t;
return svgTex(128,128,body,1,4,'#2e2f2a');
})();
// ---------- CQB: 铁锈 (集装箱/废弃车体) ----------
TEX.rustSet = surfaceSet('rust', 2.0, '#806d60');
TEX.rust = TEX.rustSet.map;
// ---------- CQB: 混凝土 (隔离墩/路障) ----------
TEX.concreteSet = surfaceSet('concrete', 2.71, '#89867d');
TEX.concrete = TEX.concreteSet.map;
TEX.asphaltSet = surfaceSet('asphalt', 2.0, '#696a69');
TEX.asphalt = TEX.asphaltSet.map;
TEX.corrugatedSet = surfaceSet('corrugated', 1.8, '#737777');
TEX.corrugated = TEX.corrugatedSet.map;
TEX.corrugatedNormal = TEX.corrugatedSet.normal;
TEX.leavesGroundSet = surfaceSet('leavesGround', 2.0, '#72665a', 1, 1);
TEX.roadPaint = surfaceMap('road_paint_diff', 1.0, '#c6c0af');
// ---------- CQB: 碎玻璃 (地面贴片/窗面) ----------
TEX.glassCrack=(function(){
const R=texRng(97); let shards='';
// 放射状裂痕
const cx=128,cy=128;
for(let i=0;i<22;i++){
const a=i/22*Math.PI*2+ (R()-0.5)*0.3;
const len=30+R()*110;
shards+=`<line x1="${cx}" y1="${cy}" x2="${(cx+Math.cos(a)*len).toFixed(0)}" y2="${(cy+Math.sin(a)*len).toFixed(0)}" stroke="#e8f2f4" stroke-width="${(0.6+R()*1.4).toFixed(1)}" opacity="${(0.4+R()*0.5).toFixed(2)}"/>`;
}
// 同心裂环
for(let i=1;i<4;i++){
const r=i*30+R()*10;
shards+=`<circle cx="${cx}" cy="${cy}" r="${r.toFixed(0)}" fill="none" stroke="#dceef2" stroke-width="0.9" opacity="${(0.3+R()*0.3).toFixed(2)}"/>`;
}
// 碎片高光
for(let i=0;i<40;i++){
const x=R()*256,y=R()*256;
shards+=`<polygon points="${x.toFixed(0)},${y.toFixed(0)} ${(x+R()*10).toFixed(0)},${(y+R()*8).toFixed(0)} ${(x+R()*6).toFixed(0)},${(y+R()*12).toFixed(0)}" fill="#ffffff" opacity="${(0.1+R()*0.35).toFixed(2)}"/>`;
}
const body=`<rect width="256" height="256" fill="rgba(190,215,220,0.10)"/>`+shards;
return svgTex(256,256,body,1,1,null);
})();
const MAT = {
grass: pbrMat(TEX.grassSet,{vertexColors:true, roughness:1.0, normalScale:0.65}),
brick: pbrMat(TEX.brickSet,{roughness:0.96, normalScale:0.9}),
plaster: pbrMat(TEX.plasterSet,{roughness:0.97, normalScale:0.9}),
stone: pbrMat(TEX.stoneSet,{roughness:0.96, normalScale:0.9}),
wood: pbrMat(TEX.woodSet,{roughness:0.94, normalScale:0.85}),
woodDark: pbrMat(TEX.woodSet,{color:0x8d8175, roughness:0.94, normalScale:0.85}),
sandbag: pbrMat(TEX.sandbagSet,{roughness:1.0, normalScale:1.1}),
metal: pbrMat(TEX.metalSet,{roughness:0.6, metalness:0.55, normalScale:0.9}),
metalDark: pbrMat(TEX.metalSet,{color:0x4a4d48, roughness:0.56, metalness:0.5, normalScale:0.8}),
bark: pbrMat(TEX.barkSet,{roughness:0.98, normalScale:1.0}),
leaves: new THREE.MeshStandardMaterial({map:TEX.leaves, transparent:true, alphaTest:0.5, side:THREE.DoubleSide, roughness:0.9}),
roof: pbrMat(TEX.roofSet,{roughness:0.93, normalScale:0.9}),
hay: new THREE.MeshStandardMaterial({map:TEX.hay, roughness:1.0}),
rubble: pbrMat(TEX.concreteSet,{color:0x8a8378, roughness:1.0, normalScale:0.7}),
hedge: new THREE.MeshStandardMaterial({map:TEX.leaves, transparent:true, alphaTest:0.4, side:THREE.DoubleSide, roughness:0.9}),
tentA: pbrMat(TEX.sandbagSet,{color:0x6c7050, roughness:1.0, normalScale:0.5}),
tentB: pbrMat(TEX.sandbagSet,{color:0x62664a, roughness:1.0, normalScale:0.5}),
craterRim: pbrMat(TEX.dirtSet,{color:0x7a6b56, roughness:1.0, normalScale:0.7}),
// ---- CQB 破旧街道材质 (阴暗街区) ----
containerRust: pbrMat(TEX.corrugatedSet,{color:0xc6a48b, roughness:0.62, metalness:0.45, normalScale:0.9}),
containerTop: new THREE.MeshStandardMaterial({color:0x5a5248, roughness:0.8, metalness:0.2}), // 箱顶加强框
carRust: pbrMat(TEX.rustSet,{color:0xd8d0c4, roughness:0.8, metalness:0.3, normalScale:0.9}), // 废弃车体
concreteBarrier: pbrMat(TEX.concreteSet,{roughness:0.98, normalScale:0.8}),    // 混凝土隔离墩
cardboard: new THREE.MeshStandardMaterial({color:0x8a7a62, roughness:1.0}),            // 纸箱
woodPallet: pbrMat(TEX.woodSet,{color:0x8a7b62, roughness:0.96}),           // 托盘
glass: new THREE.MeshStandardMaterial({color:0x9fb4bc,transparent:true,opacity:0.28,side:THREE.DoubleSide,depthWrite:false,roughness:0.08,metalness:0.1}), // 玻璃
glassCrack: new THREE.MeshStandardMaterial({map:TEX.glassCrack,transparent:true,opacity:0.42,side:THREE.DoubleSide,depthWrite:false,roughness:0.15}), // 裂玻璃
glassGround: new THREE.MeshStandardMaterial({map:TEX.glassCrack,transparent:true,opacity:0.34,depthWrite:false,roughness:0.3}), // 地面碎玻璃
puddle: new THREE.MeshStandardMaterial({color:0x2e3a3e,transparent:true,opacity:0.82,roughness:0.12,metalness:0.2}), // 积水
};
MAT.containerDoor = MAT.containerRust.clone();
MAT.containerDoor.color.set(0xaabbb3);
// 战役环境主题着色: 地面/树叶/屋顶随战场变化 (雪地/废墟/江南/黄土)
MAT.grass.color.set(THEME.ground);
MAT.leaves.color.set(THEME.leaf);
MAT.roof.color.set(THEME.roof);
if(THEME.snow){
  applySet(MAT.grass,TEX.snowSet);
  setSetRepeat(TEX.snowSet,GROUND_REP,GROUND_REP);
  MAT.sandbag.color.set(0xd8dade);
  MAT.hay.color.set(0xcfd2d6);
  MAT.stone.color.set(0xc8ccd2);
}
if(CAMPAIGN.theme==='loess'){ MAT.stone.color.set(0xd8c8a0); MAT.plaster.color.set(0xe0d0a8); }
// CQB 阴暗街区: 全面低饱和压暗, 砖石呈脏灰, 木料发黑, 沙袋褪色
if(THEME.cqb){
MAT.brick.color.set(0x8e8a84);
MAT.plaster.color.set(0x918d86);
MAT.stone.color.set(0x827e78);
MAT.wood.color.set(0x7a6e5c);
MAT.woodDark.color.set(0x5e564a);
MAT.sandbag.color.set(0x8a8674);
MAT.rubble.color.set(0x6e6a63);
MAT.roof.color.set(0x6e6a63);
MAT.metalDark.color.set(0x34362f);
MAT.hedge.color.set(0x5a5c46);
}
if (CAMPAIGN.layout === 'cqb') {
  MAT.pave = pbrMat(TEX.asphaltSet,{color:0xa1a6a9, roughness:0.95, normalScale:0.8});
  MAT.roadPaint = new THREE.MeshStandardMaterial({map:TEX.roadPaint, color:0xffffff, roughness:0.98});
}
if (CAMPAIGN.id === 'bfruins') {
  applySet(MAT.grass,TEX.leavesGroundSet);
  const yardRepeat = (MAP_SIZE + 40) / TEX.leavesGroundSet.tileMeters;
  setSetRepeat(TEX.leavesGroundSet,yardRepeat,yardRepeat);
  MAT.grass.color.set(0xe3e0d7);
  MAT.plaster.color.set(0xe7e6dc);
  MAT.brick.color.set(0xe0d4c8);
  MAT.stone.color.set(0xc1c5c4);
  MAT.wood.color.set(0xd0c7b7);
  MAT.woodDark.color.set(0x9f978d);
  MAT.rubble.map = TEX.concrete;
  MAT.rubble.color.set(0xb5b4ad);
}
// 雪檐房顶覆盖: 雪地战役给屋顶叠加一层带出檐的积雪盖板 (作为屋顶子节点, 随屋顶坍塌一并消失)
MAT.snowCap=new THREE.MeshStandardMaterial({color:0xedf2f8, roughness:0.9});
function addSnowCap(rm){
if(!THEME.snow||!rm||!rm.geometry||!rm.geometry.parameters) return rm;
const gp=rm.geometry.parameters;
if(gp.width===undefined||gp.depth===undefined) return rm;
const cap=new THREE.Mesh(new THREE.BoxGeometry(gp.width+0.16,0.13,gp.depth+0.16),MAT.snowCap);
cap.position.y=(gp.height||0.2)/2+0.065;
cap.castShadow=false; cap.receiveShadow=true;
rm.add(cap);
return rm;
}
// 平整区: 基地+旗点自动生成 (高度自适应当地地形, 避免高原/悬崖)
