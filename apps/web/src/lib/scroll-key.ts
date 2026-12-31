import type { Location } from 'react-router-dom';

/**
 * Chave da posição de rolagem: uma por visita a uma tela.
 *
 * Tocar no menu abre a tela no topo (visita nova); Voltar devolve a posição em
 * que a pessoa estava; mudar filtro, busca ou página na URL da mesma tela não
 * mexe na rolagem (a visita continua a mesma).
 */
const STORAGE = 'es_web_visitas';
const MAX = 60;

let visits: Record<string, string> = {};
let last: { pathname: string; visit: string } | null = null;

try {
  visits = JSON.parse(sessionStorage.getItem(STORAGE) ?? '{}') as Record<string, string>;
} catch {
  visits = {};
}

export function scrollKey(location: Pick<Location, 'key' | 'pathname'>): string {
  let visit = visits[location.key];
  // 'default' é a chave de toda página aberta direto: o caminho a distingue.
  if (location.key === 'default') visit = `default:${location.pathname}`;
  else if (!visit) {
    visit = last?.pathname === location.pathname ? last.visit : location.key;
    visits[location.key] = visit;
    const keys = Object.keys(visits);
    if (keys.length > MAX) delete visits[keys[0]!];
    try {
      sessionStorage.setItem(STORAGE, JSON.stringify(visits));
    } catch {
      // sem armazenamento: só perde a posição ao recarregar
    }
  }
  last = { pathname: location.pathname, visit };
  return visit;
}
