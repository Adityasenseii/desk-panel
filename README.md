# Desk panel 2.0

An Android app for a phone that stays on your desk. It has three screens:

- **Clock:** a large full-screen clock, shown at rest.
- **Home:** a big clock, panels for your gadgets, and quick modes.
- **Today:** calendar, headlines, markets and weather.

It controls a WLED strip with Hyperion screen sync, a Philips WiZ bulb, monitor brightness, and a Google TV projector. Voice starts with a wake word.

## What runs where

| Gadget | How the app controls it | Needs the PC hub? |
| --- | --- | --- |
| LED strip (WLED) | WLED's local API, directly from the phone | No |
| Screen sync (Hyperion) | Hyperion's JSON-RPC (port 8090) | No |
| Philips WiZ bulb | Local UDP on port 38899, directly from the phone. Also handles colour, white, brightness and scenes, so you don't need the WiZ app. | No (only when testing in a browser) |
| Acer monitor | DDC/CI over the display cable | Yes |
| Lumio Arc 7 (Google TV) | Cast for now playing, volume and media; Android TV remote for keys and power off | Yes |
| Calendar, weather, news, markets | iCal link, Open-Meteo, RSS, Yahoo Finance | No |

## 1. Start the PC hub

```
cd hub
pip install -r requirements.txt
python hub.py
```

It prints the hub address (your PC's IP), plus a link for testing in a browser.

- **Firewall:** allow Python on private networks when Windows asks.
- **Start with Windows:** put a shortcut to `pythonw hub.py` in `shell:startup`.
- **Jarvis's voice:** the hub also runs the Kokoro voice. After updating `hub.py`, run `pip install -r requirements.txt` again; the first start downloads the voice (about 120 MB).

## 2. Try it before installing (optional)

On the Mi 10 or the PC, open `http://<PC-IP>:8765` in Chrome. The app opens already connected to the hub, and everything except voice and keep-screen-on works.

## 3. Install the app

**Option A, GitHub.** Push this folder to a private repo's `main` branch. The **Build APK** workflow takes about 6 minutes. Then download `desk-panel.apk` from the repo's Releases page on the phone and open it.

**Option B, on your PC.** Needs Node 24, JDK 21 and the Android SDK:

```
npm install
npm run android:add
npm run android:build
```

**MIUI settings, once:**

- Apps › Desk panel › Battery saver › No restrictions
- Turn on Autostart
- Lock the app in Recents

## 4. Connect each gadget

In the app: Settings › Devices › **Find devices on my network**. This searches through the hub. Open each device, tap what was found, then **Test connection**. Fields save as you type.

**LED strip (WLED)**
- The address is the strip's IP, shown in the WLED app.
- Reserve a fixed IP for it in your router.

**Screen sync (Hyperion)**
- Use the IP of the PC running Hyperion. If that's the hub PC, tap **Same PC as the hub**.
- Port 8090. Add a token only if you turned on API authentication.
- Sync turns Hyperion's LED output on. Choosing a colour or effect turns it off and takes over the strip.

**Philips WiZ bulb**
- Set it up once in the WiZ app so it joins your Wi-Fi.
- In the WiZ app turn on **Settings › Security › Allow local communication**. Without this, the bulb ignores local control.
- Then tap **Find bulbs**, or type its IP.

**Acer monitor**
- Turn on **DDC/CI** in the monitor's on-screen menu.
- Connect it straight to the PC over HDMI or DisplayPort. Some docks and adapters block DDC.
- If you have more than one monitor, choose it under Detect monitors.

**Lumio Arc 7 projector**
- Turn it on with its remote, then pick it from the search results or type its IP (Settings › Network on the projector).
- Tap **Pair remote** and type the code shown on the projector. This enables the D-pad and Turn off.
- It still has to be turned on with its own remote: it is fully off on the network until then.

**Calendar**
- Use Google Calendar's secret iCal address (Settings › your calendar › Integrate calendar).

**Weather**
- Search for your city.

## 5. Voice assistant ("Jarvis")

Everything here is free. Settings › Voice:

**Wake word**
1. Turn on **Listen for the wake word** and allow the microphone. The wake word is **Jarvis**; **Hey Jarvis** is the most reliable.
2. Say "Jarvis". The **Heard** bar should pass the mark. Raise **Sensitivity** if it misses you, lower it if it triggers by itself.
3. Say "Jarvis", pause until the listening ring appears, then speak. Saying it in one breath ("Jarvis movie mode") won't wake it.
4. Optional: **Double clap** (two quick claps, then quiet) starts listening, gives the briefing or runs a mode. It works with the wake word off.

The wake word runs on the phone with openWakeWord: no account, nothing sent anywhere. Android's speech recognition then hears the command.

**Making plain "Jarvis" reliable.** The built-in model was trained on "Hey Jarvis", so plain "Jarvis" is caught about half the time. Train a model for "jarvis":
- On GitHub: Actions › **Train the "Jarvis" wake word** › Run workflow. It takes 2 to 4 hours, then commits `www/wake/jarvis.onnx` and builds a new APK. Install that APK.
- Or in Colab (faster on a GPU): https://github.com/alfiedennen/openwakeword-colab-2026, with `TARGET_PHRASE = ['jarvis']` and `MODEL_NAME = 'jarvis'`. Upload the `.onnx` to `www/wake/jarvis.onnx`.

**Jarvis's voice** (all free and local):
| Engine | Runs on | Notes |
| --- | --- | --- |
| Kokoro | The PC hub | Best quality. Install with `pip install -r requirements.txt`; the hub downloads the voice (about 120 MB) the first time. |
| Piper | The phone, offline | Settings › Voice › Piper › Download a voice (about 65 MB, once). |
| Phone voice | The phone | Android's own text-to-speech, the last fallback. |

**Best available** uses Kokoro when the laptop is on, Piper when it isn't. **Save common phrases to the phone** stores the Kokoro audio for frequent replies ("Lights off.", each mode name…), so those play instantly with the Kokoro voice even when the laptop is off. Try voices first in your browser: Kokoro at https://hf.co/spaces/hexgrad/Kokoro-TTS, Piper at https://rhasspy.github.io/piper-samples.

**Brain** (optional). Modes, lights, timers, reminders, tasks and the calendar work on the phone without one. A brain understands free wording, answers questions, remembers things you tell it, and can do several things in one sentence ("turn off the bulb and set the strip to blue"). It calls the panel's controls itself.
- **Gemini:** a free key from aistudio.google.com › Get API key.
- **My own AI server:** any OpenAI-compatible server, for example Ollama or LM Studio on the laptop (`http://192.168.101.200:11434/v1` with a tool-capable model such as `qwen3:8b`), or Groq's free tier. Hermes Agent's API server also works (port 8642, set `API_SERVER_ENABLED=true`, a key, and a host other than 127.0.0.1); it answers with its own memory and tools, but it doesn't use the panel's controls, so device commands still go through the phone.

**Conversation:** after a reply Jarvis keeps listening for a few seconds, so you can answer or ask more without the wake word. Say the wake word while he's talking to interrupt; tapping the screen also stops him.

**Jarvis speaks first** (Settings › Automations): a spoken heads-up before each event, a morning briefing the first time you tap the clock each morning ("brief me" works any time), and an evening suggestion such as "Shall I switch to movie mode?" that you answer yes or no.

Calendar: Settings › Today page › **Use the phone's calendar**. Events and reminders you add by voice go into your Google Calendar on the phone.

Things you can say:
- Modes: "movie mode", "focus", "lights off"
- Devices: "strip blue", "strip 40", "aurora", "screen sync off", "bulb warm", "bulb 30", "monitor 70", "volume 25", "pause"
- Calendar: "add a meeting with Rahul tomorrow at 4 pm", "what's on my calendar tomorrow", "what's next"
- Reminders: "remind me to call mom at 6", "remind me in 20 minutes to stretch"
- Timers and alarms: "10 minute timer", "cancel the timer", "set an alarm for 6:30 am"
- Tasks: "add buy milk to my list", "what's on my list", "mark buy milk as done"
- Day: "brief me", "weather", "news"
- With a brain: anything, such as "dim everything and put on something cosy" or "remember that my standup is at 10"

Keep the screen on and the app open (it is a desk panel). Android only lets an app use the microphone while it's on screen.

## Customising

- **Home screen:** choose up to 6 panels and their order, which modes appear (up to 4), clock options, and whether the Today page is on.
- **Modes:** add, rename or delete modes. For each one, set what the strip (leave, off, colour, effect, sync), bulb (leave, off, white, colour, scene), monitor and projector do, and whether it starts the focus timer.
- **Today page:** choose and order the sections, news feeds, market symbols, calendar and city.
- **Automations:** run a mode at sunset and at bedtime, and get a heads-up before events.
- **Display:** accent colour, soft fill or thin line for levels, idle timeout, night hours, tap-outside-to-close for popups, haptics, demo mode.

## Panels

- **Tap** a panel for its main action: strip or bulb on or off, start or pause the timer.
- **Drag across** it to set the level.
- **Hold** it, or tap ›, for all controls.
