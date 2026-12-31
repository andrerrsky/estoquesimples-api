import { useEffect } from 'react';
import { useBlocker, useLocation } from 'react-router-dom';

import { hasUnsavedChanges, navigationLosesChanges, rememberListSearch } from '../lib/hooks';
import { DiscardDialog } from './ui';

/** Um só por painel: pergunta antes de sair de uma tela com texto não salvo (ver `useUnsavedChanges`). */
export function UnsavedGuard() {
  const location = useLocation();
  const blocker = useBlocker(({ currentLocation, nextLocation }) => navigationLosesChanges(currentLocation, nextLocation));

  useEffect(() => {
    rememberListSearch(location.pathname, location.search);
  }, [location.pathname, location.search]);

  useEffect(() => {
    const onLeave = (event: BeforeUnloadEvent) => {
      if (hasUnsavedChanges()) event.preventDefault();
    };
    window.addEventListener('beforeunload', onLeave);
    return () => window.removeEventListener('beforeunload', onLeave);
  }, []);

  return <DiscardDialog open={blocker.state === 'blocked'} onKeep={() => blocker.reset?.()} onDiscard={() => blocker.proceed?.()} />;
}
