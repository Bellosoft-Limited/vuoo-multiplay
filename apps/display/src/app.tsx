import { realtimeUrl } from '@vuoo/realtime-client';
import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';

import { createDisplaySession, type DisplaySession } from './display-session.js';
import { ConnectingScreen, DisplayView } from './display-view.js';
import { ExperienceView } from './experience-view.js';
import { describeEnd, displayTranslator, type EndCopy } from './labels.js';
import { PairingForm } from './pairing-form.js';

/**
 * The Display is a single screen with states (docs/stack.md §10.1): pairing, connection and room. The credential the
 * pairing code was exchanged for stays in memory only; reloading the page asks for a new code (ADR-0008).
 */
export function App() {
  const [credential, setCredential] = useState<string | null>(null);
  const [notice, setNotice] = useState<EndCopy | undefined>();

  const ended = useCallback((reason: EndCopy) => {
    setNotice(reason);
    setCredential(null);
  }, []);

  if (credential === null) {
    return (
      <PairingForm
        notice={notice}
        onPaired={(value) => {
          setNotice(undefined);
          setCredential(value);
        }}
      />
    );
  }
  return <ConnectedDisplay key={credential} credential={credential} onEnded={ended} />;
}

function ConnectedDisplay({
  credential,
  onEnded,
}: {
  credential: string;
  onEnded: (reason: EndCopy) => void;
}) {
  const [session, setSession] = useState<DisplaySession | null>(null);

  useEffect(() => {
    const created = createDisplaySession({
      url: realtimeUrl(window.location, import.meta.env.VITE_REALTIME_URL as string | undefined),
      credential,
    });
    setSession(created);
    created.start();
    return () => {
      created.stop();
    };
  }, [credential]);

  if (!session) return <ConnectingScreen />;
  return <ConnectedScreen session={session} onEnded={onEnded} />;
}

export function ConnectedScreen({
  session,
  onEnded,
}: {
  session: DisplaySession;
  onEnded: (reason: EndCopy) => void;
}) {
  const shell = useSyncExternalStore(session.subscribe, session.getState);
  const snapshot = useSyncExternalStore(session.client.subscribe, session.client.getSnapshot);
  const experienceKey = useSyncExternalStore(
    session.client.subscribe,
    () => session.client.experienceKey,
  );
  const [experienceFailed, setExperienceFailed] = useState(false);
  const onExperienceError = useCallback(() => {
    setExperienceFailed(true);
  }, []);

  // The screen persists across experiences of the same room: one experience's failure does not carry over to the next.
  useEffect(() => {
    setExperienceFailed(false);
  }, [experienceKey]);

  const { connection, room } = shell;
  const roomLocale = room?.locale;
  useEffect(() => {
    // No way to recover on its own (room closed, credential refused): asks for a new pairing code.
    if (connection.status === 'ended') {
      onEnded(describeEnd(displayTranslator(roomLocale), connection.end));
    }
  }, [connection, roomLocale, onEnded]);

  if (shell.room === null) return <ConnectingScreen />;
  return (
    <DisplayView
      shell={shell}
      snapshot={snapshot}
      experienceFailed={experienceFailed}
      experience={
        experienceKey === null ? null : (
          <ExperienceView client={session.client} className="h-full" onError={onExperienceError} />
        )
      }
    />
  );
}
