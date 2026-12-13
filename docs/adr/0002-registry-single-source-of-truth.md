# 0002. One typed registry generates pages, sitemap, palette and suggestions

**Status:** Accepted

## Context
Each tool appears in up to six places: its route, SEO metadata and FAQ schema, the sitemap, the home grid, the Ctrl+K command palette, and "what can I do with this file?" suggestions. When those lists are kept by hand, they drift.

## Decision
`src/tools/registry.ts` is a typed array of `ToolMeta` (slug, copy, FAQ, accepted MIME types, flags such as `isolated`). Astro's `getStaticPaths` builds one static page per entry, and every other surface reads from the same array. Exam-specific pages work the same way, from `data/exam-presets.json`, where every entry must cite an official source and a verification date.

## Consequences

Gains:
- Adding a tool means one entry plus one component.
- A contract test (`tests/unit/registry.test.ts`) enforces the invariants: unique ids and slugs, URL-safe slugs, description length within SERP limits, a component for every entry and an entry for every component, and internally consistent exam presets.

Costs:
- The registry is a large file (~550 lines of mostly copy). That is acceptable: it is data, and the type checks it.
