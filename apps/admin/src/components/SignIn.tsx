import { useState } from 'react';

import { ApiError } from '../api/client';
import { useAuth } from '../auth/AuthProvider';
import { Icon } from './Icon';

/**
 * Senha e segundo fator, usados pela tela de login e pela janela "Sua sessão
 * terminou". O código só aparece quando o servidor pede.
 */
export function useSignIn() {
  const { login } = useAuth();
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  /** Senha conferida; falta o código do autenticador. */
  const [needsCode, setNeedsCode] = useState(false);
  const [code, setCode] = useState('');
  /** "Confiar neste navegador": dispensa o código nos próximos dias e segura a sessão. */
  const [trustDevice, setTrustDevice] = useState(false);

  /** Devolve `true` quando entrou. */
  const signIn = async (email: string): Promise<boolean> => {
    if (busy) return false;
    setBusy(true);
    setError(null);
    try {
      await login(email, password, needsCode ? code.trim() : undefined, trustDevice);
      return true;
    } catch (caught) {
      if (caught instanceof ApiError && caught.code === 'ADMIN_MFA_REQUIRED') {
        setNeedsCode(true);
      } else if (caught instanceof ApiError && caught.code === 'AUTH_ACCOUNT_LOCKED') {
        const seconds = Number(caught.extra['retryAfterSeconds'] ?? 0);
        setError(new Error(`Muitas tentativas. Tente de novo em ${Math.ceil(seconds / 60) || 1} minuto(s).`));
      } else {
        setError(caught);
      }
      return false;
    } finally {
      setBusy(false);
    }
  };

  return { password, setPassword, code, setCode, trustDevice, setTrustDevice, needsCode, busy, error, signIn };
}

export function SignInFields({ state, focusPassword }: { state: ReturnType<typeof useSignIn>; focusPassword?: boolean }) {
  const [showPassword, setShowPassword] = useState(false);
  return (
    <>
      <label className="field">
        <span className="field__label">Senha</span>
        <div className="password-input">
          <input className="input" type={showPassword ? 'text' : 'password'} autoComplete="current-password" value={state.password} onChange={(event) => state.setPassword(event.target.value)} autoFocus={focusPassword} required />
          <button
            type="button"
            className="password-input__toggle"
            aria-label={showPassword ? 'Ocultar senha' : 'Mostrar senha'}
            aria-pressed={showPassword}
            onClick={(event) => {
              // O campo está dentro de um <label>: o clique não pode focar outra coisa.
              event.preventDefault();
              setShowPassword((current) => !current);
            }}
          >
            <Icon name={showPassword ? 'eyeOff' : 'eye'} size={18} />
          </button>
        </div>
      </label>
      {state.needsCode && (
        <>
          <label className="field">
            <span className="field__label">Código do autenticador</span>
            <input
              className="input"
              inputMode="numeric"
              autoComplete="one-time-code"
              placeholder="6 dígitos ou código de recuperação"
              value={state.code}
              onChange={(event) => state.setCode(event.target.value)}
              maxLength={20}
              autoFocus
              required
            />
            <span className="field__hint">Abra o aplicativo autenticador (Google Authenticator, 1Password…) e digite o código do Estoque Simples Painel.</span>
          </label>
          <label className="checkbox">
            <input type="checkbox" checked={state.trustDevice} onChange={(event) => state.setTrustDevice(event.target.checked)} />
            Confiar neste navegador (dispensa o código e mantém a sessão por alguns dias)
          </label>
        </>
      )}
    </>
  );
}
