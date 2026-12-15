/**
 * Volta para a web app depois de abrir uma página pública (blog).
 *
 * O blog é página do site, não da aplicação. Antes ele abria em outra aba —
 * no iPhone (web app instalada na tela inicial) isso vira uma janela sem
 * botão de voltar, e a pessoa precisava ir ao início e clicar em "Abrir meu
 * estoque" para chegar de novo onde estava. Agora abre na mesma aba e guarda
 * a tela de onde saiu; o cabeçalho público mostra "Voltar ao estoque" para ela.
 */
const KEY = 'es.appReturn';

export function rememberAppReturn(path: string): void {
  try {
    if (path.startsWith('/app')) sessionStorage.setItem(KEY, path);
  } catch {
    // Navegação privada sem armazenamento: o botão só não aparece.
  }
}

export function readAppReturn(): string | null {
  try {
    const path = sessionStorage.getItem(KEY);
    return path && path.startsWith('/app') ? path : null;
  } catch {
    return null;
  }
}

export function clearAppReturn(): void {
  try {
    sessionStorage.removeItem(KEY);
  } catch {
    // Nada a fazer.
  }
}
