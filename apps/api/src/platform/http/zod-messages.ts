import { z, ZodIssueCode } from 'zod';

const count = (n: number | bigint, singular: string, plural: string) => `${n} ${Number(n) === 1 ? singular : plural}`;

/**
 * Mensagens de validação em português. Regra sem texto próprio saía em inglês
 * ("Required") e era isso que a pessoa lia ao lado do campo. O texto escrito
 * na própria regra continua valendo: este só entra quando não há outro.
 */
export const portugueseErrorMap: z.ZodErrorMap = (issue) => {
  switch (issue.code) {
    case ZodIssueCode.invalid_type:
      if (issue.received === 'undefined' || issue.received === 'null') return { message: 'Preencha este campo.' };
      if (issue.expected === 'integer') return { message: 'Use um número inteiro.' };
      if (issue.expected === 'number') return { message: 'Informe um número.' };
      return { message: 'Valor inválido.' };
    case ZodIssueCode.invalid_string:
      if (issue.validation === 'email') return { message: 'E-mail inválido. Confira se está completo.' };
      if (issue.validation === 'url') return { message: 'Endereço inválido.' };
      return { message: 'Valor inválido.' };
    case ZodIssueCode.too_small:
      if (issue.type === 'string') {
        return { message: Number(issue.minimum) <= 1 ? 'Preencha este campo.' : `Use pelo menos ${count(issue.minimum, 'caractere', 'caracteres')}.` };
      }
      if (issue.type === 'array') return { message: `Escolha pelo menos ${count(issue.minimum, 'item', 'itens')}.` };
      return { message: issue.inclusive ? `O valor mínimo é ${issue.minimum}.` : `O valor precisa ser maior que ${issue.minimum}.` };
    case ZodIssueCode.too_big:
      if (issue.type === 'string') return { message: `Use no máximo ${count(issue.maximum, 'caractere', 'caracteres')}.` };
      if (issue.type === 'array') return { message: `O máximo é ${count(issue.maximum, 'item', 'itens')} por vez.` };
      return { message: issue.inclusive ? `O valor máximo é ${issue.maximum}.` : `O valor precisa ser menor que ${issue.maximum}.` };
    case ZodIssueCode.invalid_enum_value:
    case ZodIssueCode.invalid_literal:
    case ZodIssueCode.invalid_union:
    case ZodIssueCode.invalid_union_discriminator:
      return { message: 'Escolha uma das opções.' };
    case ZodIssueCode.invalid_date:
      return { message: 'Data inválida.' };
    case ZodIssueCode.unrecognized_keys:
      return { message: `Campo desconhecido: ${issue.keys.join(', ')}.` };
    default:
      return { message: 'Valor inválido.' };
  }
};

export function useMessagesInPortuguese(): void {
  z.setErrorMap(portugueseErrorMap);
}
