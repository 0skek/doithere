import data from '../data/exam-presets.json';

export type DocKind = 'photo' | 'signature' | 'thumb' | 'declaration';

export interface DocSpec {
  w: number;
  h: number;
  /** "preferred"/"exact": the exam names these pixels. "free": the exam fixes only KB; w/h are our default. */
  dims: 'exact' | 'preferred' | 'free';
  minKb: number;
  maxKb: number;
  rule: string;
}

export interface ExamPreset {
  id: string;
  name: string;
  short: string;
  body: string;
  cycle: string;
  source: { title: string; url: string };
  verified: string;
  notes: string[];
  docs: Partial<Record<DocKind, DocSpec>>;
}

export const EXAMS = data.exams as ExamPreset[];
export const examById = (id: string) => EXAMS.find((e) => e.id === id);

export const DOC_LABEL: Record<DocKind, string> = {
  photo: 'Photo',
  signature: 'Signature',
  thumb: 'Thumb impression',
  declaration: 'Declaration',
};

export const DOC_ORDER: DocKind[] = ['photo', 'signature', 'thumb', 'declaration'];

/** Slug for the per-exam static page: /ibps-po-photo-resize */
export const examPagePath = (id: string) => `/${id}-photo-resize`;

/**
 * Portals disagree on whether 1 KB is 1000 or 1024 bytes. Aim for the range
 * that satisfies both: at least minx1024 and at most maxx1000 bytes.
 */
export function byteWindow(minKb: number, maxKb: number) {
  const max = maxKb * 1000;
  const min = Math.min(minKb * 1024, Math.max(minKb * 1000, max - 1024));
  return { min, max };
}

export function formatVerified(iso: string) {
  return new Date(iso + 'T00:00:00').toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
}
