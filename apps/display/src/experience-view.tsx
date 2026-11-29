import { mountExperienceUi, type ExperienceClient } from '@vuoo/experience-sdk/client';
import { useEffect, useRef, useSyncExternalStore } from 'react';

import { experienceUis } from './experiences.js';

interface ExperienceViewProps {
  client: ExperienceClient;
  /** Container classes; the Display takes the shell area, not the whole screen. */
  className?: string;
  /** Falha ao carregar ou montar a interface; a casca mostra o aviso. */
  onError?: (error: unknown) => void;
}

/**
 * Mounts the room's experience interface (docs/experience-sdk.md §10.1). Remounts when the session switches
 * experience; each mount receives a new context, closed on unmount.
 */
export function ExperienceView({ client, className = 'min-h-dvh', onError }: ExperienceViewProps) {
  const element = useRef<HTMLDivElement>(null);
  const experienceKey = useSyncExternalStore(client.subscribe, () => client.experienceKey);

  useEffect(() => {
    const target = element.current;
    if (!target || experienceKey === null) return;
    const session = client.createUiSession();
    if (!session) return;
    return mountExperienceUi(target, experienceUis, session, onError ? { onError } : {});
  }, [client, experienceKey, onError]);

  return <div ref={element} className={className} />;
}
