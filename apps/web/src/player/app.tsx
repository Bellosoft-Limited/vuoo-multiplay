import type { Locale, ParticipantJoinResponse } from '@vuoo/contracts';
import { realtimeUrl } from '@vuoo/realtime-client';
import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';

import { ControllerView } from './controller-view.js';
import { createControllerSession, type ControllerSession } from './controller-session.js';
import { ExperienceView } from '../experience-view.js';
import { ConnectingScreen } from './controller-view.js';
import { JoinForm } from './join-form.js';
import { codeFromSearch } from './join-api.js';
import { controllerTranslator, describeEnd, type Copy } from './labels.js';
import { clearStoredSession, loadStoredSession, saveStoredSession } from './stored-session.js';

/**
 * The Controller has two states (docs/stack.md §10.1): join and room. The participant credential lives in
 * the tab's `sessionStorage` (ADR-0004), so reloading the page or returning from the background resumes the
 * same entry while the room session remains valid. Signed-in people get their display name as the starting
 * nickname (ADR-0005); the participant stays anonymous (ADR-0005).
 */
export function App({ initialNickname = '' }: { initialNickname?: string }) {
  const [session, setSession] = useState<ParticipantJoinResponse | null>(() => loadStoredSession());
  const [notice, setNotice] = useState<Copy | undefined>();

  const ended = useCallback((reason: Copy) => {
    clearStoredSession();
    setNotice(reason);
    setSession(null);
  }, []);

  if (session === null) {
    return (
      <JoinForm
        initialCode={codeFromSearch(window.location.search)}
        initialNickname={initialNickname}
        notice={notice}
        onJoined={(joined) => {
          saveStoredSession(joined);
          setNotice(undefined);
          setSession(joined);
        }}
      />
    );
  }
  return (
    <ConnectedController
      key={session.credential}
      credential={session.credential}
      locale={session.locale}
      onEnded={ended}
    />
  );
}

function ConnectedController({
  credential,
  locale,
  onEnded,
}: {
  credential: string;
  /** Room locale from the join response; the first snapshot confirms it. */
  locale: Locale | undefined;
  onEnded: (reason: Copy) => void;
}) {
  const [session, setSession] = useState<ControllerSession | null>(null);

  useEffect(() => {
    const created = createControllerSession({
      url: realtimeUrl(window.location, import.meta.env.VITE_REALTIME_URL as string | undefined),
      credential,
      ...(locale ? { locale } : {}),
    });
    // A phone in the background drops the socket: on return, it reconnects right away instead of waiting for the backoff.
    const resume = () => {
      if (document.visibilityState === 'visible') created.resume();
    };
    document.addEventListener('visibilitychange', resume);
    window.addEventListener('pageshow', resume);
    window.addEventListener('online', resume);
    setSession(created);
    created.start();
    return () => {
      document.removeEventListener('visibilitychange', resume);
      window.removeEventListener('pageshow', resume);
      window.removeEventListener('online', resume);
      created.stop();
    };
  }, [credential, locale]);

  if (!session) return <ConnectingScreen locale={locale} />;
  return <ConnectedScreen session={session} onEnded={onEnded} />;
}

export function ConnectedScreen({
  session,
  onEnded,
}: {
  session: ControllerSession;
  onEnded: (reason: Copy) => void;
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

  const { connection, locale } = shell;
  useEffect(() => {
    // No way to recover on its own (room closed, session expired): returns to join with the reason.
    // `stopped` is the session's own unmount, not an end coming from the room.
    if (connection.status === 'ended' && connection.end.reason !== 'stopped') {
      onEnded(describeEnd(controllerTranslator(locale), connection.end));
    }
  }, [connection, locale, onEnded]);

  return (
    <ControllerView
      shell={shell}
      nickname={snapshot.participants[0]?.nickname ?? null}
      experienceFailed={experienceFailed}
      experience={
        experienceKey === null ? null : (
          <ExperienceView
            client={session.client}
            onError={onExperienceError}
            className="min-h-dvh"
          />
        )
      }
    />
  );
}
