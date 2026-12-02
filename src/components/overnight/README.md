# 同眠

同眠沿用渡口的电话。交谈时显示字幕，安静后由 Android 在手机上守夜，听到可能是在向对方说话时可以恢复交流。结束后可以回看本晚的交流、监听缺口、声音事件和仍可用的拾音。睡眠分期与夜间心率取自使用者授权的设备记录。

## 换一部手机或手表

接入真实通话需要 Android 客户端、个人 Gateway、自己的服务凭据，以及用户授予的麦克风和通知权限。健康接入可单独开启。

| 手头有什么数据 | 总结页能显示什么 |
| --- | --- |
| 只有 Android 手机，未连接穿戴设备或未开启健康读取 | 同眠起止、实际监听、缺口、当晚交流和已记录的声音事件。麦克风听了多久，单独显示为监听时长。 |
| 手表配套 App 能把睡眠写入 Android Health Connect，使用者已允许读取 | 设备提供哪些分期就显示哪些。仅标为睡着的时段可计入确认睡眠，分期保留为未细分。有未知区间时，总睡眠时长可以留空。设备晚些同步，重看或刷新同一晚即可。 |
| 有心率样本 | 优先按设备睡眠区间统计。缺少睡眠区间时用同眠起止，并在页面标出口径。若设备只同步了少量样本，按实有样本绘图；整段没有样本就显示无数据。 |
| 选择连接小米运动健康云端 | 可补充该账号可读取的心率样本。小米云适配器在此只提供心率；睡眠分期仍从 Health Connect 读取。 |

接入其他品牌时，先看配套 App 是否向 Health Connect 写入睡眠、分期和心率。这三种数据的覆盖可能不同。当前原生守夜链路面向 Android，iOS／Apple Health 尚未实现。[Android 睡眠数据说明](https://developer.android.com/health-and-fitness/health-connect/features/sleep-sessions)

## 运行时用到的技术

- **手机上的声音分类**使用 Google YAMNet 和 TensorFlow Lite，识别疑似鼾声、咳嗽、摩擦声等。模型输出是声音线索。随源码分发模型时，带上同目录的许可证。[YAMNet 上游](https://github.com/tensorflow/models/tree/master/research/audioset/yamnet) · [随附许可证](../../../android/phone-body-sound/model/LICENSE)
- **守夜时的中文短句识别**使用 Alpha Cephei 的 Vosk Android 和 `vosk-model-small-cn-0.22`。它复用电话麦克风的 PCM，在本地识别候选人声；渡口结合当前名称、自定义词和发言内容判断是否恢复交流。安静守夜无需持续上传音频或调用付费转写。这个中文模型使用 Apache-2.0。[Vosk 源码](https://github.com/alphacep/vosk-api) · [官方模型表](https://alphacephei.com/vosk/models) · [模型来源](../../../android/phone-body-sound/model/VOSK-NOTICE.txt) · [许可证](../../../android/phone-body-sound/model/VOSK-LICENSE.txt)
- **在线交流**沿用 Gateway 电话服务。当前用 ElevenLabs Scribe 实时转写、ElevenLabs TTS 合成语音，另用配置的对话模型生成回答。真实通话需要部署者自己的密钥、音色配置和相应调用额度。公开源码只提供接入代码。[ElevenLabs 实时转写](https://elevenlabs.io/docs/eleven-api/guides/how-to/speech-to-text/realtime/server-side-streaming)
- **睡眠与心率**通过 Android Health Connect 读取 `SleepSessionRecord` 和 `HeartRateRecord`。可选的小米云接入采用 Jenwein 的非官方 `mifit`，其中部分代码源于 `Mi-Fitness-Sync`。Gateway 的 `src/services/heartCloud/vendor/` 保留固定版本、修改说明和两份 MIT 版权声明；发布这部分代码时一并保留 `SOURCE`、`LICENSE`、`THIRD_PARTY_NOTICES`。[mifit 上游](https://github.com/Jenwein/mifit) · [Mi-Fitness-Sync](https://github.com/kevinkwee/Mi-Fitness-Sync)

## 设计参考与致谢

感谢 **Aria & Claude** 的 *ai-hears-your-body*，为渡口的电话声音感知提供了参考：手机在本地识别声音，再把观察交给对话。中文短句转写使用上面的 Vosk。[原项目](https://github.com/Aria-duet/ai-hears-your-body) · [作者说明](https://aria-duet.github.io/ai-hears-your-body/)

睡眠分期的层级和夜间录音的时间标记分别参考 Oura 与 Sleep Cycle。渡口自行绘制图表和默认靛蓝纸纹。通话页字体沿用原版字形，来源和许可见[第三方说明](../../../THIRD_PARTY.md)。[Oura 睡眠图](https://support.ouraring.com/hc/en-us/articles/4403155260307-Sleep-Graphs) · [Sleep Cycle 夜间录音](https://support.sleepcycle.com/hc/en-us/articles/7858653607580-About-Sleep-Tracking)

## 源码入口

通话界面在本目录，结束总结和拾音在 [overnightRecords](../overnightRecords/)。完整同眠还用到渡口的电话模块、[Android 原生守夜代码](../../../android/app/src/main/java/app/dukou/mobile/night/) 和 Gateway 的 `src/services/phone/`、`src/services/nightRecords/` 及健康存储。单独复制页面可以借用界面，要运行真实通话还需要这些配套代码。可用[虚构一晚的示例数据](../../../example/night.js)核对页面和交互，无需使用任何人的真实健康记录。
