import { useEffect, useState, type FormEvent } from 'react';
import { Navigate, useLocation } from 'react-router-dom';

import { useAuth } from '../auth/AuthProvider';
import { Field, fieldError, formError } from '../components/ui';
import { SignInFields, useSignIn } from '../components/SignIn';

/**
 * "Lembrar de mim" guarda só o e-mail neste navegador. A senha nunca vai
 * para o localStorage (texto aberto ao alcance de qualquer script ou
 * extensão): o gerenciador de senhas do navegador cuida disso.
 */
const REMEMBER_KEY = 'es_admin_remember';

function readRemembered(): { email: string } | null {
  try {
    const raw = window.localStorage.getItem(REMEMBER_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { email?: unknown; password?: unknown };
    if (typeof parsed.email !== 'string') return null;
    // Versões antigas guardavam a senha também: regrava só o e-mail.
    if ('password' in parsed) window.localStorage.setItem(REMEMBER_KEY, JSON.stringify({ email: parsed.email }));
    return { email: parsed.email };
  } catch {
    return null;
  }
}

function writeRemembered(value: { email: string } | null): void {
  try {
    if (value) window.localStorage.setItem(REMEMBER_KEY, JSON.stringify({ email: value.email }));
    else window.localStorage.removeItem(REMEMBER_KEY);
  } catch {
    // Armazenamento indisponível (modo privado, cota): o login segue sem lembrar.
  }
}

export function LoginPage() {
  const { admin, loading } = useAuth();
  const state = useSignIn();
  const { busy, error, needsCode } = state;
  const location = useLocation();
  const [email, setEmail] = useState('');
  const [remember, setRemember] = useState(false);

  useEffect(() => {
    const saved = readRemembered();
    if (saved) {
      setEmail(saved.email);
      setRemember(true);
    }
  }, []);

  const toggleRemember = (checked: boolean) => {
    setRemember(checked);
    if (!checked) writeRemembered(null);
  };

  if (!loading && admin) {
    const from = (location.state as { from?: string } | null)?.from ?? '/';
    return <Navigate to={from} replace />;
  }

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if ((await state.signIn(email.trim())) && remember) writeRemembered({ email: email.trim() });
  };

  const footer = formError(error, ['email']);
  return (
    <div className="login">
      <aside className="login__aside">
        <div className="row" style={{ gap: 12 }}>
          <svg width="40" height="40" viewBox="0 0 64 64" aria-hidden="true">
            <rect width="64" height="64" rx="14" fill="rgba(255,255,255,.14)" />
            <g transform="translate(32 34)">
              <polygon points="0,-16 16,-8 0,0 -16,-8" fill="#fff" />
              <polygon points="0,0 16,-8 16,10 0,18" fill="#fff" fillOpacity="0.82" />
              <polygon points="0,0 -16,-8 -16,10 0,18" fill="#fff" fillOpacity="0.64" />
            </g>
          </svg>
          <div>
            <div className="strong" style={{ fontSize: 16 }}>Estoque Simples</div>
            <div style={{ color: 'var(--on-brand-muted)', fontSize: 13 }}>Painel administrativo</div>
          </div>
        </div>
        <div>
          <h1>Gestão e suporte do Estoque Simples.</h1>
          <p>Contas, empresas e assinaturas num só lugar.</p>
        </div>
        <div style={{ color: 'var(--on-brand-muted)', fontSize: 12 }}>Acesso restrito a administradores autorizados.</div>
      </aside>
      <main className="login__main">
        <form className="login__card" onSubmit={submit}>
          <div>
            <h2>Entrar</h2>
            <p className="muted small" style={{ marginTop: 4 }}>
              Use as credenciais de administrador do painel, não as do aplicativo.
            </p>
          </div>
          <Field label="E-mail" error={fieldError(error, 'email')}>
            <input className="input" type="email" autoComplete="username" value={email} onChange={(event) => setEmail(event.target.value)} required autoFocus />
          </Field>
          <SignInFields state={state} />
          <label className="checkbox">
            <input type="checkbox" checked={remember} onChange={(event) => toggleRemember(event.target.checked)} />
            Lembrar meu e-mail neste navegador
          </label>
          {footer && (
            <div className="notice notice--error" role="alert">
              {footer}
            </div>
          )}
          <button type="submit" className="btn btn--primary btn--block" disabled={busy}>
            {busy ? 'Entrando…' : needsCode ? 'Confirmar código' : 'Entrar'}
          </button>
        </form>
      </main>
    </div>
  );
}
