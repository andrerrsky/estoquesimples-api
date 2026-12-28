import { describe, expect, it } from 'vitest';

import { boletoBars, formatBoletoLine, formatDocument } from '../src/lib/boleto';

const BARS = '00191878900000050000000002759288002193297817';

/** Lê as barras de volta, como um leitor faria. */
function decode(digits: string): string {
  const code = boletoBars(digits)!;
  const runs: number[] = [];
  code.bars.forEach((bar, index) => {
    runs.push(bar.width);
    const next = code.bars[index + 1];
    if (next) runs.push(next.x - bar.x - bar.width);
  });
  expect(runs.slice(0, 4)).toEqual([1, 1, 1, 1]);
  expect(runs.slice(-3)).toEqual([3, 1, 1]);
  const weights = [1, 2, 4, 7, 0];
  const digit = (widths: number[]) => {
    const wide = widths.flatMap((w, i) => (w === 3 ? [weights[i]!] : []));
    expect(wide).toHaveLength(2);
    return (wide[0]! + wide[1]!) % 11;
  };
  let out = '';
  for (let i = 4; i < runs.length - 3; i += 10) {
    const block = runs.slice(i, i + 10);
    out += digit(block.filter((_, j) => j % 2 === 0)) + '' + digit(block.filter((_, j) => j % 2 === 1));
  }
  return out;
}

describe('boleto na página', () => {
  it('formata a linha digitável nos blocos do boleto', () => {
    expect(formatBoletoLine('00190000090275928800021932978170187890000005000')).toBe('00190.00009 02759.288000 21932.978170 1 87890000005000');
    expect(formatBoletoLine('123')).toBe('123');
  });

  it('desenha um código de barras que volta aos mesmos 44 dígitos', () => {
    expect(decode(BARS)).toBe(BARS);
    expect(decode('12345678901234567890123456789012345678901234')).toBe('12345678901234567890123456789012345678901234');
    expect(boletoBars('123')).toBeNull();
  });

  it('mostra CPF e CNPJ com pontuação', () => {
    expect(formatDocument('52998224725')).toBe('CPF 529.982.247-25');
    expect(formatDocument('11222333000181')).toBe('CNPJ 11.222.333/0001-81');
  });
});
