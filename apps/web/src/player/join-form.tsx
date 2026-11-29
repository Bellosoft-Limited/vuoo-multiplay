import type { ParticipantJoinResponse } from '@vuoo/contracts';
import type { Locale } from '@vuoo/i18n';
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Input,
  Label,
} from '@vuoo/ui';

import { enterFullscreen, isTouchDevice } from '../fullscreen.js';
import { useState, type SyntheticEvent } from 'react';

import { checkJoinInput, joinRoom, JoinError } from './join-api.js';
import {
  controllerTranslator,
  describeJoinError,
  describeJoinProblem,
  type Copy,
} from './labels.js';

interface JoinFormProps {
  /** Public code coming from the QR Code (`?code=`); the field stays editable. */
  initialCode: string;
  /** Starting nickname: the display name of a signed-in person (ADR-0005); editable. */
  initialNickname?: string;
  /** Why the person returned to join (room closed, session lost), already in the room locale. */
  notice?: Copy | undefined;
  /** Locale of the screen: before the room is known it is the browser's (default). */
  locale?: Locale | undefined;
  onJoined: (session: ParticipantJoinResponse) => void;
  /** Replaces the network call in tests. */
  join?: typeof joinRoom;
}

/**
 * Join by nickname (docs/realtime-protocol.md §6.1; docs/product.md §4.5; ADR-0005): only the room code and a nickname, no account. Designed
 * for phones: 48 px fields and button, 16 px font (iOS does not zoom the page on focus), and the
 * keyboard already open on the nickname when the code came from the QR Code.
 */
export function JoinForm({
  initialCode,
  initialNickname = '',
  notice,
  locale,
  onJoined,
  join = joinRoom,
}: JoinFormProps) {
  const t = controllerTranslator(locale);
  const [code, setCode] = useState(initialCode);
  const [nickname, setNickname] = useState(initialNickname);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const hasCode = initialCode.trim() !== '';

  async function submit(event: SyntheticEvent) {
    event.preventDefault();
    if (busy) return;
    const problem = checkJoinInput({ publicCode: code, nickname });
    if (problem) {
      setError(describeJoinProblem(t, problem));
      return;
    }
    setError(null);
    setBusy(true);
    // Still inside the tap: browsers refuse full screen once the join request has gone out.
    if (isTouchDevice()) enterFullscreen();
    try {
      onJoined(await join({ publicCode: code.trim().toUpperCase(), nickname }));
    } catch (failure) {
      setError(
        describeJoinError(t, failure instanceof JoinError ? failure.code : 'INTERNAL_ERROR'),
      );
      setBusy(false);
    }
  }

  return (
    <main className="flex min-h-dvh items-center justify-center bg-background p-4 font-sans text-foreground">
      <Card className="w-full max-w-md">
        <CardHeader>
          <CardTitle className="text-2xl">{t('controller.join.title')}</CardTitle>
          <CardDescription>{t('controller.join.description')}</CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={(event) => void submit(event)} className="grid gap-4" noValidate>
            {notice && (
              <Alert variant="warning" role="alert">
                <AlertTitle>{notice.title}</AlertTitle>
                <AlertDescription>{notice.description}</AlertDescription>
              </Alert>
            )}
            <div className="grid gap-2">
              <Label htmlFor="code">{t('controller.join.code.label')}</Label>
              <Input
                id="code"
                value={code}
                onChange={(event) => {
                  setCode(event.target.value.toUpperCase());
                }}
                autoComplete="off"
                autoCapitalize="characters"
                autoCorrect="off"
                spellCheck={false}
                maxLength={32}
                autoFocus={!hasCode}
                className="h-12 font-mono tracking-widest uppercase"
              />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="nickname">{t('controller.join.nickname.label')}</Label>
              <Input
                id="nickname"
                value={nickname}
                onChange={(event) => {
                  setNickname(event.target.value);
                }}
                autoComplete="nickname"
                autoCorrect="off"
                spellCheck={false}
                maxLength={60}
                autoFocus={hasCode}
                className="h-12"
              />
            </div>
            {error && (
              <Alert variant="destructive" role="alert">
                <AlertDescription className="text-foreground">{error}</AlertDescription>
              </Alert>
            )}
            <Button type="submit" size="lg" disabled={busy}>
              {busy ? t('controller.join.submitting') : t('controller.join.submit')}
            </Button>
          </form>
        </CardContent>
      </Card>
    </main>
  );
}
