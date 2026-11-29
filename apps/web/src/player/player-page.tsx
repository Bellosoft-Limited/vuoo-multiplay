import { useAuth } from '../auth.js';
import { App } from './app.js';

/**
 * Player route (`/join`): open to anyone with the link or QR Code (ADR-0005). It waits for the session check only to
 * prefill the nickname of a signed-in person; without a session it is the Phase 1 join.
 */
export function PlayerPage() {
  const { session } = useAuth();
  if (session.status === 'loading') return null;
  return (
    <App initialNickname={session.status === 'authenticated' ? session.user.displayName : ''} />
  );
}
