import type { ExperienceUiParticipant, ExperienceUiSnapshot } from '@vuoo/experience-sdk/client';
import type { Locale } from '@vuoo/i18n';
import { Alert, AlertDescription, AlertTitle, Badge, Card, cn, QrCode } from '@vuoo/ui';
import type { ReactNode } from 'react';

import type { DisplayShellState } from './display-session.js';
import {
  INSTANCE_STATUS_KEY,
  PRESENCE_KEY,
  ROOM_STATUS_KEY,
  displayTranslator,
  participantDensity,
  type ParticipantDensity,
} from './labels.js';
import { joinUrlFor } from './web-origin.js';

// Display screen: room identification and state, participants and the experience. Designed
// for 16:9 monitors and TVs: large typography that grows with the screen (display.css), no hover nor
// page scrolling, and a discreet reconnection notice that does not cover the screen.

interface DisplayViewProps {
  shell: DisplayShellState;
  snapshot: ExperienceUiSnapshot;
  /** Experience interface (`ExperienceView`); without it, the shell shows the waiting state. */
  experience: ReactNode | null;
  /** Failure to load the experience interface. */
  experienceFailed?: boolean;
}

const CHIP_SIZE: Record<ParticipantDensity, string> = {
  large: 'text-2xl px-4 py-3',
  medium: 'text-lg px-3 py-2',
  small: 'text-sm px-2 py-1',
};

const GRID_COLUMNS: Record<ParticipantDensity, string> = {
  large: 'grid-cols-[repeat(auto-fill,minmax(14rem,1fr))]',
  medium: 'grid-cols-[repeat(auto-fill,minmax(10rem,1fr))]',
  small: 'grid-cols-[repeat(auto-fill,minmax(7rem,1fr))]',
};

export function ConnectingScreen({ locale }: { locale?: Locale | null }) {
  const t = displayTranslator(locale);
  return (
    <main className="flex h-dvh items-center justify-center bg-background p-8 font-sans text-foreground">
      <p role="status" className="text-4xl font-medium">
        {t('display.connecting.title')}
      </p>
    </main>
  );
}

export function ParticipantList({
  participants,
  locale,
}: {
  participants: readonly ExperienceUiParticipant[];
  locale?: Locale | null;
}) {
  const t = displayTranslator(locale);
  const density = participantDensity(participants.length);
  if (participants.length === 0) {
    return <p className="text-xl text-muted-foreground">{t('display.participants.empty')}</p>;
  }
  return (
    <ul className={cn('grid content-start gap-2', GRID_COLUMNS[density])}>
      {participants.map((participant) => (
        <li
          key={participant.participantId}
          data-presence={participant.presence}
          className={cn(
            'flex items-center gap-2 rounded-lg border border-border bg-card font-medium text-card-foreground',
            CHIP_SIZE[density],
            participant.presence !== 'CONNECTED' && 'opacity-50',
          )}
        >
          <span
            aria-hidden="true"
            className={cn(
              'size-3 shrink-0 rounded-full',
              participant.presence === 'CONNECTED' ? 'bg-primary' : 'bg-warning',
            )}
          />
          <span className="truncate">{participant.nickname}</span>
          {participant.presence !== 'CONNECTED' && (
            <span className="sr-only">{t(PRESENCE_KEY[participant.presence])}</span>
          )}
        </li>
      ))}
    </ul>
  );
}

export function DisplayView({ shell, snapshot, experience, experienceFailed }: DisplayViewProps) {
  const { room } = shell;
  const t = displayTranslator(room?.locale);
  const connected = snapshot.participants.filter((p) => p.presence === 'CONNECTED').length;
  const limit = room?.maxParticipants;
  const reconnecting = shell.connection.status === 'reconnecting';

  return (
    <div className="grid h-dvh grid-rows-[auto_minmax(0,1fr)] bg-background font-sans text-foreground">
      <header className="flex items-center justify-between gap-6 border-b border-border px-8 py-4">
        <h1 className="min-w-0 truncate text-5xl font-semibold" data-testid="room-name">
          {room?.name ?? t('display.room.fallbackName')}
        </h1>
        <div className="flex shrink-0 items-center gap-4">
          {reconnecting && (
            <Badge variant="outline" role="status" className="border-warning px-3 py-1 text-xl">
              {t('display.connection.reconnecting')}
            </Badge>
          )}
          {room && (
            <Badge
              variant={room.status === 'OPEN' ? 'default' : 'secondary'}
              className="px-4 py-1 text-xl"
              data-testid="room-status"
              data-status={room.status}
            >
              {t(ROOM_STATUS_KEY[room.status])}
            </Badge>
          )}
        </div>
      </header>

      <div className="grid min-h-0 grid-cols-[minmax(0,1fr)_minmax(18rem,26rem)] gap-6 p-6">
        <main className="min-h-0 overflow-hidden" aria-label={t('display.experience.label')}>
          {experienceFailed ? (
            <Alert variant="warning" role="alert" className="text-xl">
              <AlertTitle>{t('display.experience.failed.title')}</AlertTitle>
              <AlertDescription>{t('display.experience.failed.description')}</AlertDescription>
            </Alert>
          ) : experience ? (
            <div className="grid h-full grid-rows-[auto_minmax(0,1fr)] gap-3">
              <p className="text-2xl text-muted-foreground" data-testid="experience-status">
                {t(INSTANCE_STATUS_KEY[snapshot.instanceStatus])}
              </p>
              <div className="min-h-0 overflow-hidden">{experience}</div>
            </div>
          ) : (
            <Card className="grid h-full place-content-center gap-3 p-8 text-center">
              <p className="text-5xl font-semibold" data-testid="experience-status">
                {t('display.instance.notStarted')}
              </p>
              <p className="text-2xl text-muted-foreground">
                {t('display.experience.notStarted.description')}
              </p>
            </Card>
          )}
        </main>

        <aside aria-label={t('display.participants.label')} className="flex min-h-0 flex-col gap-3">
          {room?.publicCode && room.status === 'OPEN' && (
            <JoinQr publicCode={room.publicCode} locale={room.locale} />
          )}
          <h2 className="text-3xl font-semibold" data-testid="participants-count">
            {limit
              ? t('display.participants.countLimit', { count: connected, limit })
              : t('display.participants.count', { count: connected })}
          </h2>
          <div className="min-h-0 overflow-y-auto [scrollbar-width:none]">
            <ParticipantList participants={snapshot.participants} locale={room?.locale} />
          </div>
        </aside>
      </div>
    </div>
  );
}

/** The join QR Code of the room on the big screen: only the public URL with the room code (ADR-0006). */
export function JoinQr({ publicCode, locale }: { publicCode: string; locale?: Locale | null }) {
  const t = displayTranslator(locale);
  const url = joinUrlFor(publicCode);
  return (
    <section
      className="grid justify-items-center gap-2 rounded-xl bg-white p-4 text-center text-black"
      data-testid="display-join"
    >
      <p className="text-2xl font-semibold">{t('display.join.title')}</p>
      <QrCode
        value={url}
        label={t('display.join.qrLabel', { url })}
        className="w-full max-w-[16rem]"
      />
      <p className="text-xl">
        {t('display.join.code')}{' '}
        <span
          className="font-mono text-3xl font-bold tracking-[0.3em]"
          data-testid="display-public-code"
        >
          {`${publicCode.slice(0, 3)} ${publicCode.slice(3)}`}
        </span>
      </p>
    </section>
  );
}
