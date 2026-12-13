"""Write the KiCad project file that carries the design rules (KiCad keeps them in .kicad_pro, not .kicad_pcb)."""
import json
import sys

name = sys.argv[1]
pro = {
    "board": {
        "design_settings": {
            "defaults": {"board_outline_line_width": 0.1, "copper_line_width": 0.2},
            "rules": {
                "min_clearance": 0.13, "min_track_width": 0.15, "min_via_diameter": 0.45,
                "min_via_annular_width": 0.13, "min_through_hole_diameter": 0.3,
                "min_copper_edge_clearance": 0.3, "min_hole_clearance": 0.25, "min_hole_to_hole": 0.25,
                "min_microvia_diameter": 0.2, "min_microvia_drill": 0.1, "min_silk_clearance": 0.0,
                "min_text_height": 0.8, "min_text_thickness": 0.08, "solder_mask_clearance": 0.0,
                "solder_mask_min_width": 0.0, "use_height_for_length_calcs": True,
            },
            "track_widths": [0.0, 0.25, 0.4, 0.5, 0.8, 1.0],
            "via_dimensions": [{"diameter": 0.0, "drill": 0.0}, {"diameter": 0.6, "drill": 0.3}],
        },
    },
    "net_settings": {
        "classes": [{
            "name": "Default", "clearance": 0.15, "track_width": 0.25, "via_diameter": 0.6, "via_drill": 0.3,
            "microvia_diameter": 0.3, "microvia_drill": 0.1, "diff_pair_gap": 0.25, "diff_pair_via_gap": 0.25,
            "diff_pair_width": 0.2, "line_style": 0, "pcb_color": "rgba(0, 0, 0, 0.000)",
            "schematic_color": "rgba(0, 0, 0, 0.000)", "wire_width": 6, "bus_width": 12,
        }],
        "meta": {"version": 3},
    },
    "meta": {"filename": f"{name}.kicad_pro", "version": 1},
}
json.dump(pro, open(f"{name}.kicad_pro", "w"), indent=2)
print("wrote", f"{name}.kicad_pro")
