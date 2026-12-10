'use strict';
/* ===== 69_mags.js — 实体弹匣 (S)!机制 (2026-12-08) =====
   需求:
     ① 入局必须带弹匣才能装弹: 弹匣是独立实例 (口径/容量/余弹/弹种), 部署时从仓库带
     ② 装弹装的是弹匣: 换弹 = 抽出旧匣 + 插入备用匣; 备匣没子弹 → 换上去照样没子弹
     ③ 单击 R = 普通换弹 (旧匣收回背包); 双击 R = 快速换弹 (旧匣掉在地上)
     ④ 地上的弹匣有实体模型, 必须瞄准它按 F 拾回 (带余弹)
     ⑤ 空匣必须在背包 GUI 里用弹药盒 (散装子弹) 装填
   设计:
     · META.mags = {rifle:N, pistol:N}  仓库里的弹匣数量 (不占仓库网格, 不进 RUN.loot)
     · META.loadout.mags = {rifle:N, pistol:N}  本局携带数量 (部署页可选)
     · RUN.mags = [{id,cal,cap,rounds,ammo}]  局内弹匣实例 (含枪里那一个之外的备用匣)
     · RUN.loose = {ammoKey:rounds}  拆盒得到的散装子弹, 装填弹匣时按弹种消耗
     · 枪里的弹匣不建实例: w.mag 就是余弹, w.magLoaded 表示"枪里确实插着弹匣"
     · 只读/派生 RUN, 不改存档以外的系统; 单机本地权威 (与现有弹药/拾取一致)
   兼容:
     · 迫击炮等单发武器 (def.mag<=1 / mortar) 继续走旧的"拆盒→备弹"链路
     · 靶场无限弹匣; 剧情借用配装自动配满弹匣; 控制台 ammo 也会补匣
*/

const MAGS=(()=>{
  // ---------------- 口径 / 价格 ----------------
  const CAL={
    rifle:{ key:'mag_rifle', label:'步枪弹匣', short:'步枪', price:260 },
    pistol:{ key:'mag_pistol', label:'手枪弹匣', short:'手枪', price:150 },
  };
  // 2026-12-09 弹匣也跟着弹药口径细分: 每种口径独立库存/携带数
  const CAL_LIST=Object.keys(AMMO_CAL_META);
  const GROUND_MAX=24;      // 场上最多同时存在的掉落弹匣 (超出淘汰最旧的)
  const PICK_DIST=3.2;      // 拾取距离
  const PICK_DOT=0.94;      // 瞄准锥 (~20°)
  let seq=0;

  // ---------------- 基础 ----------------
  function ensureRun(){
    if(!Array.isArray(RUN.mags)) RUN.mags=[];
    if(!RUN.loose||typeof RUN.loose!=='object') RUN.loose={};
  }
  function newId(){ return 'm'+(++seq); }
  function clamp(n,a,b){ n=Number(n)||0; return n<a?a:(n>b?b:n); }
  function calOf(w){ return (w&&w.key)?ammoCaliberOf(w.key):'rifle'; }
  function capOf(w){ return Math.max(1,Math.round((w&&w.def&&w.def.mag)||1)); }
  // 单发/曲射武器不参与弹匣系统 (迫击炮: mag 1)
  function usesMag(w){ return !!(w&&w.def&&!w.def.mortar&&!w.def.rocket&&(w.def.mag||0)>1); }
  function calDef(cal){
    const m=(typeof AMMO_CAL_META!=='undefined')?AMMO_CAL_META[cal]:null;
    if(m){
      const base=m.family==='pistol'?150:(m.family==='heavy'?320:260);
      return {key:'mag_'+cal,label:m.name+' 弹匣',short:m.name.split(' ')[0],price:Math.round(base*(m.priceMul||1))};
    }
    return CAL[cal]||CAL.rifle;
  }
  function isRangeMode(){
    return !!(typeof CAMPAIGN!=='undefined'&&CAMPAIGN&&CAMPAIGN.rangeOnly);
  }
  function ensureRunMags(){ ensureRun(); }

  function newMag(cal,cap,rounds,ammo,spring){
    return {id:newId(),cal:cal,cap:Math.max(1,Math.round(cap||1)),rounds:clamp(Math.round(rounds||0),0,Math.max(1,Math.round(cap||1))),ammo:ammo||'',spring:clamp(Number(spring)||0,0,1)};
  }
  function compatible(m,w){ return !!(m&&w&&usesMag(w)&&m.cal===calOf(w)&&m.cap===capOf(w)); }
  // 备用弹匣: 优先有子弹的、子弹最多的; 都空就取第一个 (换上空匣 = 打得出来才有鬼)
  function sparesFor(w){
    ensureRun();
    if(!usesMag(w)) return [];
    return RUN.mags.filter(m=>compatible(m,w));
  }
  function spareFor(w){
    const list=sparesFor(w);
    if(!list.length) return null;
    let best=null;
    for(const m of list) if(!best||m.rounds>best.rounds) best=m;
    return best;
  }
  function spareCount(w){
    const list=sparesFor(w);
    let n=0; for(const m of list) if(m.rounds>0) n++;
    return n;
  }
  function ammoNameOf(key){ return (typeof AMMO_DEFS!=='undefined'&&AMMO_DEFS[key])?AMMO_DEFS[key].name:(key||'弹药'); }
  function ammoShortOf(key){ return (typeof AMMO_DEFS!=='undefined'&&AMMO_DEFS[key])?AMMO_DEFS[key].short:''; }
  function looseRoundsOf(cal){
    ensureRun();
    let n=0;
    for(const k in RUN.loose){
      if(k==='__total') continue;
      if(AMMO_DEFS[k]&&AMMO_DEFS[k].cal===cal) n+=RUN.loose[k]||0;
    }
    return n;
  }
  function looseTypesOf(cal){
    ensureRun();
    const out=[];
    for(const k in RUN.loose){
      if(!(RUN.loose[k]>0)) continue;
      if(AMMO_DEFS[k]&&AMMO_DEFS[k].cal===cal) out.push(k);
    }
    out.sort((a,b)=>(AMMO_DEFS[b].tier||0)-(AMMO_DEFS[a].tier||0));
    return out;
  }
  // 这个口径还有多少发可用 (散装 + 弹匣里的)
  function roundsOnHand(cal){
    ensureRun();
    let n=looseRoundsOf(cal);
    for(const m of RUN.mags) if(m.cal===cal) n+=m.rounds;
    return n;
  }

  // ---------------- 部署: 携带弹匣 ----------------
  function magPrice(cal){ return calDef(cal).price||200; }
  function plannedMags(cal){
    const L=(typeof META!=='undefined'&&META.loadout)||{};
    const want=(L.mags&&L.mags[cal])||0;
    const stock=(META.mags&&META.mags[cal])||0;
    return Math.max(0,Math.min(stock,Math.round(want)));
  }
  function setPlannedMags(cal,n){
    if(!META.loadout.mags) META.loadout.mags={rifle:0,pistol:0};
    META.loadout.mags[cal]=Math.max(0,Math.min((META.mags[cal]||0),Math.round(n)||0));
    if(typeof saveMeta==='function') saveMeta();
  }
  function buyMag(cal){
    const price=magPrice(cal);
    if(!META||(META.wallet||0)<price){ if(typeof showScorePop==='function') showScorePop('货币不足 · 需要 ¥'+price); return false; }
    META.wallet-=price;
    META.mags[cal]=(META.mags[cal]||0)+1;
    if(META.loadout.mags){ META.loadout.mags[cal]=(META.loadout.mags[cal]||0)+1; }
    if(typeof saveMeta==='function') saveMeta();
    if(typeof showScorePop==='function') showScorePop('买入 '+calDef(cal).label+' · 余额 ¥'+META.wallet);
    if(typeof renderDeployMags==='function') renderDeployMags();
    return true;
  }
  // 部署页可带弹匣的口径列表 (按当前主/副武器)
  function deployCals(){
    let ws=[];
    try{ ws=(typeof deployAmmoWeapons==='function')?deployAmmoWeapons():[]; }catch(e){}
    const cals=[];
    for(const k of ws){
      const d=WPN_DEFS[k]; if(!d||d.mortar||d.rocket||(d.mag||0)<=1) continue;
      const cal=ammoCaliberOf(k);
      if((typeof AMMO_CAL_META!=='undefined'?AMMO_CAL_META[cal]:CAL[cal])&&cals.indexOf(cal)<0) cals.push(cal);
    }
    return cals;
  }
  function renderDeployMags(){
    const list=el('deployMagList'), count=el('deployMagCount'), help=el('deployMagHelp');
    if(!list) return;
    const cals=deployCals();
    if(!cals.length){ count.textContent=''; help.textContent='当前配装不需要弹匣（单发武器）。'; list.innerHTML=''; return; }
    let total=0;
    for(const cal of cals) total+=plannedMags(cal);
    count.textContent=total+' 个';
    help.innerHTML='弹匣随武器带入时是<b>空匣</b>。入局后按 '+keyLabelOf('bag')+' 打开背包：先用弹药盒拆出散装子弹，再在「弹匣」里装填。'
      +' 单击 '+keyLabelOf('reload')+' 换弹（旧匣收回），双击 '+keyLabelOf('reload')+' 快换（旧匣掉地上，按 '+keyLabelOf('interact')+' 拾取）。';
    list.innerHTML=cals.map(cal=>{
      const d=calDef(cal), stock=(META.mags&&META.mags[cal])||0, n=plannedMags(cal);
      return `<div class="deployAmmoLine" data-mag-cal="${cal}"><div><b>${d.label}</b>`
        +`<small>库存 ${stock} 个 · 本局携带 ${n} 个（空匣）</small></div>`
        +`<div class="deployAmmoQty"><button type="button" aria-label="少带一个${d.label}" data-mag-step="-1" ${n?'':'disabled'}>−</button>`
        +`<output aria-label="携带弹匣数">${n}</output>`
        +`<button type="button" aria-label="多带一个${d.label}" data-mag-step="1" ${stock&&n<stock?'':'disabled'}>＋</button></div>`
        +`<button type="button" class="deployAmmoBuy" data-mag-buy ${META.wallet>=magPrice(cal)?'':'disabled'}>¥${magPrice(cal)} 买入</button></div>`;
    }).join('');
    list.onclick=function(ev){
      const b=ev.target.closest('button'); if(!b||b.disabled) return;
      const row=b.closest('[data-mag-cal]'); if(!row) return;
      const cal=row.dataset.magCal;
      if(b.hasAttribute('data-mag-buy')){ buyMag(cal); return; }
      const step=Number(b.dataset.magStep)||0;
      setPlannedMags(cal, plannedMags(cal)+step);
      renderDeployMags();
      if(typeof updateConsumSummary==='function') updateConsumSummary();
      const again=el('deployMagList').querySelector('[data-mag-cal="'+cal+'"] [data-mag-step="'+(step>0?'1':'-1')+'"]');
      if(again&&!again.disabled) again.focus({preventScroll:true});
    };
  }

  // ---------------- 入局: 发放弹匣 ----------------
  // 普通局: 按口径把 META 里的弹匣扣掉, 每个武器按自身弹匣容量生成若干空匣
  function issueDeploy(){
    ensureRun();
    if(RUN._magsApplied) return;
    RUN._magsApplied=true;
    const byCal={};
    for(const w of (player.slots||[])){
      if(!usesMag(w)) continue;
      const cal=calOf(w);
      (byCal[cal]||(byCal[cal]=[])).push(w);
    }
    const missing=[];
    for(const cal in byCal){
      let bring=plannedMags(cal);
      const stock=(META.mags&&META.mags[cal])||0;
      bring=Math.min(bring,stock);
      if(bring>0){ META.mags[cal]=stock-bring; }
      const ws=byCal[cal];
      const got={};
      for(let i=0;i<bring;i++){
        const w=ws[i%ws.length];
        RUN.mags.push(newMag(cal,capOf(w),0,''));
        got[w.key]=(got[w.key]||0)+1;
      }
      // 拾荒者出击没有仓库配装: 每把枪至少给一个空匣, 否则整局无法换弹
      if(!bring&&typeof RUN!=='undefined'&&RUN.scavLoadout){
        for(const w of ws){ RUN.mags.push(newMag(cal,capOf(w),0,'')); got[w.key]=(got[w.key]||0)+1; }
      }
      for(const w of ws) if(!got[w.key]) missing.push(calDef(cal).short);
    }
    if(typeof saveMeta==='function') saveMeta();
    if(missing.length&&typeof raidWarn==='function'){
      raidWarn(missing.join('/')+'武器没有弹匣 · 无法换弹（可在部署页多带几个）');
    }
  }
  // 剧情借装: 每把武器配 2 个满匣, 不碰 META
  function issueLoanKit(p){
    ensureRun();
    if(RUN._magsApplied) return;
    RUN._magsApplied=true;
    for(const w of (p.slots||[])){
      if(!usesMag(w)) continue;
      const cal=calOf(w), cap=capOf(w);
      const ammoKey=(typeof ammoKeyOfCaliber==='function')?ammoKeyOfCaliber(cal):'';
      for(let i=0;i<2;i++) RUN.mags.push(newMag(cal,cap,cap,ammoKey));
    }
  }
  // 靶场: 满匣 + 无限散装 (换弹时按需续匣)
  function issueRangeKit(p){
    ensureRun();
    if(RUN._magsApplied) return;
    RUN._magsApplied=true;
    for(const w of (p.slots||[])){
      if(!usesMag(w)) continue;
      const cal=calOf(w), cap=capOf(w);
      const ammoKey=(typeof ammoKeyOfCaliber==='function')?ammoKeyOfCaliber(cal):'';
      for(let i=0;i<3;i++) RUN.mags.push(newMag(cal,cap,cap,ammoKey));
      RUN.loose[ammoKey]=(RUN.loose[ammoKey]||0)+999;
    }
  }
  // deployPlayer 的收尾统一入口 (普通局由 applyDeployLoadout 先发, 这里兜底借装/靶场)
  function onDeployed(){
    if(typeof player==='undefined'||!player||!player.deployed) return;
    ensureRun();
    if(RUN._magsApplied) return;
    const loan=(typeof usesLoanKit==='function')?usesLoanKit():false;
    if(isRangeMode()){ issueRangeKit(player); return; }
    if(loan){ issueLoanKit(player); return; }
    issueDeploy();
  }

  // ---------------- 换弹 ----------------
  let pending=null;   // {weapon, quick, old:{rounds,ammo}, spare}
  function cancelPending(restore){
    if(!pending) return false;
    const p=pending; pending=null;
    if(restore&&p.spare&&RUN.mags.indexOf(p.spare)<0) RUN.mags.push(p.spare);
    return true;
  }
  function reload(w,quick){
    if(!w||!usesMag(w)) return false;
    if(typeof player==='undefined'||!player||!player.alive||!player.deployed) return false;
    if(typeof matchOver!=='undefined'&&matchOver) return false;
    if(w!==player.curW) return false;
    if(player.onMG||player.onAT||player.onAA||player.onMortar) return false;
    if(typeof handsFreeVeh==='function'&&!handsFreeVeh()) return false;
    if(typeof VM==='undefined'||VM.state!=='idle') return false;
    if(w.mag>=capOf(w)) return false;                       // 已满
    if(pending) cancelPending(true);
    let spare=spareFor(w);
    // 靶场: 没有备匣就现场补一个满匣, 保证能一直练
    if(!spare&&isRangeMode()){
      const cal=calOf(w), ammoKey=(typeof ammoKeyOfCaliber==='function')?ammoKeyOfCaliber(cal):'';
      spare=newMag(cal,capOf(w),capOf(w),ammoKey);
    }
    if(!spare){
      if(typeof raidWarn==='function') raidWarn('没有可用的'+calDef(calOf(w)).label+' · 需在背包里携带/装填弹匣');
      return false;
    }
    // 从背包取出备用匣
    const si=RUN.mags.indexOf(spare);
    if(si>=0) RUN.mags.splice(si,1);
    const hadMag=!!w.magLoaded||(w.mag>0);
    pending={
      weapon:w, quick:!!quick,
      old: hadMag?{rounds:Math.max(0,Math.round(w.mag||0)),ammo:w.ammo||''}:null,
      spare:spare
    };
    VM.state='reload'; VM.stateT=0; VM.stateDur=w.def.reload; VM.stateKey=w.key;
    if(typeof vmSndFlags!=='undefined') vmSndFlags={};
    return true;
  }
  // 换弹结束 (23_player.finishReload 调)
  function finishReload(){
    if(!pending) return false;
    const p=pending; pending=null;
    const w=p.weapon;
    if(!w) return false;
    // 旧匣先结算: 快换→落地; 普通→回背包 (弹簧疲劳跟着匣走)
    if(p.old){
      const old=newMag(calOf(w),capOf(w),p.old.rounds,p.old.ammo,w.magSpring||0);
      if(p.quick) dropToGround(old);
      else RUN.mags.push(old);
    }
    // 插上新匣 (空匣也照插 —— 没子弹就是没子弹)
    w.mag=p.spare.rounds;
    w.ammo=p.spare.rounds>0?(p.spare.ammo||''):'';
    w.magSpring=p.spare.spring||0;
    w.magLoaded=true;
    if(typeof renderRaidBag==='function') try{ renderRaidBag(); }catch(e){}
    return true;
  }
  // 每帧兜底: 动画被打断(换枪/复活/死亡) → 退掉预备匣
  function tick(){
    if(pending&&(typeof VM==='undefined'||VM.state!=='reload'||!player||!player.alive||player.curW!==pending.weapon)){
      cancelPending(true);
    }
  }

  // ---------------- 掉在地上的弹匣 ----------------
  const ground=[];   // {mesh, mag, x,z,y}
  let matBody=null, matBrass=null, geoBody=null, geoBase=null, geoTop=null;
  function ensureMats(){
    if(matBody) return;
    // 弹匣本体用中性金属灰 (不用视模型材质: 暗处会糊在地上看不清)
    matBody=(typeof vmMats!=='undefined'&&vmMats.gun)?vmMats.gun:new THREE.MeshStandardMaterial({color:0x5a5e62,metalness:.35,roughness:.55});
    if(!matBody.color||matBody.color.getHex()<0x101010) matBody=new THREE.MeshStandardMaterial({color:0x5a5e62,metalness:.35,roughness:.55});
    matBrass=new THREE.MeshStandardMaterial({color:0xc9a227,metalness:.85,roughness:.28,emissive:0x2a1e04});
    geoBody=new THREE.BoxGeometry(0.11,0.21,0.05);
    geoBase=new THREE.BoxGeometry(0.12,0.035,0.06);
    geoTop=new THREE.BoxGeometry(0.072,0.175,0.008);
  }
  function makeGroundMesh(mag){
    ensureMats();
    const grp=new THREE.Group();
    const inner=new THREE.Group();
    inner.rotation.x=Math.PI/2;               // 弹匣躺平 (长轴贴地, 厚度朝上)
    const body=new THREE.Mesh(geoBody,matBody);
    const base=new THREE.Mesh(geoBase,matBrass);
    base.position.y=0.108;                    // 底板在弹匣一端
    const top=new THREE.Mesh(geoTop,matBrass); // 朝上一面的黄铜弹头条: 暗处也认得出
    top.position.z=-0.027;
    inner.add(body,base,top);
    grp.add(inner);
    // 地面微光: 暗处也能看见 (与物资箱的 glow 同一套视觉语言)
    const glow=new THREE.Mesh(new THREE.PlaneGeometry(0.52,0.52),
      new THREE.MeshBasicMaterial({color:0xffcf6a,transparent:true,opacity:0.2,depthWrite:false,blending:THREE.AdditiveBlending}));
    glow.rotation.x=-Math.PI/2;
    glow.position.y=-0.014;
    grp.add(glow);
    grp.rotation.y=Math.random()*Math.PI*2;
    grp.userData._isDroppedMag=true;
    grp.userData._mag=mag;
    grp.traverse(o=>{ if(o.isMesh){ o.castShadow=false; o.receiveShadow=false; o.userData._isDroppedMag=true; } });
    return grp;
  }
  function dropToGround(mag){
    if(typeof world==='undefined'||!world) return null;
    const fw=forwardVec();
    const x=(player.pos.x||0)+fw.x*0.62, z=(player.pos.z||0)+fw.z*0.62;
    // 放在玩家脚下的地面上 (用玩家的落地高, 避免站台阶边缘时模型悬空)
    const y=(typeof player.pos.y==='number')?player.pos.y:((typeof heightAt==='function')?heightAt(x,z):0);
    const grp=makeGroundMesh(mag);
    grp.position.set(x,y+0.03,z);
    world.add(grp);
    const entry={mesh:grp,mag:mag,x:x,z:z,y:y};
    ground.push(entry);
    while(ground.length>GROUND_MAX) removeGround(ground[0]);
    if(typeof AudioSys!=='undefined'&&AudioSys.metalSlide) AudioSys.metalSlide(0.16,0.1,500,700);
    return entry;
  }
  function removeGround(e){
    if(!e) return;
    const i=ground.indexOf(e);
    if(i>=0) ground.splice(i,1);
    try{ if(e.mesh&&e.mesh.parent) e.mesh.parent.remove(e.mesh); }catch(err){}
  }
  function clearGround(){
    while(ground.length) removeGround(ground[0]);
  }
  function forwardVec(){
    const yaw=(player&&typeof player.yaw==='number')?player.yaw:0;
    return {x:-Math.sin(yaw),z:-Math.cos(yaw)};
  }
  // 瞄准中的掉落弹匣 (眼睛→模型连线的距离 + 锥角)
  function aimedEntry(){
    if(!ground.length||typeof player==='undefined'||!player||!player.alive||!player.deployed) return null;
    const ex=player.pos.x, ey=player.pos.y+(player.eyeH||1.62), ez=player.pos.z;
    const p=player.pitch||0, cp=Math.cos(p);
    const dx=-Math.sin(player.yaw)*cp, dy=Math.sin(p), dz=-Math.cos(player.yaw)*cp;
    let best=null, bestDot=PICK_DOT;
    for(const e of ground){
      const mx=e.mesh.position.x, my=e.mesh.position.y, mz=e.mesh.position.z;
      const vx=mx-ex, vy=my-ey, vz=mz-ez;
      const dist=Math.hypot(vx,vy,vz);
      if(dist>PICK_DIST||dist<0.05) continue;
      const dot=(vx*dx+vy*dy+vz*dz)/dist;
      if(dot>bestDot){ bestDot=dot; best=e; }
    }
    return best;
  }
  function pickupLabel(mag){
    const d=calDef(mag.cal);
    const a=mag.ammo?(' · '+ammoShortOf(mag.ammo)):'';
    return d.short+'弹匣 '+mag.rounds+'/'+mag.cap+a;
  }
  function tryPickup(){
    const e=aimedEntry();
    if(!e) return false;
    const mag=e.mag;
    removeGround(e);
    ensureRun();
    RUN.mags.push(mag);
    if(typeof showScorePop==='function') showScorePop('拾取 '+pickupLabel(mag));
    if(typeof AudioSys!=='undefined'&&AudioSys.metalSlide) AudioSys.metalSlide(0.22,0.14,520,860);
    if(typeof renderRaidBag==='function') try{ renderRaidBag(); }catch(err){}
    return true;
  }
  // 交互提示用
  function aimedInfo(){
    const e=aimedEntry();
    if(!e) return null;
    return {label:pickupLabel(e.mag),mag:e.mag};
  }

  // ---------------- 背包 GUI: 弹匣分区 + 装填 ----------------
  function bestTypeFor(mag,w){
    const cal=mag.cal;
    // 1) 匣里已有的弹种还有散装
    if(mag.ammo&&(RUN.loose[mag.ammo]||0)>0) return mag.ammo;
    // 2) 当前武器正在用的弹种
    const wt=w&&w.ammo;
    if(wt&&AMMO_DEFS[wt]&&AMMO_DEFS[wt].cal===cal&&(RUN.loose[wt]||0)>0) return wt;
    // 3) 散装里档次最高的同口径弹种
    const types=looseTypesOf(cal);
    return types[0]||'';
  }
  function nearestBox(cal,prefer){
    ensureRun();
    const keys=Object.keys(RUN.loot).filter(k=>RUN.loot[k]>0&&AMMO_DEFS[k]&&AMMO_DEFS[k].cal===cal);
    if(!keys.length) return '';
    if(prefer&&keys.indexOf(prefer)>=0) return prefer;
    keys.sort((a,b)=>(AMMO_DEFS[b].tier||0)-(AMMO_DEFS[a].tier||0));
    return keys[0];
  }
  function breakBox(key){
    if(!RUN.loot[key]) return false;
    const d=AMMO_DEFS[key]; if(!d) return false;
    if(RUN.loot[key]===1) delete RUN.loot[key]; else RUN.loot[key]--;
    RUN.loose[key]=(RUN.loose[key]||0)+d.rounds;
    if(typeof raidOk==='function') raidOk('拆盒 · '+d.name+' 散装 +'+d.rounds+' 发（背包 GUI 装填弹匣）');
    if(typeof emitRaidEvent==='function') emitRaidEvent('OnItemUsed',{key:key,left:RUN.loot[key]||0,rounds:d.rounds});
    return true;
  }
  function fillMag(id){
    ensureRun();
    const mag=RUN.mags.find(m=>m.id===id);
    if(!mag) return false;
    const need=Math.max(0,mag.cap-mag.rounds);
    if(need<=0){ if(typeof showScorePop==='function') showScorePop('弹匣已经满了'); return false; }
    const w=(typeof player!=='undefined'&&player)?player.curW:null;
    let type=bestTypeFor(mag,w);
    // 没有可用散装 → 自动拆一盒同口径的
    if(!type||(RUN.loose[type]||0)<=0){
      const box=nearestBox(mag.cal,mag.ammo);
      if(!box){ if(typeof showScorePop==='function') showScorePop('没有可用的'+calDef(mag.cal).label.replace('弹匣','')+'弹药盒'); return false; }
      breakBox(box);
      type=bestTypeFor(mag,w);
      if(!type) return false;
    }
    const take=Math.min(need,RUN.loose[type]||0);
    if(take<=0) return false;
    RUN.loose[type]-=take;
    if(RUN.loose[type]<=0) delete RUN.loose[type];
    mag.rounds+=take;
    mag.ammo=type;
    if(typeof AudioSys!=='undefined'&&AudioSys.metalSlide) AudioSys.metalSlide(0.2,0.12,480,1000);
    if(typeof raidOk==='function') raidOk('装填 '+calDef(mag.cal).label+' · '+ammoNameOf(type)+' +'+take+' 发（'+mag.rounds+'/'+mag.cap+'）');
    if(typeof renderRaidBag==='function') try{ renderRaidBag(); }catch(e){}
    return true;
  }
  function renderBagMags(){
    const sec=document.getElementById('bagMagSection'), list=document.getElementById('bagMagList'), loose=document.getElementById('bagMagLoose');
    if(!sec||!list) return;
    const open=(typeof BAG_UI!=='undefined'&&BAG_UI&&BAG_UI.open);
    ensureRun();
    if(!open){ sec.classList.add('hidden'); return; }
    sec.classList.remove('hidden');
    const calPresent=[];
    for(const w of (player.slots||[])) if(usesMag(w)){ const cal=calOf(w); if(calPresent.indexOf(cal)<0) calPresent.push(cal); }
    const looseTxt=[];
    for(const cal of CAL_LIST){
      const types=looseTypesOf(cal);
      if(!types.length) continue;
      looseTxt.push(calDef(cal).short+': '+types.map(k=>ammoShortOf(k)+'×'+RUN.loose[k]).join(' '));
    }
    if(loose&&loose.textContent!==(looseTxt.length?('散装 '+looseTxt.join(' · ')):'')){
      loose.textContent=looseTxt.length?('散装 '+looseTxt.join(' · ')):'';
    }
    if(!RUN.mags.length){
      list.innerHTML='<div class="bagMagEmpty">没有弹匣。'+(isRangeMode()?'靶场会自动补匣。':'部署时可携带弹匣。')+'</div>';
      return;
    }
    const cur=(typeof player!=='undefined'&&player)?player.curW:null;
    list.innerHTML=RUN.mags.map(m=>{
      const fits=compatible(m,cur);
      const type=m.ammo?ammoShortOf(m.ammo):'空';
      return `<div class="bagMagRow" data-mag-id="${m.id}">`
        +`<span class="bmName">${calDef(m.cal).short}弹匣${fits?' · <b style="color:#8fd0a8">可装</b>':''}</span>`
        +`<span class="bmQty">${m.rounds}/${m.cap}</span>`
        +`<span class="bmType">${type}</span>`
        +`<button type="button" class="bagMagBtn" data-mag-fill="${m.id}" ${m.rounds>=m.cap?'disabled':''}>装填</button>`
        +`</div>`;
    }).join('');
    if(!list._magBound){
      list._magBound=true;
      list.addEventListener('click',ev=>{
        const b=ev.target.closest('[data-mag-fill]'); if(!b||b.disabled) return;
        ev.preventDefault(); ev.stopPropagation();
        fillMag(b.dataset.magFill);
      });
    }
  }

  // ---------------- 弹药盒: 拆盒 → 散装 ----------------
  function unbox(key){
    const d=(typeof AMMO_DEFS!=='undefined')?AMMO_DEFS[key]:null;
    if(!d) return false;
    if(typeof player==='undefined'||!player||!player.alive||!player.deployed){ if(typeof raidWarn==='function') raidWarn('当前无法拆盒'); return false; }
    if(typeof matchOver!=='undefined'&&matchOver) return false;
    if((player.medUseT||0)>0){ if(typeof raidWarn==='function') raidWarn('正在使用其他物品'); return false; }
    if(typeof VM!=='undefined'&&VM.state!=='idle'){ if(typeof raidWarn==='function') raidWarn('动作进行中'); return false; }
    ensureRun();
    // 剧情借用的那盒弹: 拆开同样进散装
    const w=(player.curW&&player.curW.def)?player.curW:null;
    if(w&&w.loanAmmoBox===key){ delete w.loanAmmoBox; }
    else if(!RUN.loot[key]){ if(typeof raidWarn==='function') raidWarn('背包里没有「'+d.name+'」'); return false; }
    if(!breakBoxRun(key,d)) return false;
    if(typeof player!=='undefined'&&player) player._raidUseCdT=(typeof nowT!=='undefined')?nowT:0;
    if(typeof renderRaidBag==='function') try{ renderRaidBag(); }catch(e){}
    return true;
  }
  // 真正扣盒 (拆盒时 RUN.loot 可能来自 loanAmmoBox, 不扣)
  function breakBoxRun(key,d){
    if(RUN.loot[key]>0){
      if(RUN.loot[key]===1) delete RUN.loot[key]; else RUN.loot[key]--;
    }
    RUN.loose[key]=(RUN.loose[key]||0)+d.rounds;
    if(typeof raidOk==='function') raidOk('拆盒 · '+d.name+' 散装 +'+d.rounds+' 发 · 到背包「弹匣」里装填');
    if(typeof AudioSys!=='undefined'&&AudioSys.metalSlide) AudioSys.metalSlide(0.2,0.18,450,900);
    if(typeof emitRaidEvent==='function') emitRaidEvent('OnItemUsed',{key:key,left:RUN.loot[key]||0,rounds:d.rounds});
    return true;
  }

  // ---------------- 撤离回收 ----------------
  function bankExtracted(){
    ensureRun();
    // 借装(靶场/剧情)的弹匣不是仓库资产, 收回会白送
    if(isRangeMode()||(typeof usesLoanKit==='function'&&usesLoanKit())){ RUN.mags=[]; return; }
    for(const cal of CAL_LIST){
      let n=0;
      for(const m of RUN.mags) if(m.cal===cal) n++;
      for(const s of (player.slots||[])) if(s&&usesMag(s)&&s.magLoaded&&calOf(s)===cal) n++;
      if(n>0) META.mags[cal]=(META.mags[cal]||0)+n;
    }
    RUN.mags=[];
    if(typeof saveMeta==='function') saveMeta();
  }

  // ---------------- HUD / 查弹面板 ----------------
  function hudInfo(w){
    if(!w||!usesMag(w)) return null;
    const cal=calOf(w);
    return {
      cal:cal, cap:capOf(w), rounds:Math.max(0,Math.round(w.mag||0)),
      spare:spareCount(w), spareAll:sparesFor(w).length,
      loose:looseRoundsOf(cal), hasMag:!!w.magLoaded,
      ammo:w.ammo||'', ammoName:w.ammo?ammoShortOf(w.ammo):''
    };
  }
  function emptyAction(w){
    if(!w||!usesMag(w)) return null;
    if(typeof VM!=='undefined'&&VM.state==='reload') return 'loading';
    if(w.mag>=capOf(w)) return '';
    const sp=spareFor(w);
    // 枪里还有子弹时不催换弹, 只在"连备匣都没了"时警告 (否则 HUD 一直闪换弹提示)
    if(w.mag>0) return sp?'':'nomag';
    if(!sp) return 'nomag';
    return sp.rounds>0?'reload':'reload-empty';
  }

  // ---------------- 初始化: 存档迁移 / 接线 ----------------
  function normalizeStore(){
    let dirty=false;
    if(!META.mags||typeof META.mags!=='object'||Array.isArray(META.mags)){ META.mags={}; dirty=true; }
    for(const cal of CAL_LIST) if(typeof META.mags[cal]!=='number'){ META.mags[cal]=0; dirty=true; }
    if(!META.loadout.mags||typeof META.loadout.mags!=='object'||Array.isArray(META.loadout.mags)){ META.loadout.mags={}; dirty=true; }
    for(const cal of CAL_LIST) if(typeof META.loadout.mags[cal]!=='number'){ META.loadout.mags[cal]=0; dirty=true; }
    // 旧存档: 通用 rifle/pistol 弹匣库存迁移到当前主/副武器的真实口径
    if(META.magCalVer!==2){
      const prim=(META.loadout.primary&&WPN_DEFS[META.loadout.primary])?ammoCaliberOf(META.loadout.primary):'556x45';
      const sec=(META.loadout.secondary&&WPN_DEFS[META.loadout.secondary])?ammoCaliberOf(META.loadout.secondary):'9x19';
      const oldR=META.mags.rifle||0, oldP=META.mags.pistol||0;
      if(oldR) META.mags[prim]=(META.mags[prim]||0)+oldR;
      if(oldP) META.mags[sec]=(META.mags[sec]||0)+oldP;
      delete META.mags.rifle; delete META.mags.pistol;
      const lr=META.loadout.mags.rifle||0, lp=META.loadout.mags.pistol||0;
      if(lr) META.loadout.mags[prim]=lr;
      if(lp&&sec!==prim) META.loadout.mags[sec]=lp;
      delete META.loadout.mags.rifle; delete META.loadout.mags.pistol;
      // 首次: 保证主口径有起步弹匣
      if(!(META.mags[prim]>0)) META.mags[prim]=3;
      if(sec!==prim&&!(META.mags[sec]>0)) META.mags[sec]=2;
      if(!(META.loadout.mags[prim]>0)) META.loadout.mags[prim]=Math.min(META.mags[prim]||0,3);
      if(sec!==prim&&!(META.loadout.mags[sec]>0)) META.loadout.mags[sec]=Math.min(META.mags[sec]||0,2);
      META.magCalVer=2; dirty=true;
    }
    if(dirty&&typeof saveMeta==='function') saveMeta();
  }

  function init(){
    normalizeStore();
    ensureRun();
    // 部署: 发匣 (普通局由 applyDeployLoadout 调用, 借装/靶场由 onDeployed 兜底)
    if(typeof deployPlayer==='function'){
      const _dp=deployPlayer;
      deployPlayer=function(){
        const r=_dp.apply(this,arguments);
        try{ onDeployed(); }catch(e){ console.warn('[mags] deploy',e); }
        return r;
      };
    }
    // 部署页渲染: 跟着弹药区一起刷新
    if(typeof renderDeployAmmo==='function'){
      const _rda=renderDeployAmmo;
      renderDeployAmmo=function(){
        const r=_rda.apply(this,arguments);
        try{ renderDeployMags(); }catch(e){ console.warn('[mags] deployUI',e); }
        return r;
      };
    }
    // 背包: 每次刷新后补弹匣分区
    if(typeof renderBagPanel==='function'){
      const _rbp=renderBagPanel;
      renderBagPanel=function(){
        const r=_rbp.apply(this,arguments);
        try{ renderBagMags(); }catch(e){ console.warn('[mags] bagUI',e); }
        return r;
      };
    }
    // 弹药盒使用: 改为拆成散装子弹 (原 loadAmmoFromBag 直接塞备弹)
    if(typeof loadAmmoFromBag==='function'){
      loadAmmoFromBag=function(key){ return unbox(key); };
    }
    if(typeof ammoBoxIssue==='function') ammoBoxIssue=function(){ return ''; };
    // 弹药盒在背包里的动词改成「拆盒」(装填发生在弹匣上)
    if(typeof raidUseVerb==='function'){
      const _ruv=raidUseVerb;
      raidUseVerb=function(key){ return (typeof AMMO_DEFS!=='undefined'&&AMMO_DEFS[key])?'拆盒':_ruv(key); };
    }
  }

  return {
    usesMag:usesMag, calOf:calOf, capOf:capOf,
    newMag:newMag, compatible:compatible, sparesFor:sparesFor, spareFor:spareFor, spareCount:spareCount,
    reload:reload, finishReload:finishReload, cancelPending:cancelPending, tick:tick,
    dropToGround:dropToGround, clearGround:clearGround, tryPickup:tryPickup, aimedInfo:aimedInfo,
    fillMag:fillMag, renderBagMags:renderBagMags, renderDeployMags:renderDeployMags,
    issueDeploy:issueDeploy, onDeployed:onDeployed, bankExtracted:bankExtracted,
    hudInfo:hudInfo, emptyAction:emptyAction, looseRoundsOf:looseRoundsOf,
    ammoNameOf:ammoNameOf, unbox:unbox, buyMag:buyMag, plannedMags:plannedMags,
    isRangeMode:isRangeMode, ensureRun:ensureRun,
    get pending(){ return pending; },
    get groundCount(){ return ground.length; },
    groundInfo(){ return ground.map(e=>({x:e.x,y:e.y,z:e.z,rounds:e.mag.rounds,cal:e.mag.cal})); },
    _init:init
  };
})();
try{ MAGS._init(); }catch(e){ console.warn('[mags] init failed',e); }
