import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import {
  Alert,
  AlertDescription,
  AlertTitle,
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  ConfirmDialog,
  Input,
  Label,
  cn,
} from './index.js';

const noop = () => undefined;

describe('cn', () => {
  it('joins classes and lets the last one win on Tailwind conflicts', () => {
    expect(cn('px-2 py-1', false, undefined, 'px-4')).toBe('py-1 px-4');
  });
});

describe('Button', () => {
  it('does not submit forms by default and accepts an explicit type', () => {
    expect(renderToStaticMarkup(<Button>Ok</Button>)).toContain('type="button"');
    expect(renderToStaticMarkup(<Button type="submit">Ok</Button>)).toContain('type="submit"');
  });

  it('applies variant and size and keeps focus visible', () => {
    const html = renderToStaticMarkup(
      <Button variant="destructive" size="lg" className="w-full">
        Close
      </Button>,
    );
    expect(html).toContain('bg-destructive');
    expect(html).toContain('h-12');
    expect(html).toContain('w-full');
    expect(html).toContain('focus-visible:ring-2');
  });
});

describe('Input and Label', () => {
  it('associates the label with the control and forwards attributes', () => {
    const html = renderToStaticMarkup(
      <>
        <Label htmlFor="nickname">Apelido</Label>
        <Input id="nickname" maxLength={24} aria-invalid />
      </>,
    );
    expect(html).toContain('<label class="text-sm leading-none font-medium" for="nickname">');
    expect(html).toContain('id="nickname"');
    expect(html).toContain('maxLength="24"');
    expect(html).toContain('type="text"');
    expect(html).toContain('aria-invalid="true"');
  });
});

describe('Card, Badge and Alert', () => {
  it('renders the composition with the platform tokens', () => {
    const html = renderToStaticMarkup(
      <Card>
        <CardHeader>
          <CardTitle>Room</CardTitle>
        </CardHeader>
        <CardContent>
          <Badge variant="outline">OPEN</Badge>
        </CardContent>
      </Card>,
    );
    expect(html).toContain('bg-card');
    expect(html).toContain('<h2');
    expect(html).toContain('border-border');
  });

  it('Alert is announced as status by default and accepts role="alert"', () => {
    const status = renderToStaticMarkup(
      <Alert variant="warning">
        <AlertTitle>Reconnecting</AlertTitle>
        <AlertDescription>Aguarde.</AlertDescription>
      </Alert>,
    );
    expect(status).toContain('role="status"');
    expect(status).toContain('border-warning/50');
    expect(renderToStaticMarkup(<Alert role="alert">Error</Alert>)).toContain('role="alert"');
  });
});

describe('ConfirmDialog', () => {
  it('uses a native dialog closed until opened, with title and description linked', () => {
    const html = renderToStaticMarkup(
      <ConfirmDialog
        open={false}
        title="Close room?"
        description="Participants will be disconnected."
        cancelLabel="Cancel"
        confirmLabel="Close"
        destructive
        onConfirm={noop}
        onCancel={noop}
      />,
    );
    expect(html).toMatch(/^<dialog /);
    expect(html).not.toMatch(/<dialog[^>]* open/);
    const labelledBy = /aria-labelledby="([^"]+)"/.exec(html)?.[1];
    const describedBy = /aria-describedby="([^"]+)"/.exec(html)?.[1];
    expect(html).toContain(`id="${String(labelledBy)}"`);
    expect(html).toContain(`id="${String(describedBy)}"`);
    expect(html).toContain('Cancel');
    expect(html).toContain('bg-destructive');
  });

  it('disables the buttons while the confirmation is in progress', () => {
    const html = renderToStaticMarkup(
      <ConfirmDialog
        open
        title="Restart?"
        cancelLabel="Cancel"
        confirmLabel="Restart"
        busy
        onConfirm={noop}
        onCancel={noop}
      />,
    );
    expect(html.match(/disabled=""/g)).toHaveLength(2);
    expect(html).not.toContain('aria-describedby');
  });

  it('renders the cancel label the app passes, in whichever locale it translated', () => {
    const html = renderToStaticMarkup(
      <ConfirmDialog
        open={false}
        title="Close room?"
        confirmLabel="Close"
        cancelLabel="Never mind"
        onConfirm={noop}
        onCancel={noop}
      />,
    );
    expect(html).toContain('>Never mind</button>');
    expect(html).not.toContain('Cancel');
  });
});
