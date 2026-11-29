import { creatorScreenOf, type ExperienceSummary, type RoomSummary } from '@vuoo/contracts';
import { realtimeUrl } from '@vuoo/realtime-client';
import { Alert, AlertDescription, AlertTitle } from '@vuoo/ui';
import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import { Link, useParams } from 'react-router';

import { createAdminSession, type AdminSession } from '../admin-session.js';
import { ApiError, describeApiError } from '../api.js';
import { useAuth } from '../auth.js';
import { ExperienceView } from '../experience-view.js';
import { FullscreenToggle } from '../fullscreen.js';
import { useT } from '../i18n.js';

// The creator's screen (ADR-0008): what the game declares in `presentation.creator`. TypeShot declares its big screen,
// which only watches; it runs here, over the creator's own connection, so no pairing code is needed. The room
// controls are in the settings of the room list, not on this screen.

const joinUrlFor = (publicCode: string) => `${window.location.origin}/?code=${publicCode}`;

export function CreatorScreenPage() {
  const { roomId = '' } = useParams();
  const { api, handleError } = useAuth();
  const t = useT();
  const [room, setRoom] = useState<RoomSummary | null>(null);
  const [experience, setExperience] = useState<ExperienceSummary | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    Promise.all([api.getRoom(roomId), api.listExperiences()]).then(
      ([found, list]) => {
        if (!active) return;
        setRoom(found);
        setExperience(list.find((item) => item.key === found.experienceKey) ?? null);
      },
      (caught: unknown) => {
        handleError(caught);
        if (active) setError(describeApiError(caught, t));
      },
    );
    return () => {
      active = false;
    };
  }, [api, roomId, handleError, t]);

  const back = room ? `/experiences/${room.experienceKey}` : '/';

  if (error || (room && room.status !== 'OPEN')) {
    return (
      <main className="grid min-h-dvh place-content-center gap-4 bg-background p-6 text-foreground">
        <Alert variant="destructive" role="alert">
          <AlertTitle>{error ?? t('admin.screen.notOpen')}</AlertTitle>
          <AlertDescription>
            <Link to={back} className="underline">
              {t('admin.screen.back')}
            </Link>
          </AlertDescription>
        </Alert>
      </main>
    );
  }
  if (!room || !experience) {
    return (
      <p role="status" className="p-6 text-muted-foreground">
        {t('common.status.loading')}
      </p>
    );
  }
  return (
    <CreatorScreen roomId={room.id} back={back} screen={creatorScreenOf(experience.presentation)} />
  );
}

function CreatorScreen({
  roomId,
  back,
  screen,
}: {
  roomId: string;
  back: string;
  screen: 'display' | 'controller';
}) {
  const { api, handleError } = useAuth();
  const t = useT();
  const [session, setSession] = useState<AdminSession | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const created = createAdminSession({
      url: realtimeUrl(window.location, import.meta.env.VITE_REALTIME_URL as string | undefined),
      fetchCredential: async () => {
        try {
          return await api.issueRealtimeCredential(roomId);
        } catch (caught) {
          handleError(caught);
          throw caught;
        }
      },
      isRetryable: (caught) => caught instanceof ApiError && caught.code === 'NETWORK_ERROR',
      joinUrlFor,
    });
    setSession(created);
    created.start();
    return () => {
      created.stop();
    };
  }, [api, roomId, handleError]);

  const onError = useCallback(() => {
    setFailed(true);
  }, []);

  return (
    <main className="fixed inset-0 bg-background text-foreground" data-testid="creator-screen">
      {session && <Screen session={session} screen={screen} onError={onError} failed={failed} />}
      <Link
        to={back}
        aria-label={t('admin.screen.back')}
        className="absolute top-2 left-2 z-10 rounded-full bg-black/40 px-3 py-1 text-sm text-white opacity-40 hover:opacity-100 focus-visible:opacity-100"
      >
        ←
      </Link>
      <FullscreenToggle
        enterLabel={t('admin.screen.fullscreen.enter')}
        exitLabel={t('admin.screen.fullscreen.exit')}
      />
    </main>
  );
}

function Screen({
  session,
  screen,
  onError,
  failed,
}: {
  session: AdminSession;
  screen: 'display' | 'controller';
  onError: () => void;
  failed: boolean;
}) {
  const t = useT();
  const connection = useSyncExternalStore(session.subscribe, session.getConnection);
  if (failed) {
    return (
      <Alert variant="warning" role="alert" className="m-6">
        <AlertDescription>{t('admin.experience.error.ui')}</AlertDescription>
      </Alert>
    );
  }
  if (connection.status === 'ended') {
    return (
      <Alert role="status" className="m-6">
        <AlertDescription>{t('admin.experience.error.sessionEnded')}</AlertDescription>
      </Alert>
    );
  }
  return (
    <ExperienceView
      client={session.client}
      screen={screen}
      onError={onError}
      className="absolute inset-0"
    />
  );
}
