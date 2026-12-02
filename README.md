# 渡口 · 同眠

同眠是一通可以一起睡着的电话。睡前聊天时能看到字幕和随声音起伏的声波；安静下来后，Android 手机在本地守夜。半夜再开口，交流从同一通电话接上。第二天，一页「昨夜，同眠」把睡眠、心率、声音和说过的话放回那一晚。

- **邀请与通话**　可以自己开启同眠，也可以接受聊天里的邀请再开始。通话时显示声波和实时字幕，往上滑就能回看前面说过的话。
- **本地守夜与唤回**　安静时在手机上识别声音和中文短句，无需持续上传音频。可以直接说话唤回，也能设置称呼。断网后仍可本地守夜，重连恢复交流时会带上当晚概况、监听缺口和刚说的那句话。主动安抚可以单独开关。
- **晨间总结**　分别展示同眠时长、实际监听和设备记录的睡眠。手表提供分期或心率时，可以查看各分期占比与夜间心率曲线；晚同步的数据会补回原来那一晚。
- **夜间拾音**　在时间轴上点开声音事件，可以回听仍可用的片段、直接收藏，或发到聊天。

<a href="docs/images/overnight-call.png"><img src="docs/images/overnight-call.png" width="240" alt="同眠通话中的声波、字幕和通话控制"></a>
<a href="docs/images/sleep-report.png"><img src="docs/images/sleep-report.png" width="240" alt="昨夜同眠的时长、睡眠分期图与占比"></a>
<a href="docs/images/heart-and-audio.png"><img src="docs/images/heart-and-audio.png" width="240" alt="夜间心率曲线、采样缺口和可回听的声音事件"></a>

*截图来自仓库自带的浏览器示例，使用虚构的睡眠、心率、字幕和合成音。点击图片可放大。*

## 本地体验

浏览器示例无需账号、麦克风或手表。安装 Node.js 22.12 或更高版本后运行以下命令。

```sh
git clone https://github.com/heychim/dukou-overnight.git
cd dukou-overnight
npm ci
npm test
npm run dev
```

打开终端显示的本机网址。第一页是虚构的「昨夜，同眠」。点击声音时间轴上的圆点可以听合成提示音，试试收藏、发到聊天，再删除候选录音。关闭总结后，首页能播放刚才保存的副本。首页还可以切换到「无设备数据」，或者在模拟通话里切到守夜、唤回、查看字幕历史和结束通话。本次演示的数据只存在浏览器内存里，刷新会重新开始。

第一次安装需要联网。示例运行时使用本地资源、模拟声波和字幕，麦克风、手表、账户和模型额度都用不上。静态发布用 `npm run build`；`npm run preview` 可以在本机查看构建结果。

## 接自己的设备

| 想用的部分 | 接入位置与条件 |
| --- | --- |
| 总结页、时间轴和心率图 | 从 [组件入口](src/index.js) 引入 `NightSummary`。传入结束记录 `initial`（id、startedAt、endedAt，毫秒时间戳）和 `onClose`、`onShown`。用 `configureOvernight` 提供个人 Gateway 或 `gateway.request(path, options)`，返回标准 `Response`。页面读取 `GET /api/nights/:id?chart=1`。可运行的接法见 [示例入口](example/App.jsx)。 |
| 生成同一份健康报告 | [report.js](gateway/src/services/nightRecords/report.js) 导出 `summarizeSleep` 和 `summarizeHeart`，可单独使用。前者接带时区的设备记录，后者接按时间排序、同时间戳已去重的心率点、统计区间与口径。默认只提供统计和分时概况，页面请求时加五分钟图。虚构输入见 [night.js](example/night.js)。 |
| 安静守夜、普通交流和唤回 | [Android 模块](android/app/) 复用同一个前台麦克风服务。YAMNet 辨声音类别，Vosk 在本地解短句。真实在线交流用部署者自己的 Gateway、对话服务和 ElevenLabs 配置；守夜与转回在线的实现见 [nightSession.js](gateway/src/services/phone/nightSession.js)。 |
| 个人设备的睡眠与心率 | Health Connect 按用户授权读取。手机品牌本身不能保证手表会写入哪些数据。没有分期就保留未知，没有心率样本就留空，设备迟到可以刷新同一晚。心率优先使用设备睡眠区间，缺少时按同眠起止。小米云心率接入可选。详见[设备说明](src/components/overnight/README.md)。 |

[Android 模块](android/app/build.gradle) 供有启动界面的 Capacitor 6 Android 宿主引入。宿主使用 JDK 17、Android SDK 35、最低 API 26，提供 Kotlin Android 插件和 `:capacitor-android`。在宿主的 `settings.gradle` 注册 `:dukou-overnight` 并将其 projectDir 指向本包的 `android/app`，在应用的 dependencies 加入 `implementation project(':dukou-overnight')`。保留相邻的 `android/phone-body-sound`。在 BridgeActivity 的 `onCreate` 中注册 `AndroidPhonePlugin` 和 `AndroidHealthConnectPlugin`。宿主按系统要求提供健康权限用途说明界面；只在用户开启功能时请求权限。可选的后台睡眠同步由宿主 Application 实现 `NightHealthAccess`，只为本用户信任的确切 HTTPS Gateway 返回凭据。心率由前台读取和同步。实际交流在开启通话后使用配置的语音和模型服务，密钥保存在部署者自己的服务端。

[Gateway 目录](gateway/src/services/)保留渡口的通话、夜间记录、晨间衔接与健康适配实现。整套在线服务需要宿主的鉴权、消息和收藏存储、健康数据库、设备管理、自主任务队列和模型调用接口。这里提供模块源码及接口用例，不能仅启动此目录就得到完整的渡口服务器。前端的 `gateway.baseUrl`、`adminToken` 由宿主在登录后传入；关闭 Gateway 收藏时，可提供 `gateway.saveLocalPickup(clip, actor, requestId)` 保存到宿主自己的收藏。业务层记录独立的引用，示例里的 Map 只供体验。应用内打开历史总结和一次性弹出的接法分别见 [NightHistory](src/components/overnightRecords/NightHistory.jsx) 和 [NightSummaryHost](src/components/overnightRecords/NightSummaryHost.jsx)。

## 验证

- `npm test` 覆盖跨午夜统计、分期和心率缺失、连续唤回交接与示例录音引用。
- `python3 -B test/night_storage.py` 用 SQLite 内存库运行实际归档逻辑，验证重复结束、晚到数据、保存与删除候选、聊天引用的生命周期。
- Android 宿主可运行 `:dukou-overnight:testDebugUnitTest`。附带的原生单测覆盖唤回意图、轻声音量处理和 PCM 封装。不同手机的后台保活、佩戴数据覆盖和轻声识别表现需用实机观察。

公开版已通过干净目录安装、前端构建、移动尺寸 Chromium 页面操作、4 个 JavaScript 用例、2 个 SQLite 用例、Android Java/Kotlin 源码编译和 3 个 JVM 单测。浏览器流程对外请求为零。整夜真机、真实 Health Connect / 小米账号和付费通话均待公开版实机验证。

## 授权

本仓库中渡口自有的代码、默认纸纹和示例采用 **GPL-3.0-only**。允许商用。对外交付受 GPL 覆盖的程序副本时，须履行 GPLv3 对许可声明及对应源码等的要求。自己内部运行或只提供远程服务，GPLv3 通常不会因此要求公开服务端修改。第三方模型和代码保留各自许可。详见 [LICENSE](LICENSE)、[第三方与参考来源](THIRD_PARTY.md) 和 [GNU 官方问答](https://www.gnu.org/licenses/gpl-faq.html#GPLRequireSourcePostedPublic)。

示例使用程序生成的底纹和合成数据。个人背景图片、原型文件、字体文件、聊天、录音、健康记录、数据库、凭据及其他私有项目均不随包分发。
