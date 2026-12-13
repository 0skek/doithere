/**
 * Contract tests for the tool registry: the single source of truth that pages,
 * sitemap, palette and drop-zone suggestions are generated from. A bad entry
 * here breaks routing or SEO silently, so these run on every push.
 */
import { describe, expect, it } from 'vitest';
import { TOOLS, toolsForFile } from '../../src/tools/registry';
import { COMPONENTS } from '../../src/components/ToolApp';
import { EXAMS } from '../../src/lib/exam';

describe('tool registry', () => {
  it('has unique ids and slugs', () => {
    expect(new Set(TOOLS.map((t) => t.id)).size).toBe(TOOLS.length);
    expect(new Set(TOOLS.map((t) => t.slug)).size).toBe(TOOLS.length);
  });

  it('maps every tool to a component, and every component to a tool', () => {
    expect(Object.keys(COMPONENTS).sort()).toEqual(TOOLS.map((t) => t.id).sort());
  });

  it.each(TOOLS.map((t) => [t.id, t] as const))('%s has URL-safe slug and complete SEO copy', (_, t) => {
    expect(t.slug).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
    expect(t.description.length).toBeGreaterThan(50);
    expect(t.description.length).toBeLessThanOrEqual(170);
    expect(t.howTo.length).toBeGreaterThan(0);
    expect(t.faq.length).toBeGreaterThan(0);
  });

  it('suggests only tools that accept the dropped type', () => {
    for (const t of toolsForFile('application/pdf')) {
      expect(t.accepts.some((a) => 'application/pdf'.startsWith(a))).toBe(true);
    }
    expect(toolsForFile('application/pdf').length).toBeGreaterThan(0);
  });
});

describe('exam presets (a wrong spec gets a form rejected)', () => {
  it.each(EXAMS.map((e) => [e.id, e] as const))('%s is sourced and internally consistent', (_, e) => {
    expect(e.source.url).toMatch(/^https:\/\//);
    expect(e.verified).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    for (const spec of Object.values(e.docs)) {
      expect(spec!.minKb).toBeLessThan(spec!.maxKb);
      expect(spec!.w).toBeGreaterThan(0);
      expect(spec!.h).toBeGreaterThan(0);
    }
  });
});
