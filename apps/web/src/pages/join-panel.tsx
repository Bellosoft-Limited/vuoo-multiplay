import type { RoomJoinLinkResponse } from '@vuoo/contracts';
import { Button, buttonVariants, cn, QrCode } from '@vuoo/ui';
import { useState } from 'react';
import { Link } from 'react-router';

import { useT } from '../i18n.js';

// QR Code, URL and entry code. Readable on the monitor (large QR, URL and code in large,
// spaced type) and in print (a sheet with only the QR Code, the URL and the code).

/** Splits the code into two groups of three for reading aloud and from a distance. */
export const formatPublicCode = (code: string) => `${code.slice(0, 3)} ${code.slice(3)}`;

/** URL without the scheme, shorter to type; the QR Code carries the full URL. */
export const displayUrl = (url: string) => url.replace(/^https?:\/\//, '');

interface JoinPanelProps {
  roomId: string;
  roomName: string;
  link: RoomJoinLinkResponse;
  /** Full screen: the QR Code takes almost the whole height of the monitor. */
  variant?: 'panel' | 'fullscreen';
}

export function JoinPanel({ roomId, roomName, link, variant = 'panel' }: JoinPanelProps) {
  const t = useT();
  const [copied, setCopied] = useState(false);
  const fullscreen = variant === 'fullscreen';

  async function copy() {
    try {
      await navigator.clipboard.writeText(link.joinUrl);
      setCopied(true);
      setTimeout(() => {
        setCopied(false);
      }, 2000);
    } catch {
      setCopied(false);
    }
  }

  return (
    <section
      aria-label={t('admin.join.section')}
      data-print-area
      className={cn(
        'grid justify-items-center gap-4 text-center',
        fullscreen && 'min-h-dvh content-center bg-white p-6 text-black',
        'print:min-h-0 print:bg-white print:p-0 print:text-black',
      )}
    >
      <p
        className={cn(
          'font-medium',
          fullscreen ? 'text-3xl' : 'text-xl font-semibold',
          'print:text-3xl',
        )}
      >
        {fullscreen ? roomName : t('admin.join.scan')}
      </p>
      <div
        className={cn(
          'bg-white',
          fullscreen ? 'w-[min(70dvh,90vw)]' : 'w-full max-w-[22rem]',
          'print:w-[12cm] print:max-w-none',
        )}
      >
        <QrCode
          value={link.joinUrl}
          label={t('admin.join.qrLabel', { url: link.joinUrl })}
          className="block h-auto w-full"
        />
      </div>
      {fullscreen && <p className="text-2xl">{t('admin.join.pointCamera')}</p>}
      <p
        className={cn(
          'font-mono font-semibold break-all',
          fullscreen ? 'text-4xl' : 'text-sm',
          'print:text-2xl',
        )}
        data-testid="room-join-url"
      >
        {displayUrl(link.joinUrl)}
      </p>
      <p
        className={cn(
          fullscreen ? 'text-2xl' : 'text-sm text-muted-foreground',
          'print:text-xl print:text-black',
        )}
      >
        {t('admin.join.roomCode')}{' '}
        <span
          className={cn(
            'font-mono font-bold tracking-[0.3em]',
            fullscreen ? 'text-5xl' : 'text-2xl text-foreground',
            'print:text-4xl print:text-black',
          )}
          data-testid="room-public-code"
          aria-label={link.publicCode.split('').join(' ')}
        >
          {formatPublicCode(link.publicCode)}
        </span>
      </p>
      {!fullscreen && (
        <div className="flex flex-wrap justify-center gap-1 print:hidden">
          {/* The host plays like anyone else, in another tab so the panel stays open (ADR-0008). */}
          <Link
            to={`/join?code=${link.publicCode}`}
            target="_blank"
            className={buttonVariants({ variant: 'ghost', size: 'sm' })}
          >
            {t('admin.join.asPlayer')}
          </Link>
          <Button size="sm" variant="ghost" onClick={() => void copy()}>
            {copied ? t('admin.join.urlCopied') : t('admin.join.copyUrl')}
          </Button>
          <Link
            to={`/rooms/${roomId}/qr`}
            target="_blank"
            className={buttonVariants({ variant: 'ghost', size: 'sm' })}
          >
            {t('admin.join.fullscreen')}
          </Link>
          <Button
            size="sm"
            variant="ghost"
            onClick={() => {
              window.print();
            }}
          >
            {t('admin.join.print')}
          </Button>
        </div>
      )}
    </section>
  );
}
