'use strict';
document.addEventListener('visibilitychange',()=>{
  lastT=performance.now();
  fpsAcc=0; fpsN=0;
});
function loop(){
requestAnimationFrame(loop);
if(document.hidden) return;
const now=performance.now();
const elapsed=Math.max(0,(now-lastT)/1000);
const dt=Math.min(elapsed,0.05);
lastT=now;
nowT=now/1000;
fpsAcc+=elapsed; fpsN++;
if(fpsAcc>=0.5){ fpsShow=Math.round(fpsN/fpsAcc); fpsAcc=0; fpsN=0; setHudText(el('fps'),fpsShow+' FPS'); }
// 过场动画: 播放期间冻结游戏世界, 直接渲染过场镜头
if(CUT.active){
sun.shadow.autoUpdate=true;
updateCutscene(dt);
if(cutPlaying()){
if(SKY&&CUT.kind!=='boat') SKY.position.copy(camera.position);
renderer.clear();
if(CUT.kind==='boat') renderer.render(CUT.scene,CUT.cam);
else renderer.render(scene,camera);
return;
}
}
gunEvents=gunEvents.filter(e=>nowT-e.t<0.6);
NAV.budget=2;
updateNavDirty(dt);
updateWires(dt);
updateRisers(dt);
if(TOUCHUI&&window.updateTouchVis) updateTouchVis();
if(mortarMarker.visible&&!(player.alive&&player.onMortar)) mortarMarker.visible=false;
updatePlayer(dt);
updatePlayerBody(dt);
if(typeof updateTarkov==='function') updateTarkov(dt);
if(typeof TACTICAL!=='undefined') TACTICAL.update(dt);
updateCamera(dt);
if(typeof NVG!=='undefined') NVG.update(dt);
updateSunShadow();
// 天空盒跟随相机, 避免远处被远裁剪面切黑
if(SKY) SKY.position.copy(camera.position);
// 小队标记浮动 + 攻击目标追踪
if(SQUAD.marker&&SQUAD.marker.visible){
if(SQUAD.mode==='attack'&&SQUAD.target){
if(SQUAD.target.alive){
SQUAD.pos.copy(SQUAD.target.pos);
} else {
// 目标阵亡: 清除集火指令, 转为跟随
SQUAD.mode='follow'; SQUAD.target=null;
SQUAD.marker.visible=false;
if(typeof squadWake==='function') squadWake();
}
}
SQUAD.marker.position.set(SQUAD.pos.x,heightAt(SQUAD.pos.x,SQUAD.pos.z)+2.1+Math.sin(nowT*2.4)*0.18,SQUAD.pos.z);
}
updateWeather(dt);
updateSmokes(dt);
for(const s of soldiers){
// AI LOD: 远处降低更新频率(隔帧), 但把跳过的时间累积补回, 保证移动速度不变
s.tickAcc+=dt;
s.tickSkip--;
if(!s.alive||s.onVehicle||s.tickSkip<=0){
const useDt=Math.min(s.tickAcc,0.15);
s.update(useDt);
s.tickAcc=0;
const d2p=s.pos.distanceTo(camera.position);
s.tickSkip=d2p>110?3:d2p>60?2:1;
}
}
updateMedCrates(dt);
updateBloodDecals(dt);
separateSoldiers();
// 树倒动画
for(let i=fTrees.length-1;i>=0;i--){
const ft=fTrees[i];
ft.tilt+=dt*2.6;
if(ft.tilt>=1.45){
ft.tilt=1.45;
for(const m2 of ft.meshes) world.remove(m2);
fTrees.splice(i,1);
continue;
}
const angle=ft.tilt, ax=ft.fallX*angle, az=ft.fallZ*angle;
for(const m2 of ft.meshes){
const dx=m2.position.x-ft.x;
const dz=m2.position.z-ft.z;
const dy=m2.position.y-ft.gy;
const c2=Math.cos(angle), s2=Math.sin(angle);
m2.position.x=ft.x+dx*(c2+ax*ax*(1-c2))+dz*ax*az*(1-c2);
m2.position.z=ft.z+dz*(c2+az*az*(1-c2))+dx*ax*az*(1-c2);
m2.position.y=ft.gy+dy*c2;
m2.rotation.set(0,0,Math.atan2(ft.fallX,ft.fallZ?1:0));
}
}
updateRagdolls(dt);
updateNades(dt);
updateParticles(dt);
updateTracers(dt);
updateCasings(dt);
updateFlags(dt,elapsed);
if(typeof updateExtraction==='function') updateExtraction(elapsed);
// 联机: 广播自身状态 / 房主广播 NPC 快照 (见 55_net.js)
if(typeof netTick==='function') netTick(dt);
if(flashTimer>0){ flashTimer-=dt; if(flashTimer<=0) flashLight.intensity=0; }
if(player.alive&&player.curW&&!player.onMG&&!player.onVehicle&&!player.onAT&&!player.onAA&&!player.onMortar){
updateViewModel(dt,player);
} else if(player.alive&&(player.onMG||player.onAT||player.onAA)){
camera.fov=dampF(camera.fov,(SETTINGS.fov||74),10,dt);
camera.updateProjectionMatrix();
}
if(typeof updateFlashlight==='function') updateFlashlight(dt);
if(typeof updateStrobe==='function') updateStrobe(dt);   // 爆闪手电 (见 15c_flashlight)
player.mouseDX*=Math.pow(0.0001,dt*3);
player.mouseDY*=Math.pow(0.0001,dt*3);
updateHUD(dt);
if(typeof GUNSMITH!=='undefined') GUNSMITH.update();
NVG.render(()=>{
renderer.clear();
// 双摄像机: 先把镜内 RT 渲好, 枪模上的目镜 quad 才能采样到当帧画面
if(typeof SCOPE!=='undefined'&&SCOPE.preRender) SCOPE.preRender();
renderer.render(scene,camera);
if(player.alive&&!player.onMG&&VM.root.visible){
renderer.clearDepth();
renderer.render(vmScene,vmCamera);
}
});
if(!player.alive&&player.deployed&&!matchOver){
respawnCd=Math.max(0,respawnCd-dt);
setHudText(el('respawnTxt'),respawnCd>0?`(${Math.ceil(respawnCd)})`:'');
const btn=el('deployBtn');
btn.disabled=respawnCd>0;
if(nowT%0.5<0.1) drawDeployMap();
}
}
