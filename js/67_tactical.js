'use strict';
const TACTICAL_SPECS=[
 {id:'assault',name:'突击手',desc:'战术技能：爆发机动，滑铲距离更远。',cooldown:0},
 {id:'fpv',name:'FPV 飞手',desc:'按兵种技能键放出并操控 FPV 无人机；无人机视角带广角鱼眼效果，再按技能键返航。',cooldown:35},
 {id:'recon',name:'侦查兵',desc:'按兵种技能键短暂标记可见敌人，冷却 35 秒。',cooldown:35}
];
const TACTICAL=(()=>{
 const state={spec:'assault',cooldownUntil:0,revealUntil:0,drone:null,droneYaw:0,dronePitch:0,dronePlayerYaw:0,dronePlayerPitch:0,slideT:0,slideDir:new THREE.Vector3(),slideSpeed:0};
 const grid=document.getElementById('specGrid'), desc=document.getElementById('specDesc');
 try{const saved=localStorage.getItem('sf_tactical_spec');if(TACTICAL_SPECS.some(s=>s.id===saved))state.spec=saved;}catch(e){}
 function renderSelection(){
  if(!grid)return;
  grid.replaceChildren();
  for(const spec of TACTICAL_SPECS){
   const button=document.createElement('button');button.type='button';button.className='specCard optBtn'+(state.spec===spec.id?' sel':'');button.setAttribute('aria-pressed',String(state.spec===spec.id));
   const title=document.createElement('strong');title.textContent=spec.name;const detail=document.createElement('span');detail.textContent=spec.desc;button.append(title,detail);
   button.addEventListener('click',()=>{if(player.alive&&player.deployed)return;state.spec=spec.id;try{localStorage.setItem('sf_tactical_spec',state.spec);}catch(e){}renderSelection();});grid.appendChild(button);
  }
  if(desc){const active=TACTICAL_SPECS.find(s=>s.id===state.spec)||TACTICAL_SPECS[0];desc.textContent=active.desc+(active.cooldown?' 技能键：'+keyLabelOf('skill')+'。':'');}
 }
 renderSelection();
 const rt=new THREE.WebGLRenderTarget(Math.max(2,innerWidth),Math.max(2,innerHeight),{minFilter:THREE.LinearFilter,magFilter:THREE.LinearFilter});
 const fisheyeMat=new THREE.ShaderMaterial({uniforms:{tDiffuse:{value:rt.texture},uStrength:{value:0.18}},vertexShader:'varying vec2 vUv;void main(){vUv=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0);}',fragmentShader:'uniform sampler2D tDiffuse;uniform float uStrength;varying vec2 vUv;void main(){vec2 p=vUv*2.0-1.0;float r2=dot(p,p);vec2 uv=0.5+0.5*p*(1.0+uStrength*r2);float edge=1.0-smoothstep(0.94,1.02,max(abs(p.x),abs(p.y)));vec3 c=texture2D(tDiffuse,uv).rgb;c*=1.0-0.18*r2;gl_FragColor=vec4(mix(vec3(0.008,0.012,0.014),c,edge),1.0);}'});
 const fsScene=new THREE.Scene(),fsCam=new THREE.OrthographicCamera(-1,1,1,-1,0,1),fsQuad=new THREE.Mesh(new THREE.PlaneGeometry(2,2),fisheyeMat);fsQuad.frustumCulled=false;fsScene.add(fsQuad);
 const droneCam=new THREE.PerspectiveCamera(118,innerWidth/innerHeight,0.08,1200);let droneMesh=null;
 const marker=document.createElement('canvas');marker.id='reconOverlay';marker.style.cssText='position:fixed;inset:0;width:100%;height:100%;pointer-events:none;z-index:18;display:none';document.body.appendChild(marker);const ctx=marker.getContext('2d');
 addEventListener('resize',()=>{rt.setSize(Math.max(2,innerWidth),Math.max(2,innerHeight));droneCam.aspect=innerWidth/innerHeight;droneCam.updateProjectionMatrix();});
 function addDrone(){if(droneMesh)return;const body=new THREE.Mesh(new THREE.SphereGeometry(0.16,8,6),new THREE.MeshBasicMaterial({color:0x111820}));const light=new THREE.PointLight(0x55eaff,0.7,2);body.add(light);scene.add(body);droneMesh=body;}
 function removeDrone(){if(droneMesh){scene.remove(droneMesh);droneMesh.geometry.dispose();droneMesh.material.dispose();droneMesh=null;}state.drone=null;player.ads=false;VM.adsBlend=0;}
 function activateDrone(){
  if(state.drone){removeDrone();showScorePop('FPV 无人机返航');return true;}
  if(nowT<state.cooldownUntil){showScorePop('FPV 冷却中 '+Math.ceil(state.cooldownUntil-nowT)+' 秒');return true;}
  state.drone={pos:player.pos.clone().add(new THREE.Vector3(0,2,0)),vel:new THREE.Vector3()};state.droneYaw=player.yaw;state.dronePitch=player.pitch;state.dronePlayerYaw=player.yaw;state.dronePlayerPitch=player.pitch;addDrone();state.cooldownUntil=nowT+TACTICAL_SPECS.find(s=>s.id==='fpv').cooldown;showScorePop('FPV 已起飞 · WASD 飞行 · 空格上升 · C 下降 · O 返航');return true;
 }
 function activateRecon(){
  if(nowT<state.cooldownUntil){showScorePop('侦查技能冷却中 '+Math.ceil(state.cooldownUntil-nowT)+' 秒');return true;}
  state.revealUntil=nowT+5;state.cooldownUntil=nowT+35;showScorePop('侦查脉冲已启动 · 敌人位置标记 5 秒');return true;
 }
 function useSkill(){if(!player.alive||!player.deployed)return false;if(state.spec==='fpv')return activateDrone();if(state.spec==='recon')return activateRecon();return false;}
 function startSlide(){
  const speed=Math.hypot(player.vel.x,player.vel.z);if(!player.alive||!player.onGround||!player.sprinting||!keys.KeyW||speed<3.2||player.ads||player.onVehicle||player.onMG||player.onAT||player.onAA||player.onMortar)return false;
  state.slideT=state.spec==='assault'?1.05:0.78;state.slideSpeed=Math.max(speed,6.1)*(state.spec==='assault'?1.16:1);state.slideDir.set(player.vel.x,0,player.vel.z).normalize();player.crouch=true;player.prone=false;player.braced=false;return true;
 }
 function update(dt){
  if(state.drone&&!player.alive)removeDrone();
  if(state.drone){
   const d=state.drone;state.droneYaw-=player.mouseDX*0.0022*SETTINGS.sens;state.dronePitch=clamp(state.dronePitch-player.mouseDY*0.0022*SETTINGS.sens,-1.25,1.25);player.mouseDX=0;player.mouseDY=0;
   const f=(keys.KeyW?1:0)-(keys.KeyS?1:0),s=(keys.KeyD?1:0)-(keys.KeyA?1:0),up=(keys.Space?1:0)-(keys.KeyC?1:0);const sy=Math.sin(state.droneYaw),cy=Math.cos(state.droneYaw);const wish=new THREE.Vector3(-sy*f+cy*s,up,-cy*f-sy*s);if(wish.lengthSq()>0)wish.normalize();d.vel.lerp(wish.multiplyScalar(10),Math.min(1,dt*2.4));d.pos.addScaledVector(d.vel,dt);d.pos.y=Math.max(heightAt(d.pos.x,d.pos.z)+1,d.pos.y);droneCam.position.copy(d.pos);droneCam.rotation.order='YXZ';droneCam.rotation.set(state.dronePitch,state.droneYaw,0);droneMesh.position.copy(d.pos);
  }
  if(state.revealUntil>nowT)drawRecon();else if(marker.style.display!=='none'){ctx.clearRect(0,0,marker.width,marker.height);marker.style.display='none';}
  if(state.slideT>0){state.slideT=Math.max(0,state.slideT-dt);state.slideSpeed=Math.max(0,state.slideSpeed-dt*3.2);if(!state.slideT||state.slideSpeed<1){state.slideT=0;player.crouch=false;} }
 }
 function drawRecon(){
  const w=Math.max(1,innerWidth),h=Math.max(1,innerHeight),dpr=Math.min(devicePixelRatio||1,2);if(marker.width!==Math.round(w*dpr)||marker.height!==Math.round(h*dpr)){marker.width=Math.round(w*dpr);marker.height=Math.round(h*dpr);}ctx.setTransform(dpr,0,0,dpr,0,0);ctx.clearRect(0,0,w,h);marker.style.display='block';ctx.lineWidth=2;ctx.font='bold 13px sans-serif';
  for(const enemy of soldiers){if(!enemy.alive||!isHostileUnit(player,enemy))continue;const point=new THREE.Vector3(enemy.pos.x,enemy.pos.y+1.2,enemy.pos.z).project(camera);if(point.z< -1||point.z>1||Math.abs(point.x)>1.1||Math.abs(point.y)>1.1)continue;const x=(point.x+1)*w/2,y=(1-point.y)*h/2;ctx.strokeStyle='rgba(255,76,55,.9)';ctx.fillStyle='rgba(255,82,60,.95)';ctx.strokeRect(x-12,y-16,24,32);ctx.fillText(Math.round(camera.position.distanceTo(enemy.pos))+'m',x+15,y+4);}
 }
 const oldRender=NVG.render;NVG.render=function(fn){if(!state.drone){oldRender(fn);return;}renderer.setRenderTarget(rt);renderer.clear(true,true,true);renderer.render(scene,droneCam);renderer.setRenderTarget(null);renderer.clear();renderer.render(fsScene,fsCam);};
 const oldUpdateCamera=updateCamera;updateCamera=function(dt){oldUpdateCamera(dt);if(state.drone){camera.position.copy(droneCam.position);camera.quaternion.copy(droneCam.quaternion);camera.fov=droneCam.fov;camera.updateProjectionMatrix();}};
 const oldUpdatePlayer=updatePlayer;updatePlayer=function(dt){if(state.drone){const pos=player.pos.clone(),vel=player.vel.clone(),fired=mouseDown;player.yaw=state.dronePlayerYaw;player.pitch=state.dronePlayerPitch;mouseDown=false;oldUpdatePlayer(dt);mouseDown=fired;player.pos.copy(pos);player.vel.copy(vel);player.yaw=state.dronePlayerYaw;player.pitch=state.dronePlayerPitch;player.sprinting=false;return;}if(state.slideT>0){player.crouch=false;oldUpdatePlayer(dt);player.crouch=true;player.prone=false;player.sprinting=false;player.vel.x=state.slideDir.x*state.slideSpeed;player.vel.z=state.slideDir.z*state.slideSpeed;return;}oldUpdatePlayer(dt);};
 addEventListener('keydown',e=>{if(state.drone){if(isKey(e,'skill')||e.code==='Escape'){e.preventDefault();e.stopImmediatePropagation();if(!e.repeat)activateDrone();return;}if(!['KeyW','KeyA','KeyS','KeyD','Space','KeyC'].includes(e.code)){e.preventDefault();e.stopImmediatePropagation();}}},true);
 addEventListener('keydown',e=>{if(e.repeat||!player.alive||!player.deployed)return;if(isKey(e,'skill')&&useSkill()){e.preventDefault();e.stopImmediatePropagation();}},true);
 const oldToggleCrouch=InputActions.toggleCrouch;InputActions.toggleCrouch=function(){if(state.drone)return;if(startSlide())return;oldToggleCrouch.apply(this,arguments);};
 return {update,useSkill,spec:()=>state.spec,active:()=>!!state.drone};
})();
