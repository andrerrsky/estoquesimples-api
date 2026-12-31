import { createContext, useContext } from 'react';

import type { User } from '../api/types';

/**
 * `offline`: não deu para saber se há sessão (sem rede ou servidor fora).
 * `expired`: a sessão caiu com a pessoa usando; a tela continua montada, com o
 * que ela digitou, e um diálogo pede a senha de novo.
 */
export type Status = 'loading' | 'offline' | 'guest' | 'authed' | 'expired';

export interface AuthContextValue {
  status: Status;
  user: User | null;
  login: (email: string, password: string) => Promise<void>;
  register: (name: string, email: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
  /** Tenta retomar a sessão depois de uma falha de rede na abertura. */
  retry: () => void;
  /** Entra com o código de uso único que o app manda ao abrir a web. */
  loginWithAppCode: (code: string) => Promise<void>;
  loginWithGoogle: (credential: string, onNew?: () => void) => Promise<{ isNew: boolean }>;
  /** Relê o perfil (nome alterado, e-mail confirmado). */
  reloadUser: () => Promise<void>;
}

/**
 * Só o contexto e os hooks, sem o provedor: a página inicial (que tem uma
 * entrada própria, sem cliente HTTP) importa daqui e não arrasta o
 * `AuthProvider` e o `api/client` para o seu pacote.
 */
export const AuthContext = createContext<AuthContextValue | null>(null);

export function useAuth(): AuthContextValue {
  const context = useContext(AuthContext);
  if (!context) throw new Error('useAuth fora do AuthProvider');
  return context;
}

/**
 * Como `useAuth`, mas devolve `null` fora do provider. É para a página
 * inicial, que também é renderizada no build (sem navegador e sem sessão):
 * lá ela se comporta como visitante.
 */
export function useAuthOptional(): AuthContextValue | null {
  return useContext(AuthContext);
}
