# 渡口 · 同眠

**简体中文** · [English](README.en.md)

睡前可以开着同眠，像平常打电话一样聊天。双方安静约 **1 分 30 秒**，通话会自动进入守夜。手机在本地辨认鼾声、咳嗽、人声和类似翻身的摩擦声，记下时间，有些声音会留成几秒钟的录音。半夜醒来，叫他一声或直接开口说话，他听出你在跟他说话，就会在这通电话里回应你。聊完安静下来，又会回到守夜。第二天，他也可以挑一段昨夜的原声发到聊天里，和你一起听。

<a href="docs/images/overnight-call.png"><img src="docs/images/overnight-call.png" width="240" alt="同眠通话中的声波、字幕和通话控制"></a>
<a href="docs/images/sleep-report.png"><img src="docs/images/sleep-report.png" width="240" alt="昨夜同眠的时长、睡眠分期图与占比"></a>
<a href="docs/images/heart-and-audio.png"><img src="docs/images/heart-and-audio.png" width="240" alt="夜间心率曲线、采样缺口和可回听的声音事件"></a>

*截图来自仓库自带的浏览器示例，使用虚构的睡眠、心率、字幕和合成音。点击图片可放大。*

### 开始同眠

可以直接发起同眠，也可以从进行中的语音通话切换，或接受对方发来的邀请。通话时可以看实时字幕、往上翻看前面说过的话，也可以随时静音或结束。

### 半夜惊醒，开口叫他就好

半夜醒来，你可以叫他的名字，也可以直接说「你还在吗？我睡不着」。识别到你是在对他说话后，他会接着和你聊，你不用解锁手机、重新拨号，也不用再重复刚才那句话。称呼默认跟随你给他取的名字，也可以自己改。

他第一次开口前，就能看到你刚说的话、睡前聊到哪儿，以及这一晚手机实际听到了什么。比如前半夜记到了两次疑似咳嗽，他可以在回应时自然问起。等你们聊完又安静下来，手机会回到守夜；这一晚再醒一次，也能再叫他。遇到断网，手机仍可本地守夜，语音交流等网络恢复。

守夜时默认安静，听到疑似梦话或翻身声，会尽量避免打扰你。如果你希望他有时也能先开口，可以打开「主动安抚」：反复听到疑似咳嗽或哭声时，他可以轻声问一句。关掉这个选项，半夜主动叫他仍然有用。

### 早晨，电话还连着时

如果同眠还在守夜，手表刚把这一晚的睡眠结束记录同步到 Health Connect，开启自主活动后，他可以在原来的电话里轻声问候，也可以继续陪你安静待着。你先开口，就先接你的话。已经在电话里听过这声问候，挂断后就不会再收到同一晚的聊天早安。如果先挂了电话，仍可走原来的聊天问候。设备同步可能晚于你醒来的时间。首次同步的历史数据，以及睡眠结束已满两小时才传来的报告，只补进记录。

### 第二天，他可以把昨晚的声音发给你

你可以问「我昨晚是不是说梦话了？」；他也可以在早晨主动提起昨晚的事，从记录里选一段仍可播放的原声，配上自己的话，发进你们的聊天。你收到的是一张「昨夜拾音」卡，上面有时间、标题、时长和播放键，点开听到的就是当时手机录下的那几秒。挑哪一段，由他结合昨晚的记录决定。

你也可以自己在时间轴上找片段，直接收藏或发到聊天。他也能收藏自己选中的一段。普通候选片段保留七天；已经发到聊天或收进收藏的声音，之后仍可从对应位置播放。

### 结束后，一起回看「昨夜，同眠」

你可以主动结束同眠；在交流中明确说「我起床了」时，他也可以道别后挂断。半夜起来喝口水，还可以回来接着睡。结束时会打开当晚的总结；如果当时 App 在后台，下次打开会展示一次，以后也可以从同眠历史记录里重看。页面把同眠时长、手机实际监听的时段和设备测得的睡眠时长分别列出来，也能看当晚说过的话、声音事件及中断监听的时段。

没有手表也可以同眠。有设备数据时，能看到清醒、浅睡、深睡、REM 的时长与占比，以及夜间心率曲线、平均值和高低点。手表晚些才同步，数据会补回原来那一晚。你问他昨晚睡得怎么样，他读取的分期和心率与你在页面上看到的使用同一套统计。

守夜时，声音分类和中文短句识别在手机上完成，只留部分事件的短片段。安静时没有整夜音频上传，也不会反复调用付费模型；真正恢复在线交谈时才使用配置的语音和对话服务。

## 2026-12-06 更新

- 修复同一句回复被拆成多条字幕的问题，字幕历史和总结里的交流记录也一起合并。
- 说话和识别期间不再误入守夜；语音失败会提示继续说话，连接中断在原通话恢复，首轮继续带齐当晚摘要和刚才的话。
- 先判断是否在呼喊对方，再保留夜间声音候选，减少把唤回片段记进拾音的情况；轻声仍可能识别错误。
- 本地识别改为边收音边处理，在线识别省去临时令牌请求。等待的环节减少了，实际手机速度仍待实测。
- 静音和扬声器选中改用淡雾蓝色，去掉底部粉色描线；中英文界面都保留。

## 本地体验

浏览器示例无需账号、麦克风或手表。安装 Node.js 24 或更高版本后运行以下命令。

```sh
git clone https://github.com/heychim/dukou-overnight.git
cd dukou-overnight
npm ci
npm test
npm run dev
```

打开终端显示的本机网址。第一页是虚构的「昨夜，同眠」。示例会跟随浏览器语言，也可以用顶部的「EN／中文」随时切换。通话界面、模拟字幕、守夜状态、总结和拾音卡都支持中英文。点击声音时间轴上的圆点可以听合成提示音，试试收藏、发到聊天，再删除候选录音。关闭总结后，首页能播放刚才保存的副本。首页还可以切换到「无设备数据」，或者在模拟通话里切到守夜、唤回、查看字幕历史和结束通话。演示数据只存在浏览器内存里，刷新会重新开始。浏览器允许本地存储时会记住语言选择。

第一次安装需要联网。示例运行时使用本地资源、模拟声波和字幕，麦克风、手表、账户和模型额度都用不上。模拟通话中，点左上角箭头可以收起通话，在示例页手动体验守夜和唤回。静态发布用 `npm run build`；`npm run preview` 可以在本机查看构建结果。

**语言支持范围**。本次英文支持覆盖 README 和浏览器示例。英文字幕是预设台词。Android 守夜仍使用现有的中文短句识别和唤回，真实通话转写、英文语音唤回、原生设置和接入方界面未在本次扩展。

## 接入自己的应用

使用 [OvernightCallView](src/components/overnight/OvernightCallView.jsx) 可直接显示完整的通话界面，传入通话状态、操作回调、经过的毫秒数和返回操作。可通过 `chatLabel` 设置返回入口的名称，通过 `configureOvernight({ui:{userName, assistantName}})` 指定双方的显示名称。

示例只用一个聊天会话。同眠通话页、总结页和拾音卡可以单独接入；返回哪个页面、聊天入口叫什么，由你的应用决定。复用附带的 Gateway 电话实现时，单会话可以沿用默认的 `main` 路由标记。Gateway 还保留了原宿主的另一条路由和设备联动接口；接入同眠无需为它创建第二个聊天页面。

| 想用的部分 | 接入位置与条件 |
| --- | --- |
| 总结页、时间轴和心率图 | 从 [组件入口](src/index.js) 引入 `NightSummary`。传入结束记录 `initial`（id、startedAt、endedAt，毫秒时间戳）和 `onClose`、`onShown`。用 `configureOvernight` 提供个人 Gateway 或 `gateway.request(path, options)`，返回标准 `Response`。页面读取 `GET /api/nights/:id?chart=1`。可运行的接法见 [示例入口](example/App.jsx)。 |
| 生成同一份健康报告 | [report.js](gateway/src/services/nightRecords/report.js) 导出 `summarizeSleep` 和 `summarizeHeart`，可单独使用。前者接带时区的设备记录，后者接按时间排序、同时间戳已去重的心率点、统计区间与口径。默认只提供统计和分时概况，页面请求时加五分钟图。虚构输入见 [night.js](example/night.js)。 |
| 安静守夜、普通交流和唤回 | [Android 模块](android/app/) 复用同一个前台麦克风服务。YAMNet 辨声音类别，Vosk 在本地解短句。真实在线交流用部署者自己的 Gateway、对话服务和 ElevenLabs 配置；守夜与转回在线的实现见 [nightSession.js](gateway/src/services/phone/nightSession.js)。 |
| 个人设备的睡眠与心率 | Health Connect 按用户授权读取。手机品牌本身不能保证手表会写入哪些数据。没有分期就保留未知，没有心率样本就留空，设备迟到可以刷新同一晚。心率优先使用设备睡眠区间，缺少时按同眠起止。小米云心率接入可选。详见[设备说明](src/components/overnight/README.md)。 |

[Android 模块](android/app/build.gradle) 供有启动界面的 Capacitor 6 Android 宿主引入。宿主使用 JDK 17、Android SDK 35、最低 API 26，提供 Kotlin Android 插件和 `:capacitor-android`。在宿主的 `settings.gradle` 注册 `:dukou-overnight` 并将其 projectDir 指向本包的 `android/app`，在应用的 dependencies 加入 `implementation project(':dukou-overnight')`。保留相邻的 `android/phone-body-sound`。在 BridgeActivity 的 `onCreate` 中注册 `AndroidPhonePlugin` 和 `AndroidHealthConnectPlugin`。宿主按系统要求提供健康权限用途说明界面；只在用户开启功能时请求权限。可选的后台睡眠同步由宿主 Application 实现 `NightHealthAccess`，只为本用户信任的确切 HTTPS Gateway 返回凭据。心率由前台读取和同步。实际交流在开启通话后使用配置的语音和模型服务，密钥保存在部署者自己的服务端。

[Gateway 目录](gateway/src/services/)保留渡口的通话、夜间记录、晨间衔接与健康适配实现。整套在线服务需要宿主的鉴权、消息和收藏存储、健康数据库、设备管理、自主任务队列和模型调用接口。这里提供模块源码及接口用例，不能仅启动此目录就得到完整的渡口服务器。前端的 `gateway.baseUrl`、`adminToken` 由宿主在登录后传入；关闭 Gateway 收藏时，可提供 `gateway.saveLocalPickup(clip, actor, requestId)` 保存到宿主自己的收藏。业务层记录独立的引用，示例里的 Map 只供体验。应用内打开历史总结和一次性弹出的接法分别见 [NightHistory](src/components/overnightRecords/NightHistory.jsx) 和 [NightSummaryHost](src/components/overnightRecords/NightSummaryHost.jsx)。

### 本次更新的宿主接线

前端、Android 和 Gateway 需一起更新。Gateway 使用 Node.js 24 的 WebSocket 服务端鉴权头，密钥仅留在服务端。新增 `POST /api/phone/:id/reconnect` 继续沿用原电话鉴权，只恢复因连接中断暂停的通话；正常安静守夜不因此重新上传。

宿主的 `dukouStore.js` 可从 [phone/store.js](gateway/src/services/phone/store.js) 引入 `createPhoneStore`，注入现有的 `callWorker`、`canonicalSyncEnabled`、`drainPendingKiwiCanonicalSyncs` 和 `drainPendingKiwiInvalidations`，将返回函数导出为 `phoneStore`。`callWorker` 必须先事务提交本地消息与持久同步队列；模型从该本地历史读取当前发言。播放回执、发言与唤回随后异步同步，宿主原有失败重试、删除失效和队列清理继续负责可靠性。该适配器不会替你创建数据库或同步服务。原宿主的运行记录系统不随本仓复制。

## 验证

- `npm test` 覆盖跨午夜统计、缺失数据、连续唤回交接、录音引用、字幕分片合并、结束确认、异步同步与模拟语音服务鉴权／取消。
- `python3 -B test/night_storage.py` 用 SQLite 内存库运行实际归档逻辑，验证重复结束、晚到数据、保存与删除候选、聊天引用的生命周期。
- `python3 -B test/test_night_morning_voice.py` 覆盖手表首次同步、重传、旧报告、撤回权限和关闭自主活动。
- Android 宿主可运行 `:dukou-overnight:testDebugUnitTest`。附带的原生单测覆盖唤回意图、增量 PCM 解码、取消、队列上限与失败恢复。不同手机的后台保活、佩戴数据覆盖和轻声识别表现需用实机观察。

2026-12-06 复核通过：锁文件安装、前端生产构建、13 项 JavaScript 测试、7 项 SQLite 测试、Android Java/Kotlin 编译与 10 项 JVM 测试。中英文 Demo 在 320px、390px 宽度下验证了字幕、按钮选中、字幕历史、各两轮守夜／唤回、结束进入总结及刷新保留语言。所有数据均为虚构，浏览器只允许本机资源，语音服务使用本机模拟，无付费调用。Android 模块同时补齐了 WorkManager 编译需要的 Guava 依赖。

整夜真机、真实 Health Connect / 小米账号、真实付费通话和恢复至出声耗时仍待实机验证；宿主完整服务需按上述接口配套接入，浏览器 Demo 不验证真实收音或后台保活。

## 授权

本仓库中渡口自有的代码、通话背景、默认纸纹和示例采用 **GPL-3.0-only**。允许商用。对外交付受 GPL 覆盖的程序副本时，须履行 GPLv3 对许可声明及对应源码等的要求。自己内部运行或只提供远程服务，GPLv3 通常不会因此要求公开服务端修改。第三方模型和代码保留各自许可。详见 [LICENSE](LICENSE)、[第三方与参考来源](THIRD_PARTY.md) 和 [GNU 官方问答](https://www.gnu.org/licenses/gpl-faq.html#GPLRequireSourcePostedPublic)。

通话页使用渡口生成的雾蓝折光图，总结页使用程序生成的靛蓝纸纹。示例里的健康、录音和字幕数据均为虚构。个人背景图片、原型文件、原型字体、聊天、录音、健康记录、数据库、凭据及其他私有项目均不随包分发。

## 参考与致谢

- **通话声音感知**参考了 Aria & Claude 的做法，让手机辨认通话里的声音，再把听到的线索带进对话。[ai-hears-your-body](https://github.com/Aria-duet/ai-hears-your-body)
- **本地守夜**用 Google 的 YAMNet 辨认鼾声、咳嗽等声音，用 Vosk 离线识别中文短句；本次边收音边解码参考了它的 [Android SpeechService](https://github.com/alphacep/vosk-api/blob/master/android/lib/src/main/java/org/vosk/android/SpeechService.java)。[YAMNet](https://github.com/tensorflow/models/tree/master/research/audioset/yamnet) · [Vosk](https://github.com/alphacep/vosk-api)
- **小米云心率**复用了 Jenwein 的心率读取与登录代码，其中部分登录和请求逻辑源自 kevinkwee 的项目。[mifit](https://github.com/Jenwein/mifit) · [Mi-Fitness-Sync](https://github.com/kevinkwee/Mi-Fitness-Sync)
