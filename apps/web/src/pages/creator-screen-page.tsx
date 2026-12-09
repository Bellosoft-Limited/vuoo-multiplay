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
import { useRoomHostActions } from '../host-actions.js';
import { useT } from '../i18n.js';
import { useAwake } from '../use-awake.js';
import { HostControls } from './host-controls.js';

// The creator's screen (ADR-0008): what the game declares in `presentation.creator`. TypeShot declares its big screen,
// which only watches; it runs here, over the creator's own connection, so no pairing code is needed. Under "back",
// the platform offers the game's host actions on that connection (ADR-0019), with this room's options (ADR-0020); the
// other room controls are in the settings of the room list.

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
    <CreatorScreen
      roomId={room.id}
      back={back}
      screen={creatorScreenOf(experience.presentation)}
      experienceKey={experience.key}
      hasActions={experience.hostActions.length > 0}
    />
  );
}

function CreatorScreen({
  roomId,
  back,
  screen,
  experienceKey,
  hasActions,
}: {
  roomId: string;
  back: string;
  screen: 'display' | 'controller';
  experienceKey: string;
  /** The game declares host actions; their options depend on the room, so they are loaded for it. */
  hasActions: boolean;
}) {
  const { api, handleError } = useAuth();
  const t = useT();
  const actions = useRoomHostActions(roomId, hasActions && screen === 'display');
  const [session, setSession] = useState<AdminSession | null>(null);
  const [failed, setFailed] = useState(false);
  const awake = useAwake();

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
      <div className="absolute top-2 left-2 z-10 flex flex-col items-start gap-2">
        <Link
          to={back}
          aria-label={t('admin.screen.back')}
          className={`rounded-full bg-black/50 px-3 py-1 text-sm text-white transition-opacity duration-500 hover:opacity-100 focus-visible:opacity-100 ${awake ? 'opacity-100' : 'opacity-40'}`}
        >
          ←
        </Link>
        {/* The phone in host mode draws its own host controls (`context.viewer.isHost`). */}
        {session && screen === 'display' && (
          <HostControls
            client={session.client}
            experienceKey={experienceKey}
            actions={actions}
            awake={awake}
          />
        )}
      </div>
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
