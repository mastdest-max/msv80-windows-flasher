"""Build the phone-app preview from the firmware's own pages.

Takes the dashboard page (web.cpp, PAGE) and the setup page (webconfig.inc, CFG_PAGE) exactly as the board serves
them, adds the simulated board (mock.js + the real default configuration in defaults.json) and the preview shell.
Output: preview/dist/ (index.html, dash.html, config.html, mock.js), ready to publish.

    python3 firmware/pmu_rev_e/preview/build_preview.py

defaults.json comes from the real settings code: test/web/cfgtool (built by test/web/run.sh), second output line.
"""
import json
import os
import re
import shutil

HERE = os.path.dirname(os.path.abspath(__file__))
FW = os.path.dirname(HERE)
OUT = os.path.join(HERE, "dist")


def raw_string(path, name):
    s = open(os.path.join(FW, path)).read()
    m = re.search(r'%s\[\] PROGMEM = R"HTML\((.*?)\)HTML"' % name, s, re.S)
    assert m, f"{name} not found in {path}"
    return m.group(1)


def main():
    os.makedirs(OUT, exist_ok=True)
    defaults = json.load(open(os.path.join(HERE, "defaults.json")))
    board = ("<script>window.PMU_DEFAULTS=" + json.dumps(defaults, separators=(",", ":")) + "</script>"
             '<script src="pmu_logic.js"></script><script src="board.js"></script>')
    inject = board + '<script src="mock.js"></script>' 
    for name, path, out in (("PAGE", "web.cpp", "dash.html"), ("CFG_PAGE", "webconfig.inc", "config.html")):
        page = raw_string(path, name)
        assert page.count("<head>") == 1
        page = page.replace("<head>", "<head>" + inject, 1)            # the simulated board loads before the page script
        open(os.path.join(OUT, out), "w").write(page)
    for f in ("mock.js", "pmu_logic.js", "board.js"):
        shutil.copy(os.path.join(HERE, f), os.path.join(OUT, f))
    shell = open(os.path.join(HERE, "shell.html")).read()
    assert shell.count("<!--BOARD-->") == 1
    open(os.path.join(OUT, "index.html"), "w").write(shell.replace("<!--BOARD-->", board))
    print("wrote", ", ".join(sorted(os.listdir(OUT))))


if __name__ == "__main__":
    main()
