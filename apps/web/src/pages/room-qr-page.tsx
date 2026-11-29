import type { RoomJoinLinkResponse, RoomSummary } from '@vuoo/contracts';
import { Alert, AlertDescription } from '@vuoo/ui';
import { useEffect, useState } from 'react';
import { useParams } from 'react-router';

import { describeApiError } from '../api.js';
import { useAuth } from '../auth.js';
import { useT } from '../i18n.js';
import { JoinPanel } from './join-panel.js';

/** Full-screen QR Code for a support monitor at the event entrance. */
export function RoomQrPage() {
  const { roomId = '' } = useParams();
  const { api, handleError } = useAuth();
  const t = useT();
  const [data, setData] = useState<{ room: RoomSummary; link: RoomJoinLinkResponse } | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    Promise.all([api.getRoom(roomId), api.getJoinLink(roomId)]).then(
      ([room, link]) => {
        setData({ room, link });
      },
      (caught: unknown) => {
        handleError(caught);
        setError(describeApiError(caught, t));
      },
    );
  }, [api, roomId, handleError, t]);

  if (error) {
    return (
      <main className="p-6">
        <Alert variant="destructive" role="alert">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      </main>
    );
  }
  if (!data) {
    return (
      <p role="status" className="p-6">
        {t('common.status.loading')}
      </p>
    );
  }
  return (
    <main className="font-sans">
      <JoinPanel
        roomId={data.room.id}
        roomName={data.room.name}
        link={data.link}
        variant="fullscreen"
      />
    </main>
  );
}
