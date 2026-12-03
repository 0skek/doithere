// Single source of truth for every tool. Pages, sitemap, the home grid,
// the command palette and drop-zone suggestions are all generated from this.
// Adding a tool = one entry here + one component in components/tools.

export type Category = 'ai' | 'image' | 'pdf' | 'india';

export interface ToolMeta {
  id: string;
  /** URL path segment — keep it matching what people search for. */
  slug: string;
  name: string;
  category: Category;
  /** One line, used on cards and the palette. */
  summary: string;
  /** Meta description, ~150 chars. */
  description: string;
  /** MIME prefixes or exact types this tool accepts. Empty for form tools (no file in). */
  accepts: string[];
  multiple: boolean;
  /** Extra search words for the command palette. */
  keywords: string[];
  howTo: string[];
  faq: { q: string; a: string }[];
  /** Tools that need large model downloads say so up front. */
  modelNote?: string;
  /** Needs cross-origin isolation headers (threaded WASM). */
  isolated?: boolean;
}

const PDF_IN = ['application/pdf'];
const IMAGE_IN = ['image/jpeg', 'image/png', 'image/webp', 'image/avif', 'image/gif', 'image/bmp', 'image/heic', 'image/heif'];

export const TOOLS: ToolMeta[] = [
  {
    id: 'compress',
    slug: 'compress-image',
    name: 'Compress image',
    category: 'image',
    summary: 'Shrink images — or hit an exact size like “under 50 KB”.',
    description:
      'Compress JPG, PNG, WebP and HEIC images in your browser. Set an exact target size like 20 KB or 50 KB for forms. No upload, no limits.',
    accepts: IMAGE_IN,
    multiple: true,
    keywords: ['reduce size', 'kb', 'smaller', 'optimize', '50kb', '20kb', '100kb', 'jpeg', 'form'],
    howTo: [
      'Drop one or more images, or paste with Ctrl+V.',
      'Pick a quality, or switch to “Target size” and enter the KB limit you need.',
      'Download each file, or all of them as a ZIP.',
    ],
    faq: [
      {
        q: 'How does “target size” work?',
        a: 'It searches for the highest quality that fits under your limit. If even the lowest sensible quality is too big, it also scales the image down and tells you the final dimensions.',
      },
      { q: 'Are my images uploaded?', a: 'No. Compression runs in your browser using WebAssembly encoders. You can disconnect from the internet after the page loads and it still works.' },
      { q: 'Which formats can I compress?', a: 'JPG, PNG, WebP, AVIF, GIF (first frame), BMP and iPhone HEIC photos.' },
    ],
  },
  {
    id: 'resize',
    slug: 'resize-image',
    name: 'Resize image',
    category: 'image',
    summary: 'Resize by pixels, percentage or social-media preset.',
    description:
      'Resize images to exact pixels, a percentage, or presets for Instagram, YouTube and LinkedIn — high-quality resampling, entirely in your browser.',
    accepts: IMAGE_IN,
    multiple: true,
    keywords: ['dimensions', 'pixels', 'scale', 'instagram', 'youtube thumbnail', 'linkedin banner', 'width', 'height'],
    howTo: ['Drop your images.', 'Choose pixels, a percentage or a preset. Aspect ratio is locked by default.', 'Download the resized files.'],
    faq: [
      { q: 'Will resizing blur my image?', a: 'Downscaling uses Lanczos resampling with light sharpening, so results stay crisp. Upscaling past the original size will always soften an image; an AI upscaler is on the roadmap.' },
      { q: 'Can I resize many images at once?', a: 'Yes. Drop as many as you like and download them together as a ZIP.' },
    ],
  },
  {
    id: 'convert',
    slug: 'convert-image',
    name: 'Convert image format',
    category: 'image',
    summary: 'HEIC, WebP, AVIF, PNG, JPG — convert between them.',
    description:
      'Convert HEIC to JPG, WebP to PNG, PNG to AVIF and more. Batch conversion in your browser — your photos never leave your device.',
    accepts: IMAGE_IN,
    multiple: true,
    keywords: ['heic to jpg', 'webp to png', 'png to jpg', 'avif', 'iphone photo', 'format', 'jpeg'],
    howTo: ['Drop images in any common format, including iPhone HEIC.', 'Choose the output format and quality.', 'Download, or grab everything as a ZIP.'],
    faq: [
      { q: 'Can I convert iPhone HEIC photos?', a: 'Yes. HEIC is decoded locally with a WebAssembly build of libheif, so it works even in browsers that cannot open HEIC on their own.' },
      { q: 'Which output format should I pick?', a: 'JPG for maximum compatibility, WebP or AVIF for the smallest files on the web, PNG when you need transparency or lossless quality.' },
    ],
  },
  {
    id: 'metadata',
    slug: 'remove-exif-metadata',
    name: 'View & remove metadata',
    category: 'image',
    summary: 'See hidden EXIF/GPS data and strip it before sharing.',
    description:
      'See the hidden EXIF data in your photos — GPS location, camera, date — and remove it before sharing. Lossless for JPG and PNG. Runs locally.',
    accepts: ['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif', 'image/avif'],
    multiple: true,
    keywords: ['exif', 'gps', 'location', 'privacy', 'strip', 'metadata remover', 'camera info'],
    howTo: ['Drop photos.', 'Review what each one reveals — location, device, timestamps.', 'Download clean copies with the metadata removed.'],
    faq: [
      { q: 'Is removal lossless?', a: 'For JPG and PNG, yes — metadata blocks are cut out of the file and the image data is untouched. Other formats are re-encoded at high quality.' },
      { q: 'Why does my photo rotate correctly after stripping?', a: 'Phones often store rotation as metadata. When a photo relies on it, the rotation is applied to the pixels first so the clean copy still displays the right way up.' },
    ],
  },
  {
    id: 'ascii',
    slug: 'image-to-ascii',
    name: 'Image to ASCII art',
    category: 'image',
    summary: 'Turn any picture into ASCII art — mono or colour.',
    description: 'Convert images to ASCII art with adjustable width, character sets and colour. Export as text, PNG or HTML. Free and in-browser.',
    accepts: IMAGE_IN,
    multiple: false,
    keywords: ['ascii', 'text art', 'characters', 'retro', 'terminal'],
    howTo: ['Drop an image.', 'Tune width, character set, contrast and colour.', 'Copy the text, or export PNG / HTML.'],
    faq: [
      { q: 'What width should I use?', a: '80–120 columns suits chat and terminals; 200+ gives detailed results for PNG export.' },
      { q: 'Can I keep the colours?', a: 'Yes. Colour mode tints each character with the source pixel and exports as PNG or HTML.' },
    ],
  },
  {
    id: 'bg-remove',
    slug: 'remove-background',
    name: 'Remove background',
    category: 'ai',
    summary: 'AI background removal that runs on your own GPU.',
    description:
      'Remove image backgrounds with AI running locally in your browser. Transparent PNG, white or custom colour backgrounds. Free, unlimited, no upload.',
    accepts: ['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif', 'image/avif', 'image/bmp'],
    multiple: false,
    keywords: ['background remover', 'transparent', 'cut out', 'png', 'white background', 'passport', 'ai'],
    howTo: [
      'Drop a photo. The first time, the AI model downloads once and is cached.',
      'The subject is cut out on your device — using WebGPU when available.',
      'Pick transparent, white or any colour, then download.',
    ],
    faq: [
      { q: 'Is it really free and unlimited?', a: 'Yes. The model runs on your own computer, so there is no server cost to pass on.' },
      { q: 'Why is the first run slower?', a: 'The AI model downloads once: 94 MB for Best, or 12–25 MB for Light (people only). After that it loads from your browser cache, even offline.' },
      { q: 'Which model is used?', a: 'Best uses BiRefNet-lite (MIT licence), which cuts out any subject — people, pets, products — and copes with blurry photos. Light uses MODNet (Apache-2.0), a smaller model made for portraits. Older phones get Light automatically.' },
    ],
    modelNote: 'Downloads a 94 MB AI model once (12–25 MB in Light mode), then works offline.',
    isolated: true,
  },
  {
    id: 'pdf-merge',
    slug: 'merge-pdf',
    name: 'Merge PDF',
    category: 'pdf',
    summary: 'Join PDFs (and photos) into one file, in the order you choose.',
    description: 'Merge PDF files into one in your browser. Reorder files, add JPG or PNG pages, and download a single PDF. No upload, no watermark, no page limit.',
    accepts: [...PDF_IN, ...IMAGE_IN],
    multiple: true,
    keywords: ['combine pdf', 'join pdf', 'merge pdf', 'add pages', 'pdf joiner', 'certificates in one pdf'],
    howTo: ['Drop your PDFs — and photos, if you want them as pages.', 'Drag the rows (or use the arrows) into the order you want.', 'Download the merged PDF.'],
    faq: [
      { q: 'Does merging change quality?', a: 'No. Pages are copied as they are: text stays selectable and images aren’t recompressed.' },
      { q: 'Can I merge a password-protected PDF?', a: 'Not directly. Open it in a PDF reader, save a copy without the password, then merge that.' },
      { q: 'Is there a file or page limit?', a: 'No fixed limit. Very large files are limited only by your device’s memory.' },
    ],
  },
  {
    id: 'pdf-organize',
    slug: 'organize-pdf-pages',
    name: 'Rotate, reorder & delete PDF pages',
    category: 'pdf',
    summary: 'See every page, then rotate, reorder or remove them.',
    description: 'Rotate PDF pages, change their order or delete pages — with thumbnails of every page. Runs in your browser; the PDF never leaves your device.',
    accepts: PDF_IN,
    multiple: false,
    keywords: ['rotate pdf', 'delete pdf pages', 'remove pages', 'reorder pdf', 'rearrange pdf', 'sideways pdf', 'upside down'],
    howTo: ['Drop a PDF — every page appears as a thumbnail.', 'Rotate pages with ⟳, remove them with ×, drag or use arrows to reorder.', 'Download the new PDF.'],
    faq: [
      { q: 'Will rotating lose quality?', a: 'No. Rotation is stored as a page setting; the content isn’t redrawn.' },
      { q: 'Can I undo?', a: 'Until you download, yes: “Reset” brings back the original order and rotation. Your original file is never changed.' },
    ],
  },
  {
    id: 'pdf-split',
    slug: 'split-pdf',
    name: 'Split PDF',
    category: 'pdf',
    summary: 'Pull out pages, split by ranges, or one PDF per page.',
    description: 'Split a PDF in your browser: extract chosen pages into a new PDF, cut it into ranges, or save every page as its own PDF. Free, private, no upload.',
    accepts: PDF_IN,
    multiple: false,
    keywords: ['extract pages', 'split pdf', 'separate pdf', 'cut pdf', 'pdf pages', 'single page pdf'],
    howTo: ['Drop a PDF.', 'Choose: pick pages into one file, one file per range, or every page separately.', 'Download one PDF, or a ZIP when there are several.'],
    faq: [
      { q: 'How do I write page ranges?', a: 'Separate with commas: “1-3, 5, 8-” means pages 1 to 3, page 5, and 8 to the end. In “By range” mode each part becomes its own PDF.' },
      { q: 'Does splitting reduce quality?', a: 'No. Pages are copied exactly; nothing is re-rendered.' },
    ],
  },
  {
    id: 'pdf-compress',
    slug: 'compress-pdf',
    name: 'Compress PDF',
    category: 'pdf',
    summary: 'Shrink a PDF — or fit it under a limit like 200 KB for a form.',
    description: 'Reduce PDF file size in your browser. Fit a PDF under 100, 200 or 500 KB for upload forms, or repack it losslessly. Your document is never uploaded.',
    accepts: PDF_IN,
    multiple: false,
    keywords: ['reduce pdf size', 'pdf under 200kb', 'pdf 100kb', 'shrink pdf', 'smaller pdf', 'pdf kb', 'compress pdf for form'],
    howTo: ['Drop a PDF.', 'Choose a level, or turn on the size limit and enter the KB your form allows.', 'Check the new size, then download.'],
    faq: [
      { q: 'How can it shrink a PDF so much?', a: '“Make smaller” redraws each page as a compressed image. That makes scanned documents much lighter, but text is no longer selectable. “Keep text” only repacks the file, so savings are smaller.' },
      { q: 'It didn’t get under my limit. What now?', a: 'Try Grey, which is smaller than colour; or split the PDF and upload the parts. A very low limit for many pages may not be reachable while staying readable, and the tool says so instead of handing you an unreadable file.' },
      { q: 'Is my document uploaded?', a: 'No. Pages are rendered and compressed on your device. That matters for ID proofs, certificates and bank statements.' },
    ],
  },
  {
    id: 'images-to-pdf',
    slug: 'jpg-to-pdf',
    name: 'JPG to PDF',
    category: 'pdf',
    summary: 'Photos and scans into one PDF — A4, Letter or image size.',
    description: 'Convert JPG, PNG, HEIC and WebP images to PDF in your browser. Choose A4 or Letter, margins and order. One PDF, no upload, no watermark.',
    accepts: IMAGE_IN,
    multiple: true,
    keywords: ['image to pdf', 'jpg to pdf', 'png to pdf', 'photo to pdf', 'heic to pdf', 'pictures to pdf', 'convert to pdf'],
    howTo: ['Drop your images — iPhone HEIC works too.', 'Put them in order; pick page size, orientation and margin.', 'Download the PDF.'],
    faq: [
      { q: 'Will my photos lose quality?', a: 'JPG and PNG files are placed in the PDF byte for byte. Other formats are converted to high-quality JPG first.' },
      { q: 'Photographing paper documents?', a: 'Use the Document scanner instead: it straightens the page and whitens the paper before making the PDF.' },
    ],
  },
  {
    id: 'pdf-to-images',
    slug: 'pdf-to-jpg',
    name: 'PDF to JPG',
    category: 'pdf',
    summary: 'Every page as a JPG or PNG, at screen or print resolution.',
    description: 'Convert PDF pages to JPG or PNG images in your browser. Pick 72, 150 or 300 dpi, all pages or a range, and download as a ZIP. Nothing is uploaded.',
    accepts: PDF_IN,
    multiple: false,
    keywords: ['pdf to image', 'pdf to png', 'pdf to jpeg', 'convert pdf', 'extract images', 'pdf page to photo'],
    howTo: ['Drop a PDF.', 'Choose JPG or PNG, the resolution and which pages.', 'Download pages one by one, or all as a ZIP.'],
    faq: [
      { q: 'Which resolution should I choose?', a: '150 dpi suits screens and most uploads. 300 dpi is for printing. 72 dpi gives the smallest files.' },
      { q: 'Do fonts render correctly?', a: 'Yes. The PDF is drawn with pdf.js, the same engine as Firefox’s PDF viewer, with its fonts served from this site.' },
    ],
  },
  {
    id: 'exam-photo',
    slug: 'exam-photo-signature-resizer',
    name: 'Exam photo & signature resizer',
    category: 'india',
    summary: 'Exact pixel size and KB range for IBPS, SBI, JEE, CUET forms — checked rule by rule.',
    description:
      'Resize your photo, signature, thumb impression and declaration to the exact size and KB range for IBPS, SBI, JEE Main and CUET forms. Free, private, no upload.',
    accepts: IMAGE_IN,
    multiple: false,
    keywords: ['ssc', 'upsc', 'ibps', 'sbi', 'neet', 'jee', 'cuet', 'photo 20kb', 'signature 10kb', 'form', 'exam', 'passport size', 'thumb impression', 'declaration', 'sarkari'],
    howTo: [
      'Pick your exam and the document: photo, signature, thumb impression or declaration.',
      'Drop the picture and move the frame over your face or signature.',
      'Every rule is checked — pixels, KB range, format, background. Download when it’s all green.',
    ],
    faq: [
      { q: 'Where do the sizes come from?', a: 'From each exam’s official notification or information bulletin. Every preset links to its source and shows the date we last checked it. If your notification says something different, follow the notification and use “Custom size”.' },
      { q: 'My signature comes out under the minimum KB. What happens?', a: 'Small, plain images can be smaller than the minimum even at top quality. The file is then padded with blank bytes that every viewer ignores, so the picture is unchanged and the portal accepts the size.' },
      { q: 'Is 1 KB 1000 or 1024 bytes?', a: 'Portals differ, so results are aimed at a size that passes either way: at least the minimum × 1024 bytes and at most the maximum × 1000 bytes.' },
      { q: 'Is my photo uploaded anywhere?', a: 'No. Cropping, resizing and compression all run in your browser. Nothing leaves your phone or computer.' },
    ],
  },
  {
    id: 'photo-sign-merge',
    slug: 'merge-photo-signature',
    name: 'Merge photo & signature',
    category: 'india',
    summary: 'Photo and signature in one image, with name and date if the form asks.',
    description: 'Combine your photo and signature into one JPG for application forms, add your name and the date, and fit it under a KB limit. Runs in your browser.',
    accepts: IMAGE_IN,
    multiple: true,
    keywords: ['photo signature combine', 'join photo and signature', 'name and date on photo', 'form', 'single image', 'merge'],
    howTo: ['Drop your photo, then your signature (or both at once).', 'Choose the layout and add your name and date if needed.', 'Set the size and KB limit from your form, then download.'],
    faq: [
      { q: 'Which layout does my form want?', a: 'Check the notification. Most that ask for a combined image want the photo on top and the signature below; a few want them side by side.' },
      { q: 'Can I write my name and date on the photo?', a: 'Yes. Turn on the name and date line and it is printed in a white band under the photo, as forms usually ask.' },
    ],
  },
  {
    id: 'doc-scan',
    slug: 'document-scanner',
    name: 'Document scanner',
    category: 'india',
    summary: 'Phone photo of a certificate → flat, clean scan as PDF or JPG, under a size limit.',
    description:
      'Turn phone photos of certificates and marksheets into flat, clean scans. Straighten pages, whiten paper, make a PDF under your size limit. All in your browser.',
    accepts: IMAGE_IN,
    multiple: true,
    keywords: ['scan', 'certificate', 'marksheet', 'camscanner', 'pdf', 'flatten', 'perspective', 'black and white', 'document', 'jpg to pdf'],
    howTo: ['Drop one or more photos of your pages.', 'Drag the four corners onto the page edges — they start on the page we find.', 'Pick a look (colour, grey, black & white), then download a PDF or JPGs, under a size limit if you need one.'],
    faq: [
      { q: 'Does it work with photos taken at an angle?', a: 'Yes. Put the four corners on the corners of the page and it is straightened into a flat rectangle.' },
      { q: 'How do I get the PDF under 300 KB?', a: 'Turn on the size limit and type 300. The page images are compressed until the whole PDF fits; black & white gives the smallest files.' },
    ],
  },
  {
    id: 'upi-qr',
    slug: 'upi-qr-code-generator',
    name: 'UPI QR code generator',
    category: 'india',
    summary: 'Payment QR from your UPI ID, with a printable shop standee.',
    description: 'Make a UPI payment QR code from your UPI ID and name, with an optional fixed amount. Download PNG or SVG, or print a shop standee. Free, no sign-up.',
    accepts: [],
    multiple: false,
    keywords: ['upi', 'qr', 'payment', 'gpay', 'phonepe', 'paytm', 'bhim', 'shop', 'standee', 'vpa', 'collect'],
    howTo: ['Enter your UPI ID and the name on your account.', 'Add a fixed amount and note if you want one.', 'Download the QR, or print the standee for your counter.'],
    faq: [
      { q: 'Does this work with every UPI app?', a: 'Yes. It uses the standard upi://pay link that GPay, PhonePe, Paytm, BHIM and bank apps all read.' },
      { q: 'Does money go through DoItHere?', a: 'No. The QR only holds your UPI ID, name and amount; payment goes straight from the payer’s app to your bank account.' },
      { q: 'Should I test the QR before printing?', a: 'Yes. Always scan the QR with your own UPI app and check the name it shows before putting it up.' },
    ],
  },
  {
    id: 'gst-invoice',
    slug: 'gst-invoice-generator',
    name: 'GST invoice generator',
    category: 'india',
    summary: 'Tax invoice PDF with CGST/SGST/IGST split, HSN/SAC and amount in words.',
    description:
      'Make GST tax invoices as PDF: CGST/SGST or IGST worked out from the place of supply, HSN/SAC codes, amount in words in lakh and crore. Your details stay on your device.',
    accepts: [],
    multiple: false,
    keywords: ['gst', 'invoice', 'bill', 'tax invoice', 'cgst', 'sgst', 'igst', 'hsn', 'sac', 'gstin', 'billing'],
    howTo: ['Fill in your business once — it is saved on this device only.', 'Add the buyer and the items with HSN/SAC and GST rate.', 'Download the PDF; the next invoice number is ready.'],
    faq: [
      { q: 'How is CGST/SGST vs IGST decided?', a: 'From the place of supply: same state as you → CGST + SGST (UTGST in Union Territories without a legislature); a different state → IGST.' },
      { q: 'Is this tax advice?', a: 'No. It is a tool that does the arithmetic and layout. Rates and rules change; check them with your accountant or the GST portal.' },
      { q: 'Where is my business profile stored?', a: 'In this browser’s local storage, on your device. It is never sent anywhere.' },
    ],
  },
  {
    id: 'rent-receipt',
    slug: 'rent-receipt-generator',
    name: 'Rent receipt generator',
    category: 'india',
    summary: 'Monthly rent receipts for HRA, a whole year in one PDF.',
    description: 'Make monthly rent receipts for your HRA claim — landlord PAN, revenue stamp box, any range of months in one PDF. Free, private, no sign-up.',
    accepts: [],
    multiple: false,
    keywords: ['rent receipt', 'hra', 'house rent', 'landlord pan', 'revenue stamp', 'tax proof', 'form 12bb'],
    howTo: ['Enter tenant, landlord and the property address.', 'Set the monthly rent and the months to cover.', 'Download one PDF with a receipt per month, ready to sign.'],
    faq: [
      { q: 'When is the landlord’s PAN needed?', a: 'Employers commonly ask for it when rent paid is above ₹1,00,000 a year. If the landlord has no PAN, a signed declaration from them is usually accepted instead.' },
      { q: 'Do I need a revenue stamp?', a: 'Usually only for cash payments above ₹5,000 in a receipt. The receipt shows a stamp box when you pick cash and the rent is above that.' },
      { q: 'Is this tax advice?', a: 'No. Check what your employer accepts.' },
    ],
  },
];

export const CATEGORY_LABEL: Record<Category, string> = {
  ai: 'AI tools — local',
  image: 'Image tools',
  pdf: 'PDF tools',
  india: 'Forms & exams — India',
};

export const toolById = (id: string) => TOOLS.find((t) => t.id === id);

/** Tools that can take a given file, used by the universal drop zone. */
export function toolsForFile(type: string): ToolMeta[] {
  return TOOLS.filter((t) => t.accepts.some((a) => type === a || (a.endsWith('/') && type.startsWith(a))));
}
