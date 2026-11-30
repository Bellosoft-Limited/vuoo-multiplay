// Template: the starting point for a new game (docs/guides/adding-a-game.md). Each player taps a button; the server
// counts the taps and publishes the ranking. Copy the folder, rename `template` everywhere and pick DISPLAY below.
import { defineExperience, SDK_VERSION, type PresentationDisplay } from '@vuoo/experience-sdk';

import {
  emptyPayloadSchema,
  roundResetPayloadSchema,
  TEMPLATE_COMMANDS,
  TEMPLATE_EVENTS,
  templateConfigurationSchema,
  type TemplateConfiguration,
} from './contracts.js';
import { createTemplate, type TemplateOptions } from './server/template.js';

export * from './contracts.js';
export * from './rules/taps.js';
export { createTemplate, type TemplateOptions } from './server/template.js';
export { catalogs, type TemplateKey } from './catalogs.js';

/**
 * Whether the game has a big screen (ADR-0008, ADR-0016; docs/guides/adding-a-game.md, "Presentation modes"):
 *
 * - `required`: a big screen shows the shared view and each phone is a controller.
 * - `none`: no big screen. Delete `ui/display.ts` and its `./display` export in `package.json`; the phone renders
 *   the whole game and the creator opens the phone screen in host mode.
 *
 * What each phone shows is the game's decision; the template's phone always shows the shared view too
 * (`SHARED_ON_PHONE` in `ui/controller.ts`).
 */
export const DISPLAY = 'required' as PresentationDisplay;

export function defineTemplate(options: TemplateOptions = {}) {
  return defineExperience<TemplateConfiguration>({
    manifest: {
      key: 'vuoo.template',
      name: 'Template',
      version: '0.1.0',
      sdkVersion: SDK_VERSION,
      locales: ['pt-BR', 'en-GB'],
      catalog: {
        title: 'template.catalog.title',
        description: 'template.catalog.description',
        icon: 'assets/icon.svg',
        players: { min: 1, max: 100 },
        order: 10000,
        // A copied game switches to `listed` to appear in the menu.
        visibility: 'hidden',
      },
      description: 'Starting point for a new game: tap the button, the server keeps the score.',
      // `creator` is left out: the big screen when there is one, otherwise the phone in host mode.
      presentation: { display: DISPLAY },
      hostActions: [
        {
          command: TEMPLATE_COMMANDS.roundReset,
          label: 'template.admin.newRound',
          confirm: {
            title: 'template.admin.confirmTitle',
            description: 'template.admin.confirmBody',
            action: 'template.admin.confirm',
          },
        },
      ],
      capabilities: ['multiplayer', 'controller'],
      // The `display` entrypoint exists if, and only if, DISPLAY is not `none`.
      entrypoints:
        DISPLAY === 'none'
          ? { server: 'server', controller: 'controller' }
          : { server: 'server', display: 'display', controller: 'controller' },
    },
    configurationSchema: templateConfigurationSchema,
    // The Runtime refuses a disallowed role and a payload outside the schema before the game sees it.
    commands: {
      [TEMPLATE_COMMANDS.tap]: { actors: ['participant'], payload: emptyPayloadSchema },
      [TEMPLATE_COMMANDS.roundReset]: { actors: ['host'], payload: emptyPayloadSchema },
    },
    events: {
      [TEMPLATE_EVENTS.roundReset]: { payload: roundResetPayloadSchema },
    },
    create: () => createTemplate(options),
  });
}

export const templateExperience = defineTemplate();
