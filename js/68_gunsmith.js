'use strict';
const GUNSMITH=(()=>{
 const MODS={
  optic_exps3:{slot:'optic',name:'EOTech EXPS-3',desc:'全息 1× · 夜视兼容',icon:'▣',affects:{adsFov:1.18,spreadAds:0.9,weight:0.26,ergo:0.99},cost:740},
  optic_acog:{slot:'optic',name:'Trijicon ACOG TA31',desc:'棱镜 4× · 固定倍率',icon:'◉',affects:{adsFov:0.42,spreadAds:0.5,spreadHip:1.12,weight:0.48,ergo:0.94},cost:1180},
  optic_t1:{slot:'optic',name:'Aimpoint Micro T-1',desc:'微型红点 1× · 轻量',icon:'⊙',affects:{adsFov:1.16,spreadAds:0.88,weight:0.18,ergo:1.01},cost:680},
  optic_elcan:{slot:'optic',name:'ELCAN SpecterDR',desc:'切换倍率棱镜瞄具 · 1–4×',icon:'◉',affects:{adsFov:0.48,spreadAds:0.54,spreadHip:1.1,weight:0.62,ergo:0.91},cost:1450},
  stock_ctr:{slot:'stock',name:'Magpul CTR 卡宾枪托',desc:'轻型伸缩托 · 操控均衡',icon:'▱',affects:{recoil:0.97,weight:-0.12,ergo:1.04},cost:510},
  stock_sopmod:{slot:'stock',name:'B5 SOPMOD 枪托',desc:'加宽贴腮面 · 后座控制',icon:'▬',affects:{recoil:0.91,recSide:0.94,weight:0.22,ergo:0.98},cost:690},
  stock_prs:{slot:'stock',name:'Magpul PRS 精确枪托',desc:'可调贴腮与托底 · 重量较高',icon:'▮',affects:{recoil:0.84,recSide:0.82,spreadAds:0.9,weight:0.48,ergo:0.93},cost:1020},
  light_m600:{slot:'light',name:'SureFire M600 手电',desc:'紧凑型枪灯 · G 键控制',icon:'✦',affects:{},cost:620},
  light_peq15:{slot:'light',name:'AN/PEQ-15 指示器',desc:'红外/可见激光指示器 · G 键控制',icon:'●',affects:{},cost:720},
  light_dbala3:{slot:'light',name:'DBAL-A3 指示器',desc:'双功能激光模块 · G 键控制',icon:'◉',affects:{},cost:940}
 };
 Object.assign(ALL_MODS,MODS);
 const modern=['m4','g36c','m24','g28','mp5','qbz95','qbz191','hk416','ak12','aks74u'];
 for(const key of modern){const slots=MOD_AVAIL[key];if(!slots)continue;for(const id of ['optic_exps3','optic_acog','optic_t1','optic_elcan'])if(slots.optic&&!slots.optic.includes(id))slots.optic.push(id);}
 for(const slots of Object.values(MOD_AVAIL)){if(slots.stock)for(const id of ['stock_ctr','stock_sopmod','stock_prs'])if(!slots.stock.includes(id))slots.stock.push(id);if(slots.light)for(const id of ['light_m600','light_peq15','light_dbala3'])if(!slots.light.includes(id))slots.light.push(id);}
 for(const id of ['optic_acog','optic_elcan'])if(!OPTIC_BLOCKED.includes(id))OPTIC_BLOCKED.push(id);
 const priorZoom=zoomOpticKind;
 zoomOpticKind=function(key){const optic=effectiveOptic(key);if(optic==='optic_acog')return 'optic_4x';if(optic==='optic_elcan')return 'optic_2x';return priorZoom(key);};
 function railOffset(key,slot){const rail=PLAYER_MODS[key]&&PLAYER_MODS[key].rail;const n=rail&&Number.isFinite(rail[slot])?rail[slot]:0.5;return (n-0.5)*(slot==='stock'?0.13:slot==='light'?0.20:0.16);}
 window.gunRailOffset=railOffset;
 const oldVisuals=addModVisuals;
 addModVisuals=function(parts,key){
  oldVisuals(parts,key);
  const group=parts.gun,gm=vmMats.gun,gl=vmMats.gunL,optic=effectiveOptic(key),ads=parts.anchors&&parts.anchors.ads,sight=parts.ironSight;
  if(!ads)return;
  const y=sight?sight.y:-ads.pos.y+0.01,z=(sight?sight.z:Math.min(0.03,ads.pos.z+0.19))+railOffset(key,'optic');
  const box=(material,w,h,d,x,py,pz)=>{const mesh=new THREE.Mesh(new THREE.BoxGeometry(w,h,d),material);mesh.position.set(x,py,pz);group.add(mesh);return mesh;};
  if(['optic_exps3','optic_t1','optic_acog','optic_elcan'].includes(optic)){
   box(gl,0.034,0.012,0.052,0,y-0.018,z-0.04);
   if(optic==='optic_exps3'){
    // 2026-12-08: 原来是实心盒 + 前窗, 从后面看镜内是"黑色实心"。
    // 改成开放式镜框 (顶/底/左右梁) + 透明前后窗, 能透出目标。
    box(gl,0.050,0.006,0.052,0,y+0.038,z-0.05);
    box(gl,0.050,0.006,0.052,0,y-0.010,z-0.05);
    box(gl,0.006,0.048,0.052,-0.025,y+0.014,z-0.05);
    box(gl,0.006,0.048,0.052, 0.025,y+0.014,z-0.05);
    const windowGlass=new THREE.MeshBasicMaterial({color:0x79aab6,transparent:true,opacity:0.10,depthWrite:false,side:THREE.DoubleSide});
    box(windowGlass,0.038,0.034,0.002,0,y+0.016,z-0.078);
    box(windowGlass,0.038,0.034,0.002,0,y+0.016,z-0.024);
    group.userData.reticleLens={pos:V3(0,y+0.016,z-0.0765),w:0.032,h:0.027,kind:'holo'};
    parts.opticSightY=y+0.014;ads.pos.y+=sight?0:0.016;ads.pos.z+=sight?0:0.055;
   }else if(optic==='optic_t1'){
    const tube=new THREE.Mesh(new THREE.CylinderGeometry(0.019,0.019,0.043,16,1,true),gm);tube.position.set(0,y+0.018,z-0.055);tube.rotation.x=HPI;group.add(tube);
    const rimMat=gl;
    for(const lensZ of [z-0.034,z-0.076]){const rim=new THREE.Mesh(new THREE.TorusGeometry(0.017,0.0025,8,16),rimMat);rim.position.set(0,y+0.018,lensZ);group.add(rim);}
    const lens=new THREE.Mesh(new THREE.CircleGeometry(0.015,20),new THREE.MeshBasicMaterial({color:0x769ab0,transparent:true,opacity:0.1,depthWrite:false,side:THREE.DoubleSide}));lens.position.set(0,y+0.018,z-0.078);group.add(lens);
    group.userData.reticleLens={pos:V3(0,y+0.018,z-0.0775),w:0.032,h:0.032,kind:'dot'};
    parts.opticSightY=y+0.018;ads.pos.y+=sight?0:0.015;ads.pos.z+=sight?0:0.05;
   }else{
    const length=optic==='optic_acog'?0.13:0.15,rad=optic==='optic_acog'?0.019:0.021,centerZ=z-0.09,centerY=y+0.021;
    const tube=new THREE.Mesh(new THREE.CylinderGeometry(rad*0.88,rad,length,16,1,true),gm);tube.position.set(0,centerY,centerZ);tube.rotation.x=HPI;group.add(tube);
    for(const lensZ of [centerZ+length/2,centerZ-length/2]){const rim=new THREE.Mesh(new THREE.TorusGeometry(rad*1.08,0.003,8,16),gl);rim.position.set(0,centerY,lensZ);group.add(rim);}
    const frontGlass=new THREE.Mesh(new THREE.CircleGeometry(rad*0.9,20),new THREE.MeshBasicMaterial({color:0x789ca4,transparent:true,opacity:0.12,depthWrite:false,side:THREE.DoubleSide}));frontGlass.position.set(0,centerY,centerZ-length/2-0.001);group.add(frontGlass);
    const eyepieceZ=centerZ+length/2+0.002;
    parts.opticSightY=centerY;group.userData.scopeLens={pos:V3(0,centerY,eyepieceZ),r:rad*0.88};ads.pos.y+=sight?0:0.03;ads.pos.z+=sight?0:0.06;
   }
  }
  const light=getModChoice(key,'light'),off=railOffset(key,'light');
  if(['light_m600','light_peq15','light_dbala3'].includes(light)){
   const bx=light==='light_m600'?-0.032:-0.034,by=(parts.muzzle?parts.muzzle.y:0.03)+0.045,bz=(parts.muzzle?parts.muzzle.z:-0.62)+0.20+off;
   box(gl,0.026,0.016,0.045,bx,by-0.012,bz+0.02);
   if(light==='light_m600'){
    const tube=new THREE.Mesh(new THREE.CylinderGeometry(0.012,0.013,0.085,10),gm);tube.position.set(bx,by,bz);tube.rotation.x=HPI;group.add(tube);
    const head=new THREE.Mesh(new THREE.CylinderGeometry(0.018,0.013,0.028,10),gl);head.position.set(bx,by,bz-0.048);head.rotation.x=HPI;group.add(head);
    const lens=new THREE.Mesh(new THREE.CircleGeometry(0.012,12),new THREE.MeshBasicMaterial({color:0x4a4740,side:THREE.DoubleSide}));lens.position.set(bx,by,bz-0.064);group.add(lens);parts.flashLens=lens;
   }else{
    box(gm,0.04,0.028,0.055,bx,by+0.012,bz);box(gl,0.012,0.032,0.022,bx,by+0.034,bz-0.01);
    const lens=new THREE.Mesh(new THREE.CircleGeometry(0.006,10),new THREE.MeshBasicMaterial({color:0x5a2020,side:THREE.DoubleSide}));lens.position.set(bx,by+0.012,bz-0.03);group.add(lens);parts.laserLens=lens;parts.laserEmit=V3(bx,by+0.012,bz-0.032);parts.laserDir=V3(0,0,-1);
   }
  }
  const stock=getModChoice(key,'stock'),rh=parts.anchors&&parts.anchors.rHand,stockOff=railOffset(key,'stock');
  if(rh&&['stock_ctr','stock_sopmod','stock_prs'].includes(stock)){
   const sz=rh.pos.z+0.18+stockOff,sy=rh.pos.y+0.03;box(gl,0.04,0.035,0.14,0,sy,sz);
   box(stock==='stock_prs'?gm:gl,stock==='stock_sopmod'?0.09:0.062,stock==='stock_prs'?0.09:0.068,0.035,0,sy-0.018,sz+0.078);
   if(stock==='stock_prs')box(gm,0.04,0.016,0.052,0,sy+0.035,sz+0.025);
  }
 };
 const slots=['optic','muzzle','mag','stock','grip','gear','light'];
 let selectedSlot='optic',scene3d=null,camera3d=null,gpu=null,gunGroup=null,dirty=true,dragOrbit=null;
 const sceneInit=()=>{if(scene3d)return;scene3d=new THREE.Scene();scene3d.background=new THREE.Color(0x101820);scene3d.add(new THREE.HemisphereLight(0xdde8f3,0x39434a,1.65));const keyLight=new THREE.DirectionalLight(0xffe2b4,2);keyLight.position.set(2,4,3);scene3d.add(keyLight);const fill=new THREE.DirectionalLight(0x84b5d1,1.2);fill.position.set(-3,1,-2);scene3d.add(fill);const floor=new THREE.Mesh(new THREE.CircleGeometry(1.3,48),new THREE.MeshStandardMaterial({color:0x1b252b,metalness:0.55,roughness:0.42}));floor.rotation.x=-Math.PI/2;floor.position.y=-0.28;scene3d.add(floor);camera3d=new THREE.PerspectiveCamera(32,1,0.01,50);camera3d.position.set(1.6,0.9,2.2);camera3d.lookAt(0,0,0);};
 function releaseModel(){if(!gunGroup)return;scene3d.remove(gunGroup);gunGroup.traverse(o=>{if(o.geometry)o.geometry.dispose();if(o.material&&!Object.values(vmMats).includes(o.material)){if(Array.isArray(o.material))o.material.forEach(m=>m.dispose());else o.material.dispose();}});gunGroup=null;}
 function rebuildModel(){if(!scene3d||!WORKBENCH_KEY)return;releaseModel();const parts=buildGunModel(WORKBENCH_KEY);gunGroup=parts.gun;const bounds=new THREE.Box3().setFromObject(gunGroup),size=bounds.getSize(new THREE.Vector3()),center=bounds.getCenter(new THREE.Vector3());gunGroup.position.sub(center);gunGroup.rotation.y=-0.24;scene3d.add(gunGroup);const span=Math.max(size.x,size.y,size.z,0.6);camera3d.position.set(span*1.25,span*0.72,span*1.55);camera3d.lookAt(0,0,0);dirty=true;}
 function render(){const mount=document.getElementById('gsViewport');if(!mount)return;sceneInit();if(!gpu){try{gpu=new THREE.WebGLRenderer({antialias:true,alpha:false});gpu.setPixelRatio(Math.min(devicePixelRatio||1,1.5));gpu.outputColorSpace=THREE.SRGBColorSpace;}catch(e){mount.textContent='当前设备无法创建 3D 预览；配件列表仍可正常使用。';return;}}if(gpu.domElement.parentNode!==mount)mount.appendChild(gpu.domElement);const w=Math.max(1,mount.clientWidth),h=Math.max(1,mount.clientHeight);if(gpu.domElement.width!==Math.round(w*gpu.getPixelRatio())||gpu.domElement.height!==Math.round(h*gpu.getPixelRatio())){gpu.setSize(w,h,false);camera3d.aspect=w/h;camera3d.updateProjectionMatrix();dirty=true;}if(dirty){gpu.render(scene3d,camera3d);dirty=false;}}
 function itemName(id){return ALL_MODS[id]&&ALL_MODS[id].name||id;}
 function describeSlot(slot){const mid=getModChoice(WORKBENCH_KEY,slot);return itemName(mid);}
 function compatible(slot,mid){if(slot==='optic'&&WPN_DEFS[WORKBENCH_KEY]&&WPN_DEFS[WORKBENCH_KEY].scoped)return false;if(slot==='optic'&&getModChoice(WORKBENCH_KEY,'gear')==='gear_nvg'&&OPTIC_BLOCKED.includes(mid))return false;if(slot==='gear'&&mid==='gear_nvg'&&(!ownedNvgList||ownedNvgList().length===0))return false;if(slot==='optic'&&mid==='optic_nvg'&&getModChoice(WORKBENCH_KEY,'gear')!=='gear_nvg')return false;return true;}
 function renderOptions(){const host=document.getElementById('gsOptions');if(!host)return;const list=getModSlots(WORKBENCH_KEY)[selectedSlot]||[];host.innerHTML=list.map(id=>{const mod=ALL_MODS[id],on=id===getModChoice(WORKBENCH_KEY,selectedSlot),ok=compatible(selectedSlot,id),price=mod.cost?' · ¥'+formatMoney(mod.cost):'';return `<button type="button" class="gsOption${on?' active':''}" data-gs-option="${id}" ${ok?'':'disabled'}><span class="gsOptionIcon">${mod.icon||'◇'}</span><span><strong>${mod.name}</strong><small>${mod.desc||''}${price}</small></span><i>${on?'已安装':'安装'}</i></button>`;}).join('');host.querySelectorAll('[data-gs-option]').forEach(b=>b.addEventListener('click',()=>{if(!compatible(selectedSlot,b.dataset.gsOption))return;chargeModChoice(WORKBENCH_KEY,selectedSlot,b.dataset.gsOption);}));}
 function selectSlot(slot){selectedSlot=slot;document.querySelectorAll('[data-gs-slot]').forEach(b=>b.classList.toggle('selected',b.dataset.gsSlot===slot));renderOptions();}
 function renderWorkbenchRows(){const weapons=ownedWeaponList();if(!weapons.length)return '<div class="arEmpty">仓库中没有武器。先在商店购买。</div>';const cur=WORKBENCH_KEY&&ownedCount(WORKBENCH_KEY)>0?WORKBENCH_KEY:(META.loadout.primary&&ownedCount(META.loadout.primary)?META.loadout.primary:weapons[0]);WORKBENCH_KEY=cur;const slots=Object.keys(getModSlots(cur)).filter(s=>getModSlots(cur)[s]&&getModSlots(cur)[s].length);return `<section id="gsWorkbench"><header class="gsHeader"><div><small>WEAPON CONFIGURATION</small><h3>3D 改装工作台</h3></div><label>当前武器<select id="wbWeapon"></select></label><div class="gsWeaponStats">${itemName(cur)}<small>¥${formatMoney(modTotalCost(cur))} · ${modDisplayName(cur)}</small></div></header><div class="gsLayout"><aside class="gsSlots">${slots.map(s=>`<button type="button" class="gsSlot${s===selectedSlot?' selected':''}" data-gs-slot="${s}"><span>${MOD_SLOT_NAMES[s]}</span><strong>${describeSlot(s)}</strong></button>`).join('')}</aside><div class="gsCenter"><div class="gsStage"><div id="gsViewport"></div><div class="gsHudTag top">ARMORY / LIVE PREVIEW</div><div class="gsHudTag bottom">拖动旋转 · 滚轮缩放</div><button class="gsFloatSlot optic" data-gs-slot="optic">瞄具<small>${describeSlot('optic')}</small></button><button class="gsFloatSlot stock" data-gs-slot="stock">枪托<small>${describeSlot('stock')}</small></button><button class="gsFloatSlot light" data-gs-slot="light">灯/激光<small>${describeSlot('light')}</small></button><div class="gsRail rail-top" data-gs-rail="optic"><span>TOP RAIL · 瞄具</span></div><div class="gsRail rail-front" data-gs-rail="light"><span>FORE RAIL · 指示器 / 灯</span></div><div class="gsRail rail-stock" data-gs-rail="stock"><span>STOCK INTERFACE · 枪托</span></div></div><div class="gsRailsHelp">将右侧配件拖到对应导轨或枪托接口，可调整安装位置。点击左侧槽位浏览全部兼容型号。</div></div><aside class="gsOptionsPane"><header><small>SELECTED SLOT</small><strong>${MOD_SLOT_NAMES[selectedSlot]}</strong></header><div id="gsOptions"></div><p class="gsDragHint">可拖动的型号也能直接安装到预览导轨。</p></aside></div></section>`;}
 function bindWorkbench(){const select=document.getElementById('wbWeapon');for(const key of ownedWeaponList()){const option=document.createElement('option');option.value=key;option.textContent=itemName(key);option.selected=key===WORKBENCH_KEY;select.appendChild(option);}select.addEventListener('change',()=>{WORKBENCH_KEY=select.value;renderArmory('workbench');});document.querySelectorAll('[data-gs-slot]').forEach(button=>button.addEventListener('click',()=>selectSlot(button.dataset.gsSlot)));renderOptions();sceneInit();rebuildModel();render();const canvas=gpu.domElement;canvas.addEventListener('pointerdown',e=>{dragOrbit={x:e.clientX,y:e.clientY,rot:gunGroup.rotation.y};canvas.setPointerCapture(e.pointerId);});canvas.addEventListener('pointermove',e=>{if(!dragOrbit||!gunGroup)return;gunGroup.rotation.y=dragOrbit.rot+(e.clientX-dragOrbit.x)*0.009;gunGroup.rotation.x=clamp((e.clientY-dragOrbit.y)*0.003,-0.55,0.45);dirty=true;render();});canvas.addEventListener('pointerup',()=>dragOrbit=null);canvas.addEventListener('pointercancel',()=>dragOrbit=null);canvas.addEventListener('wheel',e=>{e.preventDefault();camera3d.position.multiplyScalar(e.deltaY>0?1.08:0.92);dirty=true;render();},{passive:false});document.querySelectorAll('[data-gs-rail]').forEach(rail=>{rail.addEventListener('dragover',e=>{e.preventDefault();rail.classList.add('drop-ready');});rail.addEventListener('dragleave',()=>rail.classList.remove('drop-ready'));rail.addEventListener('drop',e=>{e.preventDefault();rail.classList.remove('drop-ready');let data;try{data=JSON.parse(e.dataTransfer.getData('application/x-gunsmith'));}catch(err){return;}if(data.slot!==rail.dataset.gsRail||!compatible(data.slot,data.id))return;const rect=rail.getBoundingClientRect(),pos=clamp((e.clientX-rect.left)/rect.width,0.08,0.92);if(!PLAYER_MODS[WORKBENCH_KEY])PLAYER_MODS[WORKBENCH_KEY]={};if(!PLAYER_MODS[WORKBENCH_KEY].rail)PLAYER_MODS[WORKBENCH_KEY].rail={};PLAYER_MODS[WORKBENCH_KEY].rail[data.slot]=pos;const priorRail=PLAYER_MODS[WORKBENCH_KEY].rail[data.slot];savePlayerMods();if(data.id!==getModChoice(WORKBENCH_KEY,data.slot)){if(!chargeModChoice(WORKBENCH_KEY,data.slot,data.id)){PLAYER_MODS[WORKBENCH_KEY].rail[data.slot]=priorRail;savePlayerMods();return;}}else{rebuildModel();render();}});});document.querySelectorAll('[data-gs-option]').forEach(button=>{button.draggable=true;button.addEventListener('dragstart',e=>{e.dataTransfer.setData('application/x-gunsmith',JSON.stringify({slot:selectedSlot,id:button.dataset.gsOption}));e.dataTransfer.effectAllowed='copy';});});}
 window.renderWorkbenchRows=renderWorkbenchRows;
 window.bindWorkbench=bindWorkbench;
 function update(){if(document.getElementById('gsViewport')&&dirty)render();}
 function renderArmoryHook(){if(ARMORY_TAB==='workbench')renderArmory('workbench');}
 return {update,renderArmoryHook};
})();
