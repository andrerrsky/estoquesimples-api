import '@estoquesimples/design/tokens.css';
import './styles/app.css';
import './styles/pages-public.css';
import './styles/pages-home.css';
import './styles/site-footer.css';
import './styles/pages-segmento.css';

import { captureFirstTouch, installPlayClickTracking, sendEntryViewed } from './lib/attribution';
import { fmtCents } from './lib/format';
import { bootGa, installGaClickTracking } from './lib/ga';
import { gerarVariacoes, listaEmCsv, MAXIMO_VARIACOES } from './lib/variations';

/**
 * Entrada das páginas por tipo de negócio (segmento.html). Sem React: o HTML
 * vem pronto do build. Aqui ficam a origem da visita (o mesmo analytics
 * próprio, sem cookie), o preço vigente e o gerador da página de roupas. O
 * Google Analytics só carrega para quem já aceitou os cookies em outra página.
 */
captureFirstTouch();
sendEntryViewed();
bootGa();
installGaClickTracking();
installPlayClickTracking();

const precos = document.querySelectorAll('[data-preco-mensal]');
if (precos.length > 0) {
  void fetch('/v1/public/pricing')
    .then((response) => (response.ok ? response.json() : null))
    .then((body: { available?: boolean; monthlyCents?: number | null } | null) => {
      if (!body?.available || !body.monthlyCents) return;
      for (const alvo of precos) alvo.textContent = fmtCents(body.monthlyCents);
    })
    .catch(() => undefined);
}

const form = document.querySelector<HTMLFormElement>('#gerador');
if (form) {
  const conta = form.querySelector<HTMLElement>('[data-conta]')!;
  const previa = form.querySelector<HTMLElement>('[data-previa]')!;
  const botao = form.querySelector<HTMLButtonElement>('button[type="submit"]')!;
  const limite = Number(conta.dataset.limite);
  const itens = () => {
    const dados = new FormData(form);
    const ler = (campo: string) => String(dados.get(campo) ?? '');
    return gerarVariacoes({ modelo: ler('modelo'), cores: ler('cores'), tamanhos: ler('tamanhos'), categoria: ler('categoria'), unidade: ler('unidade') });
  };
  const atualizar = () => {
    const lista = itens();
    botao.disabled = lista.length === 0;
    const total = lista.length === 1 ? '1 item' : `${lista.length} itens`;
    conta.textContent =
      lista.length === 0
        ? 'Digite a peça e veja a lista pronta.'
        : lista.length >= MAXIMO_VARIACOES
          ? `${total} neste arquivo. Para adicionar mais, crie outra lista.`
          : lista.length > limite
            ? `${total}. O Gratuito guarda até ${limite} na nuvem; no Equipe, são ilimitados.`
            : `${total}. Cabe no plano Gratuito, com até ${limite} na nuvem.`;
    const linhas = lista.slice(0, 8).map((item) => {
      const li = document.createElement('li');
      li.textContent = item.nome;
      return li;
    });
    if (lista.length > 8) {
      const resto = document.createElement('li');
      resto.className = 'sg-gerador__resto';
      resto.textContent = `e mais ${lista.length - 8}`;
      linhas.push(resto);
    }
    previa.replaceChildren(...linhas);
  };
  form.addEventListener('input', atualizar);
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const lista = itens();
    if (lista.length === 0) return;
    const url = URL.createObjectURL(new Blob([listaEmCsv(lista)], { type: 'text/csv;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = 'lista-de-variacoes.csv';
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  });
  atualizar();
  form.hidden = false;
}
