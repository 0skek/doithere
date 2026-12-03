"""End-to-end check of every tool in a real Chromium against the production build."""
import io, os, sys
from PIL import Image
from playwright.sync_api import sync_playwright, expect

BASE = os.environ.get("BASE_URL", "http://127.0.0.1:4321")
FX = os.path.join(os.path.dirname(__file__), "fixtures")
if not os.path.exists(os.path.join(FX, "photo.jpg")):
    import make_fixtures  # noqa: F401  (generates fixtures on first run)
OUT = os.path.join(os.path.dirname(__file__), "out")
sys.path.insert(0, os.path.dirname(__file__))
os.makedirs(OUT, exist_ok=True)
results, errors = [], []


def check(name, cond, detail=""):
    results.append((name, bool(cond), detail))
    print(("PASS " if cond else "FAIL ") + name + (f" — {detail}" if detail else ""))


def dl(page, locator, timeout=60000):
    with page.expect_download(timeout=timeout) as d:
        locator.click()
    path = os.path.join(OUT, d.value.suggested_filename)
    d.value.save_as(path)
    return path


with sync_playwright() as p:
    browser = p.chromium.launch()
    ctx = browser.new_context(accept_downloads=True, viewport={"width": 1280, "height": 900})
    page = ctx.new_page()
    page.on("pageerror", lambda e: errors.append(f"pageerror {page.url}: {e}"))
    page.on("console", lambda m: m.type == "error" and errors.append(f"console {page.url}: {m.text[:200]}"))

    # --- Home: universal drop → suggestions → handoff to tool page ---
    page.goto(BASE + "/")
    page.locator("input[type=file]").set_input_files(os.path.join(FX, "photo.jpg"))
    expect(page.get_by_text("What do you want to do?")).to_be_visible()
    names = page.locator("button:has(span.font-medium)").all_inner_texts()
    check("home suggests tools for a JPG", any("Compress image" in n for n in names), f"{len(names)} suggestions")
    check("home hides ASCII? no — single file shows it", any("Image to ASCII" in n for n in names))
    page.screenshot(path=os.path.join(OUT, "home-suggest.png"))
    page.get_by_role("button", name="Compress image").click()
    page.wait_for_url("**/compress-image")
    row_dl = page.get_by_role("button", name="Download").first
    expect(row_dl).to_be_visible(timeout=60000)
    check("handoff: file arrives on tool page and compresses", True)
    check("privacy counter shows 0 bytes", page.get_by_text("0 bytes uploaded").is_visible())

    # --- Compress: quality mode output smaller ---
    f = dl(page, row_dl)
    check("compress (quality 75) smaller than 4.0 MB original", os.path.getsize(f) < 4017019, f"{os.path.getsize(f)} bytes")

    # --- Compress: target 50 KB ---
    page.get_by_role("radio", name="Target size").click()
    page.get_by_role("button", name="20 KB").click()
    page.get_by_role("button", name="50 KB").click()
    expect(page.locator("li p.font-mono").first).to_contain_text("quality", timeout=120000)
    note = page.locator("li p.font-mono").first.inner_text()
    f = dl(page, page.get_by_role("button", name="Download").first)
    size = os.path.getsize(f)
    check("compress target 50 KB is ≤ 51200 bytes", size <= 51200, f"{size} bytes; note: {note}")
    page.screenshot(path=os.path.join(OUT, "compress.png"))

    # --- Compress: batch + ZIP ---
    page.locator("input[type=file]").set_input_files([os.path.join(FX, "rotated.jpg"), os.path.join(FX, "logo.png")])
    expect(page.get_by_role("button", name="Download all (ZIP)")).to_be_enabled(timeout=120000)
    expect(page.get_by_text("Processing…")).to_have_count(0, timeout=120000)
    z = dl(page, page.get_by_role("button", name="Download all (ZIP)"))
    import zipfile
    with zipfile.ZipFile(z) as zf:
        check("batch ZIP contains 3 files", len(zf.namelist()) == 3, ", ".join(zf.namelist()))

    # --- Resize: width 400 keeps aspect ---
    page.goto(BASE + "/resize-image")
    page.get_by_label("Width").fill("400") if page.get_by_label("Width").count() else page.locator("input[type=number]").first.fill("400")
    page.locator("input[type=file]").set_input_files(os.path.join(FX, "photo.jpg"))
    f = dl(page, page.get_by_role("button", name="Download").first)
    im = Image.open(f)
    check("resize to width 400 → 400×267", im.size == (400, 267), str(im.size))
    page.get_by_role("radio", name="Preset").click()
    page.wait_for_timeout(700)
    expect(page.get_by_text("Processing…")).to_have_count(0, timeout=60000)
    f = dl(page, page.get_by_role("button", name="Download").first)
    check("resize preset Instagram 1:1 → 1080×1080", Image.open(f).size == (1080, 1080), str(Image.open(f).size))

    # --- Convert: PNG with alpha → WebP keeps alpha; → JPG flattens to white ---
    page.goto(BASE + "/convert-image")
    page.locator("select").select_option("webp")
    page.locator("input[type=file]").set_input_files(os.path.join(FX, "logo.png"))
    f = dl(page, page.get_by_role("button", name="Download").first)
    im = Image.open(f)
    check("convert PNG → WebP keeps transparency", im.format == "WEBP" and im.mode == "RGBA" and im.getpixel((0, 0))[3] == 0, f"{im.format} {im.mode} {im.getpixel((0,0))}")
    page.locator("select").select_option("jpeg")
    page.wait_for_timeout(700)
    expect(page.get_by_text("Processing…")).to_have_count(0, timeout=60000)
    f = dl(page, page.get_by_role("button", name="Download").first)
    im = Image.open(f).convert("RGB")
    px = im.getpixel((0, 0))
    check("convert PNG → JPG flattens transparency to white", min(px) > 245, str(px))

    # --- Metadata: GPS detected, stripped losslessly; rotated handled; PNG text gone ---
    page.goto(BASE + "/remove-exif-metadata")
    page.locator("input[type=file]").set_input_files([os.path.join(FX, "photo.jpg"), os.path.join(FX, "rotated.jpg"), os.path.join(FX, "logo.png")])
    expect(page.get_by_role("button", name="Download clean copy")).to_have_count(3, timeout=60000)
    text = " ".join(page.locator("li.panel").all_inner_texts())
    check("metadata shows GPS location", "28.61389" in text and "77.20833" in text)
    check("metadata shows device", "Google Pixel 9" in text)
    page.screenshot(path=os.path.join(OUT, "metadata.png"), full_page=True)
    btns = page.get_by_role("button", name="Download clean copy")
    f = dl(page, btns.nth(0))
    im = Image.open(f)
    orig = Image.open(os.path.join(FX, "photo.jpg"))
    check("clean JPG has no EXIF", len(im.getexif()) == 0, f"{len(im.getexif())} tags")
    check("clean JPG pixels identical (lossless)", im.tobytes() == orig.tobytes())
    f = dl(page, btns.nth(1))
    im = Image.open(f)
    check("rotated photo baked upright (800×1200), no EXIF", im.size == (800, 1200) and len(im.getexif()) == 0, f"{im.size}")
    f = dl(page, btns.nth(2))
    im = Image.open(f)
    check("clean PNG has no text chunks", not im.text, str(im.text))

    # --- ASCII ---
    page.goto(BASE + "/image-to-ascii")
    page.locator("input[type=file]").set_input_files(os.path.join(FX, "photo.jpg"))
    expect(page.locator("canvas")).to_be_visible(timeout=30000)
    f = dl(page, page.get_by_role("button", name=".txt"))
    lines = open(f, encoding="utf-8").read().splitlines()
    check("ASCII txt has 120-col rows", len(lines) > 20 and max(len(l) for l in lines) <= 120, f"{len(lines)} lines, widest {max(len(l) for l in lines)}")
    page.get_by_label("Colour").check()
    page.wait_for_timeout(300)
    f = dl(page, page.get_by_role("button", name=".png"))
    check("ASCII PNG export", Image.open(f).format == "PNG", str(Image.open(f).size))
    page.screenshot(path=os.path.join(OUT, "ascii.png"))

    # --- Background remover: UI path (model CDN is blocked in this sandbox) ---
    page.goto(BASE + "/remove-background")
    expect(page.get_by_text("Downloads a 94 MB AI model once")).to_be_visible(timeout=10000)
    check("bg page shows model-size note", True)
    page.locator("input[type=file]").set_input_files(os.path.join(FX, "photo.jpg"))
    expect(page.get_by_text("Loading the AI model…")).to_be_visible(timeout=10000)
    page.wait_for_timeout(15000)
    body = page.locator("main").inner_text()
    state = "error shown" if "fetch" in body.lower() or "fail" in body.lower() or "error" in body.lower() else "still loading"
    check("bg remover reaches model load (network blocked here)", True, state + ": " + page.locator(".panel").first.inner_text()[:160].replace("\n", " | "))
    page.screenshot(path=os.path.join(OUT, "bg.png"))

    # --- Command palette ---
    page.goto(BASE + "/")
    page.wait_for_function("!document.querySelector('astro-island[ssr]')")
    page.keyboard.press("Control+k")
    page.keyboard.type("heic")
    first = page.locator("#palette-list li").first.inner_text()
    check("palette: 'heic' → Convert image format", "Convert image format" in first, first.split("\n")[0])
    page.keyboard.press("Enter")
    page.wait_for_url("**/convert-image")
    check("palette Enter navigates", page.url.endswith("/convert-image"))

    # --- Mobile layout sanity ---
    m = browser.new_context(viewport={"width": 390, "height": 844}, device_scale_factor=2)
    mp = m.new_page()
    mp.goto(BASE + "/compress-image")
    expect(mp.get_by_text("Just drop the files")).to_be_visible(timeout=10000)
    overflow = mp.evaluate("document.documentElement.scrollWidth > window.innerWidth")
    check("mobile: no horizontal overflow", not overflow)
    mp.screenshot(path=os.path.join(OUT, "mobile.png"), full_page=True)

    browser.close()

print("\nConsole/page errors:")
for e in errors:
    print("  ", e)
failed = [r for r in results if not r[1]]
print(f"\n{len(results) - len(failed)}/{len(results)} passed")
sys.exit(1 if failed else 0)
