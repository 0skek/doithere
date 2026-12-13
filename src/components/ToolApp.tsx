import { lazy, Suspense, useEffect, useState, type ComponentType } from 'react';
import { toolById, type ToolMeta } from '../tools/registry';
import { recents, takeFiles } from '../lib/storage';
import ToolErrorBoundary from './ToolErrorBoundary';

export interface ToolProps {
  tool: ToolMeta;
  initialFiles: File[];
  /** Page-chosen starting preset, e.g. the exam on /ibps-po-photo-resize. */
  preset?: string;
}

// Each tool is its own chunk: the ASCII page never ships the AI pipeline, and vice versa.
export const COMPONENTS: Record<string, () => Promise<{ default: ComponentType<ToolProps> }>> = {
  compress: () => import('./tools/CompressTool'),
  resize: () => import('./tools/ResizeTool'),
  convert: () => import('./tools/ConvertTool'),
  metadata: () => import('./tools/MetadataTool'),
  ascii: () => import('./tools/AsciiTool'),
  'bg-remove': () => import('./tools/BgRemoveTool'),
  'pdf-merge': () => import('./tools/PdfMergeTool'),
  'pdf-organize': () => import('./tools/PdfOrganizeTool'),
  'pdf-split': () => import('./tools/PdfSplitTool'),
  'pdf-compress': () => import('./tools/PdfCompressTool'),
  'images-to-pdf': () => import('./tools/ImagesToPdfTool'),
  'pdf-to-images': () => import('./tools/PdfToImagesTool'),
  'pdf-page-numbers': () => import('./tools/PdfPageNumbersTool'),
  'pdf-watermark': () => import('./tools/PdfWatermarkTool'),
  crop: () => import('./tools/CropTool'),
  'qr-code': () => import('./tools/QrCodeTool'),
  redact: () => import('./tools/RedactTool'),
  'image-watermark': () => import('./tools/ImageWatermarkTool'),
  'sign-pdf': () => import('./tools/SignPdfTool'),
  'pdf-to-text': () => import('./tools/PdfToTextTool'),
  'passport-sheet': () => import('./tools/PassportSheetTool'),
  'pdf-form': () => import('./tools/PdfFormTool'),
  collage: () => import('./tools/CollageTool'),
  favicon: () => import('./tools/FaviconTool'),
  'exam-photo': () => import('./tools/ExamPhotoTool'),
  'photo-sign-merge': () => import('./tools/MergeTool'),
  'doc-scan': () => import('./tools/ScanTool'),
  'upi-qr': () => import('./tools/UpiQrTool'),
  'gst-invoice': () => import('./tools/GstInvoiceTool'),
  'rent-receipt': () => import('./tools/RentReceiptTool'),
};

// lazy() only fetches on first render, so wrapping every tool up front costs nothing.
const LAZY: Record<string, ComponentType<ToolProps>> = Object.fromEntries(
  Object.entries(COMPONENTS).map(([id, load]) => [id, lazy(load)]),
);

export default function ToolApp({ toolId, preset }: { toolId: string; preset?: string }) {
  const tool = toolById(toolId)!;
  const [initial, setInitial] = useState<File[] | null>(null);

  useEffect(() => {
    recents.add(toolId);
    takeFiles().then(setInitial);
  }, [toolId]);

  const Tool = LAZY[toolId];
  if (!Tool) return <p className="text-bad">Unknown tool.</p>;

  const fallback = <div className="h-64 animate-pulse rounded-2xl border border-line bg-card" />;
  if (!initial) return fallback;
  return (
    <ToolErrorBoundary toolName={tool.name}>
      <Suspense fallback={fallback}>
        <Tool tool={tool} initialFiles={initial} preset={preset} />
      </Suspense>
    </ToolErrorBoundary>
  );
}
