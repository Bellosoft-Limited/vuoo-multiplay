import type {
  CatalogExperience,
  CatalogRoom,
  ExperienceSummary,
  RoomSummary,
} from '@vuoo/contracts';
import {
  Alert,
  AlertDescription,
  Badge,
  Button,
  buttonVariants,
  Card,
  CardContent,
} from '@vuoo/ui';
import { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router';

import { describeApiError } from '../api.js';
import { useAuth } from '../auth.js';
import {
  describeExperience,
  loadExperienceCatalogs,
  type ExperienceCatalogUi,
} from '../experience-catalogs.js';
import { useT, useUiLocale } from '../i18n.js';
import { localeName } from '../ui-locale.js';
import { formatPublicCode } from './join-panel.js';
import { RoomSettings } from './room-settings.js';

// Experience page (ADR-0006, ADR-0005, ADR-0008): the open rooms of one experience. The user's own rooms come first,
// public or private, tagged "Your room", with "Open" (the screen the game declares for its creator) and settings (⚙).
// Other people's public rooms follow, with "Join as player". Ownership comes from the user's own room list: the public
// list never says who owns a room. No polling: at an event many phones share one IP and the catalog limit is per IP.

export function ExperiencePage() {
  const { key = '' } = useParams();
  const { api, handleError } = useAuth();
  const { locale } = useUiLocale();
  const t = useT();
  const [experience, setExperience] = useState<CatalogExperience | null>(null);
  const [summary, setSummary] = useState<ExperienceSummary | undefined>();
  const [ui, setUi] = useState<ExperienceCatalogUi | undefined>();
  const [mine, setMine] = useState<RoomSummary[] | null>(null);
  const [others, setOthers] = useState<CatalogRoom[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [settings, setSettings] = useState<RoomSummary | null>(null);

  const loadRooms = useCallback(async () => {
    setBusy(true);
    setError(null);
    try {
      const [listed, own] = await Promise.all([api.listCatalogRooms(key), api.listRooms()]);
      const ownRooms = own.filter((room) => room.experienceKey === key && room.status === 'OPEN');
      const ownCodes = new Set(ownRooms.map((room) => room.publicCode));
      setMine(ownRooms);
      setOthers(listed.filter((room) => !ownCodes.has(room.publicCode)));
    } catch (caught) {
      handleError(caught);
      setError(describeApiError(caught, t));
    } finally {
      setBusy(false);
    }
  }, [api, handleError, key, t]);

  useEffect(() => {
    let active = true;
    api.listCatalogExperiences().then(
      async (list) => {
        const found = list.find((candidate) => candidate.key === key) ?? null;
        if (!active) return;
        setExperience(found);
        if (found) setUi((await loadExperienceCatalogs([found.key]))[found.key]);
      },
      (caught: unknown) => {
        handleError(caught);
      },
    );
    api.listExperiences().then(
      (list) => {
        if (active) setSummary(list.find((item) => item.key === key));
      },
      () => undefined,
    );
    void loadRooms();
    return () => {
      active = false;
    };
  }, [api, handleError, key, loadRooms]);

  const card = experience ? describeExperience(experience, ui, locale) : undefined;
  const participantsOf = (publicCode: string | null) =>
    others.find((room) => room.publicCode === publicCode);
  const empty = mine !== null && mine.length === 0 && others.length === 0;

  return (
    <div className="grid gap-6">
      <div className="grid gap-1">
        <Link to="/" className="text-sm text-muted-foreground hover:underline">
          {t('admin.experience.back')}
        </Link>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            {card?.iconUrl && <img src={card.iconUrl} alt="" className="size-12" />}
            <h1 className="text-2xl font-semibold">{card?.title ?? key}</h1>
          </div>
          <Link
            to={`/rooms/new?experience=${encodeURIComponent(key)}`}
            className={buttonVariants()}
          >
            {t('admin.experience.create')}
          </Link>
        </div>
        {card?.description && <p className="text-muted-foreground">{card.description}</p>}
      </div>

      <div className="flex items-center justify-between gap-3">
        <h2 className="text-lg font-semibold">{t('admin.experience.rooms.title')}</h2>
        <Button variant="outline" size="sm" disabled={busy} onClick={() => void loadRooms()}>
          {t('admin.rooms.refresh')}
        </Button>
      </div>

      {error && (
        <Alert variant="destructive" role="alert">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
      {mine === null && !error && (
        <p role="status" className="text-muted-foreground">
          {t('common.status.loading')}
        </p>
      )}
      {empty && (
        <Card>
          <CardContent className="py-10 text-center text-muted-foreground">
            {t('admin.experience.rooms.empty')}
          </CardContent>
        </Card>
      )}

      {mine !== null && !empty && (
        <ul className="grid gap-3" aria-label={t('admin.experience.rooms.title')}>
          {mine.map((room) => {
            const listed = participantsOf(room.publicCode);
            return (
              <li
                key={room.id}
                className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-primary/40 bg-card p-4 text-card-foreground"
              >
                <div className="grid gap-1">
                  <span className="flex flex-wrap items-center gap-2 font-medium">
                    {room.name}
                    <Badge>{t('admin.experience.rooms.yours')}</Badge>
                    {room.visibility === 'private' && (
                      <Badge variant="outline">{t('admin.experience.rooms.private')}</Badge>
                    )}
                  </span>
                  <span className="text-sm text-muted-foreground">
                    {listed
                      ? t('admin.experience.rooms.meta', {
                          count: listed.participantCount,
                          max: room.maxParticipants,
                          language: localeName(room.locale),
                        })
                      : localeName(room.locale)}
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  {room.publicCode && (
                    <span className="font-mono text-sm tracking-widest">
                      {formatPublicCode(room.publicCode)}
                    </span>
                  )}
                  <Button
                    variant="outline"
                    size="sm"
                    aria-label={t('admin.settings.open', { room: room.name })}
                    onClick={() => {
                      setSettings(room);
                    }}
                  >
                    ⚙
                  </Button>
                  <Link to={`/rooms/${room.id}/screen`} className={buttonVariants({ size: 'sm' })}>
                    {t('admin.experience.rooms.openOwn')}
                  </Link>
                </div>
              </li>
            );
          })}
          {others.map((room) => (
            <li
              key={room.publicCode}
              className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-card p-4 text-card-foreground"
            >
              <div className="grid gap-1">
                <span className="font-medium">{room.name}</span>
                <span className="text-sm text-muted-foreground">
                  {t('admin.experience.rooms.meta', {
                    count: room.participantCount,
                    max: room.maxParticipants,
                    language: localeName(room.locale),
                  })}
                </span>
              </div>
              <div className="flex items-center gap-3">
                <span className="font-mono text-sm tracking-widest">
                  {formatPublicCode(room.publicCode)}
                </span>
                {room.joinable ? (
                  <Link
                    to={`/join?code=${room.publicCode}`}
                    className={buttonVariants({ size: 'sm' })}
                  >
                    {t('admin.experience.rooms.join')}
                  </Link>
                ) : (
                  <Badge variant="secondary">{t('admin.experience.rooms.notJoinable')}</Badge>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}

      {settings && (
        <RoomSettings
          room={settings}
          experience={summary}
          onClose={() => {
            setSettings(null);
          }}
          onChanged={() => void loadRooms()}
        />
      )}
    </div>
  );
}
