import { useRef, useState, type FormEvent } from 'react';

import { errorMessage } from '../api/client';
import { useAuth } from '../auth/AuthProvider';
import { GoogleSignIn, PasswordField } from '../pages/AuthPages';
import { Field, Modal, Notice } from './ui';

/**
 * A sessão terminou com a pessoa no meio de algo. Entrar de novo aqui, por
 * cima da tela, mantém o que ela tinha digitado; ir para `/entrar` perderia.
 */
export default function SessionExpired() {
  const { user, login, logout } = useAuth();
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const form = useRef<HTMLFormElement>(null);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy || !user) return;
    setBusy(true);
    setError(null);
    try {
      await login(user.email, password);
    } catch (caught) {
      setError(errorMessage(caught));
      setBusy(false);
      form.current?.querySelector<HTMLInputElement>('input[autocomplete="current-password"]')?.focus();
    }
  };

  // Fechar sem entrar não leva a lugar nenhum: as saídas são entrar ou trocar de conta.
  return (
    <Modal open onClose={() => undefined} guard={false} title="Sua sessão terminou" description="Entre de novo para continuar de onde parou. O que você digitou continua na tela.">
      <GoogleSignIn />
      <form ref={form} className="stack" onSubmit={submit}>
        {error && <Notice tone="error">{error}</Notice>}
        <Field label="E-mail">
          <input className="input" type="email" value={user?.email ?? ''} readOnly autoComplete="username" />
        </Field>
        <PasswordField value={password} onChange={setPassword} autoComplete="current-password" />
        <div className="row row--end" style={{ flexWrap: 'wrap' }}>
          <button type="button" className="btn btn--ghost" onClick={() => void logout()}>Usar outra conta</button>
          <button type="submit" className="btn btn--primary" disabled={busy}>{busy ? 'Entrando…' : 'Entrar'}</button>
        </div>
      </form>
    </Modal>
  );
}
