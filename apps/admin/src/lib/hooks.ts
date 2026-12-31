import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useSearchParams, type Location } from 'react-router-dom';

/**
 * Campos de texto livre: costumam ter e-mail ou nome de cliente. Ficam fora
 * da URL (que vai para o histórico do navegador e para o Google Analytics a
 * cada troca de tela) e moram na sessão deste navegador, por página.
 */
const PRIVATE_KEYS = new Set(['q']);

function privateKey(pathname: string, key: string): string {
  return `es_admin_${key}:${pathname}`;
}

export function readPrivateParam(pathname: string, key: string): string {
  try {
    return sessionStorage.getItem(privateKey(pathname, key)) ?? '';
  } catch {
    return '';
  }
}

export function writePrivateParam(pathname: string, key: string, value: string): void {
  try {
    if (value) sessionStorage.setItem(privateKey(pathname, key), value);
    else sessionStorage.removeItem(privateKey(pathname, key));
  } catch {
    // sem sessionStorage: a busca só não sobrevive a recarregar a página
  }
}

/**
 * Estado de listagem (filtros, página, ordenação) guardado na URL, para que
 * recarregar a página ou compartilhar o link preserve o que se estava vendo.
 * A busca por texto (`q`) é a exceção: fica na sessão (ver PRIVATE_KEYS).
 */
export function useListParams(defaults: Record<string, string> = {}) {
  const [params, setParams] = useSearchParams();
  const { pathname, key: locationKey } = useLocation();
  const [privateValues, setPrivateValues] = useState<Record<string, string>>(() => {
    const result: Record<string, string> = {};
    for (const key of PRIVATE_KEYS) {
      // Link antigo com ?q= ainda funciona: o valor é aproveitado e sai da URL.
      const fromUrl = params.get(key);
      if (fromUrl) writePrivateParam(pathname, key, fromUrl);
      const value = fromUrl ?? readPrivateParam(pathname, key);
      if (value) result[key] = value;
    }
    return result;
  });

  // Navegação nova (ex.: a busca do topo com a tela de usuários já aberta): relê a sessão.
  useEffect(() => {
    const result: Record<string, string> = {};
    for (const key of PRIVATE_KEYS) {
      const value = readPrivateParam(pathname, key);
      if (value) result[key] = value;
    }
    setPrivateValues((current) => (JSON.stringify(current) === JSON.stringify(result) ? current : result));
  }, [locationKey, pathname]);

  // Tira da URL o que veio por um link antigo.
  useEffect(() => {
    if ([...PRIVATE_KEYS].some((key) => params.has(key))) {
      setParams(
        (current) => {
          const next = new URLSearchParams(current);
          for (const key of PRIVATE_KEYS) next.delete(key);
          return next;
        },
        { replace: true, preventScrollReset: true },
      );
    }
  }, [params, setParams]);

  const values = useMemo(() => {
    const result: Record<string, string> = { ...defaults };
    params.forEach((value, key) => {
      if (!PRIVATE_KEYS.has(key)) result[key] = value;
    });
    return { ...result, ...privateValues };
  }, [params, defaults, privateValues]);

  const set = useCallback(
    (patch: Record<string, string | number | null | undefined>, options: { resetPage?: boolean } = { resetPage: true }) => {
      const privatePatch: Record<string, string> = {};
      for (const [key, value] of Object.entries(patch)) {
        if (!PRIVATE_KEYS.has(key)) continue;
        const text = value === undefined || value === null ? '' : String(value);
        writePrivateParam(pathname, key, text);
        privatePatch[key] = text;
      }
      if (Object.keys(privatePatch).length > 0) {
        setPrivateValues((current) => {
          const next = { ...current };
          for (const [key, value] of Object.entries(privatePatch)) {
            if (value) next[key] = value;
            else delete next[key];
          }
          return next;
        });
      }
      setParams(
        (current) => {
          const next = new URLSearchParams(current);
          for (const [key, value] of Object.entries(patch)) {
            if (PRIVATE_KEYS.has(key)) continue;
            if (value === undefined || value === null || value === '') next.delete(key);
            else next.set(key, String(value));
          }
          if (options.resetPage && !('page' in patch)) next.delete('page');
          return next;
        },
        // Filtrar não é mudar de página: a rolagem fica onde está (ScrollRestoration).
        { replace: true, preventScrollReset: true },
      );
    },
    [setParams, pathname],
  );

  const page = Math.max(1, Number(values['page'] ?? 1) || 1);
  const pageSize = Math.min(200, Math.max(1, Number(values['pageSize'] ?? 25) || 25));

  return { values, set, page, pageSize };
}

export function useSort(defaultKey: string, defaultOrder: 'asc' | 'desc' = 'desc') {
  const { values, set } = useListParams();
  const key = values['sort'] ?? defaultKey;
  const order = (values['order'] as 'asc' | 'desc' | undefined) ?? defaultOrder;
  const toggle = (next: string) => {
    if (next === key) set({ order: order === 'asc' ? 'desc' : 'asc' }, { resetPage: false });
    else set({ sort: next, order: 'desc' }, { resetPage: false });
  };
  return { key, order, toggle };
}

/**
 * Campo de busca que só consulta depois de uma pausa na digitação. Aceita
 * também o valor que vem de fora (busca do topo, "Limpar filtros").
 */
export function useDebouncedSearch(applied: string, apply: (text: string) => void, delay = 350): [string, (text: string) => void] {
  const [text, setText] = useState(applied);
  const sent = useRef(applied);
  const applyRef = useRef(apply);
  useEffect(() => {
    applyRef.current = apply;
  });
  useEffect(() => {
    // Eco do que este campo mandou: não sobrescreve o que já foi digitado depois.
    if (applied === sent.current) return;
    sent.current = applied;
    setText(applied);
  }, [applied]);
  useEffect(() => {
    if (text === sent.current) return;
    const timer = window.setTimeout(() => {
      sent.current = text;
      applyRef.current(text);
    }, delay);
    return () => window.clearTimeout(timer);
  }, [text, delay]);
  return [text, setText];
}

// ---------------------------------------------------------------------------
// Filtros da lista, para a trilha voltar ao que se estava vendo
// ---------------------------------------------------------------------------

/** Guarda os filtros das listas (`/usuarios?…`); as fichas não entram. */
export function rememberListSearch(pathname: string, search: string): void {
  if (pathname.split('/').length === 2) writePrivateParam(pathname, 'lista', search);
}

export function withListSearch(to: string): string {
  return to.includes('?') ? to : `${to}${readPrivateParam(to, 'lista')}`;
}

// ---------------------------------------------------------------------------
// Texto ainda não salvo
// ---------------------------------------------------------------------------

interface UnsavedEntry {
  dirty: boolean;
  /** Vale para a navegação da própria tela, logo depois de salvar. */
  released: boolean;
  /** Parâmetros da URL cuja troca desmonta o formulário (aba, filtro); '*' = qualquer um. */
  params: readonly string[];
}

/**
 * Registro único dos rascunhos abertos: o roteador só aceita um bloqueio por
 * vez, e a mesma tela pode ter vários (uma resposta por avaliação, notas…).
 * Quem pergunta é o `UnsavedGuard`.
 */
const unsaved = new Set<UnsavedEntry>();

export function hasUnsavedChanges(): boolean {
  return [...unsaved].some((entry) => entry.dirty && !entry.released);
}

/** Esquece os rascunhos abertos: a tela vai recarregar para outra conta. */
export function discardUnsavedChanges(): void {
  unsaved.clear();
}

export function navigationLosesChanges(current: Location, next: Location): boolean {
  // Sessão encerrada: não há como ficar na tela.
  if (next.pathname === '/login') return false;
  const before = new URLSearchParams(current.search);
  const after = new URLSearchParams(next.search);
  return [...unsaved].some((entry) => {
    if (!entry.dirty || entry.released) return false;
    if (current.pathname !== next.pathname) return true;
    if (entry.params.includes('*')) return before.toString() !== after.toString();
    return entry.params.some((key) => before.get(key) !== after.get(key));
  });
}

const NO_PARAMS: readonly string[] = [];

/**
 * Avisa antes de perder o que foi digitado. Devolve `release`, para a própria
 * tela navegar depois de salvar sem ser perguntada.
 */
export function useUnsavedChanges(dirty: boolean, params: readonly string[] = NO_PARAMS): () => void {
  const entry = useRef<UnsavedEntry>({ dirty: false, released: false, params });
  useEffect(() => {
    entry.current.dirty = dirty;
  }, [dirty]);
  useEffect(() => {
    const current = entry.current;
    unsaved.add(current);
    return () => {
      unsaved.delete(current);
    };
  }, []);
  return useCallback(() => {
    entry.current.released = true;
    // O roteador consulta o bloqueio na hora do `navigate`; depois disso, se a
    // tela continuar aberta com algo digitado, volta a proteger.
    window.setTimeout(() => {
      entry.current.released = false;
    }, 0);
  }, []);
}

/**
 * Identificador de um envio que a API reconhece se for repetido. Quando a
 * resposta se perde no caminho, tentar de novo com o mesmo conteúdo usa o
 * mesmo id e não duplica; conteúdo diferente é outro envio.
 */
export function useSendId(): { idFor: (content: unknown) => string; sent: () => void } {
  const last = useRef<{ content: string; id: string } | null>(null);
  return useMemo(
    () => ({
      idFor: (content) => {
        const key = JSON.stringify(content);
        if (last.current?.content !== key) last.current = { content: key, id: crypto.randomUUID() };
        return last.current.id;
      },
      sent: () => {
        last.current = null;
      },
    }),
    [],
  );
}
