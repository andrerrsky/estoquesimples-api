import { useEffect, useState } from 'react';

import { openCookiePreferences } from '../lib/ga';
import { Logo } from './Icon';
import { SocialLinks } from './SocialLinks';

import '../styles/site-footer.css';

/**
 * Rodapé do site. Links em `<a>` comum: a página inicial é outra entrada do
 * Vite e é pré-renderizada. `home` é o prefixo das âncoras da página inicial
 * (vazio nela mesma, "/" nas outras). `cookies={false}` nas páginas sem React,
 * onde o botão de preferências não teria quem o atendesse.
 */
export function SiteFooter({ home = '', onSupport, cookies = true }: { home?: string; onSupport?: () => void; cookies?: boolean }) {
  // Ano fixo no HTML pré-renderizado e corrigido no navegador: sem diferença
  // entre o servidor e a hidratação na virada do ano.
  const [year, setYear] = useState(2026);
  useEffect(() => setYear(new Date().getFullYear()), []);
  return (
    <footer className="hm-footer">
      <div className="hm-footer__inner">
        <div className="hm-footer__about">
          <a href="/" className="hm-brand">
            <Logo size={30} /> Estoque Simples
          </a>
          <p>Controle de estoque para pequenos negócios, no celular e no computador.</p>
          <SocialLinks />
        </div>
        <nav className="hm-footer__col" aria-labelledby="hm-rodape-produto">
          <h2 id="hm-rodape-produto">Produto</h2>
          <ul>
            <li><a href={`${home}#recursos`}>Recursos</a></li>
            <li><a href={`${home}#planos`}>Planos</a></li>
            <li><a href="/plataformas">Onde usar</a></li>
            <li><a href="/video">Vídeo</a></li>
          </ul>
        </nav>
        {/* Os mesmos links existem no rodapé do blog (apps/api/src/modules/blog/blog-ssr.ts). */}
        <nav className="hm-footer__col" aria-labelledby="hm-rodape-negocio">
          <h2 id="hm-rodape-negocio">Seu negócio</h2>
          <ul>
            <li><a href="/controle-de-almoxarifado-e-ferramentas">Almoxarifado e ferramentas</a></li>
            <li><a href="/controle-de-estoque-oficina-autopecas">Oficina e autopeças</a></li>
            <li><a href="/controle-de-estoque-loja-de-roupas">Roupas e calçados</a></li>
            <li><a href="/controle-de-estoque-salao-e-cosmeticos">Salão e cosméticos</a></li>
          </ul>
        </nav>
        <nav className="hm-footer__col" aria-labelledby="hm-rodape-ajuda">
          <h2 id="hm-rodape-ajuda">Ajuda</h2>
          <ul>
            <li><a href="/ajuda">Central de ajuda</a></li>
            {/* Só quando o chat está na página (telas largas): no celular o
                visitante não tem canal sem conta, e a Central de ajuda já está ao lado. */}
            {onSupport && (
              <li>
                <button type="button" className="hm-footer__button" onClick={onSupport}>
                  Fale com o suporte
                </button>
              </li>
            )}
            <li><a href="/blog">Blog</a></li>
            <li><a href="/planilha-de-controle-de-estoque">Planilha grátis</a></li>
          </ul>
        </nav>
        <nav className="hm-footer__col" aria-labelledby="hm-rodape-conta">
          <h2 id="hm-rodape-conta">Conta</h2>
          <ul>
            <li><a href="/entrar">Entrar</a></li>
            <li><a href="/criar-conta">Criar conta</a></li>
            <li><a href="/termos">Termos de Uso</a></li>
            <li><a href="/privacidade">Privacidade</a></li>
            {cookies && (
              <li>
                <button type="button" className="hm-footer__button" onClick={openCookiePreferences}>
                  Preferências de cookies
                </button>
              </li>
            )}
          </ul>
        </nav>
      </div>
      <div className="hm-footer__bottom">
        <p>© {year} Estoque Simples. Todos os direitos reservados.</p>
      </div>
    </footer>
  );
}
