import { describe, expect, it } from 'vitest';

import { extendStroke, isSigned, startStroke, strokePath, toPoint, type Strokes } from '../src/lib/signature';

describe('assinatura na tela', () => {
  it('converte o toque para o quadro e prende nas bordas', () => {
    const box = { left: 10, top: 20, width: 300, height: 120 };
    expect(toPoint(160, 80, box)).toEqual([300, 120]);
    expect(toPoint(-50, 900, box)).toEqual([0, 240]);
  });

  it('ignora tremida e só aceita como assinatura o que tem traço', () => {
    let strokes: Strokes = startStroke([], [10, 10]);
    strokes = extendStroke(strokes, [11, 10]);
    expect(strokes).toEqual([[10, 10]]);
    expect(isSigned(strokes)).toBe(false);
    for (const x of [20, 30, 40, 50]) strokes = extendStroke(strokes, [x, 20]);
    expect(isSigned(strokes)).toBe(true);
    expect(strokePath([1, 2, 3, 4])).toBe('M1 2L3 4');
  });

  it('nunca passa dos tetos da API', () => {
    let strokes: Strokes = [];
    for (let s = 0; s < 250; s += 1) {
      strokes = startStroke(strokes, [0, 0]);
      for (let i = 0; i < 60; i += 1) strokes = extendStroke(strokes, [i % 2 ? 0 : 100, 100]);
    }
    expect(strokes.length).toBeLessThanOrEqual(200);
    expect(strokes.reduce((sum, stroke) => sum + stroke.length, 0)).toBeLessThanOrEqual(12_000);
  });
});
