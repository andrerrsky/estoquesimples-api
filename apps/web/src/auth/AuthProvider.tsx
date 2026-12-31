import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';

import { api, onSessionChange, refreshSession, sessionApi, wasAccountBlocked } from '../api/client';
import type { User } from '../api/types';
import { track } from '../lib/analytics';
import { gaEvent, onConsentChange } from '../lib/ga';
import { clearProductImages } from '../lib/product-image';
import { createAuthActions } from './actions';
import { AuthContext, type AuthContextValue, type Status } from './context';

// Os hooks continuam importáveis daqui (é o que o resto da aplicação usa).
export { useAuth, useAuthOptional } from './context';

/**
 * Sessão do usuário. Ao abrir a página, tenta retomar pelo cookie
 * (`/v1/auth/web/refresh`); se não houver sessão, fica como visitante.
 */
export function AuthProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<Status>('loading');
  const [user, setUser] = useState<User | null>(null);
  const queryClient = useQueryClient();

  const userRef = useRef<User | null>(null);
  userRef.current = user;
  const [attempt, setAttempt] = useState(0);
  const failures = useRef(0);

  useEffect(() => {
    let cancelled = false;
    let timer = 0;
    // Uma saída feita sem rede vem primeiro: senão a pessoa voltaria a entrar sozinha.
    sessionApi
      .finishLogout()
      .then((done) => (done ? refreshSession() : null))
      .then((auth) => {
        if (cancelled) return;
        failures.current = 0;
        setUser(auth?.user ?? null);
        setStatus(auth ? 'authed' : 'guest');
        if (auth) track('app.opened', { coldStart: true });
      })
      .catch(() => {
        // Sem rede ou servidor fora não quer dizer "sem sessão": mandar para a
        // entrada faria a pessoa achar que saiu da conta. Três tentativas
        // sozinhas, cada vez mais espaçadas; depois, o botão da tela.
        if (cancelled) return;
        setStatus('offline');
        const wait = [2_000, 6_000, 15_000][failures.current];
        failures.current += 1;
        if (wait !== undefined) timer = window.setTimeout(() => setAttempt((current) => current + 1), wait);
      });
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [attempt]);

  const retry = useCallback(() => {
    failures.current = 0;
    setAttempt((current) => current + 1);
  }, []);
  useEffect(() => {
    if (status !== 'offline') return;
    window.addEventListener('online', retry);
    return () => window.removeEventListener('online', retry);
  }, [status, retry]);

  // A sessão pode cair fora daqui (refresh recusado no meio de uma chamada).
  useEffect(
    () =>
      onSessionChange((auth) => {
        if (auth) return;
        if (userRef.current && !wasAccountBlocked()) {
          setStatus('expired');
          return;
        }
        setUser(null);
        setStatus('guest');
        queryClient.clear();
        clearProductImages();
      }),
    [queryClient],
  );

  // Escolha de cookies mudada com a conta aberta: a origem do cadastro passa a
  // refletir a última escolha (decide se o clique vai para o Google Ads).
  useEffect(() => {
    if (status !== 'authed') return undefined;
    return onConsentChange((consent) => {
      if (consent === null) return;
      void api.put('/v1/me/cookie-consent', { consent: consent === 'granted' ? 'v2_accepted' : 'refused' }).catch(() => undefined);
    });
  }, [status]);

  const { login, register, loginWithAppCode, loginWithGoogle } = useMemo(
    () =>
      createAuthActions({
        sessionApi,
        onAuthed: (authed) => {
          // De volta depois de a sessão cair: a mesma pessoa continua de onde
          // estava, com os dados atualizados; outra não vê nada da anterior.
          if (userRef.current && userRef.current.id !== authed.id) {
            queryClient.clear();
            clearProductImages();
          } else if (userRef.current) void queryClient.invalidateQueries();
          setUser(authed);
          setStatus('authed');
        },
        onAccountSwitch: () => {
          queryClient.clear();
          clearProductImages();
        },
        report: gaEvent,
      }),
    [queryClient],
  );

  const logout = useCallback(async () => {
    userRef.current = null;
    setUser(null);
    setStatus('guest');
    queryClient.clear();
    clearProductImages();
    await sessionApi.logout();
  }, [queryClient]);

  const reloadUser = useCallback(async () => {
    const profile = await api.get<User>('/v1/me');
    setUser(profile);
    setStatus('authed');
  }, []);

  const value = useMemo(
    () => ({ status, user, login, register, logout, retry, reloadUser, loginWithAppCode, loginWithGoogle }),
    [status, user, login, register, logout, retry, reloadUser, loginWithAppCode, loginWithGoogle],
  );
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

