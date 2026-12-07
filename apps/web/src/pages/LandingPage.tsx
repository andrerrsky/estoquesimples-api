import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';

import { useAuthOptional } from '../auth/context';
import { Icon, Logo, type IconName } from '../components/Icon';
import { SocialLinks } from '../components/SocialLinks';
import { fmtCents } from '../lib/format';
import { cycleOptions, lowestPerMonth } from '../lib/pricing';
import type { WebPricing } from '../api/types';

// pages-public.css continua aqui: /video e /planilha reaproveitam a folha
// de estilo gerada para esta página (scripts/prerender.mjs).
import '../styles/pages-public.css';
import '../styles/pages-home.css';
import { openCookiePreferences } from '../lib/ga';

/**
 * Vídeo e capa ficam em public/assets/video com nome fixo (e cache de um
 * ano, como tudo em /assets): o Google indexa o vídeo por essa URL e ela
 * não pode mudar a cada build. Mudou o vídeo? Troque o nome do arquivo.
 */
const videoApresentacao = '/assets/video/apresentacao.mp4';
const videoCapa = '/assets/video/apresentacao-capa.webp';

/** Link da Play com a origem no `referrer` (o app lê pela Install Referrer API). */
const PLAY_URL = `https://play.google.com/store/apps/details?id=br.com.gameloop.estoquesimples&referrer=${encodeURIComponent('utm_source=site&utm_medium=landing')}`;

/** O vídeo de apresentação, também descrito ao Google em JSON-LD (scripts/prerender.mjs). */
export const VIDEO = {
  src: videoApresentacao,
  poster: videoCapa,
  name: 'Estoque Simples: como funciona no dia a dia',
  description: 'Cadastro de produtos, entradas e saídas, aviso de estoque baixo, relatórios, a conta grátis e o plano Equipe, tudo nas telas reais do aplicativo.',
  /** ISO 8601; o arquivo tem 1 min 40 s. */
  duration: 'PT1M40S',
  /**
   * ISO 8601 **com hora e fuso**. O Search Console reclama de uma data
   * simples ("2026-10-17"): "falta o fuso horário da propriedade datetime
   * uploadDate". O offset é o de São Paulo (-03:00), sem horário de verão.
   */
  uploadDate: '2026-10-17T09:00:00-03:00',
};

/**
 * Números públicos do app na Google Play. A página não consulta nada ao
 * vivo (CSP só permite a própria origem), então são copiados da listagem a
 * cada versão: `ratingValue`, `ratingCount` e a faixa de downloads em
 * play.google.com/store/apps/details?id=br.com.gameloop.estoquesimples.
 * Conferido em 18/10/2026: 4,50 com 3.096 avaliações e "100 mil+"
 * downloads. Arredondado para baixo de propósito, para a página nunca
 * prometer mais do que a loja mostra.
 */
export const PLAY_RATING = {
  /** Nota (só nas estrelas e no texto para leitor de tela) e os números ao lado. */
  stars: '4,5',
  users: '+100 mil usuários',
  count: '+3 mil avaliações',
  /** Como vai no JSON-LD (scripts/prerender.mjs); mesmos números, formato da schema.org. */
  ratingValue: '4.5',
  ratingCount: '3096',
};

/**
 * Dados de exemplo das ilustrações. São os mesmos quatro produtos em todas
 * (lista, celular, histórico, relatório), para a página contar uma história
 * só. Não são números de clientes nem de uso: é uma mercearia inventada.
 */
const SAMPLE_PRODUCTS = [
  { name: 'Café torrado 500 g', meta: 'Mercearia', quantity: '42', unit: 'un', low: false, featured: true },
  { name: 'Filtro de papel nº 103', meta: 'Utilidades · mínimo 10', quantity: '4', unit: 'cx', low: true, featured: false },
  { name: 'Açúcar cristal 1 kg', meta: 'Mercearia', quantity: '18', unit: 'un', low: false, featured: false },
  { name: 'Leite integral 1 L', meta: 'Bebidas', quantity: '60', unit: 'un', low: false, featured: false },
];

/** Título da aba; o mesmo do <title> de landing.html. */
const PAGE_TITLE = 'Controle de estoque grátis no celular e na web · Estoque Simples';

/**
 * Quando a página roda na entrada leve (`landing-main.tsx`), sem o
 * AuthProvider, é por aqui que ela fica sabendo se há sessão: `null` =
 * ainda não se sabe (trata como visitante).
 */
export const LandingSessionContext = createContext<boolean | null>(null);

/**
 * A quantidade do produto em destaque, nos dois aparelhos: uma vez, logo
 * depois de a página abrir, uma "Saída" é lançada na lista e o número muda
 * nos dois lugares (de 42 para 30, e fica). É a frase da abertura ("com a
 * mesma conta") acontecendo, só com CSS; parado para quem pede menos
 * movimento.
 */
function AnimatedQty({ before, after, unit, small }: { before: string; after: string; unit: string; small?: boolean }) {
  const Unit = small ? 'small' : 'span';
  return (
    <>
      <span className="lp-anim-qty">
        <span className="lp-anim-qty__before">{before}</span>
        <span className="lp-anim-qty__after" aria-hidden="true">{after}</span>
      </span>{' '}
      <Unit className={small ? undefined : 'qty__unit'}>{unit}</Unit>
    </>
  );
}

/** Miniatura dos botões de movimentação do estoque (só desenho, não clica). */
function MoveButtons() {
  return (
    <>
      <span className="lp-mini lp-mini--out">
        <Icon name="minus" size={13} /> Saída
      </span>
      <span className="lp-mini lp-mini--in">
        <Icon name="plus" size={13} /> Entrada
      </span>
    </>
  );
}

/**
 * Ilustração da abertura, feita de HTML com as peças da própria aplicação: a
 * lista do estoque no navegador e, na frente, o mesmo produto com a mesma
 * quantidade no celular. É o argumento da página ("os mesmos dados") em
 * imagem, sem foto de banco nem captura de tela que envelhece.
 */
function HeroArt() {
  const [first, second] = SAMPLE_PRODUCTS;
  return (
    <div className="lp-art" role="img" aria-label="Lista de produtos no computador e o mesmo produto, com a mesma quantidade, no celular. Um item aparece destacado por estoque baixo.">
      <div className="lp-desk">
        <div className="lp-desk__bar">
          <span className="lp-desk__url">
            <Icon name="lock" size={11} /> estoquesimples.com.br/app/estoque
          </span>
        </div>
        <div className="lp-desk__body">
          <div className="lp-desk__head">
            <div>
              <div className="lp-desk__title">Estoque</div>
              <div className="lp-desk__sub">4 produtos · 1 com estoque baixo</div>
            </div>
            <span className="btn btn--primary btn--sm">
              <Icon name="plus" size={15} /> Novo produto
            </span>
          </div>
          <div className="lp-desk__chips">
            <span className="lp-chip lp-chip--active">
              Todos <span>4</span>
            </span>
            <span className="lp-chip">
              Estoque baixo <span>1</span>
            </span>
          </div>
          {SAMPLE_PRODUCTS.map((product) => (
            <div key={product.name} className={`preview__row lp-row ${product.featured ? 'lp-row--featured' : ''}`}>
              <div className="lp-row__main">
                <div className="lp-row__name">{product.name}</div>
                <div className="lp-row__meta">{product.meta}</div>
              </div>
              <span className={`qty ${product.low ? 'qty--low' : ''}`}>
                {product.low && <Icon name="alert" size={14} style={{ verticalAlign: -2, marginRight: 4, color: 'var(--warning)' }} />}
                {product.featured ? (
                  <AnimatedQty before={product.quantity} after="30" unit={product.unit} />
                ) : (
                  <>
                    {product.quantity} <span className="qty__unit">{product.unit}</span>
                  </>
                )}
              </span>
              <div className="lp-row__actions">
                <MoveButtons />
              </div>
            </div>
          ))}
        </div>
      </div>

      <div className="lp-phone">
        <div className="lp-phone__bar">Estoque Simples</div>
        <div className="lp-phone__body">
          {first && (
            <div className="lp-phone__card">
              <div className="lp-phone__name">{first.name}</div>
              <div className="lp-phone__meta">{first.meta}</div>
              <div className="lp-phone__qty">
                <AnimatedQty before={first.quantity} after="30" unit={first.unit} small />
              </div>
              <div className="lp-phone__actions">
                <MoveButtons />
              </div>
            </div>
          )}
          {second && (
            <div className="lp-phone__card">
              <div className="lp-phone__name">{second.name}</div>
              <div className="lp-phone__qty lp-phone__qty--low">
                <Icon name="alert" size={14} style={{ verticalAlign: -1, marginRight: 3, color: 'var(--warning)' }} />
                {second.quantity} <small>{second.unit}</small>
              </div>
            </div>
          )}
        </div>
        <div className="lp-phone__nav">
          <Icon name="box" size={15} />
          <Icon name="history" size={15} />
          <Icon name="chart" size={15} />
          <Icon name="menu" size={15} />
        </div>
      </div>
    </div>
  );
}

/**
 * Vídeo de apresentação (o mesmo da Google Play e do YouTube), servido pela
 * própria origem: a CSP não permite iframe nem mídia de terceiros. Só começa
 * a baixar quando a pessoa aperta play (`preload="none"`) e tem legenda, para
 * quem assiste sem som. As telas do vídeo são do app com dados de exemplo.
 */
function VideoSection() {
  return (
    <section className="landing__section lp-video" id="video" aria-labelledby="lp-video">
      <div className="lp-video__head">
        <p className="lp-kicker">Veja em menos de 2 minutos</p>
        <h2 className="landing__h2" id="lp-video">Como o controle de estoque funciona no dia a dia.</h2>
        <p className="lp-lead">Cadastro, entradas e saídas, aviso de estoque baixo, relatórios, a conta grátis e o plano Equipe, tudo nas telas reais do aplicativo.</p>
      </div>
      <div className="lp-video__frame">
        <video
          className="lp-video__player"
          controls
          playsInline
          preload="none"
          poster={videoCapa}
          aria-label="Vídeo de apresentação do Estoque Simples, com narração e legendas"
        >
          <source src={videoApresentacao} type="video/mp4" />
          <track kind="captions" src="/video/apresentacao.vtt" srcLang="pt-BR" label="Português" default />
          Seu navegador não toca vídeos. <a href={videoApresentacao}>Baixe o vídeo</a>.
        </video>
      </div>
      <p className="lp-video__link">
        <a href="/video">Abrir a página do vídeo, com a transcrição</a>
      </p>
    </section>
  );
}

function PlayLink({ className, children }: { className: string; children: ReactNode }) {
  return (
    <a href={PLAY_URL} target="_blank" rel="noopener noreferrer" className={className}>
      {children}
      <span className="sr-only"> (abre em outra aba)</span>
    </a>
  );
}

/**
 * As dúvidas que mais seguram quem está decidindo. As respostas são resumos
 * da central de ajuda (packages/help/faq.json, artigos sem-internet,
 * seguranca, cancelar, limites-gratuito): mudou lá, confira aqui.
 */
const FAQ = [
  {
    id: 'sem-internet',
    question: 'Funciona sem internet?',
    answer: 'No aplicativo Android, sim: você cadastra, movimenta e consulta normalmente, e o que foi feito sobe para a nuvem quando a conexão voltar. A versão web precisa de internet.',
  },
  {
    id: 'seguranca',
    question: 'Meus dados ficam seguros? E se eu trocar de celular?',
    answer: 'Com uma conta, o estoque fica guardado na nuvem: entre no aparelho novo e ele está lá (antes de trocar, confira em Conta e nuvem se não ficou nada pendente de envio). A comunicação é cifrada, a senha é guardada de um jeito que nem a nossa equipe consegue ler, e só quem faz parte da empresa vê o estoque dela.',
  },
  {
    id: 'cancelar',
    question: 'Posso cancelar a assinatura quando quiser?',
    answer: 'Sim, no mesmo lugar em que assinou: em Plano, na web, ou nas assinaturas da sua conta na Google Play. O plano continua valendo até o fim do período já pago e depois a empresa volta ao gratuito, sem apagar nada.',
  },
  {
    id: 'limites-gratuito',
    question: 'Quantos produtos cabem no plano gratuito?',
    answer: 'No celular, sem usar a nuvem, não há limite. Na nuvem há um teto de produtos, e o número aparece em Plano, na web, ou em Conta e nuvem, no aplicativo, junto com quantos você já usa.',
  },
];

/**
 * Abre o chat de suporte. Na página inicial o balão é o de `landing-extras`,
 * que escuta o evento; na aplicação completa é o `SupportChat`, clicado pelo
 * balão visível. Já aberto, o foco vai para a conversa.
 */
function openSupportChat(): void {
  const input = document.querySelector<HTMLInputElement>('.chat__input');
  if (input) {
    input.focus();
    return;
  }
  document.dispatchEvent(new CustomEvent('estoque:abrir-chat'));
  const launcher = [...document.querySelectorAll<HTMLButtonElement>('.chat-launcher')].find((candidate) => candidate.offsetParent !== null);
  if (launcher && launcher.getAttribute('aria-expanded') !== 'true' && launcher.closest('#extras') === null) launcher.click();
}

/** O balão do chat já está na página? (avisado por `landing-extras`, ou já presente na aplicação) */
function useChatReady(): boolean {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const check = () => setReady(document.querySelector('.chat-launcher') !== null);
    check();
    document.addEventListener('estoque:chat-pronto', check);
    return () => document.removeEventListener('estoque:chat-pronto', check);
  }, []);
  return ready;
}

/**
 * Título da página inicial conforme o `utm_content` do anúncio. Desde
 * dez/2026 nenhum fala de um ramo só nem de planilha: a base vai de ateliê a
 * oficina, ótica e farmácia, e o que todos têm em comum é a dor (produto que
 * acaba sem ninguém ver, conta que não fecha). Cada título tem duas partes,
 * separadas pelo primeiro "? " ou ". ": a dor e a resposta, que a página
 * pinta na cor da marca. Lista fechada; outro valor fica com o padrão.
 */
const SEGMENT_TITLES: Record<string, string> = {
  salao: 'O cliente pediu e tinha acabado? Isso não acontece mais.',
  roupas: 'O cliente pediu e tinha acabado? Isso não acontece mais.',
  mercearia: 'O cliente pediu e tinha acabado? Isso não acontece mais.',
  cosmeticos: 'O cliente pediu e tinha acabado? Isso não acontece mais.',
  generico: 'O cliente pediu e tinha acabado? Isso não acontece mais.',
  planilha: 'O estoque nunca bate no fim do dia? Agora bate.',
  sitelink_planilha: 'O estoque nunca bate no fim do dia? Agora bate.',
  // Campanha de Pesquisa (10/11/2026): grupos e sitelinks.
  app: 'Venda perdida por falta de produto? No celular, você vê antes.',
  sitelink_codigo: 'Procurando produto na prateleira? Aponte a câmera e pronto.',
  sitelink_equipe: 'Cada um anota de um jeito? Agora é um estoque só.',
  sitelink_comece: 'Pare de perder venda por falta de produto. Comece grátis hoje.',
};

/** Divide o título no primeiro "? " ou ". ": a dor e a resposta. */
export function splitTitle(title: string): [string, string | null] {
  const match = /[?.] /.exec(title);
  if (!match) return [title, null];
  return [title.slice(0, match.index + 1), title.slice(match.index + 2)];
}

export function landingTitleFor(content: string | null): string | null {
  return content ? (SEGMENT_TITLES[content] ?? null) : null;
}

/** Preço público do plano Equipe; só no navegador (o HTML pré-renderizado sai sem valor). */
function usePublicPricing(): WebPricing | null {
  const [pricing, setPricing] = useState<WebPricing | null>(null);
  useEffect(() => {
    let alive = true;
    fetch('/v1/public/pricing')
      .then((response) => (response.ok ? response.json() : null))
      .then((body: (WebPricing & { available?: boolean }) | null) => {
        if (alive && body?.available) setPricing(body);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, []);
  return pricing;
}

/** Atalhos das seções na barra (telas largas). */
const SECTIONS = [
  { href: '#recursos', label: 'Recursos' },
  { href: '#plataformas', label: 'Como funciona' },
  { href: '#planos', label: 'Planos' },
  { href: '#duvidas', label: 'Dúvidas' },
  { href: '/blog', label: 'Blog' },
];

/**
 * Foto da abertura: gerada por IA (Leonardo, dez/2026) e recortada, com nome
 * versionado porque /assets/ tem cache de um ano. Não é cliente nem
 * depoimento: a página não põe nome nem fala na boca dela.
 */
const HERO_PHOTO = {
  src: '/assets/landing/empreendedora-v2-737.webp',
  srcSet: '/assets/landing/empreendedora-v2-420.webp 420w, /assets/landing/empreendedora-v2-560.webp 560w, /assets/landing/empreendedora-v2-737.webp 737w',
  sizes: '(max-width: 860px) 260px, 330px',
  width: 737,
  height: 1341,
};

/**
 * Números ao lado da foto. Só o que dá para conferir: os usuários vêm da
 * Google Play (PLAY_RATING), o app Android é offline-first e "R$ 0" é o
 * plano Gratuito.
 */
const HERO_STATS: { icon: IconName; value: string; label: string }[] = [
  { icon: 'users', value: PLAY_RATING.users.replace(' usuários', ''), label: 'usuários na Google Play' },
  { icon: 'cloudOff', value: 'Offline', label: 'o app Android funciona sem internet' },
  { icon: 'sparkle', value: 'R$ 0', label: 'para começar, sem cartão' },
];

/**
 * Para quem é: ramos que existem na base (Painel › Empresas, dez/2026), não
 * uma lista de nicho. São palavras em que a pessoa se reconhece.
 */
const SEGMENTS: { icon: IconName; label: string }[] = [
  { icon: 'tag', label: 'Roupas e calçados' },
  { icon: 'sparkle', label: 'Beleza e cosméticos' },
  { icon: 'palette', label: 'Ateliê e artesanato' },
  { icon: 'settings', label: 'Oficina e peças' },
  { icon: 'heart', label: 'Farmácia e ótica' },
  { icon: 'box', label: 'Mercado e alimentos' },
];

/**
 * A dor, em três cenas de balcão, e o que o app faz em cada uma. Exemplos
 * escritos por nós, não depoimentos; cada resposta cita um recurso que existe
 * no plano Gratuito.
 */
const PAINS: { scene: string; fix: string }[] = [
  {
    scene: 'O produto acabou e você só descobriu com o cliente no balcão.',
    fix: 'O app destaca o que chegou no mínimo. Você repõe antes de faltar.',
  },
  {
    scene: 'No fim do dia, o caderno diz uma coisa e a prateleira, outra.',
    fix: 'Cada entrada e saída fica registrada. Errou? Estorna e o histórico mostra.',
  },
  {
    scene: 'Tem dinheiro parado em mercadoria que ninguém compra.',
    fix: 'O relatório mostra quanto vale o estoque, por produto e por categoria.',
  },
];

/** Recursos: uma linha cada. Tudo existe hoje; o último é do plano Equipe e diz isso. */
const FEATURES: { icon: IconName; title: string; text: string }[] = [
  { icon: 'transfer', title: 'Entrada e saída', text: 'Vendeu ou chegou mercadoria? Poucos toques e o saldo se acerta.' },
  { icon: 'bell', title: 'Estoque baixo', text: 'Defina o mínimo e veja o que repor antes de faltar.' },
  { icon: 'barcode', title: 'Código de barras', text: 'Aponte a câmera e ache o produto na hora.' },
  { icon: 'chart', title: 'Relatórios', text: 'Valor em estoque, reposição e movimento por período.' },
  { icon: 'cloudOff', title: 'Sem internet', text: 'No Android funciona offline e sincroniza depois.' },
  { icon: 'users', title: 'Equipe', text: 'No plano Equipe, quantas pessoas quiser, sem custo por pessoa.' },
];

/** O que aparece na tela, ao lado da ilustração do app. */
const INSIDE: { icon: IconName; title: string; text: string }[] = [
  { icon: 'search', title: 'Busca e filtros', text: 'Nome, código ou categoria' },
  { icon: 'layers', title: 'Lote e validade', text: 'Quando o produto vence' },
  { icon: 'upload', title: 'Importa planilha', text: 'Sem digitar tudo de novo' },
  { icon: 'monitor', title: 'Celular e computador', text: 'A mesma conta nos dois' },
];

/** Estrelas da Google Play: preenchem 90% (4,5 de 5), não cinco inteiras. */
function Stars() {
  return (
    <span className="hm-stars" aria-hidden="true">
      ★★★★★<span className="hm-stars__fill" style={{ width: '90%' }}>★★★★★</span>
    </span>
  );
}

function SignupCta({ authed, className, children }: { authed: boolean; className: string; children?: ReactNode }) {
  return authed ? (
    <a href="/app" className={className}>
      Abrir meu estoque <Icon name="arrowRight" size={18} />
    </a>
  ) : (
    <a href="/criar-conta" className={className}>
      {children ?? 'Criar conta grátis'} <Icon name="arrowRight" size={18} />
    </a>
  );
}

function FaqSection() {
  return (
    <section className="hm-section hm-faq" id="duvidas" aria-labelledby="hm-duvidas">
      <div className="hm-faq__head">
        <h2 className="hm-h2" id="hm-duvidas">Perguntas de quem está começando</h2>
        <a href="/ajuda" className="hm-textlink">
          Central de ajuda <Icon name="arrowRight" size={16} />
        </a>
      </div>
      <div className="hm-faq__list">
        {FAQ.map((item) => (
          <details key={item.id} className="hm-faq__item">
            <summary className="hm-faq__q">
              {item.question}
              <Icon name="chevronDown" size={20} className="hm-faq__chevron" aria-hidden="true" />
            </summary>
            <p className="hm-faq__a">{item.answer}</p>
          </details>
        ))}
      </div>
    </section>
  );
}

export function LandingPage() {
  const fromShell = useAuthOptional()?.status === 'authed';
  const fromLanding = useContext(LandingSessionContext);
  const authed = fromLanding ?? fromShell;
  const pricing = usePublicPricing();

  // O ano sai fixo do build e só é corrigido depois do mount: assim o HTML
  // pré-renderizado e o primeiro render do cliente são iguais na virada do ano.
  const [year, setYear] = useState(2026);
  useEffect(() => setYear(new Date().getFullYear()), []);
  const chatReady = useChatReady();
  // Título do anúncio de origem (salão, roupas, planilha...): só depois do
  // mount, para o HTML pré-renderizado e a hidratação continuarem iguais.
  const [segmentTitle, setSegmentTitle] = useState<string | null>(null);
  useEffect(() => setSegmentTitle(landingTitleFor(new URLSearchParams(window.location.search).get('utm_content'))), []);

  useEffect(() => {
    document.title = PAGE_TITLE;
    return () => {
      document.title = 'Estoque Simples';
    };
  }, []);

  const lowest = pricing ? lowestPerMonth(pricing) : null;

  return (
    <div className="lp hm">
      <a className="lp-skip" href="#conteudo">
        Pular para o conteúdo
      </a>

      <header className="hm-nav" data-ga-local="menu">
        <a href="/" className="hm-brand">
          <Logo size={32} /> Estoque Simples
        </a>
        <nav className="hm-nav__links" aria-label="Seções da página">
          {SECTIONS.map((section) => (
            <a key={section.href} href={section.href}>{section.label}</a>
          ))}
        </nav>
        <div className="hm-nav__actions">
          {authed ? (
            <a href="/app" className="hm-btn hm-btn--primary hm-btn--sm">Abrir meu estoque</a>
          ) : (
            <>
              <a href="/entrar" className="hm-nav__login">Entrar</a>
              <a href="/criar-conta" className="hm-btn hm-btn--primary hm-btn--sm hm-nav__signup">
                Criar conta<span className="hm-nav__extra"> grátis</span>
              </a>
            </>
          )}
        </div>
      </header>

      <main id="conteudo">
        <section className="hm-hero" data-ga-local="hero" aria-labelledby="lp-titulo">
          <div className="hm-hero__text">
            <p className="hm-pill">Controle de estoque para pequenos negócios</p>
            <h1 className={segmentTitle && segmentTitle.length > 42 ? 'hm-title hm-title--long' : 'hm-title'} id="lp-titulo">
              {(() => {
                const [pain, answer] = splitTitle(segmentTitle ?? 'Saiba o que tem. Reponha antes de faltar.');
                return answer ? (
                  <>
                    {pain} <span className="hm-title__accent">{answer}</span>
                  </>
                ) : (
                  pain
                );
              })()}
            </h1>
            <p className="hm-lead">Registre o que entra e o que sai em segundos, no celular ou no computador. O app avisa o que está acabando. Sem planilha e sem caderno.</p>
            <div className="hm-hero__cta">
              <SignupCta authed={authed} className="hm-btn hm-btn--primary hm-btn--lg" />
              <a href="#video" className="hm-play">
                <span className="hm-play__icon" aria-hidden="true">
                  <svg width="12" height="12" viewBox="0 0 12 12"><path d="M3 1.5v9l7.5-4.5z" fill="currentColor" /></svg>
                </span>
                Ver em 2 minutos
              </a>
            </div>
            <PlayLink className="hm-proof">
              <span className="hm-proof__icon" aria-hidden="true">
                <Logo size={26} />
              </span>
              <span>
                <Stars />
                <span className="sr-only">nota {PLAY_RATING.stars} de 5, </span>
                <span className="hm-proof__text">
                  <strong>{PLAY_RATING.stars}</strong> na Google Play · {PLAY_RATING.count}
                </span>
              </span>
            </PlayLink>
          </div>

          <div className="hm-hero__art">
            <div className="hm-blob" aria-hidden="true" />
            <img
              className="hm-hero__photo"
              src={HERO_PHOTO.src}
              srcSet={HERO_PHOTO.srcSet}
              sizes={HERO_PHOTO.sizes}
              width={HERO_PHOTO.width}
              height={HERO_PHOTO.height}
              alt="Dona de uma pequena loja, de avental jeans claro, sorrindo de braços cruzados com o celular na mão"
              fetchPriority="high"
            />
            <ul className="hm-stats" aria-label="Estoque Simples em números">
              {HERO_STATS.map((stat) => (
                <li key={stat.value} className="hm-stat">
                  <span className="hm-stat__icon" aria-hidden="true">
                    <Icon name={stat.icon} size={18} />
                  </span>
                  <span>
                    <strong>{stat.value}</strong>
                    <span>{stat.label}</span>
                  </span>
                </li>
              ))}
            </ul>
          </div>
        </section>

        <section className="hm-segments" aria-labelledby="hm-segmentos">
          <h2 className="hm-segments__title" id="hm-segmentos">Para qualquer negócio que vende o que tem em estoque</h2>
          <ul className="hm-segments__list">
            {SEGMENTS.map((segment) => (
              <li key={segment.label}>
                <Icon name={segment.icon} size={20} /> {segment.label}
              </li>
            ))}
          </ul>
        </section>

        <section className="hm-section" aria-labelledby="hm-dor">
          <div className="hm-head">
            <h2 className="hm-h2" id="hm-dor">Estoque de cabeça sai caro.</h2>
            <p className="hm-sub">Três cenas que todo lojista conhece, e o que muda com o app.</p>
          </div>
          <div className="hm-compare">
            <div className="hm-compare__head" aria-hidden="true">
              <span>Sem controle</span>
              <span>Com o Estoque Simples</span>
            </div>
            <ol className="hm-compare__list">
              {PAINS.map((pain) => (
                <li key={pain.scene} className="hm-compare__row">
                  <p className="hm-compare__pain">
                    <span className="sr-only">Sem controle: </span>
                    {pain.scene}
                  </p>
                  <p className="hm-compare__fix">
                    <span className="sr-only">Com o Estoque Simples: </span>
                    {pain.fix}
                  </p>
                </li>
              ))}
            </ol>
          </div>
        </section>

        <section className="hm-section" id="recursos" aria-labelledby="hm-recursos">
          <h2 className="hm-h2 hm-h2--wide" id="hm-recursos">Tudo o que o seu balcão precisa, sem complicar</h2>
          <ul className="hm-features">
            {FEATURES.map((feature) => (
              <li key={feature.title} className="hm-feature">
                <span className="hm-feature__icon" aria-hidden="true">
                  <Icon name={feature.icon} size={24} />
                </span>
                <h3 className="hm-feature__title">{feature.title}</h3>
                <p>{feature.text}</p>
              </li>
            ))}
          </ul>
        </section>

        <div className="hm-band">
          <section className="hm-section hm-inside" id="plataformas" aria-labelledby="hm-dentro">
            <div className="hm-inside__text">
              <h2 className="hm-h2" id="hm-dentro">Por dentro do Estoque Simples</h2>
              <p className="hm-sub">Um estoque só, no Android e no navegador.</p>
              <ul className="hm-inside__list">
                {INSIDE.map((item) => (
                  <li key={item.title}>
                    <span className="hm-inside__icon" aria-hidden="true">
                      <Icon name={item.icon} size={20} />
                    </span>
                    <strong>{item.title}</strong>
                    <span>{item.text}</span>
                  </li>
                ))}
              </ul>
              <div className="hm-inside__cta">
                <PlayLink className="hm-btn hm-btn--dark">
                  Baixar na Google Play <Icon name="external" size={16} />
                </PlayLink>
                <a href="/plataformas" className="hm-textlink">
                  Usar no iPhone ou no computador <Icon name="arrowRight" size={16} />
                </a>
              </div>
            </div>
            <div className="hm-inside__art">
              <HeroArt />
            </div>
          </section>
        </div>

        <div className="hm-video">
          <VideoSection />
        </div>

        <div className="hm-band">
          <section className="hm-section" id="planos" aria-labelledby="hm-planos">
            <div className="hm-head hm-head--center">
              <h2 className="hm-h2" id="hm-planos">Comece grátis. Assine se precisar.</h2>
              <p className="hm-sub">Mudar de plano não apaga nada.</p>
            </div>
            <div className="hm-plans">
              <div className="hm-plan">
                <h3 className="hm-plan__name">Gratuito</h3>
                <p className="hm-plan__for">Para quem cuida do estoque sozinho.</p>
                <p className="hm-plan__price">
                  R$ 0 <small>sem prazo</small>
                </p>
                <ul className="hm-check">
                  <li><Icon name="check" /> Produtos, entradas, saídas e histórico</li>
                  <li><Icon name="check" /> Aviso de estoque baixo e relatórios</li>
                  <li><Icon name="check" /> Android e web com a mesma conta</li>
                  <li className="hm-check__limit"><Icon name="info" /> Limite de produtos e fotos na nuvem</li>
                </ul>
                {authed ? (
                  <a href="/app" className="hm-btn hm-btn--outline hm-btn--block">Abrir meu estoque</a>
                ) : (
                  <a href="/criar-conta" className="hm-btn hm-btn--outline hm-btn--block">Criar conta grátis</a>
                )}
              </div>

              <div className="hm-plan hm-plan--featured">
                <div className="hm-plan__head">
                  <h3 className="hm-plan__name">Equipe</h3>
                  <span className="hm-plan__badge">Assinatura</span>
                </div>
                <p className="hm-plan__for">Para crescer sem limite de produtos.</p>
                {/* Altura reservada: o preço chega depois do JavaScript e o card não pula. */}
                <div className="hm-plan__price" aria-live="polite">
                  {pricing && lowest !== null ? (
                    <>
                      <small>a partir de</small> {fmtCents(lowest)}
                      <small>/mês</small>
                      <span className="hm-plan__price-sub">
                        {cycleOptions(pricing)
                          .map((option) => (option.months === 1 ? `${fmtCents(option.totalCents)} no mensal` : `${fmtCents(option.perMonthCents)}/mês no ${option.label.toLowerCase()}`))
                          .join(' · ')}
                      </span>
                    </>
                  ) : (
                    <small>Pix, boleto ou cartão</small>
                  )}
                </div>
                <ul className="hm-check">
                  <li><Icon name="check" /> Tudo do Gratuito, com produtos sem limite</li>
                  <li><Icon name="check" /> Pessoas sem limite, sem custo por pessoa</li>
                  <li><Icon name="check" /> Análise avançada: giro e previsão de fim</li>
                  <li><Icon name="check" /> Sua marca, cores e logotipo</li>
                </ul>
                {authed ? (
                  <a href="/app/plano" className="hm-btn hm-btn--primary hm-btn--block">Ver o plano Equipe</a>
                ) : (
                  <a href="/criar-conta?depois=/app/plano" className="hm-btn hm-btn--primary hm-btn--block">Criar conta e assinar</a>
                )}
              </div>
            </div>
          </section>
        </div>

        <FaqSection />

        <section className="hm-section hm-final" data-ga-local="cta_final" aria-labelledby="lp-comecar">
          <div className="hm-final__card">
            <span className="hm-final__badge" aria-hidden="true">
              <Icon name="box" size={40} />
            </span>
            <div className="hm-final__text">
              <h2 className="hm-h2" id="lp-comecar">
                Comece pelo primeiro produto.
                <br />
                Em 2 minutos está no ar.
              </h2>
              <p>Cadastre o que está na prateleira e acompanhe daqui para a frente.</p>
            </div>
            <div className="hm-final__cta">
              <SignupCta authed={authed} className="hm-btn hm-btn--primary hm-btn--lg">Começar grátis</SignupCta>
              <p className="hm-final__note">
                <Icon name="shield" size={16} /> Grátis para uma pessoa. Sem cartão.
              </p>
            </div>
          </div>
        </section>
      </main>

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
              <li><a href="#recursos">Recursos</a></li>
              <li><a href="#planos">Planos</a></li>
              <li><a href="/plataformas">Onde usar</a></li>
              <li><a href="/video">Vídeo</a></li>
            </ul>
          </nav>
          <nav className="hm-footer__col" aria-labelledby="hm-rodape-ajuda">
            <h2 id="hm-rodape-ajuda">Ajuda</h2>
            <ul>
              <li><a href="/ajuda">Central de ajuda</a></li>
              {/* Só quando o chat está na página (telas largas): no celular o
                  visitante não tem canal sem conta, e a Central de ajuda já está ao lado. */}
              {chatReady && (
                <li>
                  <button type="button" className="hm-footer__button" onClick={openSupportChat}>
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
              <li>
                <button type="button" className="hm-footer__button" onClick={openCookiePreferences}>
                  Preferências de cookies
                </button>
              </li>
            </ul>
          </nav>
        </div>
        <div className="hm-footer__bottom">
          <p>© {year} Estoque Simples. Todos os direitos reservados.</p>
        </div>
      </footer>
    </div>
  );
}
