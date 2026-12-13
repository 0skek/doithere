"""End-to-end checks for Wave 4 (page numbers, watermark, crop/rotate, QR codes),
against the production build.
Run: npm run build && npx astro preview --port 4321 &  then  python3 tests/e2e_w4.py
Needs poppler-utils, and `pip install playwright pillow numpy opencv-python-headless`
(OpenCV decodes the QR codes to prove they scan). CHROMIUM=/path/to/chrome overrides the browser.
"""
import os, re, subprocess, sys
from urllib.parse import urlparse
import numpy as np
from PIL import Image
from playwright.sync_api import sync_playwright, expect

BASE = os.environ.get("BASE_URL", "http://127.0.0.1:4321")
HERE = os.path.dirname(__file__)
FX = os.path.join(HERE, "fixtures")
sys.path.insert(0, HERE)
if not os.path.exists(os.path.join(FX, "text5.pdf")):
    import make_fixtures_w3  # noqa: F401
if not os.path.exists(os.path.join(FX, "rot3.pdf")):
    import make_fixtures_w4  # noqa: F401
OUT = os.path.join(HERE, "out")
os.makedirs(OUT, exist_ok=True)
results, errors, foreign = [], [], []
TEXT5, ROT3, QUAD = os.path.join(FX, "text5.pdf"), os.path.join(FX, "rot3.pdf"), os.path.join(FX, "quad.png")


def check(name, cond, detail=""):
    results.append((name, bool(cond), detail))
    print(("PASS " if cond else "FAIL ") + name + (f" — {detail}" if detail else ""))


def dl(page, locator, timeout=90000):
    with page.expect_download(timeout=timeout) as d:
        locator.click()
    path = os.path.join(OUT, d.value.suggested_filename)
    d.value.save_as(path)
    return path


def page_text(path, n):
    return subprocess.run(["pdftotext", "-f", str(n), "-l", str(n), "-layout", path, "-"], capture_output=True, text=True).stdout


def flat(path, n):
    """Page text with all whitespace removed: diagonal text comes out one letter per line."""
    return re.sub(r"\s", "", subprocess.run(["pdftotext", "-raw", "-f", str(n), "-l", str(n), path, "-"], capture_output=True, text=True).stdout)


def pages(path):
    m = re.search(r"Pages:\s+(\d+)", subprocess.run(["pdfinfo", path], capture_output=True, text=True).stdout)
    return int(m.group(1)) if m else 0


def raster(path, n, dpi=40):
    base = os.path.join(OUT, "r")
    subprocess.run(["pdftoppm", "-f", str(n), "-l", str(n), "-r", str(dpi), "-png", "-singlefile", path, base], check=True)
    return np.asarray(Image.open(base + ".png").convert("L")).astype(int)


def ink_box(a, thresh=160):
    ys, xs = np.nonzero(a < thresh)
    return (xs.min(), ys.min(), xs.max(), ys.max()) if len(xs) else None


def decode_qr(path):
    import cv2
    img = cv2.imread(path)
    # OpenCV's classic detector misses some valid codes at certain sizes; try the ArUco-based one too.
    for det in (cv2.QRCodeDetector(), cv2.QRCodeDetectorAruco()):
        for side in (None, 400):
            text, *_ = det.detectAndDecode(img if side is None else cv2.resize(img, (side, side), interpolation=cv2.INTER_AREA))
            if text:
                return text
    return ""


def set_color(page, index, value):
    page.locator("input[type=color]").nth(index).evaluate(
        """(el, v) => { const s = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
           s.call(el, v); el.dispatchEvent(new Event('input', { bubbles: true })); }""",
        value,
    )


origin = urlparse(BASE).netloc
with sync_playwright() as p:
    browser = p.chromium.launch(executable_path=os.environ.get("CHROMIUM") or None)
    ctx = browser.new_context(accept_downloads=True, viewport={"width": 1280, "height": 900})
    page = ctx.new_page()
    page.on("pageerror", lambda e: errors.append(f"pageerror {page.url}: {e}"))
    page.on("console", lambda m: m.type == "error" and errors.append(f"console {page.url}: {m.text[:200]}"))
    page.on("request", lambda r: urlparse(r.url).netloc not in (origin, "") and not r.url.startswith(("data:", "blob:")) and foreign.append(r.url))

    # --- Page numbers: skip the cover, "n / total" ---
    page.goto(BASE + "/add-page-numbers-to-pdf")
    page.locator("input[type=file]").set_input_files(TEXT5)
    expect(page.get_by_alt_text(re.compile("Preview of page 1"))).to_be_visible(timeout=60000)
    page.get_by_label("Style").select_option("slash")
    page.get_by_label("Start on page").fill("2")
    expect(page.get_by_alt_text(re.compile("Preview of page 2"))).to_be_visible(timeout=30000)
    f = dl(page, page.get_by_role("button", name="Download numbered PDF"))
    t = [page_text(f, n) for n in range(1, 6)]
    check("numbers: cover has none", not re.search(r"\d+ / \d", t[0]), t[0].strip()[-40:])
    check("numbers: pages 2–5 read 1/4…4/4", all(re.search(rf"\b{n}\s*/\s*4\b", t[n]) for n in range(1, 5)), " | ".join(x.strip()[-8:] for x in t[1:]))
    check("numbers: original text still selectable", "Page 3 of 5" in t[2])
    a = raster(f, 3)
    box = ink_box(a[int(a.shape[0] * 0.85):])
    check("numbers: bottom centre placement", box and abs((box[0] + box[2]) / 2 - a.shape[1] / 2) < a.shape[1] * 0.06, str(box))

    # Rotated and landscape pages: number at the shown bottom-right, upright.
    page.locator("input[type=file]").set_input_files(ROT3)
    expect(page.get_by_text("3 pages ·")).to_be_visible(timeout=30000)
    page.get_by_label("Start on page").fill("1")
    page.get_by_role("radio", name="Bottom right").click()
    page.get_by_label("Style").select_option("page")
    page.wait_for_timeout(600)
    f = dl(page, page.get_by_role("button", name="Download numbered PDF"))
    for n in (1, 2, 3):
        a = raster(f, n, 60)
        h, w = a.shape
        box = ink_box(a[int(h * 0.85):, int(w * 0.6):])
        ok = box and (box[2] - box[0]) > (box[3] - box[1]) * 2
        check(f"numbers: page {n} ({'rotated' if n == 2 else 'landscape' if n == 3 else 'upright'}) numbered bottom-right, horizontal", ok, str(box))
    check("numbers: rotated page text reads 'Page 2'", "Page 2" in page_text(f, 2))

    # --- Watermark ---
    page.goto(BASE + "/watermark-pdf")
    page.locator("input[type=file]").set_input_files(TEXT5)
    expect(page.get_by_alt_text(re.compile("Preview of page 1"))).to_be_visible(timeout=60000)
    f = dl(page, page.get_by_role("button", name="Download watermarked PDF"))
    check("watermark: on all 5 pages", all("CONFIDENTIAL" in flat(f, n) for n in range(1, 6)))
    a = raster(f, 1)
    h, w = a.shape
    centre = a[int(h * 0.35):int(h * 0.65), int(w * 0.3):int(w * 0.7)]
    check("watermark: drawn across the middle, faint", 120 < centre.min() < 250, f"darkest centre pixel {centre.min()}")
    page.get_by_role("button", name="For KYC only").click()
    page.get_by_label("Pages to watermark").fill("2-3")
    page.wait_for_timeout(400)
    f = dl(page, page.get_by_role("button", name="Download watermarked PDF"))
    has = ["ForKYConly" in flat(f, n) for n in range(1, 6)]
    check("watermark: only pages 2–3", has == [False, True, True, False, False], str(has))
    page.get_by_label("Pages to watermark").fill("9")
    check("watermark: bad page list explained, download blocked", page.get_by_text("goes past the end").is_visible() and page.get_by_role("button", name="Download watermarked PDF").is_disabled())
    page.get_by_label("Pages to watermark").fill("")
    page.get_by_label("Watermark text").fill("नमस्ते")
    check("watermark: warns about non-Latin text", page.get_by_text("Only Latin letters").is_visible())
    page.get_by_label("Watermark text").fill("COPY")
    page.get_by_role("checkbox", name=re.compile("Burn into")).click()
    f = dl(page, page.get_by_role("button", name="Download watermarked PDF"), timeout=120000)
    check("watermark/burn: 5 pages, no text layer left", pages(f) == 5 and not page_text(f, 1).strip(), f"{pages(f)} pages")
    check("watermark/burn: watermark visible in the picture", raster(f, 1)[int(h * 0.35):int(h * 0.65)].min() < 250)
    # Rotated page: centred.
    page.get_by_role("checkbox", name=re.compile("Burn into")).click()
    page.locator("input[type=file]").set_input_files(ROT3)
    expect(page.get_by_text("3 pages ·")).to_be_visible(timeout=30000)
    page.get_by_role("radio", name="Across").click()
    page.wait_for_timeout(500)
    f = dl(page, page.get_by_role("button", name="Download watermarked PDF"))
    a = raster(f, 2, 60)
    ys, xs = np.nonzero((a > 180) & (a < 235))  # the light-grey watermark, not the page's own black text
    cx, cy = xs.mean() / a.shape[1], ys.mean() / a.shape[0]
    sx, sy = np.subtract(*np.percentile(xs, [98, 2])), np.subtract(*np.percentile(ys, [98, 2]))
    check("watermark: centred and horizontal on a /Rotate 90 page", abs(cx - 0.5) < 0.06 and abs(cy - 0.5) < 0.06 and sx > sy * 2.5, f"centre {cx:.2f},{cy:.2f} span {sx:.0f}x{sy:.0f}")

    # --- Crop, rotate, flip ---
    page.goto(BASE + "/crop-image")
    page.locator("input[type=file]").set_input_files(QUAD)
    expect(page.get_by_text("400 × 300 px")).to_be_visible(timeout=30000)
    page.get_by_role("radio", name="1:1").click()
    expect(page.get_by_text("300 × 300 px")).to_be_visible()
    f = dl(page, page.get_by_role("button", name="Download cropped image"))
    im = Image.open(f).convert("RGB")
    check("crop 1:1: 300×300 PNG from the centre", im.size == (300, 300) and f.endswith(".png") and im.getpixel((5, 5)) == (220, 30, 30) and im.getpixel((294, 294)) == (240, 200, 20), f"{im.size} {im.getpixel((5, 5))}")
    page.get_by_role("radio", name="Free").click()
    page.get_by_role("button", name="Rotate right").click()
    expect(page.get_by_text("300 × 400 px")).to_be_visible()
    f = dl(page, page.get_by_role("button", name="Download cropped image"))
    im = Image.open(f).convert("RGB")
    check("rotate right: 300×400, old bottom-left now top-left", im.size == (300, 400) and im.getpixel((5, 5)) == (30, 60, 220), f"{im.size} {im.getpixel((5, 5))}")
    page.get_by_role("button", name="Reset").click()
    page.get_by_role("button", name=re.compile("Mirror")).click()
    page.wait_for_timeout(300)
    f = dl(page, page.get_by_role("button", name="Download cropped image"))
    im = Image.open(f).convert("RGB")
    check("mirror: old top-right now top-left", im.size == (400, 300) and im.getpixel((5, 5)) == (30, 180, 60), str(im.getpixel((5, 5))))
    page.get_by_role("button", name=re.compile("Mirror")).click()
    page.get_by_role("button", name="Rotate right").click()
    page.get_by_role("button", name=re.compile("Mirror")).click()
    page.wait_for_timeout(300)
    f = dl(page, page.get_by_role("button", name="Download cropped image"))
    im = Image.open(f).convert("RGB")
    check("rotate then mirror: mirrors what you see (old top-left now top-left)", im.getpixel((5, 5)) == (220, 30, 30), str(im.getpixel((5, 5))))
    page.get_by_role("button", name="Reset").click()
    expect(page.get_by_text("400 × 300 px")).to_be_visible()
    # Drag the bottom-right corner in by about half.
    frame = page.get_by_role("slider", name=re.compile("Crop area")).bounding_box()
    page.mouse.move(frame["x"] + frame["width"] - 2, frame["y"] + frame["height"] - 2)
    page.mouse.down()
    page.mouse.move(frame["x"] + frame["width"] / 2, frame["y"] + frame["height"] / 2, steps=8)
    page.mouse.up()
    size = page.locator("p.font-mono", has_text=" px").inner_text()
    w_, h_ = map(int, re.findall(r"\d+", size))
    check("drag corner: frame shrinks to about half", 170 < w_ < 230 and 120 < h_ < 180, size)
    page.get_by_role("slider", name=re.compile("Crop area")).focus()
    page.keyboard.press("Shift+ArrowRight")
    page.keyboard.press("Shift+ArrowRight")
    page.keyboard.press("Shift+ArrowRight")
    f = dl(page, page.get_by_role("button", name="Download cropped image"))
    im = Image.open(f).convert("RGB")
    check("keyboard nudge moves the frame right", im.size == (w_, h_) and im.getpixel((2, 2)) == (220, 30, 30) and im.getpixel((im.size[0] - 3, 2)) == (30, 180, 60), f"{im.size}")

    # --- QR codes decode to what was typed ---
    page.goto(BASE + "/qr-code-generator")
    page.get_by_label("Web address").fill("example.com/menu")
    f = dl(page, page.get_by_role("button", name="Download PNG"))
    check("qr link: scans as https://example.com/menu", decode_qr(f) == "https://example.com/menu", repr(decode_qr(f)))
    page.get_by_role("radio", name="Wi-Fi").click()
    page.get_by_label("Network name (SSID)").fill("Cafe;Guest")
    page.get_by_label("Password").fill('p@ss:wo"rd')
    f = dl(page, page.get_by_role("button", name="Download PNG"))
    check("qr wifi: escaped correctly", decode_qr(f) == 'WIFI:T:WPA;S:Cafe\\;Guest;P:p@ss\\:wo\\"rd;;', repr(decode_qr(f)))
    check("qr wifi: password not stored", "p@ss" not in page.evaluate("JSON.stringify(localStorage)"))
    page.get_by_role("radio", name="Contact").click()
    page.get_by_label("First name").fill("Asha")
    page.get_by_label("Last name").fill("Rao")
    page.get_by_label("Mobile").fill("+91 98765 43210")
    f = dl(page, page.get_by_role("button", name="Download PNG"))
    v = decode_qr(f)
    check("qr contact: vCard with name and phone", "FN:Asha Rao" in v and "TEL;TYPE=CELL:+919876543210" in v, repr(v[:80]))
    svg = dl(page, page.get_by_role("button", name=re.compile("SVG")))
    check("qr: SVG export", open(svg).read().startswith("<svg"))
    page.get_by_text("Colours & sturdiness").click()
    set_color(page, 0, "#ffffff")
    set_color(page, 1, "#111111")
    check("qr: light-on-dark warned", page.get_by_text("Light code on a dark background").is_visible())
    set_color(page, 0, "#1a3a8a")
    set_color(page, 1, "#ffffff")
    check("qr: good contrast, no warning", not page.get_by_text("too close").is_visible() and not page.get_by_text("Light code").is_visible())
    f = dl(page, page.get_by_role("button", name="Download PNG"))
    check("qr: coloured code still scans", "FN:Asha Rao" in decode_qr(f))

    # --- Home + palette list the new tools ---
    page.goto(BASE + "/")
    for name in ["Watermark PDF", "Add page numbers to PDF", "Crop, rotate & flip image", "QR code generator"]:
        check(f"home lists {name}", page.get_by_role("link", name=re.compile(re.escape(name))).first.is_visible())

    # --- Mobile ---
    m = browser.new_context(viewport={"width": 360, "height": 740}, device_scale_factor=2)
    mp = m.new_page()
    for path in ["/add-page-numbers-to-pdf", "/watermark-pdf", "/crop-image", "/qr-code-generator"]:
        mp.goto(BASE + path)
        mp.wait_for_timeout(300)
        check(f"mobile 360px: no overflow on {path}", not mp.evaluate("document.documentElement.scrollWidth > window.innerWidth"))
    mp.goto(BASE + "/watermark-pdf")
    mp.locator("input[type=file]").set_input_files(TEXT5)
    expect(mp.get_by_alt_text(re.compile("Preview of page 1"))).to_be_visible(timeout=60000)
    check("mobile: watermark preview fits", not mp.evaluate("document.documentElement.scrollWidth > window.innerWidth"))
    mp.screenshot(path=os.path.join(OUT, "mobile-watermark.png"), full_page=True)
    mp.goto(BASE + "/crop-image")
    mp.locator("input[type=file]").set_input_files(QUAD)
    expect(mp.get_by_text("400 × 300 px")).to_be_visible(timeout=30000)
    check("mobile: crop fits", not mp.evaluate("document.documentElement.scrollWidth > window.innerWidth"))
    mp.screenshot(path=os.path.join(OUT, "mobile-crop.png"), full_page=True)
    browser.close()

check("no requests to other origins", not foreign, ", ".join(foreign[:3]))
print("\nConsole/page errors:")
for e in errors:
    print("  ", e)
failed = [r for r in results if not r[1]]
print(f"\n{len(results) - len(failed)}/{len(results)} passed")
sys.exit(1 if failed or errors else 0)
