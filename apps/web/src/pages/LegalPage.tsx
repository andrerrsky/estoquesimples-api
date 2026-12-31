import privacidade from '@estoquesimples/legal/privacidade.html?raw';
import termos from '@estoquesimples/legal/termos.html?raw';
import { useEffect, useMemo } from 'react';
import { useLocation } from 'react-router-dom';

import { PublicShell } from '../components/PublicShell';

/**
 * Termos de Uso e Política de Privacidade.
 *
 * O texto é o mesmo arquivo que vai dentro do app Android
 * (`packages/legal`), embutido no build: não há uma segunda redação para
 * manter. Do documento completo só interessa o conteúdo do `<article>`; o
 * estilo vem da folha da aplicação (`.legal`).
 */
function articleOf(html: string): string {
  const match = html.match(/<article[^>]*>([\s\S]*?)<\/article>/i);
  return match?.[1] ?? '';
}

/** Dá um id a cada seção (`<h2>`) e devolve o índice mostrado ao lado do texto. */
function withToc(article: string): { html: string; toc: Array<{ id: string; label: string }> } {
  const toc: Array<{ id: string; label: string }> = [];
  const html = article.replace(/<h2([^>]*)>([\s\S]*?)<\/h2>/g, (_all, attrs: string, inner: string) => {
    // Seção que já tem âncora própria (ex.: #cookies, usada pelo aviso de cookies) fica com ela.
    const own = attrs.match(/\bid="([^"]+)"/)?.[1];
    const id = own ?? `secao-${toc.length + 1}`;
    toc.push({ id, label: inner.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim() });
    return own ? `<h2${attrs}>${inner}</h2>` : `<h2 id="${id}"${attrs}>${inner}</h2>`;
  });
  return { html, toc };
}

const DOCUMENTS = {
  '/termos': { title: 'Termos de Uso', ...withToc(articleOf(termos)) },
  '/privacidade': { title: 'Política de Privacidade', ...withToc(articleOf(privacidade)) },
} as const;

export function LegalPage() {
  const { pathname } = useLocation();
  const document_ = pathname.startsWith('/privacidade') ? DOCUMENTS['/privacidade'] : DOCUMENTS['/termos'];
  // Conteúdo do próprio repositório, fixado no build; nada vem do usuário.
  const content = useMemo(() => ({ __html: document_.html }), [document_]);

  useEffect(() => {
    document.title = `${document_.title} · Estoque Simples`;
    return () => {
      document.title = 'Estoque Simples';
    };
  }, [document_]);

  // O navegador tentou rolar até a âncora antes de o texto existir: rola de novo.
  useEffect(() => {
    const id = window.location.hash.slice(1);
    if (!id) return;
    const frame = window.requestAnimationFrame(() => document.getElementById(id)?.scrollIntoView());
    return () => window.cancelAnimationFrame(frame);
  }, [pathname]);

  return (
    <PublicShell>
      <div className="legal-layout">
        <nav className="legal-toc" aria-label="Nesta página">
          <p>Nesta página</p>
          <ul>
            {document_.toc.map((item) => (
              <li key={item.id}>
                <a href={`#${item.id}`}>{item.label}</a>
              </li>
            ))}
          </ul>
        </nav>
        <article className="legal" dangerouslySetInnerHTML={content} />
      </div>
    </PublicShell>
  );
}
