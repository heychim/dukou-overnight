# 第三方技术与参考来源

渡口自有部分采用根目录中的 GPL-3.0-only。下列独立分发的第三方材料保留原许可与版权声明。

| 随源码包提供 | 用途 | 来源与许可 |
| --- | --- | --- |
| Google YAMNet，MediaPipe Audio Classifier float32 v1 | 手机端声音分类，521 个类别 | [Google 固定版本模型](https://storage.googleapis.com/mediapipe-models/audio_classifier/yamnet/float32/1/yamnet.tflite) · [YAMNet 源码](https://github.com/tensorflow/models/tree/master/research/audioset/yamnet) · [随包 Apache-2.0 许可及版权声明](android/phone-body-sound/model/LICENSE) |
| Alpha Cephei `vosk-model-small-cn-0.22` | 在本机识别守夜候选人声的中文短句 | [官方模型表](https://alphacephei.com/vosk/models) · [模型下载来源与哈希](android/phone-body-sound/model/VOSK-NOTICE.txt) · [Apache-2.0 许可](android/phone-body-sound/model/VOSK-LICENSE.txt) |
| Jenwein 的 `mifit` 心率与认证模块，含采用自 kevinkwee 的 `Mi-Fitness-Sync` 的部分代码 | 可选的小米云心率接入 | [mifit](https://github.com/Jenwein/mifit) · [Mi-Fitness-Sync](https://github.com/kevinkwee/Mi-Fitness-Sync) · [固定版本及改动](gateway/src/services/heartCloud/vendor/SOURCE) · [MIT 许可](gateway/src/services/heartCloud/vendor/LICENSE) · [第三方声明](gateway/src/services/heartCloud/vendor/THIRD_PARTY_NOTICES) |

## 实现中用到的运行库与服务

Web 端使用 React、React DOM、Capacitor，构建使用 Vite 及其 React 插件。npm 根据锁文件安装依赖，许可随各自软件包提供。Android 使用 TensorFlow Lite、Vosk Android、JNA、Guava、AndroidX WorkManager、Health Connect 和 Capacitor，依赖版本见模块配置。自行发布含依赖的应用时也需随产物保留对应声明。[Web 依赖](package.json) · [Android 依赖](android/app/build.gradle) · [Vosk API](https://github.com/alphacep/vosk-api) · [Health Connect](https://developer.android.com/health-and-fitness/health-connect/features/sleep-sessions)

实际通话使用 ElevenLabs Scribe 和 TTS，以及宿主配置的对话模型。源码提供调用代码；账号、服务使用权和调用额度由部署者自己配置。[ElevenLabs 实时转写](https://elevenlabs.io/docs/eleven-api/guides/how-to/speech-to-text/realtime/server-side-streaming)

通话页的中文使用 Noto Serif CJK SC 2.002 的 Regular 和 Medium，从官方字库提取原版界面使用的字符。其余中文按需加载原前端采用的 Fontsource Noto Serif SC 5.3.1 字符分包。计时使用 IBM Plex Mono 400 的拉丁字形。字体均按 SIL OFL 1.1 分发。[Noto 官方版本](https://github.com/notofonts/noto-cjk/releases/tag/Serif2.002) · [Noto 许可](src/components/overnight/fonts/OFL-noto.txt) · [IBM Plex 许可](src/components/overnight/fonts/OFL-plex.txt)

## 实际参考与致谢

- 本地短句识别的增量处理参考 **Vosk Android SpeechService** 的边采集边解码方式，仍复用宿主原有麦克风；没有引入第二套采集服务。[实际参考源码](https://github.com/alphacep/vosk-api/blob/master/android/lib/src/main/java/org/vosk/android/SpeechService.java)

- Aria & Claude 的 **ai-hears-your-body** 为电话声音感知提供了实现思路。它对应本地声音观察交给对话的做法；中文语音转文字由上表的 Vosk 完成。[原项目](https://github.com/Aria-duet/ai-hears-your-body)
- **Oura** 的分期图层级与 **Sleep Cycle** 的夜间声音时间标记，是总结页实际采用的视觉参考。图表由渡口自行绘制，默认靛蓝纸纹由 SVG 程序生成，通话页使用渡口按参考生成的[雾蓝折光背景](src/components/overnight/night-refraction.webp)。[Oura 睡眠图](https://support.ouraring.com/hc/en-us/articles/4403155260307-Sleep-Graphs) · [Sleep Cycle 睡眠追踪](https://support.sleepcycle.com/hc/en-us/articles/7858653607580-About-Sleep-Tracking)
