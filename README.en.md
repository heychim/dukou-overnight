# Dukou · Overnight

[简体中文](README.md) · **English**

Start an overnight call and talk the way you normally would before bed. After about **a minute and a half of quiet**, the call goes into quiet watch. Your phone recognizes sounds locally, such as snoring, coughing, speech or the rustle of turning over. It records when they happened and keeps a few seconds of audio for some events.

If you wake up in the middle of the night, say something and your companion can answer on the same call. When it gets quiet again, the phone goes back to keeping watch. In the morning, your companion can send you a clip from the night before so you can listen together.

<a href="docs/images/overnight-call.png"><img src="docs/images/overnight-call.png" width="240" alt="Overnight call with a waveform, captions, and call controls"></a>
<a href="docs/images/sleep-report.png"><img src="docs/images/sleep-report.png" width="240" alt="Morning report with sleep durations and a breakdown of sleep stages"></a>
<a href="docs/images/heart-and-audio.png"><img src="docs/images/heart-and-audio.png" width="240" alt="Overnight heart-rate trend, sampling gaps, and playable sound events"></a>

*These screenshots show the Chinese interface with fictional sleep, heart-rate and caption data, plus synthesized audio. Click any image to enlarge it.*

### Start an overnight call

Start an overnight call directly, switch to Overnight during a voice call, or accept an invitation from your companion. You can read live captions, scroll back through the conversation, mute your microphone, or hang up at any time.

### If you wake up in the middle of the night

Say your companion’s name, or ask something like 「你还在吗？我睡不着」 (“Are you still there? I can’t sleep”). When the phone recognizes that you’re speaking to your companion, the conversation resumes on the same call without unlocking your phone, redialing, or repeating yourself. The wake phrase follows the name you chose for your companion by default. You can change it in the call settings.

Before replying, your companion can see what you just said, where the conversation left off, and what the phone picked up that night. If the phone recorded two possible coughs earlier, for example, your companion can ask how you’re feeling. Once it gets quiet, the phone goes back to keeping watch. You can speak up again later that night. If you lose your connection, quiet watch continues on the phone and the conversation can resume when you reconnect.

Quiet watch stays silent by default and tries to avoid disturbing you if it hears possible sleep talking or movement. Optional proactive comfort lets your companion check in softly after repeated possible coughing or crying. Speaking to your companion still works with this option off.

### Good morning, while the call is still connected

With proactive activity enabled, a watch can sync a fresh sleep-end record to Health Connect while the call is in quiet watch. Your companion can then say good morning on the same call or choose to stay quiet. If you speak first, your companion listens to you first. Once you’ve heard an in-call greeting, hanging up won’t trigger another greeting in chat that morning. If the call ends first, a greeting can still come through chat.

Your device may sync after you’ve already woken up. Historical records from a first sync and reports that arrive two hours or more after sleep ends only update the night’s record.

### Listen back to a sound from last night

Ask, “Did I talk in my sleep last night?” Your companion can also bring it up in the morning and send a playable clip with a message. A Night Clip card shows the time, title, duration, and a play button. The clip contains those few seconds originally recorded on the phone. Your companion chooses which clip to share based on the night’s record.

You can also find clips on the timeline and save them or send them to chat yourself. Your companion can save selected clips, too. Unshared candidate clips are kept for seven days. Copies sent to chat or saved to your collection remain playable from those places.

### Review your night

End the call whenever you like. If you make it clear during the conversation that you’re up for the day, your companion can say goodbye and hang up. You can get up for a glass of water and come back to the same call.

After the call ends, **Last night together** opens with a summary. If the app was in the background, it shows the summary once when you next open the app. You can revisit it later from your overnight history. The report shows the call duration, the periods when the phone was listening, and device-measured sleep separately. It also includes conversation, sound events, and gaps in listening.

A watch is optional. When device data is available, the report shows time and percentages for awake, light, deep, and REM sleep, plus the heart-rate trend, average, and high and low readings. Late device data can update the same night. Your companion reads sleep stages and heart rate from the same calculations used in the report.

Quiet watch classifies sounds and recognizes short Mandarin phrases on the phone. It keeps only short clips of selected events. The app doesn’t upload a full night of audio or repeatedly call paid models during quiet watch. It uses your configured voice and chat services when conversation resumes online.

## Update — December 6, 2026

- Keep pieces of the same spoken reply together in live captions, caption history, and the overnight report.
- Avoid entering quiet watch while speech is being processed. A failed reply now lets you keep talking; a lost connection recovers within the same call, preserving the night summary and your latest words.
- Check for wake-up speech before saving night sound candidates, reducing accidental pickups of you calling your companion. Quiet speech can still be misrecognized.
- Decode local speech during capture and remove the extra token request before reconnecting online speech recognition. These remove waiting steps; actual device speedups have not yet been measured.
- Selected mute and speaker buttons now use a subtle blue tint without the pink underline. Both interface languages are preserved.

## Try the browser demo

The demo needs no account, microphone, or watch. Install Node.js 24 or newer, then run:

```sh
git clone https://github.com/heychim/dukou-overnight.git
cd dukou-overnight
npm ci
npm test
npm run dev
```

Open the local URL printed in your terminal. The demo starts on a sample sleep report and follows your browser’s language preference. Use **EN** or **中文** at the top to switch languages, including the report, call controls, sample captions, quiet-watch state, and clip cards.

Tap a sound marker on the timeline to play a synthesized tone. Try saving it or sending it to the demo chat, then deleting the original candidate. Close the report to play the saved copies on the demo home screen. You can also try the report without device data or start a simulated overnight call. In the call, use the back arrow to open the demo chat, where you can simulate quiet watch or speaking again and resume the call. Open caption history to read the earlier lines.

The first dependency install needs internet access. The running demo uses local assets and scripted captions, with no real calls or paid model usage. A refresh resets the sample night and its clips. Your language choice is saved in the browser when local storage is available. Use `npm run build` for a static build and `npm run preview` to check it locally.

**Language support.** English covers this README and the browser demo. The Android quiet-watch recognizer and voice wake-up still use the existing Mandarin model. The English demo captions are scripted. Real call transcription, English voice wake-up, native settings, and host-app strings have not been extended by this update.

## Integrate with your own app

[OvernightCallView](src/components/overnight/OvernightCallView.jsx) renders the complete overnight call screen. Pass in the call state, control callbacks, elapsed time in milliseconds, and a back action. Set `chatLabel` to name the destination of the back button. Use `configureOvernight({ui:{userName, assistantName}})` to set the participants’ display names.

The demo uses one conversation. The call screen, report, and clip card can be integrated separately, and your app chooses where the back button goes. A single-conversation integration can keep the default `main` route tag. The Gateway modules also contain a secondary route and device hooks from the original host. A second chat screen is optional.

| Feature | Integration |
| --- | --- |
| Sleep report, timeline, and heart-rate chart | Import `NightSummary` from the [component entry point](src/index.js). Pass the completed record as `initial` with `id`, `startedAt`, and `endedAt` (millisecond timestamps), plus `onClose` and `onShown`. Use `configureOvernight` to connect your Gateway or provide `gateway.request(path, options)` that returns a standard `Response`. The report calls `GET /api/nights/:id?chart=1`. See the [working example](example/App.jsx). |
| Reuse the sleep and heart-rate calculations | [report.js](gateway/src/services/nightRecords/report.js) exports `summarizeSleep` and `summarizeHeart`. The former takes time-zone-aware device records. The latter takes time-ordered heart-rate samples with duplicate timestamps removed, the reporting interval, and the basis for that interval. The default output contains summary statistics and hourly trends. The report also requests a five-minute chart. See [example data](example/night.js). |
| Quiet watch, conversation, and voice wake-up | The [Android module](android/app/) reuses a single foreground microphone service. YAMNet classifies sounds and Vosk recognizes short Mandarin phrases on the device. Real conversation uses your own Gateway, chat service, and ElevenLabs setup. See [nightSession.js](gateway/src/services/phone/nightSession.js). |
| Sleep and heart rate from a personal device | Health Connect reads data with the user’s permission. Coverage depends on what the watch and its companion app write. Unreported stages stay unknown, missing heart-rate samples stay blank, and late syncs can update the same night. Heart rate uses the device’s sleep interval when available and the call interval otherwise. Xiaomi Cloud heart rate is optional. See the [device notes (Chinese)](src/components/overnight/README.md). |

### Android host setup

The [Android module](android/app/build.gradle) is designed for a Capacitor 6 Android host with its own launcher screen. The host uses JDK 17, Android SDK 35 with a minimum API of 26, the Kotlin Android plugin, and `:capacitor-android`.

In the host’s `settings.gradle`, include `:dukou-overnight` and point its `projectDir` to this repository’s `android/app`. Add `implementation project(':dukou-overnight')` to the host app’s dependencies. Keep `android/phone-body-sound` beside `android/app`. Register `AndroidPhonePlugin` and `AndroidHealthConnectPlugin` in your `BridgeActivity`’s `onCreate`.

Provide the system-required screen that explains why the app requests health permissions, and request them when the user enables the feature. For optional background sleep sync, the host `Application` implements `NightHealthAccess` and supplies credentials only for the exact HTTPS Gateway trusted by that user. The app reads and syncs heart rate in the foreground. Actual conversation uses the configured voice and model services after a call starts. Store service keys on your server.

### Gateway setup

The [Gateway directory](gateway/src/services/) contains the call, overnight records, morning follow-up, and health adapters. To run real calls, connect these modules to your host’s authentication, message and collection storage, health database, device management, proactive task queue, and model API. The repository includes module source and interface examples. A full Dukou server requires those host services.

The host supplies `gateway.baseUrl` and `adminToken` after login. If you disable Gateway-managed collections, implement `gateway.saveLocalPickup(clip, actor, requestId)` to save clips in your own collection. Shared and saved copies are tracked separately from the original candidate. The demo uses an in-memory map for this flow. See [NightHistory](src/components/overnightRecords/NightHistory.jsx) for opening past reports and [NightSummaryHost](src/components/overnightRecords/NightSummaryHost.jsx) for the one-time summary.

### Host integration for this update

Update the frontend, Android module, and Gateway together. The Gateway uses Node.js 24 WebSocket authentication headers; API keys stay on the server. The new `POST /api/phone/:id/reconnect` keeps your existing call authentication and only resumes calls interrupted by a connection failure. Quiet watch does not restart uploads on its own.

Your host’s `dukouStore.js` can import `createPhoneStore` from [phone/store.js](gateway/src/services/phone/store.js), pass in its existing `callWorker`, `canonicalSyncEnabled`, `drainPendingKiwiCanonicalSyncs`, and `drainPendingKiwiInvalidations`, and export the returned function as `phoneStore`. The worker must commit local messages and the durable outbox in one transaction before returning. Build the model context from that local history. Playback receipts, user speech, and wake-up turns then sync in the background; your host remains responsible for retrying pending work, invalidating deleted records, and cleaning up the queue. This adapter does not create a database or a sync service. The original host’s runtime diagnostics are not bundled here.

## Verification

- `npm test` covers cross-midnight statistics, missing data, context across repeated wake-ups, clip references, joined captions, end-call confirmation, asynchronous replication, and mock speech-service authentication and cancellation.
- `python3 -B test/night_storage.py` uses in-memory SQLite to exercise duplicate call ends, late device data, clip deletion, and chat references.
- `python3 -B test/test_night_morning_voice.py` covers first sync, repeated delivery, old reports, withdrawn permissions, and disabled proactive activity.
- An Android host can run `:dukou-overnight:testDebugUnitTest` to check wake intent, incremental PCM decoding, cancellation, queue limits, and failure recovery.

Verified on December 6, 2026: installation from the lockfile, a production build, 13 JavaScript tests, 7 SQLite tests, Android Java/Kotlin compilation, and 10 JVM tests. Both demo languages were checked at 320px and 390px widths, covering captions, selected controls, caption history, two quiet-watch/wake-up cycles per language, ending a call into the report, and retaining the language after a refresh. All test data was fictional. The browser was restricted to local resources, speech services were mocked locally, and no paid calls were made. The Android module also now declares the Guava dependency needed to compile WorkManager.

Full-night physical-device testing, real Health Connect and Xiaomi accounts, paid calls, and time to first audio still need device testing. The full host service must be integrated through the interfaces above; the browser demo does not verify real microphone capture or background reliability.

## License

Dukou’s own code, call background, default paper texture, and examples are **GPL-3.0-only**. Commercial use is allowed. When you distribute a copy of a GPL-covered program, follow the GPLv3 requirements for license notices and corresponding source. Private use or providing access over a network generally does not require releasing server-side changes under GPLv3. Third-party code and models keep their original licenses. See [LICENSE](LICENSE), [third-party notices](THIRD_PARTY.md), and the [GNU GPL FAQ](https://www.gnu.org/licenses/gpl-faq.html#GPLRequireSourcePostedPublic).

The call uses a blue refraction background and the report uses a generated indigo paper texture. Demo health data, clips, and captions are fictional. Personal backgrounds, prototypes, prototype fonts, chats, recordings, health records, databases, and credentials are excluded from this release.

## Credits

- **Sound awareness during calls** draws on Aria & Claude’s [ai-hears-your-body](https://github.com/Aria-duet/ai-hears-your-body), which inspired recognizing sound on the phone and bringing those observations into the conversation.
- **On-device quiet watch** uses Google’s [YAMNet](https://github.com/tensorflow/models/tree/master/research/audioset/yamnet) for sound classification and [Vosk](https://github.com/alphacep/vosk-api) for offline recognition of short Mandarin phrases. Incremental decoding during capture follows the approach in Vosk’s [Android SpeechService](https://github.com/alphacep/vosk-api/blob/master/android/lib/src/main/java/org/vosk/android/SpeechService.java).
- **Xiaomi Cloud heart rate** reuses sign-in and heart-rate code from Jenwein’s [mifit](https://github.com/Jenwein/mifit), with parts of the sign-in and request logic originating in kevinkwee’s [Mi-Fitness-Sync](https://github.com/kevinkwee/Mi-Fitness-Sync).
