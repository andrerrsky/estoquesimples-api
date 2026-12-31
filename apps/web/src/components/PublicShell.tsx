import { useEffect, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';

import { useAuthOptional } from '../auth/context';
import { readAppReturn } from '../lib/appReturn';
import { Icon, Logo } from './Icon';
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
  // Veio da web app (menu › Blog)? O botão leva de volta à tela de onde saiu.
  // Lido depois de montar: a página é pré-renderizada sem sessão.
  const [appReturn, setAppReturn] = useState<string | null>(null);
  useEffect(() => setAppReturn(readAppReturn()), []);
  return (
    <div className={`site ${className}`} style={{ background: surface, minHeight: '100dvh', display: 'flex', flexDirection: 'column' }}>
      <header className="landing__nav">
        <Link to="/" className="row strong" style={{ gap: 10, minHeight: 44, color: 'var(--text)' }}>
          <Logo size={28} /> Estoque Simples
        </Link>
        {/* Links à direita, junto do botão, como na página inicial. */}
        <nav className="public-nav" aria-label="Site">
          <Link to="/blog">Blog</Link>
          <Link to="/plataformas">Onde usar</Link>
          <Link to="/ajuda">Ajuda</Link>
        </nav>
        {appReturn ? (
          <a href={appReturn} className="btn btn--secondary btn--sm public-nav__back">
            <Icon name="chevronLeft" size={16} /> Voltar ao estoque
          </a>
        ) : (
          <Link to={authed ? '/app' : '/entrar'} className="btn btn--secondary btn--sm">
            {authed ? 'Abrir meu estoque' : 'Entrar'}
          </Link>
        )}
      </header>
      <div style={{ flex: 1 }}>{children}</div>
      <SiteFooter home="/" />
    </div>
  );
}
