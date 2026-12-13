"""End-to-end checks for Wave 5 (sign PDF, PDF to text, blur & redact, watermark images),
against the production build.
Run: npm run build && npx astro preview --port 4321 &  then  python3 tests/e2e_w5.py
Needs poppler-utils and `pip install playwright pillow numpy`. CHROMIUM=/path/to/chrome overrides the browser.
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
if not os.path.exists(os.path.join(FX, "portrait.jpg")):
    import make_fixtures_w2  # noqa: F401
if not os.path.exists(os.path.join(FX, "rot3.pdf")):
    import make_fixtures_w4  # noqa: F401
OUT = os.path.join(HERE, "out")
os.makedirs(OUT, exist_ok=True)
results, errors, foreign = [], [], []
TEXT5, SCAN3, ROT3, QUAD = (os.path.join(FX, n) for n in ("text5.pdf", "scan3.pdf", "rot3.pdf", "quad.png"))
SIGN = os.path.join(FX, "signature.png")


def check(name, cond, detail=""):
    results.append((name, bool(cond), detail))
    print(("PASS " if cond else "FAIL ") + name + (f" — {detail}" if detail else ""))


def dl(page, locator, timeout=90000):
    with page.expect_download(timeout=timeout) as d:
        locator.click()
    path = os.path.join(OUT, d.value.suggested_filename)
    d.value.save_as(path)
    return path


def raster(path, n, dpi=50):
    base = os.path.join(OUT, "r5")
    subprocess.run(["pdftoppm", "-f", str(n), "-l", str(n), "-r", str(dpi), "-png", "-singlefile", path, base], check=True)
    return np.asarray(Image.open(base + ".png").convert("L")).astype(int)


def ink_frac(a, x0, y0, x1, y1, thresh=150):
    """Share of dark pixels in a region given as fractions of the page."""
    h, w = a.shape
    r = a[int(y0 * h):int(y1 * h), int(x0 * w):int(x1 * w)]
    return (r < thresh).mean()


def scribble(page, locator):
    b = locator.bounding_box()
    page.mouse.move(b["x"] + b["width"] * 0.15, b["y"] + b["height"] * 0.6)
    page.mouse.down()
    for i in range(1, 25):
        page.mouse.move(b["x"] + b["width"] * (0.15 + i * 0.03), b["y"] + b["height"] * (0.6 - 0.25 * ((i % 4) in (1, 2))), steps=2)
    page.mouse.up()


def drag(page, box, f0, f1):
    """box may be a locator: it is scrolled into view and measured first."""
    if not isinstance(box, dict):
        box.scroll_into_view_if_needed()
        box = box.bounding_box()
    page.mouse.move(box["x"] + box["width"] * f0[0], box["y"] + box["height"] * f0[1])
    page.mouse.down()
    page.mouse.move(box["x"] + box["width"] * f1[0], box["y"] + box["height"] * f1[1], steps=6)
    page.mouse.up()


origin = urlparse(BASE).netloc
with sync_playwright() as p:
    browser = p.chromium.launch(executable_path=os.environ.get("CHROMIUM") or None)
    ctx = browser.new_context(accept_downloads=True, viewport={"width": 1280, "height": 900})
    ctx.grant_permissions(["clipboard-read", "clipboard-write"])
    page = ctx.new_page()
    page.on("pageerror", lambda e: errors.append(f"pageerror {page.url}: {e}"))
    page.on("console", lambda m: m.type == "error" and errors.append(f"console {page.url}: {m.text[:200]}"))
    page.on("request", lambda r: urlparse(r.url).netloc not in (origin, "") and not r.url.startswith(("data:", "blob:")) and foreign.append(r.url))

    # --- Sign PDF ---
    page.goto(BASE + "/sign-pdf")
    page.locator("input[type=file]").first.set_input_files(ROT3)
    expect(page.get_by_alt_text("Page 1")).to_be_visible(timeout=60000)
    check("sign: nothing to download before placing", page.get_by_role("button", name="Place a signature first").is_disabled())
    scribble(page, page.get_by_label(re.compile("Signature pad")))
    page.get_by_role("button", name="Use signature").click()
    expect(page.get_by_role("button", name=re.compile("^Signature on page 1"))).to_be_visible()
    f = dl(page, page.get_by_role("button", name="Download signed PDF"))
    a = raster(f, 1)
    check("sign: signature lands lower right of page 1", ink_frac(a, 0.6, 0.55, 0.95, 0.95) > 0.005 and ink_frac(a, 0, 0.3, 0.5, 1) == 0, f"{ink_frac(a, 0.6, 0.55, 0.95, 0.95):.4f}")
    check("sign: original text kept", "Upright" in subprocess.run(["pdftotext", f, "-"], capture_output=True, text=True).stdout)
    # Rotated page 2: reuse the saved signature, then sign every page.
    page.get_by_role("button", name="Next page").click()
    expect(page.get_by_alt_text("Page 2")).to_be_visible(timeout=30000)
    page.get_by_role("button", name="Place Signature on page 2").click()
    f = dl(page, page.get_by_role("button", name="Download signed PDF"))
    a = raster(f, 2)
    check("sign: rotated page signed lower right, as shown", ink_frac(a, 0.6, 0.55, 0.97, 0.97) > 0.005, f"{ink_frac(a, 0.6, 0.55, 0.97, 0.97):.4f}")
    page.get_by_role("button", name=re.compile("^Signature on page 2")).focus()
    page.get_by_role("button", name="Same place on every page").click()
    f = dl(page, page.get_by_role("button", name="Download signed PDF"))
    a = raster(f, 3)
    check("sign: 'every page' signs page 3 (landscape)", ink_frac(a, 0.6, 0.55, 0.97, 0.97) > 0.004)
    check("sign: done message counts pages", page.get_by_text(re.compile(r"on 3 pages")).is_visible())
    # Delete with the keyboard.
    page.get_by_role("button", name=re.compile("^Signature on page 2")).focus()
    page.keyboard.press("Delete")
    check("sign: Delete key removes a placement", page.get_by_role("button", name=re.compile("^Signature on page 2")).count() == 0)
    # Typed name and date, photo upload.
    page.get_by_role("radio", name="Type").click()
    page.get_by_label("Name to sign with").fill("Asha Rao")
    page.get_by_role("button", name="Use signature").click()
    page.get_by_role("button", name="+ Today’s date").click()
    expect(page.get_by_role("button", name=re.compile(r"^Date \d\d-\d\d-\d{4} on page 2"))).to_be_visible()
    page.get_by_role("radio", name="Photo").click()
    page.locator("aside input[type=file]").set_input_files(SIGN)
    expect(page.get_by_role("button", name="Place Signature on page 2").nth(1)).to_be_visible(timeout=15000)
    f = dl(page, page.get_by_role("button", name="Download signed PDF"))
    check("sign: typed name, date and photo signature all exported", page.get_by_text(re.compile(r"\d+ items on 3 pages")).is_visible())
    # Photo signature has a transparent background: the page under it stays white.
    page_img = raster(f, 2, 60)
    check("sign: photo signature has no paper box", (page_img > 245).mean() > 0.9)

    # --- PDF to text ---
    page.goto(BASE + "/pdf-to-text")
    page.locator("input[type=file]").set_input_files(TEXT5)
    box = page.get_by_label("Text from the PDF")
    expect(box).to_be_visible(timeout=60000)
    v = box.input_value()
    check("text: all 5 pages, in order, with markers", all(f"--- Page {n} ---\nPage {n} of 5" in v for n in range(1, 6)), v[:60].replace("\n", "⏎"))
    page.get_by_text("Mark where each page starts").click()
    check("text: markers can be turned off", "--- Page" not in box.input_value())
    f = dl(page, page.get_by_role("button", name="Download .txt"))
    check("text: .txt download matches", open(f, encoding="utf-8").read() == box.input_value())
    page.get_by_role("button", name="Copy all text").click()
    check("text: copy to clipboard", page.evaluate("navigator.clipboard.readText()") == box.input_value())
    check("text: word count", page.locator("dd").nth(1).inner_text() == "20", page.locator("dd").nth(1).inner_text())
    page.locator("input[type=file]").set_input_files(SCAN3)
    expect(page.get_by_text("This PDF has no text to pull out.")).to_be_visible(timeout=60000)
    check("text: scanned PDF explained, nothing to download", page.get_by_role("button", name="Download .txt").is_disabled())

    # --- Blur & redact ---
    page.goto(BASE + "/blur-redact-image")
    page.locator("input[type=file]").set_input_files(QUAD)
    stage = page.get_by_label("Your picture with hidden areas applied")
    expect(stage).to_be_visible(timeout=30000)
    # Re-measure before each gesture: clicking the side panel can scroll the page.
    drag(page, stage, (0.05, 0.1), (0.3, 0.4))
    page.get_by_role("radio", name="Pixelate").click()  # changes the box just drawn…
    page.get_by_role("radio", name="Black box").click()  # …and back
    stage.scroll_into_view_if_needed()
    b = stage.bounding_box()
    page.mouse.click(b["x"] + 5, b["y"] + b["height"] - 5)  # a click alone makes no box, and deselects
    check("redact: click on the picture deselects", page.get_by_text("New areas").is_visible())
    page.get_by_role("radio", name="Pixelate").click()
    drag(page, stage, (0.4, 0.05), (0.6, 0.3))
    f = dl(page, page.get_by_role("button", name="Download image"))
    im = Image.open(f).convert("RGB")
    check("redact: PNG stays PNG, same size", f.endswith(".png") and im.size == (400, 300), str(im.size))
    check("redact: black box is solid black", im.getpixel((60, 70)) == (0, 0, 0), str(im.getpixel((60, 70))))
    px = [im.getpixel((x, 40)) for x in range(185, 215)]
    check("redact: pixelate mixes across the red/green edge", any(p not in [(220, 30, 30), (30, 180, 60)] for p in px), str(sorted(set(px))[:3]))
    check("redact: untouched areas unchanged", im.getpixel((300, 250)) == (240, 200, 20) and im.getpixel((10, 290)) == (30, 60, 220))
    check("redact: two areas reported", page.get_by_text("2 areas hidden").is_visible())
    page.get_by_role("button", name=re.compile("Pixelate area")).focus()
    page.get_by_role("radio", name="Blur").click()
    check("redact: blur warns about text", page.get_by_text("Blurred text can sometimes be read back").is_visible())
    page.keyboard.press("Tab")
    page.get_by_role("button", name=re.compile("Blur area")).focus()
    page.keyboard.press("Delete")
    check("redact: Delete removes the area", page.get_by_role("button", name=re.compile("Blur area")).count() == 0)

    # --- Watermark images (batch) ---
    page.goto(BASE + "/watermark-image")
    page.get_by_label("Watermark text").fill("© Test Studio")
    page.locator("input[type=file]").set_input_files([QUAD, os.path.join(FX, "portrait.jpg")])
    expect(page.get_by_text("All done")).to_be_visible(timeout=60000)
    rows = page.get_by_role("button", name="Download", exact=True)
    f = dl(page, rows.first)
    src = np.asarray(Image.open(QUAD).convert("RGB")).astype(int)
    out = np.asarray(Image.open(f).convert("RGB")).astype(int)
    ys, xs = np.nonzero(np.abs(out - src).sum(axis=2) > 30)
    check("watermark image: drawn bottom-right only", len(xs) > 50 and xs.min() > 180 and ys.min() > 220, f"x≥{xs.min() if len(xs) else '-'} y≥{ys.min() if len(ys) else '-'}")
    z = dl(page, page.get_by_role("button", name="Download all (ZIP)"))
    import zipfile
    check("watermark image: ZIP of both", sorted(zipfile.ZipFile(z).namelist()) == ["portrait-watermarked.jpg", "quad-watermarked.png"], str(zipfile.ZipFile(z).namelist()))
    page.get_by_role("radio", name="Repeat").click()
    page.get_by_label("Watermark text").fill("नमस्ते")
    page.wait_for_timeout(1500)  # settings re-run is debounced
    expect(page.get_by_text("All done")).to_be_visible(timeout=60000)
    f = dl(page, page.locator("li", has_text="quad-watermarked.png").get_by_role("button", name="Download", exact=True))
    out = np.asarray(Image.open(f).convert("RGB")).astype(int)
    changed = np.abs(out - src).sum(axis=2) > 30
    q = [changed[:150, :200].mean(), changed[:150, 200:].mean(), changed[150:, :200].mean(), changed[150:, 200:].mean()]
    check("watermark image: Hindi text, repeated over every quarter", min(q) > 0.01, " ".join(f"{x:.3f}" for x in q))

    # --- Home lists them ---
    page.goto(BASE + "/")
    for name in ["Sign PDF", "PDF to text", "Blur & redact image", "Watermark images"]:
        check(f"home lists {name}", page.get_by_role("link", name=re.compile("^" + re.escape(name))).first.is_visible())

    # --- Mobile ---
    m = browser.new_context(viewport={"width": 360, "height": 740}, device_scale_factor=2, has_touch=True)
    mp = m.new_page()
    for path in ["/sign-pdf", "/pdf-to-text", "/blur-redact-image", "/watermark-image"]:
        mp.goto(BASE + path)
        mp.wait_for_timeout(300)
        check(f"mobile 360px: no overflow on {path}", not mp.evaluate("document.documentElement.scrollWidth > window.innerWidth"))
    mp.goto(BASE + "/sign-pdf")
    mp.locator("input[type=file]").first.set_input_files(TEXT5)
    expect(mp.get_by_alt_text("Page 1")).to_be_visible(timeout=60000)
    check("mobile: sign page fits", not mp.evaluate("document.documentElement.scrollWidth > window.innerWidth"))
    mp.screenshot(path=os.path.join(OUT, "mobile-sign.png"), full_page=True)
    browser.close()

check("no requests to other origins", not foreign, ", ".join(foreign[:3]))
print("\nConsole/page errors:")
for e in errors:
    print("  ", e)
failed = [r for r in results if not r[1]]
print(f"\n{len(results) - len(failed)}/{len(results)} passed")
sys.exit(1 if failed or errors else 0)
