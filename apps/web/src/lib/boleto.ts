/** Linha digitável de 47 dígitos nos blocos impressos no boleto; outro tamanho volta como veio. */
export function formatBoletoLine(digits: string): string {
  if (!/^\d{47}$/.test(digits)) return digits;
  const d = digits;
  return `${d.slice(0, 5)}.${d.slice(5, 10)} ${d.slice(10, 15)}.${d.slice(15, 21)} ${d.slice(21, 26)}.${d.slice(26, 32)} ${d.slice(32, 33)} ${d.slice(33)}`;
}

/** Largura das cinco barras de cada algarismo (0 = estreita, 1 = larga). */
const ITF = ['00110', '10001', '01001', '11000', '00101', '10100', '01100', '00011', '10010', '01010'];

export interface BarcodeBars {
  width: number;
  bars: Array<{ x: number; width: number }>;
}

/**
 * Código de barras do boleto (Intercalado 2 de 5, padrão da Febraban): os
 * algarismos vão aos pares, um nas barras e outro nos espaços entre elas.
 * Larga = 3× a estreita. Devolve só as barras, para desenhar em SVG.
 */
export function boletoBars(digits: string): BarcodeBars | null {
  if (!/^\d{44}$/.test(digits)) return null;
  const bars: BarcodeBars['bars'] = [];
  let x = 0;
  const pair = (bar: number, space: number) => {
    bars.push({ x, width: bar });
    x += bar + space;
  };
  const size = (flag: string | undefined) => (flag === '1' ? 3 : 1);
  pair(1, 1);
  pair(1, 1);
  for (let i = 0; i < digits.length; i += 2) {
    const black = ITF[Number(digits[i])]!;
    const white = ITF[Number(digits[i + 1])]!;
    for (let j = 0; j < 5; j += 1) pair(size(black[j]), size(white[j]));
  }
  pair(3, 1);
  bars.push({ x, width: 1 });
  return { width: x + 1, bars };
}

/** CPF ou CNPJ com pontuação, para mostrar quem recebe. */
export function formatDocument(digits: string): string {
  if (digits.length === 11) return `CPF ${digits.replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, '$1.$2.$3-$4')}`;
  if (digits.length === 14) return `CNPJ ${digits.replace(/(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})/, '$1.$2.$3/$4-$5')}`;
  return digits;
}
