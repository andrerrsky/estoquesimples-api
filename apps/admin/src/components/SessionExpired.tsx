import { useRef, useState, type FormEvent } from 'react';

import { useAuth } from '../auth/AuthProvider';
import { hasUnsavedChanges } from '../lib/hooks';
import { SignInFields, useSignIn } from './SignIn';
import { DiscardDialog, Field, formError, Modal } from './ui';

/**
 * A sessão terminou com a pessoa no meio de algo. Entrar de novo aqui, por
 * cima da tela, mantém o que ela tinha digitado; ir para o login perderia.
 */
export function SessionExpired() {
  const { admin, switchAccount } = useAuth();
  const state = useSignIn();
  const form = useRef<HTMLFormElement>(null);
  const [asking, setAsking] = useState(false);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!admin || (await state.signIn(admin.email))) return;
    // Foca o que falta corrigir: o código, quando já foi pedido, ou a senha.
    // (Quando o código aparece agora, o `autoFocus` dele cuida disso.)
    (form.current?.querySelector<HTMLInputElement>('[autocomplete="one-time-code"]') ?? form.current?.querySelector<HTMLInputElement>('[autocomplete="current-password"]'))?.focus();
  };

  const footer = formError(state.error, []);
  // Fechar sem entrar não leva a lugar nenhum: as saídas são entrar ou trocar de conta.
  return (
    <Modal open onClose={() => undefined} title="Sua sessão terminou" description="Entre de novo para continuar de onde parou. O que você digitou continua na tela.">
      <form ref={form} className="stack" onSubmit={submit}>
        <Field label="E-mail">
          <input className="input" type="email" value={admin?.email ?? ''} readOnly autoComplete="username" />
        </Field>
        <SignInFields state={state} focusPassword />
        {footer && (
          <div className="notice notice--error" role="alert">
            {footer}
          </div>
        )}
        <div className="modal__actions">
          <button type="button" className="btn btn--ghost" onClick={() => (hasUnsavedChanges() ? setAsking(true) : switchAccount())} disabled={state.busy}>
            Usar outra conta
          </button>
          <button type="submit" className="btn btn--primary" disabled={state.busy}>
            {state.busy ? 'Entrando…' : state.needsCode ? 'Confirmar código' : 'Entrar'}
          </button>
        </div>
      </form>
      <DiscardDialog open={asking} onKeep={() => setAsking(false)} onDiscard={switchAccount} />
    </Modal>
  );
}
