"""Editing fixtures: a 3-page PDF whose page 2 carries /Rotate 90 and page 3 is
landscape, and a 400×300 PNG with one colour per quadrant (for crop/turn/flip)."""
import os
from PIL import Image

FX = os.path.join(os.path.dirname(__file__), "fixtures")
os.makedirs(FX, exist_ok=True)


def pdf(path, pages):
    """pages: list of (width, height, rotate, label)."""
    objs = ["<< /Type /Catalog /Pages 2 0 R >>", None, "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"]
    kids = []
    for w, h, rot, label in pages:
        body = f"BT /F1 24 Tf 72 {h - 100} Td ({label}) Tj ET".encode()
        objs.append(f"<< /Length {len(body)} >>\nstream\n{body.decode()}\nendstream")
        content = len(objs)
        objs.append(f"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 {w} {h}] /Rotate {rot} /Resources << /Font << /F1 3 0 R >> >> /Contents {content} 0 R >>")
        kids.append(f"{len(objs)} 0 R")
    objs[1] = f"<< /Type /Pages /Kids [{' '.join(kids)}] /Count {len(pages)} >>"
    out = bytearray(b"%PDF-1.4\n")
    offsets = []
    for k, o in enumerate(objs, 1):
        offsets.append(len(out))
        out += f"{k} 0 obj\n{o}\nendobj\n".encode()
    xref = len(out)
    out += f"xref\n0 {len(objs) + 1}\n0000000000 65535 f \n".encode()
    out += "".join(f"{x:010d} 00000 n \n" for x in offsets).encode()
    out += f"trailer\n<< /Size {len(objs) + 1} /Root 1 0 R >>\nstartxref\n{xref}\n%%EOF\n".encode()
    open(path, "wb").write(out)


pdf(os.path.join(FX, "rot3.pdf"), [(595, 842, 0, "Upright"), (595, 842, 90, "Turned"), (842, 595, 0, "Landscape")])

im = Image.new("RGB", (400, 300))
for (x, y), c in {(0, 0): (220, 30, 30), (1, 0): (30, 180, 60), (0, 1): (30, 60, 220), (1, 1): (240, 200, 20)}.items():
    im.paste(c, (x * 200, y * 150, x * 200 + 200, y * 150 + 150))
im.save(os.path.join(FX, "quad.png"))
print("editing fixtures written")
