import {
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Input,
  Label,
} from '@vuoo/ui';
import { useState, type SyntheticEvent } from 'react';

import { describePairingError, displayTranslator, type EndCopy } from './labels.js';
import { pairDisplay } from './pairing-api.js';

interface PairingFormProps {
  /** The Display credential the server gave for the code; the shell keeps it in memory only. */
  onPaired: (credential: string) => void;
  /** Notice of why the screen returned to the form (room closed, credential refused), already translated. */
  notice?: EndCopy | undefined;
  /** Replaceable in tests. */
  pair?: typeof pairDisplay;
}

/** The code is 6 characters; spaces and hyphens typed between the groups do not count. */
const CODE_LENGTH = 6;
const significant = (value: string) => value.replace(/[\s-]/g, '');

/**
 * Pairing code entry (ADR-0008). The room owner asks for the code in the host panel; typed
 * here, it is exchanged for the Display credential. The credential never reaches the URL, the browser storage or the
 * log (invariant 6). Shown before any room is known, so it uses the browser's language.
 */
export function PairingForm({ onPaired, notice, pair = pairDisplay }: PairingFormProps) {
  const t = displayTranslator();
  const [value, setValue] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const ready = significant(value).length >= CODE_LENGTH;
  async function exchange(code: string) {
    setPending(true);
    setError(null);
    const result = await pair(code);
    setPending(false);
    if (result.ok) onPaired(result.credential);
    else setError(describePairingError(t, result.failure));
  }

  async function submit(event: SyntheticEvent) {
    event.preventDefault();
    if (!ready || pending) return;
    await exchange(significant(value));
  }

  return (
    <main className="flex h-dvh items-center justify-center bg-background p-8 font-sans text-foreground">
      <Card className="w-full max-w-xl">
        <CardHeader>
          <CardTitle className="text-3xl">{t('display.pairing.title')}</CardTitle>
          <CardDescription className="text-lg">
            {notice ? (
              <>
                <strong className="text-foreground" role="alert">
                  {notice.title}
                </strong>{' '}
                {notice.description}
              </>
            ) : (
              t('display.pairing.description')
            )}
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form
            onSubmit={(event) => {
              void submit(event);
            }}
            className="grid gap-4"
          >
            <div className="grid gap-2">
              <Label htmlFor="pairing-code" className="text-lg">
                {t('display.pairing.label')}
              </Label>
              <Input
                id="pairing-code"
                type="text"
                autoComplete="off"
                autoCapitalize="characters"
                autoCorrect="off"
                spellCheck={false}
                autoFocus
                maxLength={16}
                value={value}
                onChange={(event) => {
                  setValue(event.target.value.toUpperCase());
                  setError(null);
                }}
                aria-invalid={error !== null}
                aria-describedby={error ? 'pairing-error' : undefined}
                className="h-16 text-center font-mono text-4xl tracking-[0.4em]"
              />
              {error && (
                <p id="pairing-error" role="alert" className="text-lg text-destructive">
                  {error}
                </p>
              )}
            </div>
            <Button type="submit" size="lg" disabled={!ready || pending}>
              {t('display.pairing.submit')}
            </Button>
          </form>
        </CardContent>
      </Card>
    </main>
  );
}
