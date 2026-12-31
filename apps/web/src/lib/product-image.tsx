import { useEffect, useRef, useState, type RefObject } from 'react';

import { fetchBlob } from '../api/client';
import { Icon } from '../components/Icon';
import { PhotoViewer } from '../components/PhotoViewer';

import '../styles/pages-stock.css';

/**
 * Imagens de produto vêm de uma rota autenticada (`<img src>` não envia o
 * token), então são baixadas com `fetch` e viram um endereço local (`blob:`).
 *
 * O conteúdo de um hash nunca muda, por isso: o navegador guarda a resposta
 * para sempre (a API manda `immutable`) e aqui há um cache em memória que
 * evita repetir a conversão ao rolar a lista. Trocar a foto troca o hash, e
 * com ele a "URL": nunca aparece versão velha.
 */

const MAX_ENTRIES = 300;
const urls = new Map<string, string>();
const pending = new Map<string, Promise<string>>();

function remember(key: string, url: string): void {
  urls.set(key, url);
  // Descarta as mais antigas (a ordem de inserção do Map serve de fila).
  while (urls.size > MAX_ENTRIES) {
    const oldest = urls.keys().next().value;
    if (oldest === undefined) break;
    const old = urls.get(oldest);
    urls.delete(oldest);
    // Uma imagem ainda na tela e já descartada daqui só custa um novo
    // carregamento quando for pedida de novo (o navegador tem a resposta em
    // cache HTTP); com 300 entradas isso quase não acontece.
    if (old) URL.revokeObjectURL(old);
  }
}

export function loadProductImage(workspaceId: string, hash: string): Promise<string> {
  const key = `${workspaceId}/${hash}`;
  const known = urls.get(key);
  if (known) return Promise.resolve(known);
  const inFlight = pending.get(key);
  if (inFlight) return inFlight;
  const request = fetchBlob(`/v1/workspaces/${workspaceId}/images/${hash}`)
    .then((blob) => {
      const url = URL.createObjectURL(blob);
      remember(key, url);
      return url;
    })
    .finally(() => pending.delete(key));
  pending.set(key, request);
  return request;
}

/** Ao sair da conta: nada de imagem de uma empresa ficando na memória da página. */
export function clearProductImages(): void {
  for (const url of urls.values()) URL.revokeObjectURL(url);
  urls.clear();
}

type State = { status: 'loading' } | { status: 'ready'; url: string } | { status: 'error' };

export function useProductImage(workspaceId: string, hash: string | null | undefined): State | null {
  const [state, setState] = useState<State | null>(() => {
    if (!hash) return null;
    const cached = urls.get(`${workspaceId}/${hash}`);
    return cached ? { status: 'ready', url: cached } : { status: 'loading' };
  });

  useEffect(() => {
    if (!hash) {
      setState(null);
      return;
    }
    let cancelled = false;
    const cached = urls.get(`${workspaceId}/${hash}`);
    if (cached) {
      setState({ status: 'ready', url: cached });
      return;
    }
    setState({ status: 'loading' });
    loadProductImage(workspaceId, hash).then(
      (url) => !cancelled && setState({ status: 'ready', url }),
      () => !cancelled && setState({ status: 'error' }),
    );
    return () => {
      cancelled = true;
    };
  }, [workspaceId, hash]);

  return state;
}

function useNearScreen(): [RefObject<HTMLSpanElement | null>, boolean] {
  const slot = useRef<HTMLSpanElement | null>(null);
  const [near, setNear] = useState(() => typeof IntersectionObserver === 'undefined');
  useEffect(() => {
    if (near || !slot.current) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) setNear(true);
      },
      { rootMargin: '300px' },
    );
    observer.observe(slot.current);
    return () => observer.disconnect();
  }, [near]);
  return [slot, near];
}

/**
 * Miniatura/foto do produto, com espaço reservado enquanto carrega e quando
 * não há foto. Com `zoomable`, um toque abre a foto em tela cheia.
 */
export function ProductImage({ workspaceId, hash, name, size = 44, className = '', zoomable = false }: { workspaceId: string; hash: string | null | undefined; name: string; size?: number; className?: string; zoomable?: boolean }) {
  // Só baixa quando a linha chega perto da tela; o que está escondido por CSS
  // (tabela no celular, cartões no computador) nunca é baixado.
  const [slot, near] = useNearScreen();
  const loaded = useProductImage(workspaceId, near ? hash : null);
  const state: State | null = hash && !near ? { status: 'loading' } : loaded;
  const [viewing, setViewing] = useState(false);
  const picture = <ProductPicture slot={slot} state={state} name={name} size={size} className={className} />;
  if (!zoomable || state?.status !== 'ready') return picture;
  return (
    <>
      <button type="button" className={`pimg-zoom ${className.includes('pimg--hero') ? '' : 'pimg-zoom--inline'}`} onClick={() => setViewing(true)} aria-label={`Ver a foto de ${name} em tela cheia`}>
        {picture}
        {className.includes('pimg--hero') && (
          <span className="pimg-zoom__badge" aria-hidden="true">
            <Icon name="maximize" size={14} /> Ampliar
          </span>
        )}
      </button>
      <PhotoViewer src={viewing ? state.url : null} alt={`Foto de ${name}`} onClose={() => setViewing(false)} />
    </>
  );
}

function ProductPicture({ slot, state, name, size, className }: { slot: RefObject<HTMLSpanElement | null>; state: State | null; name: string; size: number; className: string }) {
  return (
    <span ref={slot} className={`pimg ${className}`} style={{ width: size, height: size }}>
      {state?.status === 'ready' ? (
        <img src={state.url} alt={`Foto de ${name}`} loading="lazy" decoding="async" draggable={false} />
      ) : state?.status === 'loading' ? (
        <span className="pimg__loading" aria-hidden="true" />
      ) : (
        <Icon name="box" size={Math.round(size * 0.45)} className="pimg__empty" />
      )}
    </span>
  );
}
