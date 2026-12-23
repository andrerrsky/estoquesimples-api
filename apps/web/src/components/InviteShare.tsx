import { useEffect, useState } from 'react';

import { track } from '../lib/analytics';
import { copyText } from '../lib/clipboard';
import { inviteMessage } from '../lib/invites';
import { Icon } from './Icon';
import { useToast } from './ui';

/**
 * Copiar o link do convite ou mandar pelo WhatsApp. O e-mail continua saindo;
 * isto é para quando ele se perde e a pessoa está logo ali na conversa.
 */
export function InviteShare({ link, workspaceName, expiresAt, origin, large = false }: { link: string; workspaceName: string; expiresAt: string; origin: 'lista' | 'envio'; large?: boolean }) {
  const toast = useToast();
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 1_800);
    return () => clearTimeout(timer);
  }, [copied]);

  const copy = async () => {
    if (await copyText(link)) {
      setCopied(true);
      track('invite.link_shared', { method: 'copiar', origin });
    } else {
      toast.push('Não deu para copiar. Use o botão do WhatsApp ou reenvie por e-mail.', { tone: 'error' });
    }
  };

  const size = large ? '' : 'btn--sm';
  return (
    <>
      <button type="button" className={`btn btn--secondary ${size}`} onClick={() => void copy()} aria-live="polite">
        <Icon name={copied ? 'check' : 'copy'} size={16} /> {copied ? 'Copiado' : 'Copiar link'}
      </button>
      <a
        className={`btn btn--secondary ${size}`}
        href={`https://wa.me/?text=${encodeURIComponent(inviteMessage(workspaceName, link, expiresAt))}`}
        target="_blank"
        rel="noopener noreferrer"
        onClick={() => track('invite.link_shared', { method: 'whatsapp', origin })}
      >
        <Icon name="send" size={16} /> WhatsApp
      </a>
    </>
  );
}
