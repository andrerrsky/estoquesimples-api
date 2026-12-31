import { ApiError, errorMessage } from '../api/client';
import { revealIfHidden } from '../components/page-lock';

/**
 * Leva a pessoa ao primeiro campo com erro: abre a seção recolhida em que ele
 * estiver, rola até ficar visível (dentro da gaveta ou do diálogo, se for o
 * caso) e põe o foco nele. A espera deixa o React desenhar os erros antes.
 */
export function focusFirstError(): void {
  window.setTimeout(() => {
    const scope = [...document.querySelectorAll('[role="dialog"]')].at(-1) ?? document;
    const found = scope.querySelector<HTMLElement>('[aria-invalid="true"], .field__error');
    if (!found) return;
    const field = found.closest('.field') ?? found;
    for (let parent = field.closest('details'); parent; parent = parent.parentElement?.closest('details') ?? null) parent.open = true;
    revealIfHidden(field);
    const control = found.matches('input, textarea, select') ? found : field.querySelector<HTMLElement>('input, textarea, select');
    control?.focus({ preventScroll: true });
  }, 50);
}

/**
 * Separa a recusa do servidor em erros de campo (mostrados junto de cada um) e
 * um aviso geral para o que sobrar. `aliases` traduz nomes que a API usa e a
 * tela chama de outro jeito.
 */
export function splitServerError<F extends string>(error: unknown, fields: readonly F[], aliases: Record<string, F> = {}): { fields: Partial<Record<F, string>>; message: string | null } {
  const result: Partial<Record<F, string>> = {};
  if (!(error instanceof ApiError) || error.details.length === 0) return { fields: result, message: errorMessage(error) };
  const rest: string[] = [];
  for (const detail of error.details) {
    const name = detail.field ?? '';
    const field = aliases[name] ?? (fields as readonly string[]).find((item) => item === name);
    if (field) result[field as F] ??= detail.message;
    else rest.push(detail.message);
  }
  return { fields: result, message: rest.length > 0 ? [...new Set(rest)].join(' ') : Object.keys(result).length > 0 ? null : errorMessage(error) };
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export function checkEmail(value: string): string | undefined {
  return value.trim() === '' || EMAIL.test(value.trim()) ? undefined : 'Confira o e-mail. Exemplo: nome@empresa.com.br';
}
