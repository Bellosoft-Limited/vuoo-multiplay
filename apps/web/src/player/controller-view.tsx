import type { Locale } from '@vuoo/i18n';
import { Alert, AlertDescription, AlertTitle, Button, Card } from '@vuoo/ui';
import type { ReactNode } from 'react';

import { FullscreenToggle } from '../fullscreen.js';
import type { ControllerShellState } from './controller-session.js';
import { controllerTranslator } from './labels.js';

// Controller shell after joining (ADR-0009): only the connection notices. With an experience
// loaded, it takes the full screen and draws waiting, running and ending; the shell only covers what
// exists before it (connecting, room without an experience) and the failure to load it.

/** Drop notice: sits over the top, without removing the experience from the screen or blocking touch below. */
export function ReconnectingBanner({ locale }: { locale?: Locale | null }) {
  const t = controllerTranslator(locale);
  return (
    <div className="pointer-events-none fixed inset-x-0 top-0 z-50 p-2 pt-[max(0.5rem,env(safe-area-inset-top))]">
      <Alert variant="warning" role="status" className="bg-background shadow-lg">
        <AlertTitle>{t('controller.connection.reconnecting.title')}</AlertTitle>
        <AlertDescription>{t('controller.connection.reconnecting.description')}</AlertDescription>
      </Alert>
    </div>
  );
}

export function ConnectingScreen({ locale }: { locale?: Locale | null }) {
  const t = controllerTranslator(locale);
  return (
    <main className="flex min-h-dvh items-center justify-center bg-background p-4 font-sans text-foreground">
      <p role="status" className="text-xl font-medium">
        {t('controller.connection.joining')}
      </p>
    </main>
  );
}

export function WaitingScreen({
  nickname,
  locale,
}: {
  nickname: string | null;
  locale?: Locale | null;
}) {
  const t = controllerTranslator(locale);
  return (
    <main className="flex min-h-dvh items-center justify-center bg-background p-4 font-sans text-foreground">
      <Card className="grid w-full max-w-md gap-2 p-6 text-center">
        <h1 className="text-2xl font-semibold" data-testid="waiting-title">
          {t('controller.waiting.title')}
        </h1>
        {nickname && (
          <p className="text-lg" data-testid="my-nickname">
            {nickname}
          </p>
        )}
        <p className="text-muted-foreground">{t('controller.waiting.description')}</p>
      </Card>
    </main>
  );
}

export function ExperienceFailedScreen({ locale }: { locale?: Locale | null }) {
  const t = controllerTranslator(locale);
  return (
    <main className="flex min-h-dvh items-center justify-center bg-background p-4 font-sans text-foreground">
      <div className="grid w-full max-w-md gap-4">
        <Alert variant="warning" role="alert">
          <AlertTitle>{t('controller.experience.failed.title')}</AlertTitle>
          <AlertDescription>{t('controller.experience.failed.description')}</AlertDescription>
        </Alert>
        <Button
          size="lg"
          onClick={() => {
            window.location.reload();
          }}
        >
          {t('controller.experience.failed.retry')}
        </Button>
      </div>
    </main>
  );
}

interface ControllerViewProps {
  shell: ControllerShellState;
  /** The participant's own nickname, from the snapshot. */
  nickname: string | null;
  /** Experience interface (`ExperienceView`); without it, the shell shows the waiting state. */
  experience: ReactNode | null;
  /** Failure to load the experience interface. */
  experienceFailed?: boolean;
}

export function ControllerView({
  shell,
  nickname,
  experience,
  experienceFailed,
}: ControllerViewProps) {
  const reconnecting = shell.connection.status === 'reconnecting';
  const locale = shell.locale;
  let content: ReactNode;
  if (shell.roomStatus === null) content = <ConnectingScreen locale={locale} />;
  else if (experienceFailed) content = <ExperienceFailedScreen locale={locale} />;
  else if (experience) content = experience;
  else content = <WaitingScreen nickname={nickname} locale={locale} />;

  return (
    <>
      {reconnecting && <ReconnectingBanner locale={locale} />}
      {content}
      <FullscreenToggle
        enterLabel={controllerTranslator(locale)('controller.fullscreen.enter')}
        exitLabel={controllerTranslator(locale)('controller.fullscreen.exit')}
      />
    </>
  );
}
