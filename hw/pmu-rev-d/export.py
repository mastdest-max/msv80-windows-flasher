"""Export manufacturing files from the routed board.

    fab/m50-pmu-rev-a-gerbers.zip   Gerbers + drill files: upload this to JLCPCB
    fab/bom_jlc.csv                 parts list (JLCPCB assembly format)
    fab/cpl_jlc.csv                 placement list (JLCPCB assembly format)
    (fab/render-*.png are made separately by re-reading the Gerbers with gerbonara, as an independent check)
"""
import csv
import os
import shutil
import subprocess
import zipfile

import pcbnew

import design as D
import gen_docs

NAME = D.BOARD["name"]
PCB = f"{NAME}-routed.kicad_pcb"
FAB = "fab"
GER = os.path.join(FAB, "gerbers")
LAYERS = "F.Cu,In1.Cu,In2.Cu,B.Cu,F.Paste,B.Paste,F.SilkS,B.SilkS,F.Mask,B.Mask,Edge.Cuts"


def run(*args):
    r = subprocess.run(args, capture_output=True, text=True)
    if r.returncode:
        raise SystemExit(f"{' '.join(args)}\n{r.stdout}\n{r.stderr}")
    return r.stdout


def main():
    shutil.rmtree(FAB, ignore_errors=True)
    os.makedirs(GER)
    # put the coordinate origin at the bottom-left corner so placement coordinates are positive
    board = pcbnew.LoadBoard(PCB)
    board.GetDesignSettings().SetAuxOrigin(pcbnew.VECTOR2I(0, pcbnew.FromMM(D.BOARD["h"])))
    board.Save(PCB)

    run("kicad-cli", "pcb", "export", "gerbers", "--layers", LAYERS, "--subtract-soldermask",
        "--use-drill-file-origin", "-o", GER + "/", PCB)
    run("kicad-cli", "pcb", "export", "drill", "--format", "excellon", "--drill-origin", "plot",
        "--excellon-units", "mm", "--excellon-separate-th", "--generate-map", "--map-format", "gerberx2",
        "-o", GER + "/", PCB)
    zpath = os.path.join(FAB, f"{NAME}-gerbers.zip")
    with zipfile.ZipFile(zpath, "w", zipfile.ZIP_DEFLATED) as z:
        for f in sorted(os.listdir(GER)):
            z.write(os.path.join(GER, f), f)

    # placement (centroid) file in JLCPCB's column format
    pos = os.path.join(FAB, "pos.csv")
    run("kicad-cli", "pcb", "export", "pos", "--side", "front", "--format", "csv", "--units", "mm",
        "--use-drill-file-origin", "-o", pos, PCB)
    skip = gen_docs.NOT_A_PART | gen_docs.HAND_SOLDER | {r for r, p in D.PARTS.items() if p["dnp"]}
    rows = list(csv.DictReader(open(pos)))
    with open(os.path.join(FAB, "cpl_jlc.csv"), "w", newline="") as f:
        w = csv.writer(f)
        w.writerow(["Designator", "Mid X", "Mid Y", "Layer", "Rotation"])
        n = 0
        for r in rows:
            if r["Ref"] in skip:
                continue
            w.writerow([r["Ref"], f'{float(r["PosX"]):.3f}mm', f'{float(r["PosY"]):.3f}mm', "Top", f'{float(r["Rot"]):.0f}'])
            n += 1
    os.remove(pos)

    gen_docs.main()
    shutil.move("bom_jlc.csv", os.path.join(FAB, "bom_jlc.csv"))
    shutil.move("bom_full.csv", os.path.join(FAB, "bom_full.csv"))

    print(f"gerbers: {len(os.listdir(GER))} files -> {zpath}; cpl: {n} placements")


if __name__ == "__main__":
    main()
