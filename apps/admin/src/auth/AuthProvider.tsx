import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';

import { api, ApiError, markSessionOver, markSessionResumed, onUnauthorized } from '../api/client';
import { gaEvent } from '../lib/ga';
import { discardUnsavedChanges } from '../lib/hooks';

export type AdminRole = 'owner' | 'support' | 'viewer';

export interface AdminMe {
  id: string;
  email: string;
  name: string;
  role: AdminRole;
  /** Segundo fator (TOTP) ativo para este administrador. */
  mfaEnabled: boolean;
  /** O painel exige segundo fator: sem ele, só a tela de segurança abre. */
  mfaRequired: boolean;
}

const RANK: Record<AdminRole, number> = { viewer: 10, support: 50, owner: 100 };

interface AuthState {
  admin: AdminMe | null;
  loading: boolean;
  /** Não deu para saber se a sessão vale (rede, servidor): não é o mesmo que estar deslogado. */
  failure: unknown;
  /** A sessão acabou com o painel aberto: a tela fica e a janela `SessionExpired` pede para entrar de novo. */
  expired: boolean;
  /** Tenta de novo descobrir a sessão, depois de uma falha. */
  retry: () => void;
  login: (email: string, password: string, code?: string, trustDevice?: boolean) => Promise<void>;
  /** Relê o administrador (depois de ativar ou desativar o segundo fator). */
  refresh: () => Promise<void>;
  logout: () => Promise<void>;
  /** Sai da janela de sessão encerrada para o login. */
  switchAccount: () => void;
  can: (minimum: AdminRole) => boolean;
}

const AuthContext = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [admin, setAdmin] = useState<AdminMe | null>(null);
  const [loading, setLoading] = useState(true);
  const [failure, setFailure] = useState<unknown>(null);
  const [expired, setExpired] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const queryClient = useQueryClient();
  const current = useRef<AdminMe | null>(null);
  useEffect(() => {
    current.current = admin;
  }, [admin]);

  /** Aplica quem o servidor diz que está conectado. */
  const accept = useCallback((me: AdminMe): boolean => {
    if (current.current && current.current.id !== me.id) {
      // Entrou outra pessoa: nada do que estava na tela é dela.
      discardUnsavedChanges();
      window.location.reload();
      return false;
    }
    setFailure(null);
    setAdmin(me);
    return true;
  }, []);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setFailure(null);
    api
      .get<AdminMe>('/auth/me')
      .then((me) => {
        if (!cancelled) setAdmin(me);
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        // Só o 401 quer dizer "sem sessão". Rede fora ou servidor reiniciando
        // não podem mandar para o login quem continua conectado.
        if (error instanceof ApiError && error.status === 401) setAdmin(null);
        else setFailure(error);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [attempt]);

  const retry = useCallback(() => setAttempt((count) => count + 1), []);

  useEffect(
    () =>
      onUnauthorized(() => {
        if (current.current) {
          // Não troca a tela pelo login: o formulário aberto se perderia.
          markSessionOver();
          setExpired(true);
          return;
        }
        setAdmin(null);
        queryClient.clear();
      }),
    [queryClient],
  );

  const resume = useCallback(
    (me: AdminMe) => {
      if (!accept(me)) return;
      setExpired(false);
      // Atualiza o que falhou enquanto a sessão estava encerrada.
      void queryClient.invalidateQueries();
    },
    [accept, queryClient],
  );

  // Quem entrou de novo por outra aba não precisa repetir a senha nesta.
  useEffect(() => {
    if (!expired) return;
    const check = () => {
      if (document.visibilityState === 'hidden') return;
      api
        .get<AdminMe>('/auth/me')
        .then((me) => {
          markSessionResumed();
          resume(me);
        })
        .catch(() => undefined);
    };
    window.addEventListener('focus', check);
    document.addEventListener('visibilitychange', check);
    return () => {
      window.removeEventListener('focus', check);
      document.removeEventListener('visibilitychange', check);
    };
  }, [expired, resume]);

  const login = useCallback(async (email: string, password: string, code?: string, trustDevice?: boolean) => {
    // `trustDevice` só vai junto com o código: sem ele o servidor ignora, e
    // mandar sempre faria o painel prometer algo que não acontece.
    await api.post('/auth/login', { email, password, ...(code ? { code } : {}), ...(code && trustDevice ? { trustDevice: true } : {}) });
    markSessionResumed();
    const me = await api.get<AdminMe>('/auth/me');
    resume(me);
    gaEvent('login', { method: 'painel', role: me.role });
  }, [resume]);

  const refresh = useCallback(async () => {
    accept(await api.get<AdminMe>('/auth/me'));
  }, [accept]);

  // Só limpa a tela quando o servidor confirma (ou diz que a sessão já não
  // existe): mostrar o login com o cookie ainda valendo seria sair de mentira.
  const logout = useCallback(async () => {
    try {
      await api.post('/auth/logout');
      gaEvent('logout', {});
    } catch (error) {
      if (!(error instanceof ApiError && error.status === 401)) throw error;
    }
    setExpired(false);
    setAdmin(null);
    queryClient.clear();
  }, [queryClient]);

  const switchAccount = useCallback(() => {
    // O servidor já disse que a sessão acabou; este aviso só limpa o cookie.
    void api.post('/auth/logout').catch(() => undefined);
    markSessionResumed();
    setExpired(false);
    setAdmin(null);
    queryClient.clear();
  }, [queryClient]);

  const can = useCallback(
    (minimum: AdminRole) => (admin ? RANK[admin.role] >= RANK[minimum] : false),
    [admin],
  );

  const value = useMemo(() => ({ admin, loading, failure, expired, retry, login, logout, switchAccount, can, refresh }), [admin, loading, failure, expired, retry, login, logout, switchAccount, can, refresh]);
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthState {
  const context = useContext(AuthContext);
  if (!context) throw new Error('useAuth fora do AuthProvider');
  return context;
}
