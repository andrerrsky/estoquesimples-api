import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useLocation, useNavigate } from 'react-router-dom';

import { api, sessionApi } from '../api/client';
import type { MyInvites as MyInvitesData } from '../api/types';
import { useAuth } from '../auth/AuthProvider';
import { ROLE_LABEL } from '../lib/labels';
import { useWorkspace } from '../workspace/WorkspaceProvider';
import { Notice, useToast } from './ui';

export function useMyInvites() {
  const { status, user } = useAuth();
  return useQuery({
    queryKey: ['my-invites', user?.id, user?.emailVerified],
    queryFn: () => api.get<MyInvitesData>('/v1/me/invites'),
    enabled: status === 'authed',
    staleTime: 60_000,
    refetchOnWindowFocus: true,
  });
}

/**
 * Aviso no topo para quem foi convidado e criou a conta por fora do link: sem
 * ele, a pessoa fica numa empresa vazia achando que já aceitou.
 */
export function MyInvites() {
  const { data } = useMyInvites();
  const { reloadUser } = useAuth();
  const workspace = useWorkspace();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const toast = useToast();

  const accept = useMutation({
    mutationFn: async (invite: MyInvitesData['invites'][number]) => {
      const { workspaceId } = await api.post<{ workspaceId: string }>(`/v1/me/invites/${invite.id}/accept`, {});
      // O papel mudou: o token em uso descreve permissões antigas.
      await sessionApi.renew();
      await reloadUser().catch(() => undefined);
      await workspace.refresh();
      workspace.select(workspaceId);
      return invite;
    },
    onSuccess: (invite) => {
      toast.success(`Pronto! Você entrou em ${invite.workspaceName}.`);
      navigate('/app/estoque');
    },
    onError: (error) => toast.error(error),
    onSettled: () => queryClient.invalidateQueries({ queryKey: ['my-invites'] }),
  });

  if (data?.needsEmailVerification && !pathname.startsWith('/app/conta')) {
    return (
      <div className="page page--banner">
        <Notice tone="info" action={<Link to="/app/conta" className="btn btn--primary btn--sm">Confirmar e-mail</Link>}>
          Há um convite de equipe para o seu e-mail. Confirme o e-mail para ver e aceitar.
        </Notice>
      </div>
    );
  }
  return (
    <>
      {data?.invites.map((invite) => (
        <div key={invite.id} className="page page--banner">
          <Notice
            tone="info"
            action={
              <button type="button" className="btn btn--primary btn--sm" disabled={accept.isPending} onClick={() => accept.mutate(invite)}>
                {accept.isPending ? 'Entrando…' : 'Aceitar convite'}
              </button>
            }
          >
            Você foi convidado para a equipe de <strong>{invite.workspaceName}</strong> como {ROLE_LABEL[invite.roleKey] ?? invite.roleKey}.
          </Notice>
        </div>
      ))}
    </>
  );
}
