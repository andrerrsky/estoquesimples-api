import { Icon, Logo } from '../../components/Icon';
import { SiteFooter } from '../../components/SiteFooter';
import { LIMITE_GRATIS } from '../../lib/variations';
import { PLAY_RATING } from '../LandingPage';
import type { Segmento } from './conteudo';

import '../../styles/pages-segmento.css';

/**
 * Página por tipo de negócio. HTML estático, montado no build e servido
 * pronto: não hidrata. `src/segmento-main.ts` acrescenta só o que precisa do
 * navegador (origem da visita, preço vigente e o gerador de roupas); sem
 * JavaScript, o texto, os links e os downloads continuam funcionando.
 *
 * Nada de estado nem de efeito aqui.
 */

/** Preço do mensal em dezembro de 2026; `segmento-main.ts` troca se o painel mudar. */
const PRECO_MENSAL = 'R$ 24,99';

const fotoSrc = (chave: string, largura: number) => `/assets/segmentos/${chave}-v1-${largura}.webp`;
export const modeloCsv = (segmento: Segmento) => `/assets/segmentos/modelo-${segmento.chave}-v1.csv`;
export const FICHA_PDF = '/assets/segmentos/ficha-retirada-ferramentas-v1.pdf';

function Preco() {
  return <span data-preco-mensal>{PRECO_MENSAL}</span>;
}

function Tela({ tela }: { tela: Segmento['tela'] }) {
  return (
    <div className="sg-tela" role="img" aria-label={`Ilustração da tela ${tela.titulo}, com dados de exemplo`}>
      <div aria-hidden="true">
        <p className="sg-tela__titulo">
          <Logo size={20} /> {tela.titulo}
        </p>
        <ul>
          {tela.linhas.map((linha) => (
            <li key={linha.nome}>
              <span className="sg-tela__item">
                <strong>{linha.nome}</strong>
                <span>{linha.meta}</span>
              </span>
              <span className={`sg-tela__valor sg-tela__valor--${linha.tom ?? 'ok'}`}>{linha.valor}</span>
            </li>
          ))}
        </ul>
        {tela.assinatura && (
          <div className="sg-tela__assinatura">
            <span>Assinatura de quem retirou</span>
            <svg viewBox="0 0 220 54" width="180" height="44" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
              <path d="M10 38c10-22 20-32 24-26 5 8-16 32-9 32 9 0 14-22 21-22 6 0-5 19 2 19 8 0 11-18 17-18 5 0-3 16 4 16 9 0 13-29 20-33 6-3-9 33 0 33 10 0 12-17 19-17 5 0-2 15 5 15 12 0 20-14 31-14 8 0 4 11 14 11 14 0 24-9 44-11" />
            </svg>
          </div>
        )}
      </div>
    </div>
  );
}

/** Campos do gerador; quem os faz funcionar é `segmento-main.ts` (sem ele, ficam escondidos). */
function Gerador() {
  return (
    <form className="sg-gerador" id="gerador" hidden>
      <div className="sg-gerador__campos">
        <label>
          Peça e referência
          <input name="modelo" defaultValue="Calça 2041" maxLength={120} autoComplete="off" />
        </label>
        <label>
          Categoria
          <input name="categoria" defaultValue="Calças" maxLength={120} autoComplete="off" />
        </label>
        <label>
          Cores ou estampas, separadas por vírgula
          <input name="cores" defaultValue="preta, azul" maxLength={600} autoComplete="off" />
        </label>
        <label>
          Tamanhos, separados por vírgula
          <input name="tamanhos" defaultValue="36, 38, 40, 42" maxLength={600} autoComplete="off" />
        </label>
        <label>
          Unidade
          <select name="unidade" defaultValue="un">
            <option value="un">Unidade</option>
            <option value="par">Par</option>
          </select>
        </label>
      </div>
      <div className="sg-gerador__saida">
        <p className="sg-gerador__conta" role="status" data-conta data-limite={LIMITE_GRATIS} />
        <ul data-previa />
        <button type="submit" className="hm-btn hm-btn--primary">
          <Icon name="download" size={18} /> Baixar a lista em CSV
        </button>
      </div>
    </form>
  );
}

export function SegmentoPage({ segmento, outros }: { segmento: Segmento; outros: readonly Segmento[] }) {
  const s = segmento;
  const comLocal = s.ferramenta.modelo.some((linha) => linha.local);
  const play = `https://play.google.com/store/apps/details?id=br.com.gameloop.estoquesimples&referrer=${encodeURIComponent(`utm_source=site&utm_medium=${s.chave}`)}`;
  return (
    <div className="lp hm sg">
      <a className="lp-skip" href="#conteudo">Pular para o conteúdo</a>

      <header className="hm-nav">
        <a href="/" className="hm-brand">
          <Logo size={32} /> Estoque Simples
        </a>
        <nav className="hm-nav__links" aria-label="Seções da página">
          <a href="#como-funciona">Como funciona</a>
          <a href="#modelo">Modelo grátis</a>
          <a href="#planos">Planos</a>
          <a href="#duvidas">Dúvidas</a>
        </nav>
        <div className="hm-nav__actions">
          <a href="/entrar" className="hm-nav__login">Entrar</a>
          <a href="/criar-conta" className="hm-btn hm-btn--primary hm-btn--sm hm-nav__signup">
            Criar conta<span className="hm-nav__extra"> grátis</span>
          </a>
        </div>
      </header>

      <main id="conteudo">
        <section className="sg-hero" aria-labelledby="sg-titulo">
          <div>
            <nav className="sg-trilha" aria-label="Você está em">
              <a href="/">Início</a> <span aria-hidden="true">›</span> <span aria-current="page">{s.nome}</span>
            </nav>
            <h1 className="sg-h1" id="sg-titulo">
              <span className="sg-h1__termo">{s.h1.termo}</span> <span className="sg-h1__dor">{s.h1.dor}</span>
            </h1>
            <p className="hm-lead">{s.lead}</p>
            <div className="hm-hero__cta">
              <a href="/criar-conta" className="hm-btn hm-btn--primary hm-btn--lg">
                {s.cta} <Icon name="arrowRight" size={18} />
              </a>
              <a href={s.atalho.href} className="hm-textlink">{s.atalho.label}</a>
            </div>
            <p className="sg-risco">
              {s.risco}
              {s.precoNoTopo && <> Ele custa <Preco /> por mês, sem cobrar por pessoa.</>}
            </p>
            <p className="sg-nota">
              <strong>{PLAY_RATING.stars} de 5</strong> na Google Play · +100 mil downloads
            </p>
          </div>
          <div className="sg-hero__arte">
            <img
              src={fotoSrc(s.chave, 1120)}
              srcSet={`${fotoSrc(s.chave, 640)} 640w, ${fotoSrc(s.chave, 1120)} 1120w`}
              sizes="(max-width: 860px) calc(100vw - 32px), 560px"
              width={1120}
              height={840}
              alt={s.foto.alt}
              fetchPriority="high"
            />
            <Tela tela={s.tela} />
          </div>
        </section>

        <section className="hm-section sg-resposta" aria-labelledby="sg-resposta">
          <h2 className="hm-h2" id="sg-resposta">{s.resposta.pergunta}</h2>
          <div>
            {s.resposta.texto.map((paragrafo) => <p key={paragrafo}>{paragrafo}</p>)}
          </div>
        </section>

        <section className="hm-section" aria-labelledby="sg-cenas">
          <div className="hm-head">
            <h2 className="hm-h2" id="sg-cenas">{s.cenas.titulo}</h2>
          </div>
          <div className="hm-compare">
            <div className="hm-compare__head" aria-hidden="true">
              <span>Hoje</span>
              <span>Com o Estoque Simples</span>
            </div>
            <ol className="hm-compare__list">
              {s.cenas.lista.map((cena) => (
                <li key={cena.dor} className="hm-compare__row">
                  <p className="hm-compare__pain">{cena.dor}</p>
                  <p className="hm-compare__fix">{cena.solucao}</p>
                </li>
              ))}
            </ol>
          </div>
        </section>

        <div className="hm-band">
          <section className="hm-section" id="como-funciona" aria-labelledby="sg-passos">
            <div className="hm-head">
              <h2 className="hm-h2" id="sg-passos">{s.passos.titulo}</h2>
              <p className="hm-sub">{s.passos.sub}</p>
            </div>
            <ol className="sg-passos">
              {s.passos.lista.map((passo) => (
                <li key={passo.titulo}>
                  <span className="hm-inside__icon" aria-hidden="true"><Icon name={passo.icon} size={20} /></span>
                  <h3>{passo.titulo}</h3>
                  <p>{passo.texto}</p>
                </li>
              ))}
            </ol>
          </section>
        </div>

        <section className="hm-section" id="modelo" aria-labelledby="sg-modelo">
          <div className="hm-head">
            <h2 className="hm-h2" id="sg-modelo">{s.ferramenta.titulo}</h2>
            <p className="hm-sub">{s.ferramenta.texto}</p>
          </div>
          {s.chave === 'roupas' && <Gerador />}
          <div className="sg-rolagem" role="region" aria-label={`Tabela: ${s.ferramenta.titulo}`} tabIndex={0}>
            <table className="sg-tabela">
              <thead>
                <tr>
                  <th scope="col">Item</th>
                  <th scope="col">Nome sugerido</th>
                  <th scope="col">Unidade</th>
                  <th scope="col">Categoria</th>
                  {comLocal && <th scope="col">Local</th>}
                  <th scope="col">{s.ferramenta.colunaDica}</th>
                </tr>
              </thead>
              <tbody>
                {s.ferramenta.modelo.map((linha) => (
                  <tr key={linha.nome}>
                    <th scope="row">{linha.item}</th>
                    <td data-rotulo="Nome">{linha.nome}</td>
                    <td data-rotulo="Unidade">{linha.unidade}</td>
                    <td data-rotulo="Categoria">{linha.categoria}</td>
                    {comLocal && <td data-rotulo="Local">{linha.local}</td>}
                    <td data-rotulo={s.ferramenta.colunaDica}>{linha.dica}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="sg-baixar">
            {s.chave === 'almoxarifado' && (
              <a className="hm-btn hm-btn--primary" href={FICHA_PDF} download="ficha-de-retirada-e-cautela.pdf">
                <Icon name="print" size={18} /> Baixar a ficha em PDF
              </a>
            )}
            <a className="hm-btn hm-btn--outline" href={modeloCsv(s)} download={`modelo-${s.chave}.csv`}>
              <Icon name="download" size={18} /> Baixar a tabela em CSV
            </a>
            <span>Grátis, sem cadastro e sem e-mail.</span>
          </div>
          <p className="sg-aviso">{s.ferramenta.nota}</p>
        </section>

        <section className="hm-section" aria-label="Dicas para o dia a dia">
          <div className="sg-cartoes">
            {s.guia.map((dica) => (
              <article key={dica.titulo}>
                <h2>{dica.titulo}</h2>
                <p>{dica.texto}</p>
              </article>
            ))}
          </div>
        </section>

        <div className="hm-band">
          <section className="hm-section" aria-labelledby="sg-nao-faz">
            <div className="hm-head">
              <h2 className="hm-h2" id="sg-nao-faz">O que o Estoque Simples não faz</h2>
              <p className="hm-sub">Melhor saber agora do que depois de cadastrar tudo.</p>
            </div>
            <div className="sg-cartoes">
              {s.naoFaz.map((item) => (
                <article key={item.titulo}>
                  <h3><Icon name="x" size={18} /> {item.titulo}</h3>
                  <p>{item.texto}</p>
                </article>
              ))}
            </div>
          </section>

          <section className="hm-section" id="planos" aria-labelledby="sg-planos">
            <div className="hm-head hm-head--center">
              <h2 className="hm-h2" id="sg-planos">Quanto custa</h2>
              <p className="hm-sub">Comece no Gratuito. Mudar de plano não apaga nada.</p>
            </div>
            <div className="hm-plans">
              <div className="hm-plan">
                <h3 className="hm-plan__name">Gratuito</h3>
                <p className="hm-plan__for">Para uma pessoa cuidar do estoque.</p>
                <p className="hm-plan__price">R$ 0 <small>sem prazo</small></p>
                <ul className="hm-check">
                  <li><Icon name="check" /> Entradas, saídas e histórico</li>
                  <li><Icon name="check" /> Aviso de estoque baixo</li>
                  <li><Icon name="check" /> Lote e validade</li>
                  <li><Icon name="check" /> Android e web com a mesma conta</li>
                  <li className="hm-check__limit"><Icon name="info" /> Até {LIMITE_GRATIS} produtos na nuvem</li>
                </ul>
                <a href="/criar-conta" className="hm-btn hm-btn--outline hm-btn--block">Criar conta grátis</a>
              </div>
              <div className="hm-plan hm-plan--featured">
                <div className="hm-plan__head">
                  <h3 className="hm-plan__name">Equipe</h3>
                  <span className="hm-plan__badge">Assinatura</span>
                </div>
                <p className="hm-plan__for">Para mais gente e mais produtos.</p>
                <p className="hm-plan__price">
                  <Preco /> <small>por mês, na versão web</small>
                  <span className="hm-plan__price-sub">Há também semestral e anual, com Pix, boleto ou cartão.</span>
                </p>
                <ul className="hm-check">
                  <li><Icon name="check" /> Tudo do Gratuito</li>
                  {s.equipe.map((item) => <li key={item}><Icon name="check" /> {item}</li>)}
                </ul>
                <a href="/criar-conta?depois=/app/plano" className="hm-btn hm-btn--primary hm-btn--block">Criar conta e assinar</a>
              </div>
            </div>
          </section>
        </div>

        <section className="hm-section hm-faq" id="duvidas" aria-labelledby="sg-duvidas">
          <div className="hm-faq__head">
            <h2 className="hm-h2" id="sg-duvidas">Dúvidas frequentes</h2>
            <a href="/ajuda" className="hm-textlink">Central de ajuda <Icon name="arrowRight" size={16} /></a>
            <a href={play} className="hm-textlink">App na Google Play <Icon name="external" size={16} /></a>
          </div>
          <div className="hm-faq__list">
            {s.duvidas.map((item) => (
              <details key={item.p} className="hm-faq__item">
                <summary className="hm-faq__q">
                  {item.p}
                  <Icon name="chevronDown" size={20} className="hm-faq__chevron" />
                </summary>
                <p className="hm-faq__a">{item.r}</p>
              </details>
            ))}
          </div>
        </section>

        <section className="hm-section sg-leitura" aria-label="Continue lendo">
          <div>
            <h2>Para ler depois</h2>
            <ul>
              {s.leitura.map((link) => <li key={link.href}><a href={link.href}>{link.label}</a></li>)}
            </ul>
          </div>
          <div>
            <h2>Outros tipos de negócio</h2>
            <ul>
              {outros.map((outro) => <li key={outro.slug}><a href={`/${outro.slug}`}>{outro.nome}</a></li>)}
            </ul>
          </div>
        </section>

        <section className="hm-section hm-final" aria-labelledby="sg-final">
          <div className="hm-final__card">
            <span className="hm-final__badge" aria-hidden="true"><Icon name="box" size={40} /></span>
            <div className="hm-final__text">
              <h2 className="hm-h2" id="sg-final">{s.final.titulo}</h2>
              <p>{s.final.texto}</p>
            </div>
            <div className="hm-final__cta">
              <a href="/criar-conta" className="hm-btn hm-btn--primary hm-btn--lg">Começar grátis <Icon name="arrowRight" size={18} /></a>
              <p className="hm-final__note"><Icon name="shield" size={16} /> Grátis para uma pessoa. Sem cartão.</p>
            </div>
          </div>
        </section>
      </main>

      <SiteFooter home="/" cookies={false} />
    </div>
  );
}
