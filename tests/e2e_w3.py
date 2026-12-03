"""End-to-end checks for the Wave 3 PDF tools, against the production build.
Run: npm run build && npx astro preview --port 4321 &  then  python3 tests/e2e_w3.py
Needs pdftotext/pdfinfo (poppler-utils).
"""
import os, re, subprocess, sys, zipfile
from urllib.parse import urlparse
import numpy as np
from PIL import Image
from playwright.sync_api import sync_playwright, expect

BASE = os.environ.get("BASE_URL", "http://127.0.0.1:4321")
HERE = os.path.dirname(__file__)
FX = os.path.join(HERE, "fixtures")
if not os.path.exists(os.path.join(FX, "scan3.pdf")):
    sys.path.insert(0, HERE)
    import make_fixtures_w3  # noqa: F401
if not os.path.exists(os.path.join(FX, "portrait.jpg")):
    sys.path.insert(0, HERE)
    import make_fixtures_w2  # noqa: F401
OUT = os.path.join(HERE, "out")
os.makedirs(OUT, exist_ok=True)
results, errors, foreign = [], [], []
TEXT5, SCAN3 = os.path.join(FX, "text5.pdf"), os.path.join(FX, "scan3.pdf")


def check(name, cond, detail=""):
    results.append((name, bool(cond), detail))
    print(("PASS " if cond else "FAIL ") + name + (f" — {detail}" if detail else ""))


def dl(page, locator, timeout=90000):
    with page.expect_download(timeout=timeout) as d:
        locator.click()
    path = os.path.join(OUT, d.value.suggested_filename)
    d.value.save_as(path)
    return path


def pdf_text(path):
    return subprocess.run(["pdftotext", path, "-"], capture_output=True, text=True).stdout


def pdf_info(path, *args):
    return subprocess.run(["pdfinfo", *args, path], capture_output=True, text=True).stdout


def pdf_pages(path):
    m = re.search(r"Pages:\s+(\d+)", pdf_info(path))
    return int(m.group(1)) if m else 0


def page_order(path):
    return [int(x) for x in re.findall(r"Page (\d+) of 5", pdf_text(path))]


origin = urlparse(BASE).netloc
with sync_playwright() as p:
    browser = p.chromium.launch()
    ctx = browser.new_context(accept_downloads=True, viewport={"width": 1280, "height": 900})
    page = ctx.new_page()
    page.on("pageerror", lambda e: errors.append(f"pageerror {page.url}: {e}"))
    page.on("console", lambda m: m.type == "error" and errors.append(f"console {page.url}: {m.text[:200]}"))
    # Privacy: PDF tools must not talk to any other origin (no CDN for pdf.js, fonts or WASM).
    page.on("request", lambda r: urlparse(r.url).netloc not in (origin, "") and not r.url.startswith(("data:", "blob:")) and foreign.append(r.url))

    # --- Merge: two PDFs + a photo, reordered ---
    page.goto(BASE + "/merge-pdf")
    page.locator("input[type=file]").set_input_files([TEXT5, SCAN3, os.path.join(FX, "portrait.jpg")])
    btn = page.get_by_role("button", name=re.compile(r"Merge 3 files \(9 pages\)"))
    expect(btn).to_be_enabled(timeout=60000)
    page.get_by_role("button", name="Move scan3.pdf up").click()
    f = dl(page, btn)
    t = pdf_text(f)
    check("merge: 9 pages", pdf_pages(f) == 9, f"{pdf_pages(f)} pages")
    check("merge: text pages kept, selectable", page_order(f) == [1, 2, 3, 4, 5])
    first_text_page = next(i for i, chunk in enumerate(t.split("\f")) if "Page 1 of 5" in chunk)
    check("merge: order follows the list (scan pages before text)", first_text_page == 3, f"text starts on page {first_text_page + 1}")

    # --- Organize: delete page 2, rotate page 1, move last to first ---
    page.goto(BASE + "/organize-pdf-pages")
    page.locator("input[type=file]").set_input_files(TEXT5)
    expect(page.get_by_alt_text("Page 5")).to_be_visible(timeout=60000)
    page.get_by_role("button", name="Delete page 2").click()
    page.get_by_role("button", name="Rotate page 1").click()
    for i in [4, 3, 2]:
        page.get_by_role("button", name=f"Move page {i} earlier").click()
    f = dl(page, page.get_by_role("button", name=re.compile(r"Download PDF \(4 pages\)")))
    check("organize: 4 pages, order 5,1,3,4", page_order(f) == [5, 1, 3, 4], str(page_order(f)))
    rot = re.findall(r"Page\s+(\d+) rot:\s+(\d+)", pdf_info(f, "-f", "1", "-l", "4"))
    check("organize: old page 1 rotated 90°", ("2", "90") in rot and ("1", "0") in rot, str(rot))

    # --- Split ---
    page.goto(BASE + "/split-pdf")
    page.locator("input[type=file]").set_input_files(TEXT5)
    expect(page.get_by_text("5 pages ·")).to_be_visible(timeout=30000)
    page.get_by_label("Page ranges").fill("5, 1")
    f = dl(page, page.get_by_role("button", name=re.compile(r"Download PDF \(2 pages\)")))
    check("split/pick: pages 5,1 in that order", page_order(f) == [5, 1], str(page_order(f)))
    page.get_by_role("radio", name="By range").click()
    page.get_by_label("Page ranges").fill("1-2, 4-")
    f = dl(page, page.get_by_role("button", name=re.compile(r"Download 2 PDFs")))
    z = zipfile.ZipFile(f)
    names = sorted(z.namelist())
    check("split/ranges: zip of p1-2 and p4-5", names == ["text5-p1-2.pdf", "text5-p4-5.pdf"], str(names))
    page.get_by_label("Page ranges").fill("2-9")
    check("split: range past the end is explained", page.get_by_text("goes past the end").is_visible())
    page.get_by_role("radio", name="Every page").click()
    f = dl(page, page.get_by_role("button", name=re.compile(r"Download 5 PDFs")))
    check("split/each: 5 files", len(zipfile.ZipFile(f).namelist()) == 5)

    # --- JPG to PDF ---
    page.goto(BASE + "/jpg-to-pdf")
    page.locator("input[type=file]").set_input_files([os.path.join(FX, "portrait.jpg"), os.path.join(FX, "photo.jpg")])
    f = dl(page, page.get_by_role("button", name=re.compile(r"Make PDF \(2 pages\)")))
    info = pdf_info(f, "-f", "1", "-l", "2")
    check("jpg→pdf: 2 A4 pages", pdf_pages(f) == 2 and ("595.28 x 841.89" in info or "841.89 x 595.28" in info), re.findall(r"size:.*", info)[:2])
    jpg_bytes = os.path.getsize(os.path.join(FX, "portrait.jpg")) + os.path.getsize(os.path.join(FX, "photo.jpg"))
    check("jpg→pdf: JPGs embedded untouched (size ≈ inputs)", abs(os.path.getsize(f) - jpg_bytes) < 4000, f"{os.path.getsize(f)} vs {jpg_bytes}")

    # --- PDF to JPG ---
    page.goto(BASE + "/pdf-to-jpg")
    page.locator("input[type=file]").set_input_files(TEXT5)
    page.get_by_role("button", name="Convert 5 pages to JPG").click()
    zbtn = page.get_by_role("button", name="Download all (ZIP)")
    expect(page.get_by_alt_text("Page 5")).to_be_visible(timeout=60000)
    f = dl(page, zbtn)
    z = zipfile.ZipFile(f)
    first = sorted(z.namelist())[0]
    z.extract(first, OUT)
    im = Image.open(os.path.join(OUT, first))
    check("pdf→jpg: 5 JPGs at 150 dpi (1240×1754)", len(z.namelist()) == 5 and im.size == (1240, 1754) and im.format == "JPEG", f"{len(z.namelist())} {im.size}")
    dark = int((np.asarray(im.convert("L")) < 100).sum())
    check("pdf→jpg: text actually rendered (standard font from /pdfjs)", dark > 2000, f"{dark} dark px")

    # --- Compress: size limit ---
    page.goto(BASE + "/compress-pdf")
    page.locator("input[type=file]").set_input_files(SCAN3)
    expect(page.get_by_text("3 pages ·")).to_be_visible(timeout=60000)
    page.get_by_label("Fit under a size limit").check()
    page.get_by_label("Size limit in KB").fill("150")
    page.get_by_role("button", name="Compress PDF").click()
    f = dl(page, page.get_by_role("button", name="Download PDF"), timeout=120000)
    size = os.path.getsize(f)
    check("compress: 5.3 MB scan fits under 150 KB", size <= 150 * 1000 and pdf_pages(f) == 3, f"{size} bytes, {pdf_pages(f)} pages")
    check("compress: page size kept", "Page size:" in pdf_info(f) and abs(float(re.search(r"Page size:\s+([\d.]+)", pdf_info(f)).group(1)) - float(re.search(r"Page size:\s+([\d.]+)", pdf_info(SCAN3)).group(1))) < 1)
    # Lossless on a text PDF: still has text.
    page.locator("input[type=file]").set_input_files(TEXT5)
    page.get_by_role("radio", name="Keep text").click()
    page.get_by_role("button", name="Compress PDF").click()
    f = dl(page, page.get_by_role("button", name="Download PDF"))
    check("compress/keep text: text survives", page_order(f) == [1, 2, 3, 4, 5])

    # --- Password-protected PDF gives a clear message (qpdf if available) ---
    locked = os.path.join(OUT, "locked.pdf")
    if subprocess.run(["which", "qpdf"], capture_output=True).returncode == 0:
        subprocess.run(["qpdf", "--encrypt", "u", "o", "256", "--", TEXT5, locked], check=True)
        page.goto(BASE + "/split-pdf")
        page.locator("input[type=file]").set_input_files(locked)
        expect(page.get_by_text("password-protected")).to_be_visible(timeout=30000)
        check("locked PDF: friendly message", True)

    # --- Home: PDF drop suggests PDF tools; section listed ---
    page.goto(BASE + "/")
    check("home shows PDF section", page.get_by_role("heading", name="PDF tools").is_visible())
    page.locator("input[type=file]").set_input_files(TEXT5)
    sugg = page.locator("button", has_text="Compress PDF")
    check("home: PDF drop suggests Compress PDF", sugg.first.is_visible())
    check("home: PDF drop doesn't suggest image tools", page.locator("button", has_text="Resize image").count() == 0)

    # --- Mobile ---
    m = browser.new_context(viewport={"width": 360, "height": 740}, device_scale_factor=2)
    mp = m.new_page()
    for path in ["/merge-pdf", "/organize-pdf-pages", "/split-pdf", "/compress-pdf", "/jpg-to-pdf", "/pdf-to-jpg"]:
        mp.goto(BASE + path)
        mp.wait_for_timeout(300)
        check(f"mobile 360px: no overflow on {path}", not mp.evaluate("document.documentElement.scrollWidth > window.innerWidth"))
    mp.goto(BASE + "/organize-pdf-pages")
    mp.locator("input[type=file]").set_input_files(TEXT5)
    expect(mp.get_by_alt_text("Page 5")).to_be_visible(timeout=60000)
    check("mobile: organize grid fits", not mp.evaluate("document.documentElement.scrollWidth > window.innerWidth"))
    mp.screenshot(path=os.path.join(OUT, "mobile-organize.png"), full_page=True)
    browser.close()

check("no requests to other origins", not foreign, ", ".join(foreign[:3]))
print("\nConsole/page errors:")
for e in errors:
    print("  ", e)
failed = [r for r in results if not r[1]]
print(f"\n{len(results) - len(failed)}/{len(results)} passed")
sys.exit(1 if failed or errors else 0)
