import type {
  ExperienceSummary,
  RoomHostAction,
  RoomJoinLinkResponse,
  RoomSummary,
} from '@vuoo/contracts';
import { realtimeUrl } from '@vuoo/realtime-client';
import { Alert, AlertDescription, Button, ConfirmDialog, Label } from '@vuoo/ui';
import { useEffect, useId, useRef, useState } from 'react';

import { createAdminSession, type AdminSession } from '../admin-session.js';
import { ApiError, describeApiError } from '../api.js';
import { useAuth } from '../auth.js';
import {
  runHostAction,
  useCurrentChoices,
  useGameLabel,
  useRoomHostActions,
} from '../host-actions.js';
import { useT } from '../i18n.js';
import { ROOM_ACTION_COPY } from '../room-actions.js';
import { HostActionChoice } from './host-action-choice.js';
import { JoinPanel } from './join-panel.js';
import { PairingPanel } from './pairing-panel.js';

// Room settings (ADR-0008): everything the creator controls about their open room, in one dialog on the experience
// page: visibility, the join link and QR Code, pairing another screen, the game's host actions, restart and close.
// Closing ends the room for good: it is closed and archived in one step, and disappears from every list.

type Confirming =
  | { kind: 'restart' }
  | { kind: 'close' }
  | { kind: 'action'; action: RoomHostAction; choice?: string };

interface RoomSettingsProps {
  room: RoomSummary;
  /** The room's experience (host actions, presentation); `undefined` while it loads. */
  experience: ExperienceSummary | undefined;
  onClose: () => void;
  /** The room changed (visibility) or ended: the page reloads its list. */
  onChanged: () => void;
}

export function RoomSettings({ room, experience, onClose, onChanged }: RoomSettingsProps) {
  const { api, handleError } = useAuth();
  const t = useT();
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const [link, setLink] = useState<RoomJoinLinkResponse | null>(null);
  const [visibility, setVisibility] = useState(room.visibility);
  const [confirming, setConfirming] = useState<Confirming | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [host, setHost] = useState<AdminSession | null>(null);
  // The room's own host actions: a list's options come from its configuration (ADR-0020).
  const actions = useRoomHostActions(room.id, (experience?.hostActions.length ?? 0) > 0);
  const gameLabel = useGameLabel(room.experienceKey, actions.length > 0);
  // The option in effect of a list, such as the level being played, from the host connection's public state.
  const current = useCurrentChoices(host?.client ?? null, actions);

  useEffect(() => {
    dialog.current?.showModal();
  }, []);

  useEffect(() => {
    api.getJoinLink(room.id).then(setLink, (caught: unknown) => {
      handleError(caught);
    });
  }, [api, room.id, handleError]);

  // The game's host actions travel on a host connection, like any host command (deduplication, limits, ADR-0008).
  useEffect(() => {
    if (actions.length === 0) return undefined;
    const session = createAdminSession({
      url: realtimeUrl(window.location, import.meta.env.VITE_REALTIME_URL as string | undefined),
      fetchCredential: () => api.issueRealtimeCredential(room.id),
      isRetryable: (caught) => caught instanceof ApiError && caught.code === 'NETWORK_ERROR',
    });
    session.start();
    setHost(session);
    return () => {
      session.stop();
    };
  }, [actions.length, api, room.id]);

  async function run(work: () => Promise<void>) {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await work();
    } catch (caught) {
      handleError(caught);
      setError(describeApiError(caught, t));
    } finally {
      setBusy(false);
      setConfirming(null);
    }
  }

  const changeVisibility = (next: RoomSummary['visibility']) =>
    run(async () => {
      setVisibility((await api.setVisibility(room.id, next)).visibility);
      onChanged();
    });

  const runAction = (action: RoomHostAction, choice?: string) => {
    const option = action.options?.find((entry) => entry.value === choice);
    void run(async () => {
      if (!host) throw new ApiError(0, 'NETWORK_ERROR');
      await runHostAction(host.client, action.command, choice);
      setNotice(option ? gameLabel(option.label, option.params) : gameLabel(action.label));
    });
  };

  const confirm = () => {
    if (!confirming) return;
    if (confirming.kind === 'restart') {
      void run(async () => {
        await api.runRoomAction(room.id, 'restart');
        setNotice(t('admin.settings.restarted'));
      });
    } else if (confirming.kind === 'close') {
      void run(async () => {
        await api.runRoomAction(room.id, 'close');
        await api.runRoomAction(room.id, 'archive');
        onChanged();
        onClose();
      });
    } else {
      runAction(confirming.action, confirming.choice);
    }
  };

  // A choice without its own confirmation copy names the chosen option.
  const chosen =
    confirming?.kind === 'action'
      ? confirming.action.options?.find((option) => option.value === confirming.choice)
      : undefined;
  const confirmCopy =
    confirming?.kind === 'action'
      ? {
          title: gameLabel(confirming.action.confirm?.title ?? confirming.action.label),
          description: confirming.action.confirm
            ? gameLabel(confirming.action.confirm.description)
            : chosen
              ? gameLabel(chosen.label, chosen.params)
              : undefined,
          label: gameLabel(confirming.action.confirm?.action ?? confirming.action.label),
        }
      : confirming
        ? {
            title: t(ROOM_ACTION_COPY[confirming.kind].confirm.title),
            description: t(ROOM_ACTION_COPY[confirming.kind].confirm.description),
            label: t(ROOM_ACTION_COPY[confirming.kind].confirm.confirmLabel),
          }
        : null;

  return (
    <dialog
      ref={dialog}
      aria-labelledby={titleId}
      data-testid="room-settings"
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) onClose();
      }}
      className="m-auto max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-lg overflow-y-auto rounded-lg border border-border bg-card p-0 text-card-foreground shadow-lg backdrop:bg-black/50"
    >
      <div className="grid gap-5 p-6">
        <div className="flex items-start justify-between gap-3">
          <div className="grid gap-1">
            <h2 id={titleId} className="text-lg font-semibold">
              {t('admin.settings.title')}
            </h2>
            <p className="text-sm text-muted-foreground">{room.name}</p>
          </div>
          <Button variant="ghost" size="sm" disabled={busy} onClick={onClose}>
            {t('admin.settings.done')}
          </Button>
        </div>

        {error && (
          <Alert variant="destructive" role="alert">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}
        {notice && (
          <Alert role="status">
            <AlertDescription>{notice}</AlertDescription>
          </Alert>
        )}

        <div className="grid gap-2">
          <Label htmlFor="settings-visibility">{t('admin.createRoom.visibility.label')}</Label>
          <select
            id="settings-visibility"
            className="h-10 rounded-md border border-input bg-background px-3 text-sm"
            value={visibility}
            disabled={busy}
            onChange={(event) => {
              void changeVisibility(event.target.value === 'private' ? 'private' : 'public');
            }}
          >
            <option value="public">{t('admin.createRoom.visibility.public')}</option>
            <option value="private">{t('admin.createRoom.visibility.private')}</option>
          </select>
        </div>

        {link && <JoinPanel roomId={room.id} roomName={room.name} link={link} />}

        {experience?.presentation.display !== 'none' && <PairingPanel roomId={room.id} />}

        <div className="flex flex-wrap gap-2 border-t border-border pt-4">
          {actions.map((action) =>
            action.options ? (
              <HostActionChoice
                key={action.command}
                action={action}
                label={gameLabel}
                current={current[action.command]}
                disabled={busy || host === null}
                variant="outline"
                onRun={(choice) => {
                  // A setting picked in an immediate list applies at once, unless the game asks to confirm it.
                  if (action.choice?.immediate && !action.confirm) runAction(action, choice);
                  else setConfirming({ kind: 'action', action, choice });
                }}
              />
            ) : (
              <Button
                key={action.command}
                variant="outline"
                disabled={busy || host === null}
                onClick={() => {
                  setConfirming({ kind: 'action', action });
                }}
              >
                {gameLabel(action.label)}
              </Button>
            ),
          )}
          <Button
            variant="outline"
            disabled={busy}
            onClick={() => {
              setConfirming({ kind: 'restart' });
            }}
          >
            {t(ROOM_ACTION_COPY.restart.label)}
          </Button>
          <Button
            variant="destructive"
            disabled={busy}
            onClick={() => {
              setConfirming({ kind: 'close' });
            }}
          >
            {t(ROOM_ACTION_COPY.close.label)}
          </Button>
        </div>
      </div>

      <ConfirmDialog
        open={confirming !== null}
        title={confirmCopy?.title ?? ''}
        description={confirmCopy?.description}
        confirmLabel={confirmCopy?.label ?? ''}
        cancelLabel={t('ui.dialog.cancel')}
        destructive={confirming?.kind !== 'action'}
        busy={busy}
        onConfirm={confirm}
        onCancel={() => {
          setConfirming(null);
        }}
      />
    </dialog>
  );
}
