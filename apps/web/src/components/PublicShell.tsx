import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';

import { useAuthOptional } from '../auth/context';
import { Logo } from './Icon';
import { SiteFooter } from './SiteFooter';

import '../styles/site-public.css';

/**
 * Cabeçalho e rodapé das páginas públicas que não são a página inicial
 * (blog, ajuda, termos e privacidade), na mesma largura dela. A barra troca "Entrar" por "Abrir meu estoque" quando há
 * sessão, igual à página inicial.
 */
export function PublicShell({ children, className = '', surface = 'var(--surface-content)' }: { children: ReactNode; className?: string; surface?: string }) {
  const auth = useAuthOptional();
  const authed = auth?.status === 'authed';
  return (
    <div className={`site ${className}`} style={{ background: surface, minHeight: '100dvh', display: 'flex', flexDirection: 'column' }}>
      <header className="landing__nav">
        <Link to="/" className="row strong" style={{ gap: 10, color: 'var(--text)' }}>
          <Logo size={28} /> Estoque Simples
        </Link>
        <nav className="public-nav" aria-label="Site">
          <Link to="/blog">Blog</Link>
          <Link to="/plataformas">Onde usar</Link>
          <Link to="/ajuda">Ajuda</Link>
        </nav>
        <span className="spacer" />
        <Link to={authed ? '/app' : '/entrar'} className="btn btn--secondary btn--sm">
          {authed ? 'Abrir meu estoque' : 'Entrar'}
        </Link>
      </header>
      <div style={{ flex: 1 }}>{children}</div>
      <SiteFooter home="/" />
    </div>
  );
}
