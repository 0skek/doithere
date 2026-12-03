"""End-to-end checks for the Wave 2 (India) tools, against the production build.
Run: npm run build && npx astro preview --port 4321 &  then  python3 tests/e2e_w2.py
"""
import os, re, subprocess, sys, zipfile
from PIL import Image
from playwright.sync_api import sync_playwright, expect

BASE = os.environ.get("BASE_URL", "http://127.0.0.1:4321")
HERE = os.path.dirname(__file__)
FX = os.path.join(HERE, "fixtures")
if not os.path.exists(os.path.join(FX, "document.jpg")):
    sys.path.insert(0, HERE)
    import make_fixtures_w2  # noqa: F401
OUT = os.path.join(HERE, "out")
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


def pdf_text(path):
    return subprocess.run(["pdftotext", "-layout", path, "-"], capture_output=True, text=True).stdout


def pdf_pages(path):
    out = subprocess.run(["pdfinfo", path], capture_output=True, text=True).stdout
    m = re.search(r"Pages:\s+(\d+)", out)
    return int(m.group(1)) if m else 0


with sync_playwright() as p:
    browser = p.chromium.launch()
    ctx = browser.new_context(accept_downloads=True, viewport={"width": 1280, "height": 900})
    page = ctx.new_page()
    page.on("pageerror", lambda e: errors.append(f"pageerror {page.url}: {e}"))
    page.on("console", lambda m: m.type == "error" and errors.append(f"console {page.url}: {m.text[:200]}"))

    # --- Exam resizer: IBPS PO static page + photo ---
    page.goto(BASE + "/ibps-po-photo-resize")
    table = page.locator("table").inner_text()
    check("IBPS page: static spec table", "200 × 230" in table and "20–50 KB" in table and "140 × 60" in table, table.replace("\n", " | ")[:120])
    check("IBPS page: source link to ibps.in", page.locator("a[href*='ibps.in']").count() >= 1)
    page.locator("input[type=file]").set_input_files(os.path.join(FX, "portrait.jpg"))
    btn = page.get_by_role("button", name="Download photo")
    expect(btn).to_be_enabled(timeout=60000)
    f = dl(page, btn)
    im, size = Image.open(f), os.path.getsize(f)
    check("IBPS photo is 200×230 JPEG", im.size == (200, 230) and im.format == "JPEG", f"{im.size} {im.format}")
    check("IBPS photo within 20–50 KB", 20 * 1024 <= size <= 50 * 1000, f"{size} bytes")
    check("light background passes", page.get_by_text("Light background").is_visible())
    page.screenshot(path=os.path.join(OUT, "exam-photo.png"), full_page=True)

    # --- Signature: tiny plain image → padded up to the 10 KB minimum ---
    page.get_by_role("radio", name="Signature").click()
    page.locator("input[type=file]").set_input_files(os.path.join(FX, "signature.png"))
    btn = page.get_by_role("button", name="Download signature")
    expect(btn).to_be_enabled(timeout=60000)
    note = page.locator("aside").inner_text()
    f = dl(page, btn)
    im, size = Image.open(f), os.path.getsize(f)
    im.load()
    check("IBPS signature is 140×60 and decodes", im.size == (140, 60), str(im.size))
    check("IBPS signature within 10–20 KB", 10 * 1024 <= size <= 20 * 1000, f"{size} bytes; padded={'Padded' in note}")
    px = im.convert("L").getpixel((3, 3))
    check("signature paper whitened", px > 235, f"corner luma {px}")

    # Photo stays loaded when switching back
    page.get_by_role("radio", name="Photo").click()
    expect(page.get_by_role("button", name="Download photo")).to_be_enabled(timeout=30000)
    check("switching document keeps each picture", True)

    # --- JEE Main: free dims, 10–200 KB ---
    page.goto(BASE + "/jee-main-photo-resize")
    page.locator("input[type=file]").set_input_files(os.path.join(FX, "portrait.jpg"))
    btn = page.get_by_role("button", name="Download photo")
    expect(btn).to_be_enabled(timeout=60000)
    f = dl(page, btn)
    size = os.path.getsize(f)
    check("JEE photo 350×450 within 10–200 KB", Image.open(f).size == (350, 450) and 10 * 1024 <= size <= 200 * 1000, f"{size} bytes")

    # --- Custom size ---
    page.goto(BASE + "/exam-photo-signature-resizer")
    page.get_by_label("Exam or form").select_option("custom")
    page.get_by_label("Width px").fill("300")
    page.get_by_label("Height px").fill("400")
    page.get_by_label("Min KB").fill("15")
    page.get_by_label("Max KB").fill("40")
    page.locator("input[type=file]").set_input_files(os.path.join(FX, "photo.jpg"))
    btn = page.get_by_role("button", name="Download photo")
    expect(btn).to_be_enabled(timeout=60000)
    f = dl(page, btn)
    size = os.path.getsize(f)
    check("custom 300×400, 15–40 KB", Image.open(f).size == (300, 400) and 15 * 1024 <= size <= 40 * 1000, f"{size} bytes")

    # --- Merge ---
    page.goto(BASE + "/merge-photo-signature")
    page.locator("input[type=file]").first.set_input_files([os.path.join(FX, "portrait.jpg"), os.path.join(FX, "signature.png")])
    page.get_by_label("Name and date under the photo").check()
    page.get_by_label("Name", exact=True).fill("ASHA VERMA")
    btn = page.get_by_role("button", name="Download merged JPG")
    expect(btn).to_be_enabled(timeout=60000)
    page.wait_for_timeout(600)
    expect(btn).to_be_enabled(timeout=60000)
    f = dl(page, btn)
    im = Image.open(f)
    check("merge: 350 px wide JPG ≤ 100 KB", im.width == 350 and im.format == "JPEG" and os.path.getsize(f) <= 100_000, f"{im.size} {os.path.getsize(f)} bytes")
    page.screenshot(path=os.path.join(OUT, "merge.png"), full_page=True)

    # --- Scanner: auto-detect + flatten + PDF under a limit ---
    page.goto(BASE + "/document-scanner")
    page.locator("input[type=file]").set_input_files(os.path.join(FX, "document.jpg"))
    expect(page.get_by_alt_text("Flattened page preview")).to_be_visible(timeout=30000)
    page.get_by_role("radio", name="JPG").click()
    f = dl(page, page.get_by_role("button", name=re.compile("Download JPG")))
    im = Image.open(f).convert("L")
    w, h = im.size
    # Page area only → bright overall and portrait ~A4. The dark table would pull the mean down.
    edge = [im.getpixel((x, y)) for x, y in [(5, h // 2), (w - 6, h // 2), (w // 2, 5), (w // 2, h - 6)]]
    check("scan: portrait, A4-ish ratio", h > w and abs(h / w - 1.414) < 0.08, f"{w}×{h}")
    check("scan: page edges are paper, not table", min(edge) > 180, f"edge lumas {edge}")
    page.screenshot(path=os.path.join(OUT, "scan.png"), full_page=True)
    page.get_by_role("radio", name="B&W").click()
    page.get_by_role("radio", name="PDF").click()
    page.locator("input[type=file]").last.set_input_files(os.path.join(FX, "document.jpg"))
    page.get_by_label(re.compile("under a size limit")).check()
    page.get_by_label("Size limit in KB").fill("150")
    f = dl(page, page.get_by_role("button", name=re.compile("Download PDF")), timeout=120000)
    check("scan: 2-page PDF under 150 KB", pdf_pages(f) == 2 and os.path.getsize(f) <= 150_000, f"{pdf_pages(f)} pages, {os.path.getsize(f)} bytes")

    # --- UPI QR ---
    page.goto(BASE + "/upi-qr-code-generator")
    page.get_by_label("UPI ID").fill("sharmastore@okicici")
    page.get_by_label("Name on the account").fill("Sharma General Store")
    page.get_by_label("Fixed amount (optional)").fill("250")
    expect(page.get_by_alt_text(re.compile("UPI QR code"))).to_be_visible()
    href = page.get_by_role("link", name="open the link").get_attribute("href")
    check("UPI link is correct", href == "upi://pay?pa=sharmastore@okicici&pn=Sharma%20General%20Store&am=250.00&cu=INR", href)
    f = dl(page, page.get_by_role("button", name="QR .png"))
    check("UPI QR PNG ≥ 1000 px", Image.open(f).width >= 1000, str(Image.open(f).size))
    f = dl(page, page.get_by_role("button", name="Shop standee (PDF)"))
    check("UPI standee PDF", pdf_pages(f) == 1, f"{os.path.getsize(f)} bytes")
    page.get_by_label("UPI ID").fill("not a vpa")
    page.get_by_label("Name on the account").click()
    check("UPI rejects a bad ID", page.get_by_text("doesn’t look like a UPI ID").is_visible())

    # --- GST invoice ---
    page.goto(BASE + "/gst-invoice-generator")
    page.get_by_label("Business name").fill("Sharma Traders")
    page.get_by_label("GSTIN", exact=True).fill("27AAPFU0939F1ZV")
    page.get_by_role("button", name="Save profile").click()
    page.get_by_label("Buyer name").fill("Mehta & Sons")
    page.get_by_label("Item 1").fill("Steel almirah")
    page.get_by_label("HSN/SAC").fill("9403")
    page.get_by_label("Qty").fill("2")
    page.get_by_label("Rate ₹").fill("1000")
    aside = page.locator("aside").inner_text()
    check("GST intra-state: CGST+SGST, total 2,360", "CGST" in aside and "2,360.00" in aside, aside.replace("\n", " | ")[:160])
    f = dl(page, page.get_by_role("button", name="Download invoice (PDF)"))
    t = pdf_text(f)
    check("GST PDF has CGST, SGST, words", "CGST" in t and "SGST" in t and "Rupees Two Thousand Three Hundred Sixty Only" in t, f"{len(t)} chars")
    check("invoice number advanced", page.get_by_label("Invoice no.").input_value() == "INV-2", page.get_by_label("Invoice no.").input_value())
    page.get_by_label("Buyer GSTIN (if registered)").fill("29AAGCB7383J1Z4")
    page.wait_for_timeout(200)
    aside = page.locator("aside").inner_text()
    check("GST inter-state (buyer in Karnataka): IGST", "IGST" in aside and "CGST" not in aside)
    page.screenshot(path=os.path.join(OUT, "gst.png"), full_page=True)
    page.reload()
    try:
        expect(page.get_by_text("Sharma Traders")).to_be_visible(timeout=10000)
        saved = True
    except AssertionError:
        saved = False
    check("GST profile saved locally (survives reload)", saved and page.get_by_label("Invoice no.").input_value() == "INV-2", page.get_by_label("Invoice no.").input_value())

    # --- Rent receipts ---
    page.goto(BASE + "/rent-receipt-generator")
    page.get_by_label("Tenant name (you)").fill("Asha Verma")
    page.get_by_label("Monthly rent (₹)").fill("15000")
    page.get_by_label("Landlord name").fill("R K Gupta")
    check("PAN warning above ₹1 lakh/yr", page.get_by_text("employers usually need the landlord’s PAN").is_visible())
    page.get_by_label("Landlord PAN").fill("ABCDE1234F")
    page.get_by_label("Rented property address").fill("Flat 4B, Green Park, New Delhi 110016")
    page.get_by_label("From month").fill("2025-04")
    page.get_by_label("To month").fill("2026-03")
    page.get_by_label("Paid by").select_option("Cash")
    f = dl(page, page.get_by_role("button", name=re.compile("Download 12 receipts")))
    t = pdf_text(f)
    check("rent: 12 receipts on 4 pages", pdf_pages(f) == 4 and t.count("RENT RECEIPT") == 12, f"{pdf_pages(f)} pages, {t.count('RENT RECEIPT')} receipts")
    check("rent: amount in words + PAN + stamp box", "Rupees Fifteen Thousand Only" in t and "ABCDE1234F" in t and "Revenue" in t)

    # --- Home lists the new section; palette finds exam tool ---
    page.goto(BASE + "/")
    check("home shows India section", page.get_by_text("Forms & exams — India").is_visible())
    page.wait_for_function("!document.querySelector('astro-island[ssr]')")
    page.keyboard.press("Control+k")
    page.keyboard.type("signature 10kb")
    first = page.locator("#palette-list li").first.inner_text()
    check("palette: 'signature 10kb' → exam resizer", "Exam photo" in first, first.split("\n")[0])

    # --- Mobile ---
    m = browser.new_context(viewport={"width": 360, "height": 740}, device_scale_factor=2)
    mp = m.new_page()
    for path in ["/ibps-po-photo-resize", "/gst-invoice-generator", "/document-scanner", "/upi-qr-code-generator", "/rent-receipt-generator", "/merge-photo-signature"]:
        mp.goto(BASE + path)
        mp.wait_for_timeout(400)
        check(f"mobile 360px: no overflow on {path}", not mp.evaluate("document.documentElement.scrollWidth > window.innerWidth"))
    mp.goto(BASE + "/ibps-po-photo-resize")
    mp.locator("input[type=file]").set_input_files(os.path.join(FX, "portrait.jpg"))
    expect(mp.get_by_role("button", name="Download photo")).to_be_enabled(timeout=60000)
    check("mobile: exam tool works, no overflow", not mp.evaluate("document.documentElement.scrollWidth > window.innerWidth"))
    mp.screenshot(path=os.path.join(OUT, "mobile-exam.png"), full_page=True)
    browser.close()

print("\nConsole/page errors:")
for e in errors:
    print("  ", e)
failed = [r for r in results if not r[1]]
print(f"\n{len(results) - len(failed)}/{len(results)} passed")
sys.exit(1 if failed or errors else 0)
