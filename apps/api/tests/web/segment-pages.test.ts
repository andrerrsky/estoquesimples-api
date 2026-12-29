import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import { llmsTxt } from '../../src/modules/blog/ai-discovery.js';
import { sitemapXml } from '../../src/modules/blog/blog-ssr.js';
import { SEGMENT_PAGES, SEGMENT_PAGES_UPDATED } from '../../src/modules/blog/segment-pages.js';

const read = (path: string) => readFileSync(new URL(`../../../web/${path}`, import.meta.url), 'utf8');

describe('páginas por tipo de negócio', () => {
  it('a lista da API é a mesma do conteúdo da web, com a mesma data', () => {
    const conteudo = read('src/pages/segmentos/conteudo.ts');
    const slugs = [...conteudo.matchAll(/^ {2}slug: '([a-z0-9-]+)'/gm)].map((match) => `/${match[1]}`);
    expect(slugs).toEqual(SEGMENT_PAGES.map((page) => page.path));
    expect(conteudo).toContain(`SEGMENTOS_ATUALIZADOS = '${SEGMENT_PAGES_UPDATED}'`);
  });

  it('estão no sitemap, no llms.txt, na página inicial e nos dois rodapés', () => {
    const sitemap = sitemapXml([], '2026-12-28');
    const llms = llmsTxt([]);
    const places = ['public/sitemap.xml', 'src/pages/LandingPage.tsx', 'src/components/SiteFooter.tsx', '../api/src/modules/blog/blog-ssr.ts'].map(read);
    for (const page of SEGMENT_PAGES) {
      expect(sitemap).toContain(`<loc>https://estoquesimples.com.br${page.path}</loc><lastmod>${SEGMENT_PAGES_UPDATED}</lastmod>`);
      expect(llms).toContain(page.path);
      for (const place of places) expect(place).toContain(page.path);
    }
  });
});
