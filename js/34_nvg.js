'use strict';
/* ===== 34_nvg.js — 夜视仪 三型 (普通 / 全景 / 热成像) =====
   N 键开关 · 圆形遮罩 + 动态噪点 + 三色滤镜(绿/蓝/白, 设置中切换)
   后处理: 战斗画面渲染进半分辨率 RenderTarget, 全屏着色器叠加夜视效果
   ISO 随环境亮度自动适配, 徒步时加宽 FOV 呈现"全景"目镜视野 */
const NVG=(()=>{
  const st={ active:false, filter:'green', blend:0, iso:1 };
  const FIDX={ green:0, blue:1, white:2 };
  const FILTER_LBL={
    green:['夜视 · 绿','#9fe8a8'],
    blue:['夜视 · 蓝','#9fd0ff'],
    white:['夜视 · 白','#e8ecf0']
  };
  let rt=null, quad=null, qcam=null, qscene=null, mat=null;
  let dayExposure=1.05;
  // ---- 2026-09-19: 三型夜视仪 (普通 / 全景 / 热成像) ----
  // 型号参数取自 NVG_DEFS, 由 RUN.nvgKey 决定 (部署时写入)。
  function curDef(){
    try{
      const k=(typeof RUN!=='undefined'&&RUN.nvgKey)||'';
      return (typeof NVG_DEFS!=='undefined'&&NVG_DEFS[k])?NVG_DEFS[k]:null;
    }catch(e){ return null; }
  }
  // ---- 热成像: 只把 NPC 标成红色方框, 其余画面与普通夜视仪一致 ----
  let thCv=null, thCtx=null, thDrawn=false;
  const THERMAL_RANGE=150;   // 超过这个距离不再标记(避免隔着半张地图点名)
  function initThermal(){
    if(thCv) return;
    thCv=document.createElement('canvas');
    thCv.style.cssText='position:fixed;left:0;top:0;width:100%;height:100%;pointer-events:none;z-index:9';
    document.body.appendChild(thCv);
    thCtx=thCv.getContext('2d');
  }
  const _tv=new THREE.Vector3();
  const _fwdTmp=new THREE.Vector3();
  function drawThermal(){
    if(!thCtx){ return; }
    const w=innerWidth, h=innerHeight;
    if(thCv.width!==w||thCv.height!==h){ thCv.width=w; thCv.height=h; }
    thCtx.clearRect(0,0,w,h);
    const d=curDef();
    if(!st.active||!d||!d.thermal||typeof soldiers==='undefined') return;
    thCtx.lineWidth=2;
    thCtx.strokeStyle='rgba(255,42,42,0.95)';
    thCtx.fillStyle='rgba(255,42,42,0.14)';
    const _fwd=camera.getWorldDirection(_fwdTmp);
    for(const s of soldiers){
      if(!s.alive||s.team===player.team) continue;   // 只标 NPC 敌人
      const vx=s.pos.x-camera.position.x, vy=s.pos.y-camera.position.y, vz=s.pos.z-camera.position.z;
      if(vx*_fwd.x+vy*_fwd.y+vz*_fwd.z<=0.5) continue;   // 在相机身后/贴脸 → 不画
      const dist=Math.hypot(vx,vy,vz);
      if(dist>THERMAL_RANGE) continue;
      _tv.set(s.pos.x, s.pos.y+1.05, s.pos.z).project(camera);
      if(_tv.z>1) continue;
      const sx=(_tv.x*0.5+0.5)*w, sy=(1-(_tv.y*0.5+0.5))*h;
      if(sx<-80||sy<-80||sx>w+80||sy>h+80) continue;
      const hh=Math.max(22,Math.min(110, 1400/Math.max(dist,2)));
      const ww=hh*0.42;
      thCtx.fillRect(sx-ww*0.5, sy-hh*0.62, ww, hh);
      thCtx.strokeRect(sx-ww*0.5, sy-hh*0.62, ww, hh);
      thDrawn=true;
    }
  }

  const shV=`varying vec2 vUv;
void main(){ vUv=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0); }`;
  const shF=`uniform sampler2D tDiffuse;
uniform float uTime; uniform float uGain; uniform float uAspect; uniform int uFilter; uniform int uQuad;
varying vec2 vUv;
float hash(vec2 p){ return fract(sin(dot(p,vec2(127.1,311.7))+uTime*9.1)*43758.5453); }
void main(){
  vec3 c=texture2D(tDiffuse,vUv).rgb;
  c=c*uGain+0.035;
  float lum=dot(c,vec3(0.299,0.587,0.114));
  if(uFilter==0){
    c=vec3(c.g*0.55+lum*0.28, c.g*1.02, c.g*0.5+lum*0.14);
  } else if(uFilter==2){
    c=vec3(lum);
  } else {
    c=vec3(c.b*0.45+lum*0.22, c.b*0.7+lum*0.2, c.b*1.1);
  }
  c=1.0-exp(-c*1.5);
  c+=(hash(vUv*vec2(911.0,613.0))-0.5)*0.035;
  vec2 p=(vUv-0.5)*vec2(uAspect,1.0);
  float d=length(p);
  if(uQuad==1){
    float r=min(0.36,uAspect*0.25);
    float spacing=min(0.32,uAspect*0.18);
    float d0=length(p-vec2(-spacing*1.5,0.0));
    float d1=length(p-vec2(-spacing*0.5,0.0));
    float d2=length(p-vec2(spacing*0.5,0.0));
    float d3=length(p-vec2(spacing*1.5,0.0));
    float lensDist=min(min(d0,d1),min(d2,d3));
    float mask=1.0-smoothstep(r*0.94,r,lensDist);
    float dividerX=max(max(1.0-smoothstep(r*0.025,r*0.07,abs(p.x+spacing)),1.0-smoothstep(r*0.025,r*0.07,abs(p.x))),1.0-smoothstep(r*0.025,r*0.07,abs(p.x-spacing)));
    float dividerExtent=1.0-smoothstep(r*0.70,r*0.92,abs(p.y));
    mask*=1.0-dividerX*dividerExtent*0.98;
    c*=mix(0.012,1.0,mask);
    c*=0.82+0.18*smoothstep(r*0.70,r,lensDist);
  } else {
    float mask=1.0-smoothstep(0.38,0.60,d);
    c*=mix(0.015,1.0,mask);
    c*=0.88+0.12*smoothstep(0.42,0.58,d);
  }
  gl_FragColor=vec4(c,1.0);
}`;

  function init(){
    if(rt) return;
    // 用实际渲染区而不是整窗: 显示比例不是 auto 时画面有黑边, 用整窗会把夜视画面拉变形
    const _vr=(typeof viewRect==='function')?viewRect():{w:innerWidth,h:innerHeight};
    const w=Math.max(2,Math.floor(_vr.w*0.85));
    const h=Math.max(2,Math.floor(_vr.h*0.85));
    rt=new THREE.WebGLRenderTarget(w,h,{minFilter:THREE.LinearFilter,magFilter:THREE.LinearFilter});
    mat=new THREE.ShaderMaterial({
      uniforms:{
        tDiffuse:{value:rt.texture},
        uTime:{value:0},
        uGain:{value:1},
        uAspect:{value:innerWidth/innerHeight},
        uFilter:{value:FIDX[st.filter]||0},
        uQuad:{value:0}
      },
      vertexShader:shV, fragmentShader:shF,
      depthTest:false, depthWrite:false
    });
    quad=new THREE.Mesh(new THREE.PlaneGeometry(2,2),mat);
    quad.frustumCulled=false;
    qscene=new THREE.Scene();
    qscene.add(quad);
    qcam=new THREE.OrthographicCamera(-1,1,1,-1,0,1);
    addEventListener('resize',()=>{
      if(!rt) return;
      const _vr=(typeof viewRect==='function')?viewRect():{w:innerWidth,h:innerHeight};
      rt.setSize(Math.max(2,Math.floor(_vr.w*0.85)),Math.max(2,Math.floor(_vr.h*0.85)));
      mat.uniforms.uAspect.value=_vr.w/_vr.h;
    });
  }

  /* 头戴夜视仪只检查本局携带物品；不依赖当前武器的瞄具或战术配件槽。 */
  function owned(){
    try{
      if(!player||!player.alive) return false;
      if(RUN&&!RUN.nvgBrought) return false;
      if(RUN&&!RUN.nvgKey) return false;      // 没带型号 = 没夜视仪
      if(RUN&&RUN.faceDown) return false;     // 面罩展开: 夜视仪不可用
      // 剧情配装: 夜视仪由章节直接发放, 不必在工坊给主武器装支架
      // ⚠️ storyNvgGranted() 内部要求 SRAID.live → 沙盒局拿不到 (RUN 字段由 applyDeployLoadout 写)
      if(typeof storyNvgGranted==='function'&&storyNvgGranted()) return true;
      return true;
    }catch(e){ return false; }
  }

  function toggle(){
    if(RUN&&RUN.headGear==='face'){ showScorePop('本局选择的是面罩 · 未携带夜视仪'); return; }
    if(RUN&&RUN.faceDown){ showScorePop('面罩已展开 · 先收起面罩才能用夜视仪'); return; }
    if(!owned()){ showScorePop('未携带夜视仪 (请在部署配装中选择一型)'); return; }
    init();
    st.active=!st.active;
    updateInd();
    if(st.active){
      if(!NIGHT) showScorePop('白天开夜视 · 画面过曝');
      if(AudioSys.click) AudioSys.click(2100,0.18,0.03);
    } else if(AudioSys.click) AudioSys.click(900,0.18,0.03);
  }

  function setFilter(f){
    if(FIDX[f]===undefined) f='green';
    st.filter=f;
    if(mat) mat.uniforms.uFilter.value=FIDX[f];
    updateInd();
  }

  function updateInd(){
    const ind=document.getElementById('nvgInd');
    if(!ind) return;
    ind.classList.toggle('hidden',!st.active);
    if(st.active){
      const lbl=FILTER_LBL[st.filter];
      ind.textContent=lbl[0];
      ind.style.color=lbl[1];
      ind.style.borderColor=lbl[1];
    }
  }

  /* 每帧: 环境亮度自适应 ISO + 全景 FOV + 指示器 */
  function update(dt){
    if(st.active&&!owned()){ st.active=false; updateInd(); }
    const target=st.active?1:0;
    const was=st.blend;
    st.blend+=(target-st.blend)*Math.min(1,dt*10);
    if(st.blend>0.001){
      const d=curDef();
      const gMul=d?d.gain:1, fov=d?d.fov:94;
      const ambient=Math.max(0.025,hemi.intensity*0.70+sun.intensity*0.30);
      const targetIso=clamp(1.55/Math.sqrt(ambient)*gMul,1.0,d&&d.quad?6.0:4.5);
      st.iso+=(targetIso-st.iso)*Math.min(1,dt*3);
      if(mat){
        mat.uniforms.uTime.value=performance.now()/1000;
        mat.uniforms.uQuad.value=d&&d.quad?1:0;
        mat.uniforms.uGain.value=lerp(1,st.iso,st.blend);
      }
      if(st.active&&player&&player.alive&&!player.ads&&!player.onMG&&!player.onAT&&!player.onAA&&!player.onMortar&&!player.onVehicle){
        camera.fov=dampF(camera.fov,fov,8,dt);
        camera.updateProjectionMatrix();
      }
    } else if(was>0.001){
      // 完全关闭: 复位曝光、增益和视窗遮罩
      renderer.toneMappingExposure=dayExposure;
      if(mat){ mat.uniforms.uGain.value=1; mat.uniforms.uQuad.value=0; }
    }
    if(st.active) updateInd();
    // 2026-09-19: 只有「热成像 + 已开启」才建这块全屏 canvas, 其余型号不承担合成开销
    const _d=curDef();
    if(st.active&&_d&&_d.thermal){ initThermal(); drawThermal(); }
    else if(thCv&&thDrawn){ thCtx.clearRect(0,0,thCv.width,thCv.height); thDrawn=false; }
  }

  /* 后处理渲染: 激活时把战斗画面进 RT 再叠夜视; 未激活直接走原渲染 */
  function render(fn){
    if(!st.active||!rt){ fn(); return; }
    renderer.setRenderTarget(rt);
    renderer.clear(true,true,true);
    renderer.render(scene,camera);
    if(player&&player.alive&&!player.onMG&&VM.root.visible){
      renderer.clearDepth();
      const sceneExposure=renderer.toneMappingExposure;
      renderer.toneMappingExposure=dayExposure;
      try{ renderer.render(vmScene,vmCamera); }
      finally{ renderer.toneMappingExposure=sceneExposure; }
    }
    renderer.setRenderTarget(null);
    renderer.clear();
    renderer.render(qscene,qcam);
  }

  try{
    const saved=localStorage.getItem('sf_nvg');
    if(FIDX[saved]!==undefined) st.filter=saved;
  }catch(e){}
  dayExposure=renderer.toneMappingExposure;

  return { toggle, setFilter, update, render, active:()=>st.active, filter:()=>st.filter };
})();