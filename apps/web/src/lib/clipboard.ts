/** Copia um texto; `false` quando o navegador não deixou. */
export async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // permissão negada: tenta o jeito antigo
  }
  return legacyCopy(text);
}

// Serve quando a API da área de transferência não existe ou é recusada
// (página sem HTTPS, permissão negada, janela embutida).
function legacyCopy(text: string): boolean {
  const area = document.createElement('textarea');
  area.value = text;
  area.setAttribute('readonly', '');
  area.style.position = 'fixed';
  area.style.opacity = '0';
  document.body.appendChild(area);
  area.select();
  try {
    return document.execCommand('copy');
  } catch {
    return false;
  } finally {
    area.remove();
  }
}
