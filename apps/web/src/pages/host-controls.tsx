import type { RoomHostAction } from '@vuoo/contracts';
import type { ExperienceClient } from '@vuoo/experience-sdk/client';
import { Alert, AlertDescription, Button, ConfirmDialog } from '@vuoo/ui';
import { useEffect, useId, useState } from 'react';

import { describeApiError } from '../api.js';
import { runHostAction, useCurrentChoices, useGameLabel } from '../host-actions.js';
import { useT } from '../i18n.js';
import { HostActionChoice } from './host-action-choice.js';

// The game's host actions on the creator's big screen (ADR-0019): a corner button under "back" opens them, so the
// creator starts a level without leaving the screen. The button is an icon, as narrow as "back", so it never covers
// what the game draws beside that corner: in full while the creator is using the screen (`awake`), faint during play,
// and with its name when the creator reaches for it (hover, focus, open panel). An action runs on one click unless the
// game declares a confirmation for it; an action with a list (ADR-0020) sends the option chosen in it, the one in
// effect unless the host picks another. The big screen itself stays a Display that only watches: the platform renders these buttons and
// sends the commands on the creator's host connection. A paired Display has no host rights and shows none of this.

interface HostControlsProps {
  /** The creator's host client, the one the big screen travels on. */
  client: ExperienceClient;
  experienceKey: string;
  /** The room's host actions (`useRoomHostActions`), a list's options included. */
  actions: readonly RoomHostAction[];
  /** The creator is using the screen (`useAwake`): the button shows in full. */
  awake?: boolean;
}

export function HostControls({ client, experienceKey, actions, awake = false }: HostControlsProps) {
  const t = useT();
  const label = useGameLabel(experienceKey, actions.length > 0);
  const current = useCurrentChoices(client, actions);
  const panelId = useId();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<{
    action: RoomHostAction;
    choice: string | undefined;
  } | null>(null);

  // Esc closes the panel; while a confirmation is open, Esc belongs to it.
  useEffect(() => {
    if (!open || confirming) return undefined;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
    };
  }, [open, confirming]);

  if (actions.length === 0) return null;

  async function run(action: RoomHostAction, choice?: string) {
    setBusy(true);
    setError(null);
    try {
      await runHostAction(client, action.command, choice);
      // Done: the panel gets out of the way of the game, except after a setting, so the host can set the next one.
      if (!action.choice?.immediate) setOpen(false);
    } catch (caught) {
      setError(describeApiError(caught, t));
    } finally {
      setBusy(false);
      setConfirming(null);
    }
  }

  const controls = t('admin.screen.controls');
  return (
    <div className="relative">
      <button
        type="button"
        aria-label={controls}
        aria-expanded={open}
        aria-controls={panelId}
        data-testid="host-controls-toggle"
        onClick={() => {
          setOpen(!open);
          setError(null);
        }}
        data-awake={awake}
        className={`group flex h-7 items-center gap-1.5 rounded-full bg-black/50 px-2.5 text-sm text-white transition-opacity duration-500 hover:opacity-100 focus-visible:opacity-100 aria-expanded:opacity-100 ${awake ? 'opacity-100' : 'opacity-40'}`}
      >
        <svg
          viewBox="0 0 24 24"
          className="size-4"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          aria-hidden="true"
        >
          <path d="M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12M20 18h0" />
          <circle cx="16" cy="6" r="2" />
          <circle cx="10" cy="12" r="2" />
          <circle cx="18" cy="18" r="2" />
        </svg>
        {/* Only the icon, so it covers nothing; the name shows when the creator reaches for it. */}
        <span className="hidden group-hover:inline group-focus-visible:inline group-aria-expanded:inline">
          {controls}
        </span>
      </button>
      {open && (
        <div
          id={panelId}
          role="group"
          aria-label={controls}
          data-testid="host-controls"
          className="absolute top-full left-0 mt-2 grid w-max max-w-[calc(100vw-1rem)] grid-cols-[auto_minmax(0,1fr)] gap-2 rounded-lg border border-border bg-card p-2 text-card-foreground shadow-lg"
        >
          {actions.map((action) => {
            const start = (choice?: string) => {
              if (action.confirm) setConfirming({ action, choice });
              else void run(action, choice);
            };
            return action.options ? (
              <HostActionChoice
                key={action.command}
                action={action}
                label={label}
                current={current[action.command]}
                disabled={busy}
                variant="secondary"
                size="sm"
                layout="row"
                onRun={start}
              />
            ) : (
              <Button
                key={action.command}
                variant="secondary"
                size="sm"
                className="col-span-2 justify-center"
                disabled={busy}
                onClick={() => {
                  start();
                }}
              >
                {label(action.label)}
              </Button>
            );
          })}
          {error && (
            <Alert variant="destructive" role="alert" className="col-span-2 max-w-72">
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          )}
        </div>
      )}
      <ConfirmDialog
        open={confirming !== null}
        title={confirming?.action.confirm ? label(confirming.action.confirm.title) : ''}
        description={
          confirming?.action.confirm ? label(confirming.action.confirm.description) : undefined
        }
        confirmLabel={confirming?.action.confirm ? label(confirming.action.confirm.action) : ''}
        cancelLabel={t('ui.dialog.cancel')}
        busy={busy}
        onConfirm={() => {
          if (confirming) void run(confirming.action, confirming.choice);
        }}
        onCancel={() => {
          setConfirming(null);
        }}
      />
    </div>
  );
}
