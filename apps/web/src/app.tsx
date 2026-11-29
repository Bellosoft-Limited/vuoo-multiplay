import { lazy, Suspense, useState, type ReactNode } from 'react';
import { BrowserRouter, Navigate, Route, Routes, useLocation } from 'react-router';

import { createAdminApi, type AdminApi } from './api.js';
import { AuthProvider, RequireAuth } from './auth.js';
import { UiLocaleProvider, useT } from './i18n.js';
import { Layout } from './pages/layout.js';

// Web app (ADR-0009, ADR-0005, ADR-0008): sign-in → experience menu → experience page with its open rooms → open your own
// room on the screen the game declares for its creator, join someone else's as a player, or create one.
// A QR Code or shared link (`/?code=` or `/join?code=`) goes straight to the player screen, no account.
// Every page is a lazy chunk, so the player route does not download the host panel.

const LoginPage = lazy(async () => ({
  default: (await import('./pages/login-page.js')).LoginPage,
}));
const ExperiencesPage = lazy(async () => ({
  default: (await import('./pages/experiences-page.js')).ExperiencesPage,
}));
const ExperiencePage = lazy(async () => ({
  default: (await import('./pages/experience-page.js')).ExperiencePage,
}));
const CreateRoomPage = lazy(async () => ({
  default: (await import('./pages/create-room-page.js')).CreateRoomPage,
}));
const CreatorScreenPage = lazy(async () => ({
  default: (await import('./pages/creator-screen-page.js')).CreatorScreenPage,
}));
const RoomQrPage = lazy(async () => ({
  default: (await import('./pages/room-qr-page.js')).RoomQrPage,
}));
const PlayerPage = lazy(async () => ({
  default: (await import('./player/player-page.js')).PlayerPage,
}));

export function App({ api: provided }: { api?: AdminApi }) {
  const [api] = useState(() => provided ?? createAdminApi());
  return (
    <UiLocaleProvider>
      <BrowserRouter>
        <AuthProvider api={api}>
          <Suspense fallback={<Loading />}>
            <Routes>
              <Route path="/login" element={<LoginPage />} />
              <Route path="/join" element={<PlayerPage />} />
              <Route
                path="/rooms/:roomId/screen"
                element={
                  <RequireAuth>
                    <CreatorScreenPage />
                  </RequireAuth>
                }
              />
              <Route
                path="/rooms/:roomId/qr"
                element={
                  <RequireAuth>
                    <RoomQrPage />
                  </RequireAuth>
                }
              />
              <Route
                element={
                  <RequireAuth>
                    <Layout />
                  </RequireAuth>
                }
              >
                <Route path="/experiences/:key" element={<ExperiencePage />} />
                <Route path="/rooms/new" element={<CreateRoomPage />} />
              </Route>
              <Route path="/" element={<Home />} />
              <Route path="*" element={<Navigate to="/" replace />} />
            </Routes>
          </Suspense>
        </AuthProvider>
      </BrowserRouter>
    </UiLocaleProvider>
  );
}

/** `/?code=` is the join URL of the QR Codes (ADR-0006): it goes to the player; otherwise, the menu. */
function Home() {
  const { search } = useLocation();
  if (new URLSearchParams(search).has('code')) return <Navigate to={`/join${search}`} replace />;
  return (
    <RequireAuth>
      <Layout>
        <ExperiencesPage />
      </Layout>
    </RequireAuth>
  );
}

function Loading(): ReactNode {
  const t = useT();
  return (
    <p role="status" className="p-6 text-muted-foreground">
      {t('common.status.loading')}
    </p>
  );
}
