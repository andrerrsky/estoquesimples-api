import { useQuery } from '@tanstack/react-query';

import { api } from '../api/client';
import type { Loan } from '../api/types';
import { inventoryKeys } from './inventory';

/** Nomes de quem já levou algo, para sugerir e não criar "João" e "joao". */
export function useBorrowers(workspaceId: string, base: string, enabled: boolean) {
  return useQuery({
    queryKey: [...inventoryKeys.loans(workspaceId), 'borrowers'],
    queryFn: () => api.get<{ items: string[] }>(`${base}/loans/borrowers`),
    enabled,
    staleTime: 30_000,
  });
}

/** O prazo em palavras; sem data combinada não há atraso. */
export function dueLabel(loan: Pick<Loan, 'daysLeft' | 'pending'>): { label: string; tone: 'error' | 'warning' | 'neutral' | 'success' } {
  if (loan.pending <= 0) return { label: 'Devolvido', tone: 'success' };
  const days = loan.daysLeft;
  if (days === null) return { label: 'Sem prazo', tone: 'neutral' };
  if (days < 0) return { label: days === -1 ? 'Atrasado 1 dia' : `Atrasado ${-days} dias`, tone: 'error' };
  if (days === 0) return { label: 'Volta hoje', tone: 'warning' };
  if (days === 1) return { label: 'Volta amanhã', tone: 'warning' };
  return { label: `Faltam ${days} dias`, tone: 'neutral' };
}
