"""Read an ASCII DXF for the in-app viewer (lines, polylines, circles, texts per layer) and rename a layer in place.
Covers what the connector writes and the common entities of CAD exports; anything else is counted, not drawn."""
import os
import shutil
from pathlib import Path


def _pairs(path):
    raw = Path(path).read_bytes()
    try:
        text = raw.decode("utf-8")
    except UnicodeDecodeError:
        text = raw.decode("cp1252", errors="replace")
    lines = text.splitlines()
    if len(lines) % 2:
        lines = lines[:-1]
    out = []
    for i in range(0, len(lines), 2):
        try:
            out.append((int(lines[i].strip()), lines[i + 1].strip()))
        except ValueError:
            raise ValueError(f"DXF illisible (ligne {i + 1}) : seuls les DXF texte (ASCII) peuvent être ouverts ici")
    return out


def read(path):
    p = Path(path)
    if p.suffix.lower() != ".dxf" or not p.is_file():
        raise ValueError("choisissez un fichier .dxf existant")
    pairs = _pairs(p)
    shapes, layers, other = [], {}, 0
    section, ent, cur, poly = None, None, {}, None

    def flush():
        nonlocal poly
        t, d = ent, cur
        if t is None or section != "ENTITIES":
            return
        layer = d.get(8, "0")
        if t == "LINE":
            shapes.append({"k": "line", "l": layer, "pts": [[d.get(10, 0), d.get(20, 0)], [d.get(11, 0), d.get(21, 0)]]})
        elif t == "LWPOLYLINE":
            shapes.append({"k": "poly", "l": layer, "pts": d.get("pts", []), "closed": int(d.get(70, 0)) & 1 == 1})
        elif t == "POLYLINE":
            poly = {"k": "poly", "l": layer, "pts": [], "closed": int(d.get(70, 0)) & 1 == 1}
            shapes.append(poly)
        elif t == "VERTEX" and poly is not None:
            poly["pts"].append([d.get(10, 0), d.get(20, 0)])
            return
        elif t == "SEQEND":
            poly = None
            return
        elif t == "CIRCLE":
            shapes.append({"k": "circle", "l": layer, "c": [d.get(10, 0), d.get(20, 0)], "r": d.get(40, 0)})
        elif t in ("TEXT", "MTEXT"):
            shapes.append({"k": "text", "l": layer, "at": [d.get(10, 0), d.get(20, 0)], "h": d.get(40, 10), "t": d.get(1, "")})
        else:
            nonlocal other
            other += 1
        layers[layer] = layers.get(layer, 0) + 1

    prev = None
    for code, val in pairs:
        if code == 0:
            flush()
            ent, cur = val, {}
            if val == "ENDSEC":
                section, ent = None, None
        elif code == 2 and prev == "SECTION":
            section, ent = val, None
        elif ent is not None:
            if code in (10, 20, 11, 21, 40):
                try:
                    num = float(val)
                except ValueError:
                    num = 0.0
                if ent == "LWPOLYLINE" and code in (10, 20):
                    pts = cur.setdefault("pts", [])
                    if code == 10:
                        pts.append([num, 0.0])
                    elif pts:
                        pts[-1][1] = num
                else:
                    cur[code] = num
            elif code in (1, 8, 70):
                cur[code] = val
        prev = val
    flush()
    xs, ys = [], []
    for s in shapes:
        for x, y in s.get("pts") or ([s["c"]] if "c" in s else [s["at"]] if "at" in s else []):
            xs.append(x)
            ys.append(y)
    box = [min(xs), min(ys), max(xs), max(ys)] if xs else [0, 0, 100, 100]
    if len(shapes) > 20000:
        shapes = shapes[:20000]
    return {"path": str(p), "name": p.name, "box": box, "layers": layers, "shapes": shapes, "other": other}


def rename_layer(path, old, new):
    """Rename a layer everywhere it is named (layer table and entities). The previous file is kept as .bak."""
    new = (new or "").strip()
    if not new or len(new) > 64 or any(c in new for c in '<>/\\":;?*|=`'):
        raise ValueError("nouveau nom de calque invalide")
    p = Path(path)
    raw = p.read_bytes()
    enc = "utf-8"
    try:
        text = raw.decode(enc)
    except UnicodeDecodeError:
        enc = "cp1252"
        text = raw.decode(enc, errors="replace")
    nl = "\r\n" if "\r\n" in text else "\n"
    lines = text.split(nl)
    n = 0
    in_layer_table = False
    for i in range(0, len(lines) - 1, 2):
        code, val = lines[i].strip(), lines[i + 1].strip()
        if code == "0":
            in_layer_table = in_layer_table and val != "ENDTAB"
            if val == "LAYER":
                in_layer_table = True
        if val == old and (code == "8" or (code == "2" and in_layer_table)):
            lines[i + 1] = new
            n += 1
    if not n:
        raise ValueError(f"calque « {old} » introuvable")
    shutil.copy2(p, p.with_suffix(".dxf.bak"))
    tmp = p.with_suffix(".tmp")
    tmp.write_bytes(nl.join(lines).encode(enc, errors="replace"))
    os.replace(tmp, p)
    return n


def open_external(path):
    """Open the file with its Windows program (2020 CAD when it is the .dxf handler)."""
    p = Path(path)
    if not p.is_file():
        raise ValueError("fichier introuvable")
    if p.suffix.lower() not in (".dxf", ".dwg"):          # never launch programs or scripts
        raise ValueError("seuls les fichiers .dxf et .dwg s'ouvrent ici")
    os.startfile(str(p))
