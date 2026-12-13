"""End-to-end checks for Wave 6 (passport photo sheet, fill PDF form, collage, favicons),
against the production build.
Run: npm run build && npx astro preview --port 4321 &  then  python3 tests/e2e_w6.py
Needs poppler-utils, node (for the form fixture) and `pip install playwright pillow numpy pypdf`.
CHROMIUM=/path/to/chrome overrides the browser.
"""
import io, json, os, re, subprocess, sys, zipfile
from urllib.parse import urlparse
from PIL import Image
from pypdf import PdfReader
from playwright.sync_api import sync_playwright, expect

BASE = os.environ.get("BASE_URL", "http://127.0.0.1:4321")
HERE = os.path.dirname(__file__)
FX = os.path.join(HERE, "fixtures")
sys.path.insert(0, HERE)
if not os.path.exists(os.path.join(FX, "text5.pdf")):
    import make_fixtures_w3  # noqa: F401
if not os.path.exists(os.path.join(FX, "portrait.jpg")):
    import make_fixtures_w2  # noqa: F401
if not os.path.exists(os.path.join(FX, "quad.png")):
    import make_fixtures_w4  # noqa: F401
if not os.path.exists(os.path.join(FX, "form2.pdf")):
    subprocess.run(["node", os.path.join(HERE, "make_fixtures_w6.mjs")], check=True)
OUT = os.path.join(HERE, "out")
os.makedirs(OUT, exist_ok=True)
results, errors, foreign = [], [], []
F = lambda n: os.path.join(FX, n)


def check(name, cond, detail=""):
    results.append((name, bool(cond), detail))
    print(("PASS " if cond else "FAIL ") + name + (f" — {detail}" if detail else ""))


def dl(page, locator, timeout=90000):
    with page.expect_download(timeout=timeout) as d:
        locator.click()
    path = os.path.join(OUT, d.value.suggested_filename)
    d.value.save_as(path)
    return path


def fields(path):
    out = {}
    for k, v in (PdfReader(path).get_fields() or {}).items():
        val, opt = v.get("/V"), v.get("/Opt")
        # pdf-lib stores radio choices as indexes into /Opt ("/0" → first option).
        if opt and isinstance(val, str) and val[1:].isdigit():
            val = "/" + str(opt[int(val[1:])])
        out[k] = val
    return out


origin = urlparse(BASE).netloc
with sync_playwright() as p:
    browser = p.chromium.launch(executable_path=os.environ.get("CHROMIUM") or None)
    ctx = browser.new_context(accept_downloads=True, viewport={"width": 1280, "height": 900})
    ctx.grant_permissions(["clipboard-read", "clipboard-write"])
    page = ctx.new_page()
    page.on("pageerror", lambda e: errors.append(f"pageerror {page.url}: {e}"))
    page.on("console", lambda m: m.type == "error" and errors.append(f"console {page.url}: {m.text[:200]}"))
    page.on("request", lambda r: urlparse(r.url).netloc not in (origin, "") and not r.url.startswith(("data:", "blob:")) and foreign.append(r.url))

    # --- Fill PDF form ---
    page.goto(BASE + "/fill-pdf-form")
    page.locator("input[type=file]").set_input_files(F("form2.pdf"))
    expect(page.get_by_role("heading", name="Page 2")).to_be_visible(timeout=30000)
    check("form: fields grouped by page with readable labels",
          all(page.get_by_text(t, exact=True).count() for t in ["Full name", "Postal address", "Pin code", "State", "Gender", "Agree terms"]))
    page.get_by_label("Full name").fill("Asha Rao")
    page.get_by_label("Postal address").fill("12 MG Road\nBengaluru")
    page.get_by_label("Pin code").fill("56000199")
    check("form: max length enforced", page.get_by_label("Pin code").input_value() == "560001")
    page.get_by_label("State").select_option("Karnataka")
    page.get_by_role("radio", name="Female").check()
    page.get_by_label("Agree terms").check()
    check("form: progress counts filled fields", page.get_by_text("6 of 6 fields").is_visible())
    f = dl(page, page.get_by_role("button", name="Download filled PDF"))
    v = fields(f)
    check("form: values saved into the PDF's fields",
          v.get("applicant.full_name") == "Asha Rao" and v.get("pin_code") == "560001" and v.get("state") == "Karnataka" and v.get("gender") == "/Female" and str(v.get("agree_terms")) not in ("/Off", "None"),
          str({k: v[k] for k in v if k != "applicant"}))
    check("form: multiline text keeps its line break", str(v.get("postalAddress")) == "12 MG Road\nBengaluru", repr(v.get("postalAddress")))
    page.get_by_role("checkbox", name=re.compile("Lock the answers")).check()
    f = dl(page, page.get_by_role("button", name="Download filled PDF"))
    t = subprocess.run(["pdftotext", f, "-"], capture_output=True, text=True).stdout
    check("form/lock: no fields left, answers printed on the page", not fields(f) and "Asha Rao" in t and "560001" in t, t.strip()[:60].replace("\n", " "))
    page.get_by_role("button", name="Undo my changes").click()
    check("form: undo restores the blank form", page.get_by_label("Full name").input_value() == "" and page.get_by_text("0 of 6 fields").is_visible())
    page.locator("input[type=file]").set_input_files(F("text5.pdf"))
    check("form: flat PDF explained", page.get_by_text("This PDF has no fillable fields.").is_visible() or (page.wait_for_timeout(1500) or page.get_by_text("This PDF has no fillable fields.").is_visible()))

    # --- Passport photo sheet ---
    page.goto(BASE + "/passport-size-photo-maker")
    page.locator("input[type=file]").set_input_files(F("portrait.jpg"))
    expect(page.get_by_alt_text("Print sheet with 8 photos")).to_be_visible(timeout=30000)
    f = dl(page, page.get_by_role("button", name="Download sheet (JPG)"))
    im = Image.open(f).convert("RGB")
    check("passport: 8 on 4×6 in at 300 dpi (1800×1200)", im.size == (1800, 1200), str(im.size))
    check("passport: white margin, photos inside", sum(im.getpixel((5, 5))) > 760 and sum(im.getpixel((230, 330))) < 700)
    # Count photo columns along a line through the first row (ignoring JPEG specks).
    row = [sum(im.getpixel((x, 330))) < 720 for x in range(im.width)]
    runs, start = [], None
    for x, on in enumerate(row + [False]):
        if on and start is None:
            start = x
        elif not on and start is not None:
            if x - start > 50:
                runs.append(x - start)
            start = None
    check("passport: 4 columns about 413 px (35 mm) wide", len(runs) == 4 and all(405 <= r <= 420 for r in runs), str(runs))
    f = dl(page, page.get_by_role("button", name="Download as PDF"))
    info = subprocess.run(["pdfinfo", f], capture_output=True, text=True).stdout
    check("passport/PDF: page is exactly 6 × 4 in", re.search(r"Page size:\s+432(\.\d+)? x 288", info) is not None, re.search(r"Page size:.*", info).group(0))
    page.get_by_role("radio", name="A4").click()
    expect(page.get_by_alt_text("Print sheet with 30 photos")).to_be_visible(timeout=15000)
    check("passport: 30 on A4", True)
    page.get_by_role("radio", name=re.compile("2 × 2 in")).click()
    expect(page.get_by_alt_text(re.compile(r"Print sheet with \d+ photos"))).to_be_visible()
    f = dl(page, page.get_by_role("button", name="Download sheet (JPG)"))
    check("passport: 2×2 in on A4 → 2480×3508 sheet", Image.open(f).size == (2480, 3508), str(Image.open(f).size))

    # --- Collage ---
    page.goto(BASE + "/photo-collage-maker")
    page.locator("input[type=file]").set_input_files([F("quad.png"), F("portrait.jpg"), F("photo.jpg")])
    expect(page.get_by_label("Collage of 3 pictures")).to_be_visible(timeout=30000)
    f = dl(page, page.get_by_role("button", name="Download collage (JPG)"))
    im = Image.open(f).convert("RGB")
    first = im.getpixel((60, 60))
    check("collage: 2400×2400 square", im.size == (2400, 2400), str(im.size))
    check("collage: first picture top-left (red quarter of quad.png)", first[0] > 180 and first[1] < 80, str(first))
    page.get_by_role("button", name="Move quad.png down").click()
    page.get_by_role("radio", name="16:9").click()
    page.wait_for_timeout(300)
    f = dl(page, page.get_by_role("button", name="Download collage (JPG)"))
    im = Image.open(f).convert("RGB")
    check("collage: 16:9 is 2400×1350 and reorder applied", im.size == (2400, 1350) and im.getpixel((60, 60)) != first, f"{im.size} {im.getpixel((60, 60))}")
    page.get_by_role("button", name="Remove photo.jpg").click()
    check("collage: remove a picture", page.get_by_label("Collage of 2 pictures").is_visible())

    # --- Favicon ---
    page.goto(BASE + "/favicon-generator")
    page.get_by_label("Letters or emoji").fill("Dh")
    page.get_by_label("Site name (for the app icon)").fill("DoItHere")
    expect(page.get_by_alt_text("Home screen icon")).to_be_visible(timeout=15000)
    z = dl(page, page.get_by_role("button", name="Download all icons (ZIP)"))
    zf = zipfile.ZipFile(z)
    names = sorted(zf.namelist())
    check("favicon: ZIP has every file", names == ["add-to-head.html", "apple-touch-icon.png", "favicon.ico", "icon-192.png", "icon-512.png", "site.webmanifest"], str(names))
    ico = Image.open(io.BytesIO(zf.read("favicon.ico")))
    check("favicon: .ico holds 16, 32 and 48 px", sorted(ico.info.get("sizes", [])) == [(16, 16), (32, 32), (48, 48)], str(ico.info.get("sizes")))
    apple = Image.open(io.BytesIO(zf.read("apple-touch-icon.png"))).convert("RGBA")
    check("favicon: apple icon is 180 px and fully opaque", apple.size == (180, 180) and apple.getextrema()[3][0] == 255)
    big = Image.open(io.BytesIO(zf.read("icon-512.png"))).convert("RGBA")
    check("favicon: rounded shape leaves transparent corners at 512 px", big.size == (512, 512) and big.getpixel((2, 2))[3] == 0 and big.getpixel((256, 256))[3] == 255)
    man = json.loads(zf.read("site.webmanifest"))
    check("favicon: manifest names the site and both icons", man["name"] == "DoItHere" and len(man["icons"]) == 2)
    page.get_by_role("button", name="Copy", exact=True).click()
    check("favicon: snippet copied", 'rel="apple-touch-icon"' in page.evaluate("navigator.clipboard.readText()"))
    page.get_by_role("radio", name="Your logo").click()
    page.locator("input[type=file]").set_input_files(F("logo.png"))
    page.wait_for_timeout(800)
    f = dl(page, page.get_by_role("button", name="Just favicon.ico"))
    check("favicon: from a logo, single .ico download", Image.open(f).format == "ICO")

    # --- Home ---
    page.goto(BASE + "/")
    for name in ["Passport size photo sheet", "Fill PDF form", "Photo collage maker", "Favicon generator"]:
        check(f"home lists {name}", page.get_by_role("link", name=re.compile("^" + re.escape(name))).first.is_visible())

    # --- Mobile ---
    m = browser.new_context(viewport={"width": 360, "height": 740}, device_scale_factor=2)
    mp = m.new_page()
    for path in ["/passport-size-photo-maker", "/fill-pdf-form", "/photo-collage-maker", "/favicon-generator"]:
        mp.goto(BASE + path)
        mp.wait_for_timeout(400)
        check(f"mobile 360px: no overflow on {path}", not mp.evaluate("document.documentElement.scrollWidth > window.innerWidth"))
    mp.goto(BASE + "/passport-size-photo-maker")
    mp.locator("input[type=file]").set_input_files(F("portrait.jpg"))
    expect(mp.get_by_alt_text("Print sheet with 8 photos")).to_be_visible(timeout=30000)
    check("mobile: passport sheet fits", not mp.evaluate("document.documentElement.scrollWidth > window.innerWidth"))
    mp.screenshot(path=os.path.join(OUT, "mobile-passport.png"), full_page=True)
    browser.close()

check("no requests to other origins", not foreign, ", ".join(foreign[:3]))
print("\nConsole/page errors:")
for e in errors:
    print("  ", e)
failed = [r for r in results if not r[1]]
print(f"\n{len(results) - len(failed)}/{len(results)} passed")
sys.exit(1 if failed or errors else 0)
