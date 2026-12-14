import http.server, json, subprocess, urllib.parse, sys
STATE = {}   # applied parameter changes, replayed onto the defaults by cfgtool
import re, os
MARKER = b"M50-PMU-FIRMWARE/rev-e-f/1"
LOGS = {"LOG000.CSV": b"ms,rpm\n0,0\n50,812\n", "LOG001.CSV": b"ms,rpm\n" + b"100,900\n" * 3000, "LOG002.CSV": b"ms,rpm\n0,0\n"}
CURRENT = "LOG002.CSV"
PARKED = {"v": True}
NAMES = {}
def run(extra):
    args = [f"{k}={v}" for k, v in {**STATE, **extra}.items()]
    out = subprocess.run(["./cfgtool"] + args, capture_output=True, text=True).stdout.splitlines()
    return json.loads(out[0]), json.loads(out[1])
class H(http.server.BaseHTTPRequestHandler):
    def log_message(self, *a): pass
    def send(self, code, body, ctype="application/json"):
        b = body.encode(); self.send_response(code); self.send_header("Content-Type", ctype); self.send_header("Content-Length", str(len(b))); self.end_headers(); self.wfile.write(b)
    def do_GET(self):
        p = urllib.parse.urlparse(self.path).path
        if p in ("/config", "/"):
            return self.send(200, open("config.html").read(), "text/html")
        if p == "/cfg":
            _, g = run({})
            for k, v in NAMES.items():
                arr, i = ("on", int(k[2:])) if k.startswith("no") else (("in", int(k[2:])) if k.startswith("ni") else ("iu", int(k[2:])))
                g[arr][i] = v
            return self.send(200, json.dumps(g))
        if p == "/fw":
            return self.send(200, json.dumps({"version": "pmu_rev_e mock", "slot": "app0", "max": 1310720, "allowed": int(PARKED["v"]),
                                              "sd": 1, "current": CURRENT, "logs": [{"n": n, "s": len(b)} for n, b in LOGS.items()]}))
        if p == "/log":
            q = dict(urllib.parse.parse_qsl(urllib.parse.urlparse(self.path).query))
            if q.get("pin") != "1234":
                return self.send(200, json.dumps({"error": "wrong PIN"}))
            if not PARKED["v"]:
                return self.send(200, json.dumps({"error": "switch the ignition off, stop the engine and the car first"}))
            b = LOGS.get(q.get("f", ""))
            if b is None:
                return self.send(404, "not found", "text/plain")
            self.send_response(200); self.send_header("Content-Type", "text/csv"); self.send_header("Content-Length", str(len(b)))
            self.send_header("Content-Disposition", 'attachment; filename="%s"' % q["f"]); self.end_headers(); self.wfile.write(b); return
        if p == "/api":
            return self.send(200, json.dumps({"rpm": 0}))
        self.send(404, "{}")
    def do_POST(self):
        n = int(self.headers.get("Content-Length", 0)); raw = self.rfile.read(n)
        if self.path.startswith("/update"):
            q = dict(urllib.parse.parse_qsl(urllib.parse.urlparse(self.path).query))
            fn = re.search(rb'filename="([^"]*)"', raw)
            if q.get("pin") != "1234":
                return self.send(200, json.dumps({"error": "wrong PIN (5 wrong tries lock it for a minute)"}))
            if not PARKED["v"]:
                return self.send(200, json.dumps({"error": "switch the ignition off, stop the engine and the car first"}))
            if not fn or not fn.group(1).endswith(b".bin"):
                return self.send(200, json.dumps({"error": "choose the firmware .bin file"}))
            if MARKER not in raw:
                return self.send(200, json.dumps({"error": "that file isn't M50 PMU firmware (the dash display has its own)"}))
            return self.send(200, json.dumps({"ok": True, "bytes": len(raw)}))
        body = raw.decode()
        if self.path.startswith("/log/delete"):
            q = dict(urllib.parse.parse_qsl(body))
            if q.get("pin") != "1234":
                return self.send(200, json.dumps({"error": "wrong PIN"}))
            if q.get("all") == "1":
                gone = [k for k in LOGS if k != CURRENT]
            else:
                if q.get("f") == CURRENT:
                    return self.send(200, json.dumps({"error": "that log is being written now"}))
                gone = [q.get("f")] if q.get("f") in LOGS else []
            for k in gone: LOGS.pop(k)
            return self.send(200, json.dumps({"ok": True, "deleted": len(gone)}))
        if self.path.startswith("/test/park"):
            PARKED["v"] = body == "1"; return self.send(200, "{}")
        q = dict(urllib.parse.parse_qsl(body, keep_blank_values=True)); q.update(dict(urllib.parse.parse_qsl(urllib.parse.urlparse(self.path).query, keep_blank_values=True)))
        print("POST", self.path, {k: q[k] for k in list(q)[:6]}, "...", len(q), "fields", flush=True)
        if q.get("pin") != "1234":
            return self.send(200, json.dumps({"error": "wrong PIN"}))
        if self.path.startswith("/cfg/reset"):
            STATE.clear(); NAMES.clear(); return self.send(200, '{"ok":true}')
        changes = {int(k[1:]): int(v) for k, v in q.items() if k.startswith("p") and k != "pin" and k[1:].isdigit() and v != ""}
        res, _ = run(changes)
        if "ok" in res:
            STATE.update(changes)
            NAMES.update({k: v for k, v in q.items() if k[:2] in ("no", "ni", "iu")})
        self.send(200, json.dumps(res))
http.server.ThreadingHTTPServer(("127.0.0.1", 8765), H).serve_forever()
