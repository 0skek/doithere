"""Generates test images: a 6 MP photo with GPS EXIF, a rotated phone photo, a PNG with alpha + text chunks."""
import os
import numpy as np
from PIL import Image, PngImagePlugin

FX = os.path.join(os.path.dirname(__file__), "fixtures")
os.makedirs(FX, exist_ok=True)
rng = np.random.default_rng(1)
h, w = 2000, 3000
y, x = np.mgrid[0:h, 0:w]
r = (128 + 100 * np.sin(x / 180) + rng.normal(0, 18, (h, w))).clip(0, 255)
g = (128 + 100 * np.cos(y / 150) + rng.normal(0, 18, (h, w))).clip(0, 255)
b = (128 + 90 * np.sin((x + y) / 220) + rng.normal(0, 18, (h, w))).clip(0, 255)
img = Image.fromarray(np.dstack([r, g, b]).astype("uint8"))
ex = Image.Exif()
ex[0x010F], ex[0x0110], ex[0x0131], ex[0x0112] = "Google", "Pixel 9", "HDR+ 1.0", 1
ex[0x8825] = {1: "N", 2: (28.0, 36.0, 50.0), 3: "E", 4: (77.0, 12.0, 30.0)}
img.save(os.path.join(FX, "photo.jpg"), quality=95, exif=ex)
ex2 = Image.Exif()
ex2[0x0112], ex2[0x010F] = 6, "Apple"
img.resize((1200, 800)).save(os.path.join(FX, "rotated.jpg"), quality=92, exif=ex2)
a = np.zeros((600, 800, 4), dtype="uint8")
a[..., 0], a[..., 1], a[..., 2] = 200, 60, 40
a[100:500, 150:650, 3] = 255
info = PngImagePlugin.PngInfo()
info.add_text("Author", "Test")
info.add_text("Comment", "secret note")
Image.fromarray(a, "RGBA").save(os.path.join(FX, "logo.png"), pnginfo=info)
