import { keepPreviousData, useQuery } from '@tanstack/react-query';

import { api } from '../api/client';
import type { Customer } from '../api/types';
import { inventoryKeys } from './inventory';

export type CustomerSort = 'name' | 'value' | 'recent';

/**
 * Lista de clientes da empresa. A API devolve todos de uma vez (a carteira de
 * um pequeno negócio cabe numa tela), então a busca do seletor da saída é
 * feita aqui, sem ida ao servidor a cada letra.
 */
export function useCustomers(workspaceId: string, base: string, options: { sort?: CustomerSort; q?: string; enabled?: boolean } = {}) {
  const sort = options.sort ?? 'name';
  const q = options.q ?? '';
  return useQuery({
    queryKey: [...inventoryKeys.customers(workspaceId), 'list', sort, q],
    queryFn: () => api.get<{ items: Customer[]; total: number }>(`${base}/customers`, { sort, q: q || undefined }),
    enabled: options.enabled ?? true,
    staleTime: 30_000,
    // Buscar não pisca: a lista anterior fica até a nova chegar.
    placeholderData: keepPreviousData,
  });
}

const onlyDigits = (value: string) => value.replace(/\D/g, '');

/** (11) 91234-5678 ou (11) 3456-7890, enquanto digita. */
export function maskPhone(value: string): string {
  let d = onlyDigits(value);
  // Colado com o código do país (+55 11 91234-5678): fica só DDD e número.
  if (d.length > 11 && d.startsWith('55')) d = d.slice(2);
  d = d.slice(0, 11);
  if (d.length <= 2) return d;
  const rest = d.slice(2);
  const split = rest.length > 8 ? 5 : 4;
  return `(${d.slice(0, 2)}) ${rest.length > split ? `${rest.slice(0, split)}-${rest.slice(split)}` : rest}`;
}

/** CPF até 11 dígitos; a partir do 12º vira CNPJ. */
export function maskDocument(value: string): string {
  const d = onlyDigits(value).slice(0, 14);
  if (d.length <= 11) {
    const groups = [d.slice(0, 3), d.slice(3, 6), d.slice(6, 9)].filter(Boolean).join('.');
    return d.length > 9 ? `${groups}-${d.slice(9)}` : groups;
  }
  return `${d.slice(0, 2)}.${d.slice(2, 5)}.${d.slice(5, 8)}/${d.slice(8, 12)}${d.length > 12 ? `-${d.slice(12)}` : ''}`;
}

/** Link do WhatsApp para o telefone (Brasil), ou null se não parece celular. */
export function whatsappLink(phone: string | null): string | null {
  if (!phone) return null;
  const d = onlyDigits(phone);
  if (d.length < 10 || d.length > 13) return null;
  return `https://wa.me/${d.startsWith('55') ? d : `55${d}`}`;
}
