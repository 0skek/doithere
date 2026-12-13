"""India form fixtures: a portrait on a light wall, a pen signature, and a phone photo of an A4 page at an angle."""
import os
import numpy as np
from PIL import Image, ImageDraw, ImageFilter

FX = os.path.join(os.path.dirname(__file__), "fixtures")
os.makedirs(FX, exist_ok=True)
rng = np.random.default_rng(2)

# Portrait: off-white wall, skin-tone head, dark shirt. 1500x2000, noisy like a phone photo.
im = Image.new("RGB", (1500, 2000), (236, 234, 228))
d = ImageDraw.Draw(im)
d.ellipse((520, 420, 980, 1000), fill=(196, 150, 120))   # face
d.ellipse((500, 330, 1000, 640), fill=(40, 30, 25))      # hair
d.rectangle((300, 1150, 1200, 2000), fill=(40, 60, 110)) # shirt
d.ellipse((300, 1000, 1200, 1400), fill=(40, 60, 110))
arr = np.asarray(im).astype(float) + rng.normal(0, 6, (2000, 1500, 3))
Image.fromarray(arr.clip(0, 255).astype("uint8")).save(os.path.join(FX, "portrait.jpg"), quality=92)

# Signature: blue-black pen loop on slightly grey paper, 900x300.
sig = Image.new("RGB", (900, 300), (214, 212, 205))
d = ImageDraw.Draw(sig)
t = np.linspace(0, 1, 400)
xs = 80 + 740 * t
ys = 160 + 60 * np.sin(t * 14) * (1 - t * 0.5) - 40 * t
d.line(list(zip(xs, ys)), fill=(20, 25, 60), width=7, joint="curve")
d.line([(140, 230), (760, 215)], fill=(20, 25, 60), width=5)
sig.save(os.path.join(FX, "signature.png"))

# Document: dark wooden table, white A4 page rotated in perspective, lines of "text".
W, H = 2400, 1800
doc = Image.new("RGB", (W, H), (70, 48, 32))
page = Image.new("RGB", (1240, 1754), (246, 245, 240))
pd = ImageDraw.Draw(page)
pd.rectangle((100, 100, 1140, 180), fill=(30, 30, 30))
for i in range(30):
    y = 260 + i * 46
    pd.rectangle((100, y, 100 + int(rng.integers(500, 1040)), y + 14), fill=(50, 50, 55))
# Perspective: map page corners to a skewed quad (TL, TR, BR, BL).
quad = [(700, 120), (1780, 230), (1700, 1700), (560, 1620)]

def coeffs(src, dst):
    A, b = [], []
    for (x, y), (u, v) in zip(dst, src):
        A.append([x, y, 1, 0, 0, 0, -u * x, -u * y]); b.append(u)
        A.append([0, 0, 0, x, y, 1, -v * x, -v * y]); b.append(v)
    return np.linalg.solve(np.array(A, float), np.array(b, float)).tolist()

src = [(0, 0), (1240, 0), (1240, 1754), (0, 1754)]
warped = page.transform((W, H), Image.PERSPECTIVE, coeffs(src, quad), Image.BICUBIC, fillcolor=(0, 0, 0))
mask = Image.new("L", (W, H), 0)
ImageDraw.Draw(mask).polygon(quad, fill=255)
doc.paste(warped, (0, 0), mask)
# Uneven light: darker towards the bottom-right, like a real phone shot.
g = np.linspace(1.0, 0.82, W)[None, :, None] * np.linspace(1.0, 0.88, H)[:, None, None]
arr = (np.asarray(doc).astype(float) * g + rng.normal(0, 4, (H, W, 3))).clip(0, 255).astype("uint8")
Image.fromarray(arr).filter(ImageFilter.GaussianBlur(0.6)).save(os.path.join(FX, "document.jpg"), quality=90)
print("India form fixtures written")
