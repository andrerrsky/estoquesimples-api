/** Quadro da assinatura; o mesmo da API. Cada traço é [x, y, x, y, ...]. */
export const SIGNATURE_WIDTH = 600;
export const SIGNATURE_HEIGHT = 240;

export type Strokes = number[][];

/** Tetos da API, com folga: no limite, o desenho para em vez de a saída falhar. */
const MAX_STROKES = 200;
const MAX_STROKE_VALUES = 4000;
const MAX_VALUES = 11_800;
/** Pontos mais próximos que isto não mudam o traço e só engordam o registro. */
const MIN_STEP = 2;

const clamp = (value: number, max: number) => Math.min(max, Math.max(0, Math.round(value)));

/** Posição do toque na tela → ponto do quadro. */
export function toPoint(clientX: number, clientY: number, box: { left: number; top: number; width: number; height: number }): [number, number] {
  return [
    clamp(((clientX - box.left) / (box.width || 1)) * SIGNATURE_WIDTH, SIGNATURE_WIDTH),
    clamp(((clientY - box.top) / (box.height || 1)) * SIGNATURE_HEIGHT, SIGNATURE_HEIGHT),
  ];
}

const size = (strokes: Strokes) => strokes.reduce((sum, stroke) => sum + stroke.length, 0);

export function startStroke(strokes: Strokes, [x, y]: [number, number]): Strokes {
  if (strokes.length >= MAX_STROKES || size(strokes) >= MAX_VALUES) return strokes;
  return [...strokes, [x, y]];
}

export function extendStroke(strokes: Strokes, [x, y]: [number, number]): Strokes {
  const last = strokes[strokes.length - 1];
  if (!last || last.length >= MAX_STROKE_VALUES || size(strokes) >= MAX_VALUES) return strokes;
  const px = last[last.length - 2] ?? 0;
  const py = last[last.length - 1] ?? 0;
  if (Math.hypot(x - px, y - py) < MIN_STEP) return strokes;
  return [...strokes.slice(0, -1), [...last, x, y]];
}

/** Um toque sem querer não é assinatura. O mesmo mínimo da API. */
export function isSigned(strokes: Strokes): boolean {
  return size(strokes) >= 10;
}

/** Atributo `d` do SVG. Traço de um ponto só vira um pingo (o do "i"). */
export function strokePath(stroke: number[]): string {
  if (stroke.length === 2) return `M${stroke[0]} ${stroke[1]}h0.01`;
  let path = '';
  for (let i = 0; i + 1 < stroke.length; i += 2) path += `${i === 0 ? 'M' : 'L'}${stroke[i]} ${stroke[i + 1]}`;
  return path;
}
