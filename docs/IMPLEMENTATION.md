# SkyOrigin 0.4.0 实现记录

**2026-12-17 · 可信小组试玩**　[操作步骤](PLAYTEST.md) · [开放协议](../PROTOCOL.md) · [完整验收清单](../GAME_DESIGN.md#prototype)

玩家包包含图形端和独立文字端，双方握手仍使用 `SkyOrigin/0.1`。图形端默认不启动好友发现。玩家可选择本机预览、公共 Nostr 中继、[自建 WSS 信令节点](../relay/README.md)或文件交换。仅公共发现支持双方自愿开启的公网地址探测。没有游戏数据中转或永久在线后台。

## 里程碑进度

| 设计阶段 | 本版已有 | 还需验证或实现 |
|---|---|---|
| P0 序章与单岛生活 | 已能离线完成第一局、写书、布置家园、运粮、安排值守 | 两种城市只对照了一条粮道，移动端仍需真机试玩 |
| P1 发现与访问 | 图形端与文字端互访、代管、按需看图、四端错时转发、本机及公共好友发现、可选信令 | 四台物理设备跨两个真实网络的接力测试，独立第三方互通 |
| P2 受邀小世界 | 创世、见证、申请确认与世界隔离 | 固定见证人失联后的换届、分票和密钥恢复 |
| P3 信物与离线来访 | 玉牌履约、居民经营、八印合领、异议复核、只读代管和本机回岛结算 | 岛主设备关机后的可写岛屿交接、断网分支合并 |
| P4 扩展世界 | 仍在设计阶段 | 生态、家庭、迁居、联盟与更多城市尚待玩法验证 |

## 功能与证据

本轮在 Windows 上构建并打包。62 项 Node 测试通过，桌面 1280×720 和竖屏 390×844 各检查 77 个画面。另有五种视口的离线操作流程和同一浏览器双窗口的存档冲突测试。名片定时转发使用真实时钟，两个进程均在首次发出 6 张名片后约 300 秒再发出 3 张，无重复或回送。截图与临时浏览器配置不进入发行包。

| 范围 | 当前可复验的行为 | 测试入口 |
|---|---|---|
| 序章和家园 | 《两只碗》、工作接力、水渠、两处扩张、同一湖区两种运粮方案、多阁楼、书架迁移和旧档读取 | `npm test`、`npm run test:browser` |
| 界面 | 两种尺寸的弹窗、可点击区域、相册、访客预览、云港、演练重载 | `npm run test:ui` |
| 双端互访 | 迁移红灯笼后核对布局、两端画布中的桥头灯笼与阁楼屋顶、空出的旧位置、拒绝与允许、访客移动、收藏、撤回和按需取图 | [network.mjs](../tests/network.mjs) |
| 自动发现 | 本机跨浏览器、核对身份、拒绝与取消、临时邀请、老友互选、双节点切换与重复消息过滤 | [协议与并发](../tests/find.test.mjs)、[本机](../tests/nearby.mjs)、[双节点](../tests/nostr.mjs) |
| 名片与协议 | 协议样例验签、缺证隔离、旧版与冲突、离线发现、首次和五分钟后转发 | [discovery.test.mjs](../tests/discovery.test.mjs)、[discovery.mjs](../tests/discovery.mjs)、[gossip.mjs](../tests/gossip.mjs) |
| 独立文字端 | 临时身份、双向明信片、阅读和撤回。只接收练习岛提议 | [reader.mjs](../tests/reader.mjs) |
| 指定代管 | 只读书架、可选公开相册、重启续读、离线重看、清理缓存、联网撤销 | [copies.mjs](../tests/copies.mjs)、[leases.test.mjs](../tests/leases.test.mjs) |
| 受邀小世界 | 四方创世、重复申请、竞争同一泊位或同一账号、撤销、退出、三票确认、存档独立 | [world.test.mjs](../tests/world.test.mjs)、[world.mjs](../tests/world.mjs) |
| 私聊与群聊 | 双方同意、会话重放、群主离线、环路去重、退群、移除、解散 | [talk.test.mjs](../tests/talk.test.mjs)、[chat.mjs](../tests/chat.mjs) |
| 玉牌 | 多手转赠、断线补传、争议与纠正、重复扣货防护、凭证冲突、定向分享收据 | [jade.test.mjs](../tests/jade.test.mjs)、[jade.mjs](../tests/jade.mjs) |
| 面包铺故事 | 三位演练角色独立签名、八张麦穗印、两次批量交付、四条剧情分支、从快照接续 | [bakery.test.mjs](../tests/bakery.test.mjs) |
| 离岛值守 | 64 组排班与前台逐分核对、保留承诺、断点恢复、日期跳变、双窗口、拒绝旧记录 | [duty.test.mjs](../tests/duty.test.mjs)、[duty.mjs](../tests/duty.mjs) |
| 居民开店 | 岛主与居民双签、拨货与留粮、拒绝超发、转赠、暂离看店、重连和停业 | [shop.test.mjs](../tests/shop.test.mjs)、[shop.mjs](../tests/shop.mjs) |
| 合领与核销 | 三端八印，木匠领 30 个、船夫领 50 个，保留末块、重传、报告差异、签名回复、丢失回执后重连 | [basket.test.mjs](../tests/basket.test.mjs)、[basket.mjs](../tests/basket.mjs) |
| 社区信令 | 入口样例、准入、节点身份、满载、续期、拒绝、撤销、跨窗口关停、多节点换路、独立登岛授权 | [relay.test.mjs](../tests/relay.test.mjs)、[relay-server.mjs](../tests/relay-server.mjs)、[relay.mjs](../tests/relay.mjs)、[relay-paths.mjs](../tests/relay-paths.mjs) |
| 四端名片 | 甲离线后乙丙接力，丁补证后只显示一个标记，无访问权。导出诊断、逐段比对四份报告并清空 | [route.mjs](../tests/route.mjs)、[route-report.test.mjs](../tests/route-report.test.mjs)、[check-route.mjs](../scripts/check-route.mjs) |
| 发行与升级 | 检查两个压缩包、校验值、节点解压启动和重复初始化。验证 v0.2.0 同路径升级保留身份、库存、私藏和照片 | [release.mjs](../tests/release.mjs)、[upgrade.mjs](../tests/upgrade.mjs) |

浏览器脚本在 Windows 上使用构建产物和隔离的测试配置。Chrome 159 和 Edge 159 均通过了同路径升级、离岛值守与多窗口存档验证。两种浏览器在同一台机器上通过真实 WebRTC 直连，验证了双图形端互访、图形与文字端互通、明信片、代管、聊天、玉牌、居民经营与入口换路。竖屏测试采用 390×844 视口和桌面浏览器内核。跨两张物理网络、移动真机、独立第三方团队的互通测试和对抗性审计尚未进行。完整回归命令见 [README](../README.md#开发与验证)。

## 好友发现验证范围

2026-12-17 在本机 Chrome 与 Edge 的独立资料中跑通了预览地址上的发现、申请、同意、互认和登岛。文件版的公共发现使用两台本机 TLS 测试节点，验证错误邀请码隔离、确认前不收集地址、拒绝、签名篡改、重复事件、单节点掉线、刷新后互选。单元测试覆盖双方同时申请、超时、资格核验及地址探测的四种开关组合。两版旧包升级使用全新测试账户并核对原公钥、书稿和相册。

对默认公网节点仅做了不含玩家资料的随机主题订阅，收到了订阅完成标记。未向第三方中继发布测试事件，未做真实跨网地址探测、传输或可用率评估。公共发现的线上成功率仍需真实网络下自愿联测。实现和验签字段见[连接前的好友发现](../PROTOCOL.md#find)。

## 消息格式

以下约定用于复现实验。开放协议中已有的握手、名片、聊天和明信片报文仍按原文处理。其余为本版主动协商的扩展。所有签名数组都使用紧凑 JSON、UTF-8 和 Ed25519，公钥、摘要、随机数和签名以无填充 Base64url 表示。下文以 P 表示协议标识，W 表示世界标识。消息采用 `protocol`、`worldId`、`type` 三个公共字段。请求由经过互认的有序通道传送。上限针对本次试玩，未来实现可能调整。

### 连接与互认

- [direct.ts](../src/net/direct.ts) 通过离线文件交换 `offer` 和 `answer`。签名数组为 `[P,W,type,key,islandId,ticket,to,services,sdp]`。提议的 `to` 为空串，应答沿用 16 字节随机票号并绑定发起人。文件最多 48,000 字节，包含候选网络地址。用户要先核对来源和公钥。
- 使用名为 `sky` 的可靠有序通道，`iceServers` 为空。建立通道后再双向交换 `hello`、`proof`。握手随机数每次重建。签名连接文件涵盖 SDP，协议里的 `proof` 本身没有再签连接指纹。
- 练习岛的 `member` 签名为 `[P,W,"member",key,islandId]`。互认或手动核对后才能登记。受邀世界只认用户已导入并验证的有效成员名单。
- [protocol.ts](../src/net/protocol.ts) 校验字段、世界、签名及版本。首轮最多转介五张他岛公开名片，之后每五分钟随机挑一个对端，最多再介绍三张。隐居停止发布本岛名片，封闭断开直连。已分享的名片可能仍被保存。

<a name="signal"></a>

### 自选信令和诊断

- [entry.ts](../src/relay/entry.ts) 实现[入口分享格式](../PROTOCOL.md#relay)与固定样例验签。公开入口同时核对签名名片，私发入口绑定收件人。每份至多 8 个节点，地址和公钥分别去重。分享期取 15 分钟和最早登记到期时间中的较短者。撤回发布递增序号的空表，传播期 30 分钟。到期或撤回后保留该对象的最高序号，同序号冲突暂停使用。
- [port.ts](../src/relay/port.ts) 将收藏、自动登记许可和本次接待的授权分开。严格直连不探测节点。玩家允许后才可登记，临时来访不自动收藏或登记。接待端核对分享对象和仍在运行的原登记会话。节点失联、关停或刷新后，旧授权不能直接套用到同地址的新会话。
- [wire.ts](../src/relay/wire.ts) 使用独立标识 S = `SkyOrigin/Signal-1`。客户端发 `probe`，携带新生成的 16 字节随机数 `client`。节点签署 `[S,"node",client,salt,id,"signal",ttl,capacity]`。客户端先用已核对的节点公钥验签，才发出登录签名 `[S,"login",id,client,salt,W,islandId,key]`。节点返回 `ready` 后可发送 `listen` 登记或续期，收到 `listening` 和到期秒数 `until`。节点只验证公钥控制权，会员资格由玩家端核验。
- [contact.ts](../src/relay/contact.ts) 的联系签名为 `[S,"knock",node,W,call,from,islandId,owner,target,permit,deadline]`。`call` 为一次性随机编号，`permit` 是入口签名，发起时有效期 90 秒。回复签名为 `[S,op,node,W,call,knock.signature,data]`。岛主先回复 `accept` 或 `decline`，两者数据均为空。允许后按次序传送原签名连接文件 `offer` 和 `answer`。明确拒绝终止本次尝试。故障只尝试访客选中的下一节点。每次新建通道重新互认，登岛另行征得同意。
- [server.mjs](../relay/server.mjs) 限制世界、账号、连接数、并发联系、流量和登记有效期，单条信令上限 65,536 字节。节点可以看到来源地址、身份、世界、联系双方和获准后的候选地址。它不接收聊天、书页、照片或店铺消息。测试在回环地址使用一次性证书，只有隔离的测试浏览器信任对应公钥。
- [metrics.ts](../src/net/metrics.ts) 将信令计数与最近 16 次直连分开。导出的 `SkyOrigin/ConnectionReport-1` 只含模式、阶段、传输类型、握手耗时、错误类别、应用消息数量、字节和名片统计。连接地址只在本地详情查看。物理设备试验步骤见[四端联调](PLAYTEST.md#route)。

### 访问、代管与照片

- [visit.ts](../src/net/visit.ts) 的 `visit/1` 使用 `request`、`denied`、`leave`、`move`、`part` 和 `albumChanged`。登岛获准后才传版本。版本签名为 `[P,W,"visit/1","edition",islandId,owner,seq,name,repaired,lofts,decor,books,recommendations]`。只传公开投影。访客移动传送目标道路节点，两端各自插值，居民与天气为本地表现。
- 书楼、景物、文章和推荐分别为 `[id,name,slot]`、`[slot,kind]`、`[id,loft,title,body]`、`[id,loft,sourceIsland,sourceOwner,article,blurb]`。不传物资、私藏目录、未发布正文、日记关联、玉牌和聊天。完整版本限 2 MiB，分块含 `seq,size,offset,data`，每块原始数据至多 12 KiB。
- [copies.ts](../src/net/copies.ts) 的 `copy/1` 授权签名为 `[P,W,"copy/1","permit",islandId,owner,keeper,reader,seq,edition,at]`。其中 `edition` 是书架版本签名，空串表示撤销。请求使用授权签名作为 `token`，回包为带该令牌的书架分块。每个授权覆盖一个代管人、一个读者和指定版本。
- 启用 `gallery/1` 时，在上述授权数组末尾追加原岛主签名的相册目录标识 `album`。每条请求或响应外层为 `gallery/1` 加 `token` 和 `body`，内层仍为原图的 `postcard/1` 报文。代管人只能转交已核验、与授权版本匹配的缓存，读者要自行验证原岛主的签名和图像摘要。
- [postcards.ts](../src/net/postcards.ts) 每个公开目录最多 64 项，静态 WebP 最多 4 MiB、边长最多 4096 像素，按哈希去重。本机每个来源最多保留 6 张已验证图片。清理图片保留目录与最高版本，收到新版后丢弃已撤条目。用户另存的图片无法远程删除。

### 成员、聊天与玉牌

- [rules.ts](../src/world/rules.ts) 定义 `SkyOrigin/Admission-1` 创世、签署、认领、撤销与退出。创世四方签齐，后续同一结果至少三份固定见证人签名。在 IndexedDB 中按世界、任期和高度锁定表决，同一窗口不能用旧历史覆盖已确认结果。每份世界记录最大 2 MiB。整套浏览器数据被回滚、见证密钥丢失、分票僵局和自动换届尚无恢复方案。
- [message.ts](../src/talk/message.ts) 与 [chats.ts](../src/talk/chats.ts) 分别负责签名和权限。私聊与直接邀请绑定当前连接的双方随机数。群正文绑定群主签名的名单版本与标识，转发保留作者原签名。历史正文不写入浏览器数据库。每次发言最多 4096 字节，群名单至多 128 人。
- [proof.ts](../src/jade/proof.ts) 将每一步签为 `[P,W,"jade/1",issuer,number,op,id,parent,from,to,text,amount]`。第一步的 `parent` 为空串，其余为上一步签名数组追加签名后的 SHA-256。接收方核对全部历史、持有人、相邻摘要与当前动作权限。每次按步骤发送，最多 120 步、512 KiB。库存和原件在同一份家园存档中保存，断线补传同一份凭证。
- [receipts.ts](../src/jade/receipts.ts) 的 `receipt/1` 定向分享签名为 `[P,W,"receipt/1",from,to,issuer,number,receipt.signature,done.signature,delivery?.signature ?? null]`。验证签收和核销相邻签名，选择附文时再校验对应交付。默认摘要只证明双方对特定交付摘要的签收和确认。收件人不能据此领取物资，系统不提供信用评分。
- [ledger.ts](../src/bakery/ledger.ts) 的演练使用独立签名域 `SkyOrigin/bakery-rehearsal/1`。本机三位模拟角色的密钥与账本单独保存。演练不产生正式交易、真实经过时间的证明或可写家园的代管权。

### 离岛值守与恢复

[shift.ts](../src/duty/shift.ts) 按家园前台的分钟边界推进同一套生产和运粮规则。时长为 60、180、420 或 1440 个岛上分钟。仅已学会的工序能排班，返回后恢复原来的分工。若选留饭，每天岛上 08:00、12:00 和 18:00 按每位值守居民 1 个面包计算。保留线取用户指定数和岛主未交货承诺数的较大者，店内备货独立核算。

[ledger.ts](../src/duty/ledger.ts) 的 D = `SkyOrigin/Duty-1`。岛主签署 `[D,"order",W,island,owner,seq,previous,id,at,plan,start,end]`。首单前序为空，后续绑定上一份回执签名。`at` 只作时间附注，`start` 与 `end` 是生产输入和预计结果的摘要，含钱包、店铺和行囊状态。手记不复制私人承诺正文。进入休眠暂停本岛并断开云港，返回后重新推演、核对摘要。

决定记录为 `[D,"receipt",order.signature,decision,flow]`。选择放弃时 `flow` 为空。先在 IndexedDB 同一个读写事务核对前序并保存最近 30 份回执，再把进度与库存一同写入家园。中途失败时，只为匹配的待结算订单补写一次。旧档缺少对应进度、签名错误或库存不符时停止写入和联机。整份浏览器数据被同时回滚仍超出本机防护范围。

<a name="shop"></a>

### 店铺签名与合领

1. [model.ts](../src/shop/model.ts) 以 `[P,W,"shop/1","appoint",island,owner,baker]` 作为任命内容。岛主签署后，桂婶追加岛主签名再签。居民的非导出私钥按世界、岛主、岛屿独立保存。店铺每次变动重新签署版本、营业状态、累计拨入和收回、架上库存、居民留粮、各印章的最新证据及冲突记录。累计拨入减去收回与交付必须等于店内存货，剩余物资要覆盖留粮和履约预留。
2. [counter.ts](../src/shop/counter.ts) 通过 `shop/1` 在已互认的玩家之间转交任命和凭证。每张麦穗印有独立编号，内层沿用 `jade/1` 的签名与持有权核对，在独立的账本里处理。居民可一次签发 1 至 8 张，每张 1 至 99 个面包。先写账再发送。转赠后，接收方需要已知店主的成员凭证。
3. [basket.ts](../src/shop/basket.ts) 让同一持有人可同时领取同一家店的 2 至 8 张。每条申请和交付都签署相同的清单文本，以 `合领/1 ` 开头，后接用英文逗号分隔、按印号排序的 `编号=数量`。每笔签收继续绑定对应交付的摘要。缺印、重复、总量被改、身份或阶段不一致时不整批入账。单张走 `step`，合领走 `basket`，按 [blocks.ts](../src/net/blocks.ts) 的顺序分块发送，最多 2 MiB。
4. 店主一端先保存整批交付并扣货，持有人一端收齐原件、逐张验签后一次入库。两端分别持久化，途中断线可能暂时只有一端更新。重连补传同一批凭证。持有人报告差异后，桂婶可签名补充说明，最终仍要持有人重新核对签收。冲突分支保留双方证据，游戏不自动裁决。
5. 看店仅允许已直连的顾客继续与居民办印，保持页面和设备运行。岛主自己的玉牌、聊天和新访客在暂离期间停止办理。联机八印场景从 120 个现货开始，终态为店里 40、木匠领取 30、船夫领取 50。第十章的五炉生产和两次用餐由本地故事单独复现。

## 运行边界

同一台设备、同一浏览器配置和相同打开路径最容易保持存档连续。重复窗口写入同一存档时会停写并提示重载。请避免并发打开同一角色。正式可写岛屿交接、长期离线收益、密钥恢复、见证换届和大规模并发仍待设计与验证。仅在可信测试组内使用。
