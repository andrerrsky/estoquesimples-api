import { useQuery, useQueryClient } from '@tanstack/react-query';
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';

import { api } from '../api/client';
import type { Entitlement, WorkspaceDetail, WorkspaceSummary } from '../api/types';
import { useAuth } from '../auth/AuthProvider';
import { setAnalyticsWorkspace, track } from '../lib/analytics';
import { dropWorkspaceBrand, setBrand } from '../lib/brand';
import { setErrorReporterWorkspace } from '../lib/error-reporter';
import { peopleWords, type PeopleWords } from '../lib/people-words';

const STORAGE_KEY = 'es_web_workspace';

interface WorkspaceContextValue {
  /** Empresas das quais o usuário participa. */
  workspaces: WorkspaceSummary[];
  loading: boolean;
  error: unknown;
  /** Empresa em uso; `null` enquanto carrega ou se o usuário não tem nenhuma. */
  workspace: WorkspaceDetail | null;
  workspaceId: string | null;
  entitlement: Entitlement | null;
  /** O papel do usuário permite a ação? (conveniência de tela; a API confere de novo) */
  can: (permission: string) => boolean;
  /** Assinatura paga valendo. */
  isPaid: boolean;
  /** A empresa pode ter equipe (plano Equipe). */
  teamEnabled: boolean;
  /**
   * Este usuário pode usar o estoque na nuvem desta empresa? No plano
   * gratuito, só o proprietário.
   */
  cloudAllowed: boolean;
  currency: string;
  /**
   * A empresa liga o controle de lote e validade em Opções. Fica em
   * `settings` (da empresa, não do aparelho) para valer na web e no app, e
   * desligado esconde os campos de quem não trabalha com prazo.
   */
  tracksBatches: boolean;
  /**
   * Empréstimos e caminhões: `tracks*` é a escolha da empresa em Opções;
   * `*Enabled` é o plano. Com a assinatura encerrada, a tela continua (para
   * dar baixa no que está na rua) e só os campos novos da saída somem.
   */
  tracksLoans: boolean;
  tracksVehicles: boolean;
  /** Nome e assinatura de quem retira: escolha da empresa e plano, como acima. */
  tracksSignatures: boolean;
  signaturesEnabled: boolean;
  loansEnabled: boolean;
  vehiclesEnabled: boolean;
  /** Estoque de uso interno: "funcionário" e "retirada" no lugar de "cliente" e "compra". */
  internalUse: boolean;
  words: PeopleWords;
  select: (workspaceId: string) => void;
  refresh: () => Promise<void>;
}

const WorkspaceContext = createContext<WorkspaceContextValue | null>(null);

function stored(): string | null {
  try {
    return localStorage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
}

/**
 * Empresa em uso, permissões do papel e plano. Tudo o que a interface mostra
 * ou esconde por permissão ou plano é só conveniência: quem decide é a API.
 */
export function WorkspaceProvider({ children }: { children: ReactNode }) {
  const { status, user } = useAuth();
  const queryClient = useQueryClient();
  const [selected, setSelected] = useState<string | null>(stored);
  const enabled = status === 'authed';

  const list = useQuery({
    queryKey: ['workspaces', user?.id],
    queryFn: () => api.get<{ workspaces: WorkspaceSummary[] }>('/v1/workspaces').then((response) => response.workspaces),
    enabled,
  });

  const workspaces = useMemo(() => list.data ?? [], [list.data]);
  // A escolha guardada só vale se a pessoa ainda participa daquela empresa.
  const workspaceId = useMemo(() => {
    // Empresas em que a participação está suspensa aparecem na lista, mas
    // não podem ser abertas (a API recusa).
    const usable = workspaces.filter((item) => item.status !== 'suspended');
    if (usable.length === 0) return null;
    if (selected && usable.some((item) => item.id === selected)) return selected;
    return usable[0]?.id ?? null;
  }, [workspaces, selected]);

  useEffect(() => {
    setAnalyticsWorkspace(workspaceId);
    setErrorReporterWorkspace(() => workspaceId);
  }, [workspaceId]);

  // Enquanto a lista não chega, já adianta a última empresa usada: as três
  // leituras saem juntas em vez de uma esperar a outra.
  const guess = workspaceId ?? (list.data === undefined ? selected : null);
  const detail = useQuery({
    queryKey: ['workspace', guess],
    queryFn: () => api.get<WorkspaceDetail>(`/v1/workspaces/${guess}`),
    enabled: enabled && guess !== null,
  });

  const entitlement = useQuery({
    queryKey: ['entitlement', guess],
    queryFn: () => api.get<Entitlement>(`/v1/workspaces/${guess}/entitlement`),
    enabled: enabled && guess !== null,
    staleTime: 60_000,
  });

  const select = useCallback((id: string) => {
    try {
      localStorage.setItem(STORAGE_KEY, id);
    } catch {
      // segue só em memória
    }
    setSelected(id);
  }, []);

  // Identidade visual: a API decide (plano em vigor); aqui só se aplica. Sem
  // sessão, nada da empresa fica no navegador; com erro ao carregar, vale o visual padrão.
  useEffect(() => {
    if (status === 'guest') dropWorkspaceBrand();
  }, [status]);
  useEffect(() => {
    if (!enabled || (workspaceId === null && !list.isSuccess)) return;
    if (entitlement.data) {
      setBrand(entitlement.data.branding, 'workspace');
      if (entitlement.data.branding?.active) track('brand.applied', { platform: 'web' });
    } else if (entitlement.isError || (workspaceId === null && list.isSuccess)) {
      setBrand(null, 'workspace');
    }
  }, [enabled, entitlement.data, entitlement.isError, workspaceId, list.isSuccess]);

  // Veio pela URL da empresa (`/<slug>/entrar`): abre essa empresa, se a pessoa participa dela.
  useEffect(() => {
    if (!list.isSuccess) return;
    let hint: string | null = null;
    try {
      hint = sessionStorage.getItem('es_web_brand_hint');
      if (hint) sessionStorage.removeItem('es_web_brand_hint');
    } catch {
      hint = null;
    }
    const match = hint ? list.data?.find((item) => item.brandSlug === hint && item.status !== 'suspended') : undefined;
    if (match) select(match.id);
  }, [list.isSuccess, list.data, select]);

  const refresh = useCallback(async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['workspaces'] }),
      queryClient.invalidateQueries({ queryKey: ['workspace'] }),
      queryClient.invalidateQueries({ queryKey: ['entitlement'] }),
    ]);
  }, [queryClient]);

  const value = useMemo<WorkspaceContextValue>(() => {
    const workspace = workspaceId === null ? null : (detail.data ?? null);
    const plan = workspaceId === null ? null : (entitlement.data ?? null);
    const permissions = new Set(workspace?.permissions ?? []);
    const teamEnabled = plan?.features['equipe.membros']?.enabled ?? false;
    return {
      workspaces,
      loading: list.isLoading || (workspaceId !== null && (detail.isLoading || entitlement.isLoading)),
      error: list.error ?? (workspaceId === null ? null : detail.error) ?? null,
      workspace,
      workspaceId,
      entitlement: plan,
      can: (permission) => permissions.has(permission),
      isPaid: plan?.active ?? false,
      teamEnabled,
      cloudAllowed: plan ? plan.syncAllowed && (workspace?.isOwner === true || teamEnabled) : true,
      currency: typeof workspace?.settings?.currencySymbol === 'string' ? workspace.settings.currencySymbol : 'R$',
      tracksBatches: workspace?.settings?.trackBatches === true,
      tracksLoans: workspace?.settings?.trackLoans === true,
      tracksVehicles: workspace?.settings?.trackVehicles === true,
      tracksSignatures: workspace?.settings?.trackSignatures === true,
      signaturesEnabled: plan?.features['retirada.assinatura']?.enabled ?? false,
      loansEnabled: plan?.features['emprestimos.controle']?.enabled ?? false,
      vehiclesEnabled: plan?.features['veiculos.controle']?.enabled ?? false,
      internalUse: workspace?.settings?.internalUse === true,
      words: peopleWords(workspace?.settings?.internalUse === true),
      select,
      refresh,
    };
  }, [workspaces, list.isLoading, list.error, detail.data, detail.isLoading, detail.error, entitlement.data, entitlement.isLoading, workspaceId, select, refresh]);

  return <WorkspaceContext.Provider value={value}>{children}</WorkspaceContext.Provider>;
}

export function useWorkspace(): WorkspaceContextValue {
  const context = useContext(WorkspaceContext);
  if (!context) throw new Error('useWorkspace fora do WorkspaceProvider');
  return context;
}

/** Empresa garantida: para páginas renderizadas dentro do `AppShell`. */
export function useCurrentWorkspace() {
  const context = useWorkspace();
  if (!context.workspace || !context.workspaceId) throw new Error('Página aberta sem empresa selecionada');
  return { ...context, workspace: context.workspace, workspaceId: context.workspaceId, base: `/v1/workspaces/${context.workspaceId}` };
}
