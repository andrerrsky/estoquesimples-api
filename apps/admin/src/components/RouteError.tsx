import { useRouteError } from 'react-router-dom';

import { isChunkLoadError } from '../lib/chunks';
import { Empty } from './ui';

/**
 * O que aparece quando uma tela quebra ao carregar ou ao desenhar. O caso
 * mais comum é a aba ter ficado aberta durante uma atualização (`lib/chunks.ts`).
 */
export function RouteError() {
  const error = useRouteError();
  const outdated = isChunkLoadError(error);
  return (
    <div className="page">
      <div role="alert">
        <Empty icon={outdated ? 'refresh' : 'alert'} title={outdated ? 'Não foi possível baixar esta tela' : 'Esta tela apresentou um erro'}>
          {outdated ? 'O painel pode ter sido atualizado ou a conexão caiu. Recarregue para continuar.' : 'Recarregue a página. Se continuar, volte ao início e tente por outro caminho.'}
          <div className="empty__actions">
            <button type="button" className="btn btn--primary" onClick={() => window.location.reload()}>
              Recarregar
            </button>
            {/* Link comum, não do roteador: volta com o painel carregado do zero. */}
            <a className="btn btn--secondary" href="/admin/">
              Início
            </a>
          </div>
        </Empty>
      </div>
    </div>
  );
}
