"""TRIBE v2 attention scorer (advisory, optional sidecar).

Runs Meta's TRIBE v2 (CC BY-NC 4.0) on a rendered video and returns a
*predicted brain-response* curve. It is a proxy for moment-to-moment
engagement, not a measurement of real viewers: use it to spot flat
stretches before publishing, never as a pass/fail gate.

POST /score {"path": "/app/data/videos/x.mp4"} -> JSON report
GET  /health
Only files under TRIBE_ALLOWED_ROOT (default /app/data) are accepted.
"""
import json
import os
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

ROOT = os.path.realpath(os.environ.get("TRIBE_ALLOWED_ROOT", "/app/data"))
CACHE = os.environ.get("TRIBE_CACHE", "/cache")
TR = float(os.environ.get("TRIBE_TR_SECONDS", "1.49"))
MAX_BODY = 4096

_model = None
_lock = threading.Lock()


def model():
    global _model
    if _model is None:
        from tribev2 import TribeModel  # heavy import, load once
        _model = TribeModel.from_pretrained("facebook/tribev2", cache_folder=CACHE)
    return _model


def seg_start(seg, i):
    for name in ("start", "onset", "t0"):
        v = getattr(seg, name, None)
        if v is None and isinstance(seg, dict):
            v = seg.get(name)
        if isinstance(v, (int, float)):
            return float(v)
    return i * TR


def score(path):
    import numpy as np

    import shutil
    import tempfile

    m = model()
    # The data folder is mounted read-only and TRIBE writes its audio/frames
    # next to the input, so work on a private copy.
    work = tempfile.mkdtemp(prefix="tribe-")
    try:
        local = os.path.join(work, "input" + os.path.splitext(path)[1])
        shutil.copyfile(path, local)
        events = m.get_events_dataframe(video_path=local)
        preds, segments = m.predict(events=events)
    finally:
        shutil.rmtree(work, ignore_errors=True)
    return _report(preds, segments)


def _report(preds, segments):
    import numpy as np

    preds = np.asarray(preds, dtype="float64")  # (timesteps, vertices)
    if preds.ndim != 2 or preds.shape[0] < 2:
        raise ValueError(f"unexpected prediction shape {preds.shape}")
    # z-score each vertex over time, then average: how strongly this moment
    # drives the cortex relative to the rest of the same video.
    sd = preds.std(axis=0)
    sd[sd == 0] = 1.0
    z = (preds - preds.mean(axis=0)) / sd
    raw = np.abs(z).mean(axis=1)
    ranks = raw.argsort().argsort()
    pct = (ranks / max(len(raw) - 1, 1) * 100).round(1)
    times = [round(seg_start(s, i), 2) for i, s in enumerate(list(segments)[: len(raw)])]
    times += [round(i * TR, 2) for i in range(len(times), len(raw))]

    curve = [{"t": times[i], "score": float(pct[i])} for i in range(len(raw))]
    dips, run = [], []
    for point in curve:
        if point["score"] <= 20:
            run.append(point)
            continue
        if len(run) >= 2:
            dips.append({"start": run[0]["t"], "end": round(run[-1]["t"] + TR, 2)})
        run = []
    if len(run) >= 2:
        dips.append({"start": run[0]["t"], "end": round(run[-1]["t"] + TR, 2)})
    first10 = [p["score"] for p in curve if p["t"] < 10]
    return {
        "engine": "tribev2",
        "license": "CC BY-NC 4.0",
        "kind": "predicted-brain-response-proxy",
        "timesteps": len(curve),
        "hookScore": round(sum(first10) / len(first10), 1) if first10 else None,
        "dips": dips,
        "curve": curve,
    }


class Handler(BaseHTTPRequestHandler):
    def _send(self, code, obj):
        body = json.dumps(obj).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        if self.path == "/health":
            return self._send(200, {"ok": True, "loaded": _model is not None})
        self._send(404, {"error": "not found"})

    def do_POST(self):
        if self.path != "/score":
            return self._send(404, {"error": "not found"})
        length = int(self.headers.get("Content-Length") or 0)
        if length <= 0 or length > MAX_BODY:
            return self._send(400, {"error": "bad body"})
        try:
            req = json.loads(self.rfile.read(length))
            path = os.path.realpath(str(req.get("path", "")))
        except Exception:
            return self._send(400, {"error": "bad json"})
        if not path.startswith(ROOT + os.sep) or not os.path.isfile(path):
            return self._send(400, {"error": "path must be an existing file under the data folder"})
        if not _lock.acquire(timeout=1):
            return self._send(429, {"error": "busy"})
        try:
            return self._send(200, score(path))
        except Exception as exc:  # report, never crash the server
            return self._send(500, {"error": f"{type(exc).__name__}: {exc}"[:500]})
        finally:
            _lock.release()

    def log_message(self, fmt, *args):
        print("[tribe]", fmt % args, flush=True)


if __name__ == "__main__":
    ThreadingHTTPServer(("0.0.0.0", int(os.environ.get("PORT", "8090"))), Handler).serve_forever()
