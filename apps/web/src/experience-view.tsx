import { mountExperienceUi, type ExperienceClient } from '@vuoo/experience-sdk/client';
import { useEffect, useRef, useSyncExternalStore } from 'react';

import { experienceDisplayUis, experienceUis } from './experiences.js';

interface ExperienceViewProps {
  client: ExperienceClient;
  /** Failure to load or mount the interface; the shell shows the notice. */
  onError?: (error: unknown) => void;
  className?: string;
  /** `display`: the creator's big screen over a host connection (ADR-0008); default, the phone screen. */
  screen?: 'display' | 'controller';
}

/**
 * Mounts the room's experience interface (docs/experience-sdk.md §10.1). Remounts when the session switches
 * experience; each mount receives a new context, closed on unmount.
 */
export function ExperienceView({
  client,
  onError,
  className,
  screen = 'controller',
}: ExperienceViewProps) {
  const element = useRef<HTMLDivElement>(null);
  const experienceKey = useSyncExternalStore(client.subscribe, () => client.experienceKey);

  useEffect(() => {
    const target = element.current;
    if (!target || experienceKey === null) return;
    const session = client.createUiSession(screen === 'display' ? { screen: 'display' } : {});
    if (!session) return;
    const registry = screen === 'display' ? experienceDisplayUis : experienceUis;
    return mountExperienceUi(target, registry, session, onError ? { onError } : {});
  }, [client, experienceKey, onError, screen]);

  return <div ref={element} data-testid="experience-ui" className={className} />;
}
