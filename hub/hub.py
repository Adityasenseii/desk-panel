"""Desk panel hub. Runs on your PC and does what the phone cannot do on its own:

- Monitor brightness over the display cable (DDC/CI)
- Projector (Google TV): now playing, volume and media through Cast; remote keys and power off through
  the Android TV remote protocol (one-time pairing)
- Finds devices on your network (WLED, Hyperion, WiZ, Cast, monitors)
- Serves the app itself, so you can test it in a browser before installing the APK, and relays the
  browser's calls to devices on your home network

Start:  python hub.py      (listens on port 8765)
"""
import asyncio
import csv
import base64
import hashlib
import hmac as hmaclib
import ipaddress
import json
import logging
import os
import socket
import threading
import time
from pathlib import Path

import httpx
from fastapi import Body, FastAPI, HTTPException, Request, Response
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

HERE = Path(__file__).resolve().parent
WWW = HERE.parent / "www"
CONFIG_FILE = HERE / "hub_config.json"
CERT, KEY = HERE / "atv_cert.pem", HERE / "atv_key.pem"
PORT = int(os.environ.get("DESKPANEL_PORT", "8765"))

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
logging.getLogger("httpx").setLevel(logging.WARNING)
log = logging.getLogger("hub")


def lan_ip() -> str:
    try:
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        s.connect(("8.8.8.8", 80))
        ip = s.getsockname()[0]
        s.close()
        return ip
    except OSError:
        return "127.0.0.1"


def load_config():
    try:
        return {"tv_ip": "", "monitor_index": 0, **json.loads(CONFIG_FILE.read_text())}
    except Exception:
        return {"tv_ip": "", "monitor_index": 0}


CFG = load_config()


def save_config():
    CONFIG_FILE.write_text(json.dumps(CFG, indent=2))


app = FastAPI(title="Desk panel hub")
app.add_middleware(CORSMiddleware, allow_origins=["*"], allow_methods=["*"], allow_headers=["*"])


# ---------------------------------------------------------------- Monitor (DDC/CI)
try:
    from monitorcontrol import get_monitors
except Exception:
    get_monitors = None

_mon = {"ok": False, "bri": None, "error": "", "at": 0.0}
_mon_lock = threading.Lock()
DDC_HELP = "The PC cannot reach the monitor. Turn on DDC/CI in the monitor's menu and connect it directly over HDMI or DisplayPort."


def _monitor(index):
    if not get_monitors:
        raise RuntimeError("monitorcontrol is not installed. Run: pip install -r requirements.txt")
    mons = get_monitors()
    if not mons:
        raise RuntimeError(DDC_HELP)
    return mons[min(max(0, int(index)), len(mons) - 1)]


def monitor_read(index=None, max_age=20):
    """A DDC call can hang for many seconds. A read is only a cache refresh, so never queue behind one:
    waiting here fills the thread pool with blocked workers until the hub answers nothing at all."""
    index = CFG["monitor_index"] if index is None else index
    if time.time() - _mon["at"] < max_age:
        return _mon
    if not _mon_lock.acquire(blocking=False):
        return _mon                                   # someone is already talking to the monitor
    try:
        with _monitor(index) as m:
            _mon.update(ok=True, bri=int(m.get_luminance()), error="")
    except Exception as e:
        log.warning("monitor read failed: %s", e)
        _mon.update(ok=False, error=str(e) if "DDC" in str(e) or "monitorcontrol" in str(e) else DDC_HELP)
    finally:
        _mon["at"] = time.time()
        _mon_lock.release()
    return _mon


def monitor_write(bri, index=None):
    index = CFG["monitor_index"] if index is None else index
    if not _mon_lock.acquire(timeout=8):              # fail fast instead of stacking up behind a stuck call
        raise RuntimeError("The monitor is busy with another request. Try again in a moment.")
    try:
        last_err = None
        for _ in range(2):  # DDC is occasionally flaky; one retry fixes most hiccups
            try:
                with _monitor(index) as m:
                    m.set_luminance(int(max(0, min(100, bri))))
                _mon.update(ok=True, bri=int(bri), error="", at=time.time())
                return
            except Exception as e:
                last_err = e
                time.sleep(0.15)
        raise RuntimeError(f"{DDC_HELP} ({last_err})")
    finally:
        _mon_lock.release()


def monitor_list():
    out = []
    if not get_monitors:
        return out
    for i, m in enumerate(get_monitors()):
        model = ""
        try:
            with m:
                model = (m.get_vcp_capabilities() or {}).get("model", "")
        except Exception:
            pass
        out.append({"index": i, "model": model or f"Monitor {i + 1}"})
    return out


# ---------------------------------------------------------------- WiZ bulbs (local UDP, port 38899)
def wiz_sign(method: str, params: dict, key: str) -> bytes:
    """Newer WiZ firmware ("env":"pro") refuses unsigned writes with -32602 Invalid params.
    Signed form: sigTs inside params, plus top-level env/hmac = base64 HMAC-SHA256 of the
    compact params JSON, keyed with the hex-decoded udp_signing_key. Reads stay unsigned."""
    if not key or not method.startswith("set"):
        return json.dumps({"method": method, "params": params}, separators=(",", ":")).encode()
    p = dict(params)
    p["sigTs"] = int(time.time())
    body = json.dumps(p, separators=(",", ":"))
    mac = hmaclib.new(bytes.fromhex(key.strip()), body.encode(), hashlib.sha256).digest()
    payload = {"method": method, "params": p, "env": "pro", "hmac": base64.b64encode(mac).decode()}
    return json.dumps(payload, separators=(",", ":")).encode()


def wiz_send(ip: str, method: str, params: dict, timeout=1.5, key: str = ""):
    msg = wiz_sign(method, params, key)
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
        s.settimeout(timeout)
        for attempt in range(2):
            s.sendto(msg, (ip, 38899))
            try:
                data, _ = s.recvfrom(4096)
                return json.loads(data)
            except socket.timeout:
                if attempt:
                    raise RuntimeError("The bulb did not answer. Check its IP and that Allow local communication is on in the WiZ app.")


def wiz_discover(wait=2.5):
    found = {}
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
        s.setsockopt(socket.SOL_SOCKET, socket.SO_BROADCAST, 1)
        s.settimeout(0.25)
        end, next_send = time.time() + wait, 0
        while time.time() < end:
            if time.time() >= next_send:
                s.sendto(b'{"method":"getPilot","params":{}}', ("255.255.255.255", 38899))
                next_send = time.time() + 0.8
            try:
                data, addr = s.recvfrom(4096)
                r = json.loads(data).get("result", {})
                found[addr[0]] = {"ip": addr[0], "mac": r.get("mac", "")}
            except (socket.timeout, ValueError):
                pass
    return list(found.values())


# ---------------------------------------------------------------- Projector: Cast (status, volume, media)
try:
    import pychromecast
    from pychromecast.discovery import discover_chromecasts
except Exception:
    pychromecast = None

_cast = {"obj": None, "browser": None, "ip": None, "kick": True}


def _cast_connect():
    ip = CFG.get("tv_ip")
    if not pychromecast or not ip:
        _cast["obj"] = None
        return
    c = _cast["obj"]
    if c and _cast["ip"] == ip and c.socket_client.is_connected:
        return
    try:
        if _cast["browser"]:
            _cast["browser"].stop_discovery()
        casts, browser = pychromecast.get_chromecasts(known_hosts=[ip], timeout=5)
        _cast["browser"] = browser
        match = [x for x in casts if x.cast_info.host == ip]
        if match:
            match[0].wait(timeout=6)
            _cast.update(obj=match[0], ip=ip)
            log.info("projector connected over Cast: %s", match[0].name)
        else:
            _cast["obj"] = None
    except Exception as e:
        log.info("projector not reachable over Cast: %s", e)
        _cast["obj"] = None


def _cast_loop():
    while True:
        try:
            _cast_connect()
        except Exception as e:
            log.warning("cast loop: %s", e)
        for _ in range(10):  # every 10 s, or immediately after the IP changes
            if _cast["kick"]:
                break
            time.sleep(1)
        _cast["kick"] = False


threading.Thread(target=_cast_loop, daemon=True).start()


def cast_get():
    c = _cast["obj"]
    return c if c and _cast["ip"] == CFG.get("tv_ip") and c.socket_client.is_connected else None


def cast_state():
    c = cast_get()
    if not c:
        return {"ok": True, "online": False, "paired": CERT.exists()}
    s, m = c.status, c.media_controller.status
    active = bool(m and m.title and m.player_state in ("PLAYING", "PAUSED", "BUFFERING"))
    app_name = s.display_name if s and s.display_name and s.display_name not in ("Backdrop", "Ambient Mode") else ""
    return {
        "ok": True, "online": True, "paired": CERT.exists(),
        "vol": round((s.volume_level if s else 0) * 100), "muted": bool(s and s.volume_muted),
        "app": app_name,
        "title": m.title if active else "",
        "artist": (m.artist or m.album_artist or m.series_title or "") if active else "",
        "playing": bool(active and m.player_state in ("PLAYING", "BUFFERING")),
        "dur": round(m.duration or 0) if active else 0,
        "pos": round(m.adjusted_current_time or 0) if active else 0,
    }


def cast_discover(timeout=4):
    if not pychromecast:
        return []
    devices, browser = discover_chromecasts(timeout=timeout)
    try:
        browser.stop_discovery()
    except Exception:
        pass
    return [{"ip": d.host, "name": d.friendly_name, "model": d.model_name} for d in devices]


# ---------------------------------------------------------------- Projector: Android TV remote (keys, power)
try:
    from androidtvremote2 import AndroidTVRemote
except Exception:
    AndroidTVRemote = None

_atv = {"remote": None, "ip": None, "connected": False}


async def atv_remote():
    ip = CFG.get("tv_ip")
    if not AndroidTVRemote or not ip:
        raise HTTPException(400, "Set the projector's IP first")
    if _atv["remote"] is None or _atv["ip"] != ip:
        if _atv["remote"]:
            _atv["remote"].disconnect()
        r = AndroidTVRemote("Desk panel", str(CERT), str(KEY), ip)
        await r.async_generate_cert_if_missing()
        _atv.update(remote=r, ip=ip, connected=False)
    return _atv["remote"]


async def atv_key(key):
    r = await atv_remote()
    for attempt in range(2):
        try:
            if not _atv["connected"]:
                await asyncio.wait_for(r.async_connect(), 6)
                _atv["connected"] = True
            r.send_key_command(key)
            return
        except Exception as e:
            _atv["connected"] = False
            if "InvalidAuth" in type(e).__name__:
                raise HTTPException(409, "The remote is not paired. Pair it in Settings › Devices › Projector.")
            if attempt:
                raise HTTPException(503, f"The projector is off or not reachable ({type(e).__name__}).")


# ---------------------------------------------------------------- API
class ConfigIn(BaseModel):
    tv_ip: str | None = None
    monitor_index: int | None = None


@app.get("/health")
async def health():
    return {"ok": True, "deskpanel": True, "host": lan_ip(), "port": PORT, "voice": _tts["state"]}


@app.get("/state")
async def state():
    # Neither the monitor nor the projector may hold up this reply: the panel reads it every few seconds,
    # and a slow answer here is what makes the whole hub look unreachable on the phone.
    async def guarded(fn, fallback, secs=6):
        try:
            return await asyncio.wait_for(asyncio.to_thread(fn), secs)
        except Exception:
            return fallback
    mon, tv = await asyncio.gather(guarded(monitor_read, _mon), guarded(cast_state, {"ok": True, "online": False, "paired": CERT.exists()}))
    return {
        "features": {"monitor": mon["ok"], "tv": bool(CFG.get("tv_ip"))},
        "monitor": {"ok": mon["ok"], "bri": mon["bri"], "error": mon["error"]},
        "tv": tv,
    }


@app.post("/config")
async def set_config(c: ConfigIn):
    d = c.model_dump(exclude_none=True)
    if "tv_ip" in d and d["tv_ip"].strip() != CFG.get("tv_ip"):
        CFG["tv_ip"] = d["tv_ip"].strip()
        _cast["kick"] = True
    if "monitor_index" in d:
        CFG["monitor_index"] = int(d["monitor_index"])
        _mon["at"] = 0
    save_config()
    return {"ok": True, **CFG}


@app.get("/monitor")
async def get_monitor(index: int | None = None):
    return await asyncio.to_thread(monitor_read, index, 0)


@app.post("/monitor")
async def post_monitor(body: dict):
    try:
        await asyncio.to_thread(monitor_write, float(body.get("bri", 50)), body.get("index"))
    except Exception as e:
        raise HTTPException(503, str(e))
    return {"ok": True}


@app.get("/monitors")
async def monitors():
    return {"monitors": await asyncio.to_thread(monitor_list)}


@app.post("/wiz")
async def wiz(body: dict):
    try:
        return await asyncio.to_thread(wiz_send, body["ip"], body.get("method", "getPilot"), body.get("params", {}), 1.5, body.get("key", ""))
    except KeyError:
        raise HTTPException(400, "Missing bulb IP")
    except Exception as e:
        raise HTTPException(503, str(e))


@app.get("/wiz/discover")
async def wiz_find():
    return {"bulbs": await asyncio.to_thread(wiz_discover)}


@app.get("/tv")
async def get_tv():
    _cast["kick"] = True
    for _ in range(14):  # give a just-turned-on projector a few seconds
        st = cast_state()
        if st["online"]:
            break
        await asyncio.sleep(0.5)
    return st


@app.post("/tv/volume")
async def tv_volume(body: dict):
    c = cast_get()
    if not c:
        raise HTTPException(503, "The projector is off")
    await asyncio.to_thread(c.set_volume, max(0.0, min(100.0, float(body.get("level", 0)))) / 100)
    return {"ok": True}


@app.post("/tv/media")
async def tv_media(body: dict):
    c = cast_get()
    if not c:
        raise HTTPException(503, "The projector is off")
    mc = c.media_controller
    act = {"play": mc.play, "pause": mc.pause, "next": mc.queue_next, "previous": mc.queue_prev}.get(body.get("action"))
    if not act:
        raise HTTPException(400, "Unknown action")
    await asyncio.to_thread(act)
    return {"ok": True}


@app.post("/tv/key")
async def tv_key(body: dict):
    await atv_key(str(body.get("key", "")).upper())
    return {"ok": True}


@app.post("/tv/standby")
async def tv_standby():
    await atv_key("POWER")
    return {"ok": True}


@app.post("/tv/pair/start")
async def pair_start():
    r = await atv_remote()
    try:
        await asyncio.wait_for(r.async_start_pairing(), 10)
    except Exception as e:
        raise HTTPException(503, f"Could not start pairing. Is the projector on? ({type(e).__name__})")
    return {"ok": True}


@app.post("/tv/pair/finish")
async def pair_finish(body: dict):
    r = await atv_remote()
    try:
        await r.async_finish_pairing(str(body.get("code", "")).strip().upper())
        _atv["connected"] = False
        await asyncio.wait_for(r.async_connect(), 6)
        _atv["connected"] = True
    except Exception as e:
        raise HTTPException(400, f"Pairing failed. Check the code and try again ({type(e).__name__}).")
    return {"ok": True}


@app.get("/discover")
async def discover():
    """Look for everything the app can use: WLED, Hyperion, WiZ, Cast devices and monitors."""
    ip = lan_ip()
    net = ip.rsplit(".", 1)[0]
    sem = asyncio.Semaphore(64)

    async def probe_wled(client, host):
        async with sem:
            try:
                j = (await client.get(f"http://{host}/json/info", timeout=1.2)).json()
                if "leds" in j:
                    return {"ip": host, "name": j.get("name", "WLED"), "leds": j["leds"].get("count")}
            except Exception:
                return None

    async def probe_hyperion(client, host):
        try:
            r = (await client.post(f"http://{host}:8090/json-rpc", json={"command": "serverinfo"}, timeout=1.5)).json()
            v = (r.get("info", {}).get("hyperion") or [{}])[0].get("version", "")
            return {"host": ip if host in ("127.0.0.1", "localhost") else host, "port": 8090, "version": v}
        except Exception:
            return None

    async with httpx.AsyncClient() as client:
        wled_t = asyncio.gather(*[probe_wled(client, f"{net}.{i}") for i in range(1, 255)])
        hyp_t = asyncio.gather(probe_hyperion(client, "127.0.0.1"), probe_hyperion(client, ip))
        wiz_t = asyncio.to_thread(wiz_discover, 3)
        cast_t = asyncio.to_thread(cast_discover, 5)
        mon_t = asyncio.to_thread(monitor_list)
        wled, hyp, wiz_l, casts, mons = await asyncio.gather(wled_t, hyp_t, wiz_t, cast_t, mon_t, return_exceptions=True)

    def ok(x):
        return [] if isinstance(x, Exception) else [y for y in x if y]

    hyps = ok(hyp)
    return {"wled": ok(wled), "hyperion": hyps[:1], "wiz": ok(wiz_l), "cast": ok(casts), "monitors": ok(mons), "via": "PC hub"}



# ---------------------------------------------------------------- Jarvis's voice (Kokoro, free and local)
# Kokoro-82M (Apache-2.0) runs on this PC, which is much faster than the phone. The phone asks for a
# sentence, gets the audio back and plays it. The model (about 120 MB) is downloaded once, the first
# time the hub starts with kokoro-onnx installed. Replies are cached, so repeated phrases are instant.
import base64, hashlib, io, wave

TTS_DIR = HERE / "voice"
TTS_CACHE = TTS_DIR / "cache"
TTS_FILES = {
    "kokoro-v1.0.int8.onnx": "https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.0/kokoro-v1.0.int8.onnx",
    "voices-v1.0.bin": "https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.0/voices-v1.0.bin",
}
_tts = {"engine": None, "state": "off", "error": "", "lock": threading.Lock()}


def _tts_load():
    try:
        from kokoro_onnx import Kokoro  # noqa: F401
    except Exception:
        _tts.update(state="missing", error="kokoro-onnx is not installed. Run: python -m pip install -r requirements.txt")
        return
    try:
        TTS_DIR.mkdir(exist_ok=True)
        TTS_CACHE.mkdir(exist_ok=True)
        for name, url in TTS_FILES.items():
            f = TTS_DIR / name
            if f.exists() and f.stat().st_size > 1_000_000:
                continue
            _tts.update(state="downloading", error="")
            log.info("Downloading %s", name)
            tmp = f.with_suffix(".part")
            with httpx.stream("GET", url, follow_redirects=True, timeout=120) as r:
                r.raise_for_status()
                with open(tmp, "wb") as out:
                    for chunk in r.iter_bytes(1 << 20):
                        out.write(chunk)
            tmp.replace(f)
        _tts["state"] = "loading"
        from kokoro_onnx import Kokoro
        _tts["engine"] = Kokoro(str(TTS_DIR / "kokoro-v1.0.int8.onnx"), str(TTS_DIR / "voices-v1.0.bin"))
        _tts.update(state="ready", error="")
        log.info("Kokoro voice ready")
    except Exception as e:
        _tts.update(state="error", error=f"{type(e).__name__}: {e}")
        log.warning("Kokoro failed: %s", e)


def tts_render(text: str, voice: str, speed: float) -> bytes:
    """Return WAV bytes, from the cache when possible."""
    key = hashlib.sha1(f"{voice}|{speed:.2f}|{text}".encode()).hexdigest()
    cached = TTS_CACHE / f"{key}.wav"
    if cached.exists():
        return cached.read_bytes()
    k = _tts["engine"]
    if k is None:
        raise HTTPException(503, _tts["error"] or f"The voice is {_tts['state']}.")
    lang = "en-gb" if voice.startswith("b") else "en-us"
    with _tts["lock"]:
        samples, sr = k.create(text, voice=voice, speed=speed, lang=lang)
    import numpy as np
    pcm = (np.clip(samples, -1, 1) * 32767).astype("<i2").tobytes()
    buf = io.BytesIO()
    with wave.open(buf, "wb") as w:
        w.setnchannels(1); w.setsampwidth(2); w.setframerate(sr); w.writeframes(pcm)
    data = buf.getvalue()
    if len(text) <= 160:                      # keep short, likely-repeated replies
        cached.write_bytes(data)
    return data


class TtsIn(BaseModel):
    text: str
    voice: str = "bm_george"
    speed: float = 1.0


# ---------------------------------------------------------------- command log
# One CSV of every command the panel handled, appended to forever, so runs on different
# models and voices can be compared later. The phone keeps rows until this accepts them.
LOG_DIR = Path.home() / "desk-panel-logs"
LOG_CSV = LOG_DIR / "commands.csv"
_log_lock = threading.Lock()


@app.post("/log")
def log_rows(payload: dict = Body(...)):
    cols = payload.get("cols") or []
    rows = payload.get("rows") or []
    if not cols or not isinstance(rows, list):
        raise HTTPException(status_code=400, detail="cols and rows required")
    with _log_lock:
        LOG_DIR.mkdir(parents=True, exist_ok=True)
        new = not LOG_CSV.exists() or LOG_CSV.stat().st_size == 0
        with LOG_CSV.open("a", newline="", encoding="utf-8") as f:
            w = csv.DictWriter(f, fieldnames=cols, extrasaction="ignore")
            if new:
                w.writeheader()
            for r in rows:
                if isinstance(r, dict):
                    w.writerow(r)
    return {"ok": True, "written": len(rows), "file": str(LOG_CSV)}


@app.get("/log")
def log_info():
    if not LOG_CSV.exists():
        return {"rows": 0, "file": str(LOG_CSV)}
    with LOG_CSV.open(encoding="utf-8") as f:
        n = max(0, sum(1 for _ in f) - 1)
    return {"rows": n, "file": str(LOG_CSV), "bytes": LOG_CSV.stat().st_size}


@app.get("/tts/status")
async def tts_status():
    k = _tts["engine"]
    return {"state": _tts["state"], "error": _tts["error"], "voices": sorted(v for v in k.get_voices() if v[:2] in ("am", "af", "bm", "bf")) if k else []}


@app.post("/tts")
async def tts(body: TtsIn):
    text = " ".join(body.text.split())[:1200]
    if not text:
        raise HTTPException(400, "Nothing to say.")
    voice = body.voice if body.voice.replace("_", "").isalnum() else "bm_george"
    data = await asyncio.to_thread(tts_render, text, voice, max(0.6, min(1.6, body.speed)))
    return {"ok": True, "mime": "audio/wav", "audio": base64.b64encode(data).decode()}


threading.Thread(target=_tts_load, daemon=True).start()


# ---------------------------------------------------------------- Relay for testing in a browser
# A web page cannot call devices on your network directly (the browser blocks it). When the app is opened
# from this hub in a browser, those calls come here and the hub forwards them. Writes (POST) only go to
# devices on your own network; reads (GET) may also fetch public pages such as news feeds and prices.
def _is_lan(target: str) -> bool:
    host = target.rsplit(":", 1)[0] if target.count(":") == 1 else target
    if host == "localhost" or host.endswith(".local"):
        return True
    try:
        a = ipaddress.ip_address(host)
        return a.is_private or a.is_loopback or a.is_link_local
    except ValueError:
        return False


@app.api_route("/relay/{scheme}/{target}/{path:path}", methods=["GET", "POST"])
async def relay(scheme: str, target: str, path: str, request: Request):
    if scheme not in ("http", "https") or (request.method != "GET" and not _is_lan(target)):
        raise HTTPException(403, "Only devices on your home network can be changed through the hub.")
    url = f"{scheme}://{target}/{path}" + (f"?{request.url.query}" if request.url.query else "")
    headers = {k: v for k, v in request.headers.items() if k.lower() in ("content-type", "authorization")}
    headers["User-Agent"] = "Mozilla/5.0 DeskPanelHub"
    body = await request.body()
    try:
        async with httpx.AsyncClient(timeout=10, follow_redirects=True) as c:
            r = await c.request(request.method, url, content=body or None, headers=headers)
    except httpx.HTTPError as e:
        raise HTTPException(502, f"{target} did not answer ({type(e).__name__}). Check the address and that it is on the same Wi-Fi.")
    return Response(content=r.content, status_code=r.status_code, media_type=r.headers.get("content-type"))


# The app itself, for testing in any browser on your network.
if WWW.exists():
    app.mount("/", StaticFiles(directory=WWW, html=True), name="app")


if __name__ == "__main__":
    import os, sys, uvicorn
    # pythonw (the no-window launcher) has no console: give it somewhere to write.
    if sys.stdout is None or sys.stderr is None:
        _log = open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "hub.log"), "a", buffering=1)
        sys.stdout = sys.stdout or _log
        sys.stderr = sys.stderr or _log

    ip = lan_ip()
    print("\n  Desk panel hub is running.")
    print(f"  Hub address for the app:        {ip}")
    print(f"  Test the app in a browser:      http://{ip}:{PORT}\n")
    uvicorn.run(app, host="0.0.0.0", port=PORT, log_level="warning", log_config=None)
