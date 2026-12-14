import http.server, json, subprocess, urllib.parse, sys
STATE = {}   # applied parameter changes, replayed onto the defaults by cfgtool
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
        if p == "/api":
            return self.send(200, json.dumps({"rpm": 0}))
        self.send(404, "{}")
    def do_POST(self):
        n = int(self.headers.get("Content-Length", 0)); body = self.rfile.read(n).decode()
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
