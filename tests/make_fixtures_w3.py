"""Wave 3 fixtures: a 5-page text PDF (selectable "Page N" text, A4) and a
3-page scanned-style PDF of noisy photos (heavy, for the compressor)."""
import os
import numpy as np
from PIL import Image, ImageDraw

FX = os.path.join(os.path.dirname(__file__), "fixtures")
os.makedirs(FX, exist_ok=True)


def text_pdf(path, n):
    """Minimal hand-written PDF: n A4 pages, Helvetica 'Page N of n' on each."""
    objs = ["<< /Type /Catalog /Pages 2 0 R >>", None, "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"]
    kids = []
    for i in range(1, n + 1):
        body = f"BT /F1 36 Tf 72 740 Td (Page {i} of {n}) Tj ET".encode()
        objs.append(f"<< /Length {len(body)} >>\nstream\n{body.decode()}\nendstream")
        content = len(objs)
        objs.append(f"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R >> >> /Contents {content} 0 R >>")
        kids.append(f"{len(objs)} 0 R")
    objs[1] = f"<< /Type /Pages /Kids [{' '.join(kids)}] /Count {n} >>"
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


text_pdf(os.path.join(FX, "text5.pdf"), 5)

# Scan-like PDF: 3 pages of noisy off-white paper with dark "text" bars, saved at high JPEG quality.
rng = np.random.default_rng(3)
pages = []
for p in range(3):
    im = Image.new("RGB", (1654, 2339), (238, 236, 228))
    d = ImageDraw.Draw(im)
    for y in range(200, 2100, 70):
        d.rectangle((150, y, 150 + int(rng.integers(600, 1350)), y + 26), fill=(40, 40, 50))
    arr = np.asarray(im).astype(float) + rng.normal(0, 14, (2339, 1654, 3))
    pages.append(Image.fromarray(arr.clip(0, 255).astype("uint8")))
pages[0].save(os.path.join(FX, "scan3.pdf"), save_all=True, append_images=pages[1:], resolution=200, quality=92)
print("wave 3 fixtures written")
