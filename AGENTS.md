# AI 工程规范 · Escape from TakeFu（撤离瓦尔登）

本文件是后续所有 AI 开发的默认约定。动手前先读，冲突时以线上规范为准。

## 0. 真相源（每次任务重新拉取，不用记忆/旧副本）

- https://gamesvibe.app/llms.txt
- https://gamesvibe.app/api/skill —— CLI 唯一操作规范；每次任务重拉一次
- https://gamesvibe.app/sdk/v3/llms-full.txt —— SDK 红线、同步模型、性能、API
- 本机 CLI：`%LOCALAPPDATA%\VibeHub\bin\vibehub-windows-x64.exe`
- 发布/更新前先跑官方安装器确认版本，再 `whoami` → `list` 取精确 slug。

## 1. 项目身份

- 项目 slug：`escape-from-walden`（`VibeHub.init({work})`、CLI `--slug`、试玩路径都用它）
- 作品 ID：`OV7HCwbazBp6HqrNiyljS` —— 只用于主站 `/works/`、`/play/` 路由，禁止传给 SDK 或 CLI
- 平台域：`https://vibe.lumigrav.space`（见 `.vibehub/project.json`）
- 部署目录：`dist/`，顶层必须有 `index.html`；根目录是源码，`dist/` 是它的镜像

## 2. 架构红线

- 只用 `window.VibeHub`；禁止自建后端、数据库、WebSocket。
- SDK 必须用**绝对地址**引入；禁止 `/sdk/v3/vibehub.js` 这类相对路径。
- 禁止 `setInterval(fetch)` 或任何轮询同步；禁止把坐标、速度、比分、每帧状态写库。
- 渲染用 Canvas/WebGL + `requestAnimationFrame`；UI 状态与游戏循环分离。
- 实时状态走 `room.sendRealtime()`（可丢、合并最新）；开火/伤害/拾取/撤离/聊天/结算走 `room.send()`（可靠）。
- 单条消息编码后 ≤ 65535 bytes；大状态优先二进制。
- 初始化多 key 用 `get(["a","b"])` 批量读；热数据依赖 SDK 内置 LRU，不做冗余 get。
- 读取存档/设置必须做版本兼容（`if(!p.v2) ...`）；SDK 不自动迁移。

## 3. 同步模型（本项目：state-sync + 房主权威 NPC）

- 玩家自身：本人权威，20Hz `sendRealtime` 广播位置/姿态。
- 敌方 NPC：房主 15Hz 演算并广播快照，客户端只插值应用、不跑 AI。
- 伤害/击杀/拾取/撤离/结算：可靠 `send`，房主仲裁。
- 理由：实时动作 + 大量 AI，state-sync 比 lockstep 稳；本人权威保证移动手感。

## 4. 数据分层

- `vibe.save`：玩家 KD、货币、仓库价值等私人持久数据（本人读写）。
- `room.data`：单局元数据（仅房主写）。
- `vibe.global`：全服榜单/配置（创作者写、所有人读；写失败要降级并说明）。
- 高频对局数据一律不进以上三层。

## 5. 配音规范

- 音源：由用户提供的 TTS 生成，音频随作品本地打包；**默认不再调用 CLI 生成语音、不消耗积分**。只有用户明确要求时才走 CLI。
- 脚本：`assets/vo/VO_SCRIPT.md` 是台词与声色需求的唯一来源（30 条：剧情 21 + 对局 9）；改台词先改这里，再改 manifest。
- 语言：**英文配音 + 中文字幕**；字幕用中文原文，不改写、不机翻回填。
- 交付规格：单声道 44.1/48 kHz、16/24-bit WAV 或 160–192 kbps MP3；-18 LUFS、true peak ≤ -3 dBTP；首尾 80–150 ms 静音；干声，无音乐/混响/噪声。
- 资源放 `assets/vo/`；`assets/vo/manifest.json` 是运行时唯一索引（id、file、en、zh、duration）。
- 换音频/改台词后：跑 `python _tools/build_vo_manifest.py` 重建清单，再用 `node _tools/vo_probe.js <url>` 验收清单、播放、字幕与 duck。
- 若用户改回用 CLI：全部台词同一档（优先 `voice-hd`，积分不足整体降 `voice`，不得混档），只传 `contracts.allow` 字段，禁止直连上游 API。
- 语音只读本地文件：不联网、不写库、不进 `room`；多人各自本地播放，不做网络同步。
- 播放单通道：新台词打断旧台词；剧情优先级高于对局播报。
- 字幕：底部居中 `#voSub`，中文，最多两行，`aria-live="polite"`；音频结束或超时立即隐藏。
- 混音：播放时压低音效总线（duck），结束/出错必须恢复；不得覆盖玩家的音量设置。
- 自动播放：必须等首次用户手势；禁止在加载时抢播。
- 禁止在每帧循环里 new Audio、改 DOM 或做字符串拼接。

## 6. 代码与文件约定

- `js/NN_name.js` 按序加载；新模块编号递增并放在 `index.html` 末尾，依赖前面已存在的全局。
- 每帧新增逻辑必须包 `try/catch` 且只报一次错，不能拖垮主循环。
- 不改 `RUN` 重置点与 `META` 迁移规则；剧情进度继续存独立 `localStorage`。
- 瞄具倍率统一走 `adsFovOf()` / `zoomOf()`（14b）；相机、鼠标灵敏度、镜内渲染不得各自读 `adsFov`。
- 音频：程序化音效在 `02_audio`；真实录音放 `assets/sfx/` 并通过 `AudioSys.loadSample(url)` 预解码、`AudioSys.sample(url, vol, {rate,pan,dist,rev})` 播放（首次 fetch 后缓存，失败静默降级）。新增采样必须在 `assets/sfx/SOURCES.md` 记录来源、作者、许可与剪辑区间；优先 Pixabay Content License（可商用、无需署名）。背包碰撞声由 `76_bagrattle` 在玩家脚步上按 `RUN.loot/RUN.loose/RUN.mags` 载重概率触发，空背包不响；改概率/音量后跑 `_tools/bagrattle_probe.js`。
- 镜内画面走双摄像机：`SCOPE.preRender()` 先把场景渲进 RT，再由枪模目镜 quad 采样；不要在 `NVG.render` 外恢复全屏镜片，也不要重新引入 VHS/鱼眼后处理。镜内手感由着色器 uniform 控制：`uAds`（开镜混合）、`uEye`（出瞳/眼点）、`uEyeOff`（出瞳遮罩方向）与 `uZero`（归零）。`63_scope.eyeMetrics()` 必须用**镜筒光轴投影**算真实出瞳距（`lensPos·axis`，不是欧氏距离），并把侧向偏移投影到镜筒 right/up 轴输出 `offX/offY`（归一化约 ±0.45）——出瞳遮罩与重影方向跟随这个真实偏移，**禁止写死固定方向**；同时把玩家移动速度、步伐相位（`VM.bobT`）、蹲/趴姿态与呼吸算进有效出瞳距，走路/冲刺时 `uEye` 周期下降、站定回到 1。畸变方向为**桶形（凸面镜，边缘向外鼓）**，即 `uv = 0.5 + q*(0.5*(1-distort*edge*r*r))`，不得改成枕形；开镜后镜片边缘额外加轻微畸变+色散+柔化（`adsE`），中心保持干净。改这些参数后跑 `_tools/eyerelief_probe.js`、`_tools/optic_feel_probe.js` 与 `_tools/lensdist_probe.js`（断言左右侧偏时 `uEyeOff` 方向相反）。
- 归零：开镜后 `V` 按预估距离调整（`71_zero`，值存武器槽 `w.zero`，刻度按枪种）。归零只改准星 Y：倍率镜分划（63 的 `uZero`）、红点/全息分划（70 的 `reticleOffset`）、机瞄整枪贴腮高度（15 的 `ironOffset`）。玩家子弹在 `18_ballistics` 走带下坠的分段采样（`drop=k·D²`，枪膛低于镜轴 `h`，从枪口高度起算），NPC 仍走直射线。归零角必须满足 `tanθ·Z = h + kZ²`；不要只移动 HUD 准星而不改弹道。不开镜时 `V` 仍是近战。
- NPC 机制同步（`78_npc_parity`）：`Bot.setClass` 必须按真实口径初始化每槽 `cal/ammo/reserve`；换弹走 `NPCGEAR.reload()` 从备弹扣除，不能凭空补满；`Bot.shootAt` 连续射击概率卡壳并自动排障；`Bot.damage` 头部沿用 77 的脑震荡规则（NPC 头部总血量按 100），未中且头部黑掉才死亡；医疗兵用 `tryStartMedicAlly/medicTickAlly` 治疗附近 NPC 队友；`reviveUnit` 对 NPC 恢复部位并清流血/卡壳。改 NPC 医疗/枪械后跑 `_tools/npc_parity_probe.js`、`_tools/medic_probe.js` 与 `_tools/_botpower_probe.js`。
- 头部致命判定（`38_tarkov.damageBodyPart` + `77_headconcussion`）：扣完头盔/面罩减伤后的伤害 **超过头部总血量 35 → 直接死亡，不掷脑震荡**；否则按 `clamp(0.05+0.60*(伤害/35), 0, 0.78)` 掷脑震荡倒地（伤害越高概率越大），掷中则进入倒地并保留生命、HUD 显示「脑震荡」；掷不中只吃伤害，若头部被打黑仍按正常流程死亡。救起时 75 的 `restoreBlackParts` 只在头部全黑时恢复到 30%，未全黑保留剩余血量。改概率/阈值后跑 `_tools/concussion_probe.js` 与 `_tools/bodyrules_probe.js`。
- 第一人称自身身体（`25_player_update.updatePlayerBody`）：头/手臂/枪模隐藏；**站立/蹲下把躯干整体后移（stand 0.30m / crouch 0.36m，ADS 再 +0.05m）避免穿过近裁剪面糊住镜头；趴下时躯干不绘制（只保留骨盆与腿）**。改后移量或躯干可见性后必须跑 `_tools/viewclip_probe.js`（断言摄像机不在躯干包围盒内）。
- 镜片遮罩 = 目镜本体：开镜时由 `63_scope.sightScale()` 反算倍率，`15_viewmodel` 把整个视模型（枪身+手臂）等比放大，目镜推到 `SCOPE.adsDist()`；狙击 82% / 非狙击 55% 屏高由目镜半径自动满足。不要再把遮罩单独放大成"全屏圆盘"，否则会出现遮罩巨大、枪身很小的割裂。
- 库存 UI 统一走 `65_invgrid`：占位面积 = `itemSizeOf()`；`META.owned/META.loot/RUN.loot/RUN.secure` 仍是计数真相，layout 只存 `{x,y,rot}`，面板不要直接改计数。
- 当前占格：背包 2×3、头盔 2×2、护甲 3×4、长枪 4×2、手枪/副武器 1×2；改尺寸必须同时改 `itemSizeOf()` 与 `INVGRID.foot()`，保持面积相等。
- 弹药按真实口径细分（`13_weapons_data.AMMO_CAL_META` / `WPN_CALIBER`）：每种口径有独立弹药盒与弹匣库存，`ammoCaliberOf()` 返回 `556x45`、`792x57`、`9x19` 等口径键，`ammoCalKey(cal,tier)` 是唯一物品键格式。旧键 `ammo_std/ammo_m995/ammo_pistol_*` 只作为兼容别名存在（`legacy:true`，不进商店/掉落）；存档迁移在 `37_meta`（`ammoFine`）与 `69_mags`（`magCalVer=2`）完成，不要直接删除旧键处理。改口径/等级后跑 `_tools/caliber_probe.js`、`_tools/ammo_probe.js`、`_tools/mags_probe.js`。
- 普通撤离开局 `mag/reserve=0` 且枪里没有弹匣；部署必须按口径带弹匣：`META.mags`（仓库库存）→ `META.loadout.mags`（携带数）→ `RUN.mags`（局内空匣实例，见 `69_mags`）。单击 `reload` 换弹（旧匣回包），双击 `reload` 快换（旧匣落地，瞄准按 `interact` 拾回，保留余弹）。弹匣没子弹换上去照样没子弹，必须在背包 GUI 的「弹匣」分区用弹药盒拆出的散装子弹（`RUN.loose`）装填；拆盒不再直接补备弹。弹匣按口径通用但容量跟武器走（`cap===w.def.mag` 才兼容），穿透结算仍读 `w.ammo`。迫击炮等单发武器不参与弹匣系统。
- 弹匣是实例数组，不进 `RUN.loot`/网格布局（不占格、不参与背包重量），背包面板由 `69_mags` 在 `renderBagPanel` 后补渲染「弹匣」分区；部署页「携带弹匣」由 `renderDeployAmmo` 后补渲染。不要把它们混进 `META.owned` 或 `TRADE_KEYS`，否则仓库网格/市集/估价都要跟着改。
- 护甲：无插板=凯夫拉（`armorResist*0.35`）；插板等级存 `p.plateLevel`，破甲规则在 `applyPlayerBodyDamage()`；面罩用 `p.faceLevel` / `RUN.faceDown`，展开期间必须禁用 NVG。
- 面罩与 NVG 共用 `N` 轻按：面罩/夜视二选一（`RUN.headGear`），所有头盔 `faceShield:true`；触屏 `tNvg` 文案跟随。库存旋转统一走 `INVGRID.rotate()`（触屏按钮，不依赖 R）。新增武器必须同时补 `WPN_DEFS`、`MOD_AVAIL`、`ARSENAL_ERA` 与枪模别名。
- 改装视觉：镜座已在 14b 抬高；自带镜武器不使用外置镜模型；夜视仪占 `gear` 槽时 `effectiveOptic()` 会强制机瞄，UI 必须同步提示。
- BOSS：每张可交战地图一名，定义在 `66_boss`（队伍=玩家对面，`unitId='BOSS'`，不编队、不倒地）。**不显示任何 BOSS 血量 HUD**。街区 `bfruins` 的守备与 BOSS 互不交火；其他地图允许同阵营 BOSS 与守备互相攻击。所有新的敌我过滤点必须走 `isHostileUnit(a,b)`，不要只写 `a.team===b.team`。
- 背包、搜刮和弹药商店打开时释放战斗输入、取消开镜并交还光标。面板独占键盘事件。背包支持上下选物、左右选操作、Enter 确认、R 旋转、背包键或 Esc 关闭。面板之间切换时保持光标可用，回到对局才恢复指针锁定。
- 依赖加载：`node_modules/` 已移除。浏览器端裸模块名走 `index.html` 的 Import Map：`three → ./vendor/three.module.min.js`、`cannon-es → ./vendor/cannon-es.js`。新增浏览器库必须放 `vendor/` 并补 import map，不要重新引入 node_modules 运行时依赖；经典脚本仍用 `vendor/three.min.js` 的全局 `THREE`。
- `_tools` 探针不再依赖 `ws` 包：统一 `require('./ws')`（封装 Node 自带 WebSocket，见 `_tools/ws.js`）。Node 版本需 ≥22。
- 修改后同步 `dist/`（index.html、css、js、vendor、assets）；`_tools`、截图、`.vibehub` 不进部署目录。
- 部署只用 `vibehub update --slug escape-from-walden --dir dist`；禁止手写上传或调用平台接口。
- 不覆盖用户已有改动；不执行破坏性 git 命令（`reset --hard`、`checkout --`）。

## 7. 交付前自检

- [ ] 本地 `python _tools/serve_nocache.py 8123` 启动，控制台无报错
- [ ] 剧情：6 章简报可播放；局内事件同时出英文语音与中文字幕
- [ ] 对局：部署/进撤离点/撤离成功/信号丢失/胜负均有播报
- [ ] 语音结束、切图、死亡、重开时字幕不残留，duck 已恢复
- [ ] 设置音量/静音生效；移动端字幕不遮挡 HUD
- [ ] `dist/` 启动检查通过；CLI `update` 成功并回读线上地址
