import type { DisplayPairingCodeResponse } from '@vuoo/contracts';
import { formatDuration } from '@vuoo/i18n';
import { Button } from '@vuoo/ui';
import { useEffect, useState } from 'react';

import { describeApiError } from '../api.js';
import { useAuth } from '../auth.js';
import { useT, useUiLocale } from '../i18n.js';
import { formatPublicCode } from './join-panel.js';

// Display pairing (ADR-0008): the host asks for a one-time code and types it on the big screen. The code lives
// in this component's memory only: never in a URL, storage or log; it disappears when the room leaves the screen or
// a new session starts (the page remounts the panel). It expires after 5 minutes and works once.

export function PairingPanel({ roomId }: { roomId: string }) {
  const { api, handleError } = useAuth();
  const t = useT();
  const { locale } = useUiLocale();
  const [issued, setIssued] = useState<DisplayPairingCodeResponse | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());

  // One tick per second while a code is on the screen; the countdown stops by itself at zero.
  useEffect(() => {
    if (!issued) return undefined;
    const timer = setInterval(() => {
      setNow(Date.now());
    }, 1000);
    return () => {
      clearInterval(timer);
    };
  }, [issued]);

  async function request() {
    setPending(true);
    setError(null);
    try {
      const next = await api.issuePairingCode(roomId);
      setNow(Date.now());
      setIssued(next);
    } catch (caught) {
      handleError(caught);
      setError(describeApiError(caught, t));
    } finally {
      setPending(false);
    }
  }

  const secondsLeft = issued ? Math.ceil((new Date(issued.expiresAt).getTime() - now) / 1000) : 0;
  const expired = issued !== null && secondsLeft <= 0;

  return (
    <section
      aria-label={t('admin.room.pairing.section')}
      className="flex flex-wrap items-center gap-x-3 gap-y-2 text-sm print:hidden"
    >
      {issued && !expired ? (
        <>
          <span className="text-muted-foreground">{t('admin.room.pairing.instruction')}</span>
          <code
            className="rounded bg-muted px-3 py-1 font-mono text-xl font-semibold tracking-[0.25em] text-foreground"
            data-testid="pairing-code"
          >
            {formatPublicCode(issued.code)}
          </code>
          <span role="timer" className="text-xs text-muted-foreground" data-testid="pairing-expiry">
            {t('admin.room.pairing.expiresIn', { time: formatDuration(locale, secondsLeft) })}
          </span>
        </>
      ) : (
        <span className="text-muted-foreground">
          {expired ? t('admin.room.pairing.expired') : t('admin.room.pairing.notice')}
        </span>
      )}
      <Button
        size="sm"
        variant={issued && !expired ? 'ghost' : 'outline'}
        className="h-7 px-2 text-xs"
        disabled={pending}
        onClick={() => void request()}
      >
        {issued ? t('admin.room.pairing.another') : t('admin.room.pairing.generate')}
      </Button>
      {error && (
        <span role="alert" className="text-xs text-destructive">
          {error}
        </span>
      )}
    </section>
  );
}
