import { DEFAULT_MAX_PARTICIPANTS } from '@vuoo/domain';
import { z } from 'zod';

import { localeSchema } from '../locale.js';

// Declarative manifest of an experience (docs/experience-sdk.md §4). It does not prove the security of the code (05 §4).

/**
 * SDK 1.1 capabilities (ADR-0007 revised by ADR-0008). `multiplayer` and `controller` are required; `pause` is
 * optional. The big screen is declared by `presentation.display`, not by a capability, and there is no `admin`
 * capability: host actions are commands with the `host` role, sent from the controller entrypoint in host mode.
 */
export const EXPERIENCE_CAPABILITIES = ['multiplayer', 'controller', 'pause'] as const;
export const REQUIRED_EXPERIENCE_CAPABILITIES = ['multiplayer', 'controller'] as const;

export const experienceCapabilitySchema = z.enum(EXPERIENCE_CAPABILITIES);
export type ExperienceCapability = z.infer<typeof experienceCapabilitySchema>;

/**
 * Namespaces used by the platform messages (catalogue in docs/realtime-protocol.md) and by protocol roles.
 * An experience using one of them would confuse its commands and events with the platform ones.
 */
export const RESERVED_EXPERIENCE_NAMESPACES: ReadonlySet<string> = new Set([
  'admin',
  'command',
  'connection',
  'controller',
  'display',
  'experience',
  'host',
  'participant',
  'protocol',
  'room',
  'session',
]);

/** `<organization>.<name>`, lowercase; the last segment is the namespace of commands and events. */
export const experienceKeySchema = z
  .string()
  .max(64)
  .regex(/^[a-z][a-z0-9]*(\.[a-z][a-z0-9]*)+$/)
  .refine(
    (key) => !RESERVED_EXPERIENCE_NAMESPACES.has(key.slice(key.lastIndexOf('.') + 1)),
    'Namespace reserved by the platform',
  );

const entrypointSchema = z.string().trim().min(1).max(200);

/** Catalog message key (docs/localization.md §4), such as `typeshot.catalog.title`. */
const catalogKeySchema = z
  .string()
  .max(100)
  .regex(/^[a-z][A-Za-z0-9]*(\.[A-Za-z0-9]+)+$/);

/** Whether the experience appears in the public catalog (ADR-0006); operators see hidden ones (ADR-0005). */
export const CATALOG_VISIBILITIES = ['listed', 'hidden'] as const;
export const catalogVisibilitySchema = z.enum(CATALOG_VISIBILITIES);
export type CatalogVisibility = z.infer<typeof catalogVisibilitySchema>;

/**
 * How the experience shows up in the catalog (SDK 1.1; docs/experience-sdk.md §4). Text is never stored in the manifest:
 * `title` and `description` are keys of the experience catalogs (docs/localization.md §4) and the web app resolves them in the
 * UI locale. `icon` is a path inside the experience package, never a URL.
 */
export const experienceCatalogSchema = z.strictObject({
  title: catalogKeySchema,
  description: catalogKeySchema,
  icon: z
    .string()
    .max(200)
    .regex(/^[A-Za-z0-9][A-Za-z0-9_./-]*$/)
    .refine(
      (path) => !path.split('/').some((part) => part === '' || part === '..'),
      'Not a safe relative path',
    ),
  players: z
    .strictObject({
      min: z.int().min(1).max(DEFAULT_MAX_PARTICIPANTS),
      max: z.int().min(1).max(DEFAULT_MAX_PARTICIPANTS),
    })
    .refine((players) => players.min <= players.max, 'min is greater than max'),
  /** Ascending; ties are broken by key. */
  order: z.int().min(0).max(10_000),
  visibility: catalogVisibilitySchema,
});
export type ExperienceCatalog = z.infer<typeof experienceCatalogSchema>;

/**
 * Whether the experience uses the big screen (ADR-0008, ADR-0016): `required` shows the shared view on a big screen
 * and blocks a start by hand until a Display has connected in the current room session; `none` has no Display
 * entrypoint at all and the phone renders the whole game.
 */
export const PRESENTATION_DISPLAY_MODES = ['required', 'none'] as const;
export const presentationDisplaySchema = z.enum(PRESENTATION_DISPLAY_MODES);
export type PresentationDisplay = z.infer<typeof presentationDisplaySchema>;

/**
 * The screen the room's creator sees when they open their room (SDK 1.3; ADR-0008): `display` (the big screen) or
 * `controller` (the phone screen in host mode). Absent: `display` when there is one, else `controller`.
 */
export const CREATOR_SCREENS = ['display', 'controller'] as const;
export const creatorScreenSchema = z.enum(CREATOR_SCREENS);
export type CreatorScreen = z.infer<typeof creatorScreenSchema>;

export const experiencePresentationSchema = z.strictObject({
  display: presentationDisplaySchema,
  creator: creatorScreenSchema.optional(),
});
export type ExperiencePresentation = z.infer<typeof experiencePresentationSchema>;

/** The creator's screen of a presentation, with the default of `presentation.creator`. */
export function creatorScreenOf(presentation: ExperiencePresentation): CreatorScreen {
  return presentation.creator ?? (presentation.display === 'none' ? 'controller' : 'display');
}

/**
 * A host action the platform offers in the room settings and in Game controls (SDK 1.3; ADR-0008, ADR-0019): a command
 * the experience declares with the `host` actor, its label and an optional confirmation, all keys of the experience
 * catalogs. Without `choice` the command is sent with an empty payload. With `choice` (SDK 1.7; ADR-0020) the platform
 * shows a list of the room's options (the experience's `hostActionOptions`), named `choice.label` for screen readers,
 * and sends the chosen one as `{ choice: value }`. With `choice.current`, the list shows the option in effect: the
 * value, a string or a number, of that top-level field of the public state. With `choice.immediate` (SDK 1.9; ADR-0022)
 * picking an option sends it at once: the list has no button and shows `choice.label` as its name.
 */
export const hostActionSchema = z.strictObject({
  command: z.string().min(1).max(100),
  label: z.string().min(1).max(100),
  confirm: z
    .strictObject({
      title: z.string().min(1).max(100),
      description: z.string().min(1).max(100),
      action: z.string().min(1).max(100),
    })
    .optional(),
  choice: z
    .strictObject({
      label: z.string().min(1).max(100),
      /** A top-level field of the public state holding the value of the option in effect. */
      current: z.string().min(1).max(100).optional(),
      /** Picking an option sends it at once, without a button (a setting, such as the hearts per level). */
      immediate: z.boolean().optional(),
    })
    .optional(),
});
export type HostAction = z.infer<typeof hostActionSchema>;

/** At most this many options in one host action's list (ADR-0020). */
export const MAX_HOST_ACTION_OPTIONS = 50;

/**
 * One option of a host action with a choice (ADR-0020): the value sent as `{ choice: value }` and its label, a key of
 * the experience catalogs with its parameters (content such as a name the creator typed goes in a parameter).
 */
export const hostActionOptionSchema = z.strictObject({
  value: z.string().min(1).max(100),
  label: z.string().min(1).max(100),
  params: z.record(z.string(), z.union([z.string().max(200), z.number()])).optional(),
});
export type HostActionOption = z.infer<typeof hostActionOptionSchema>;

/** A host action of one room (ADR-0020): with a choice, it carries the room's options. */
export const roomHostActionSchema = hostActionSchema.extend({
  options: z.array(hostActionOptionSchema).max(MAX_HOST_ACTION_OPTIONS).optional(),
});
export type RoomHostAction = z.infer<typeof roomHostActionSchema>;

export const experienceManifestSchema = z
  .strictObject({
    key: experienceKeySchema,
    name: z.string().trim().min(1).max(60),
    version: z.string().regex(/^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/),
    sdkVersion: z.string().regex(/^\d+\.\d+$/),
    /** A summary for developers, in English. Never shown to users: the UI shows `catalog.description`. */
    description: z.string().max(280).optional(),
    capabilities: z.array(experienceCapabilitySchema).min(1),
    /** Locales the experience supports (SDK 1.1; docs/experience-sdk.md §4). A room can only be created in one of them. */
    locales: z.array(localeSchema).min(1),
    catalog: experienceCatalogSchema,
    /** How the experience is played (SDK 1.1; ADR-0008). */
    presentation: experiencePresentationSchema,
    /** Host actions offered in the room settings (SDK 1.3; ADR-0008). Optional. */
    hostActions: z.array(hostActionSchema).max(8).optional(),
    /**
     * UI entrypoints (ADR-0008): `controller` always, the phone screen in player mode, host mode or both; `display` if,
     * and only if, `presentation.display` is not `none`.
     */
    entrypoints: z.strictObject({
      server: entrypointSchema,
      controller: entrypointSchema,
      display: entrypointSchema.optional(),
    }),
  })
  .superRefine((manifest, ctx) => {
    const declared = new Set(manifest.capabilities);
    if (declared.size !== manifest.capabilities.length) {
      ctx.addIssue({ code: 'custom', path: ['capabilities'], message: 'Repeated capability' });
    }
    for (const required of REQUIRED_EXPERIENCE_CAPABILITIES) {
      if (!declared.has(required)) {
        ctx.addIssue({
          code: 'custom',
          path: ['capabilities'],
          message: `Required capability missing: ${required}`,
        });
      }
    }
    if (new Set(manifest.locales).size !== manifest.locales.length) {
      ctx.addIssue({ code: 'custom', path: ['locales'], message: 'Repeated locale' });
    }
    // Catalog keys belong to the experience catalogs, which only hold keys of the game namespace (docs/localization.md §4).
    // Skipped for an invalid key, which is reported on its own.
    const prefix = `${experienceNamespace(manifest.key)}.`;
    for (const field of ['title', 'description'] as const) {
      if (
        experienceKeySchema.safeParse(manifest.key).success &&
        !manifest.catalog[field].startsWith(prefix)
      ) {
        ctx.addIssue({
          code: 'custom',
          path: ['catalog', field],
          message: `The key must start with ${prefix}`,
        });
      }
    }
    if (
      (manifest.presentation.display !== 'none') !==
      (manifest.entrypoints.display !== undefined)
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['entrypoints', 'display'],
        message: 'The display entrypoint exists if, and only if, presentation.display is not none',
      });
    }
    if (manifest.presentation.creator === 'display' && manifest.presentation.display === 'none') {
      ctx.addIssue({
        code: 'custom',
        path: ['presentation', 'creator'],
        message: 'The creator screen is the display, but the experience has none',
      });
    }
    // Host action labels are keys of the experience catalogs, like the catalog block.
    manifest.hostActions?.forEach((action, index) => {
      const keys = [
        action.label,
        action.confirm?.title,
        action.confirm?.description,
        action.confirm?.action,
        action.choice?.label,
      ];
      if (keys.some((key) => key !== undefined && !key.startsWith(prefix))) {
        ctx.addIssue({
          code: 'custom',
          path: ['hostActions', index],
          message: `Host action keys must start with ${prefix}`,
        });
      }
    });
  });
export type ExperienceManifest = z.infer<typeof experienceManifestSchema>;

/** Namespace of commands and events: the last segment of the key (`vuoo.typeshot` → `typeshot`). */
export function experienceNamespace(key: string): string {
  return key.slice(key.lastIndexOf('.') + 1);
}

/** `typeshot.keys.typed` belongs to `vuoo.typeshot`; `typeshot` alone or `other.keys.typed` does not. */
export function isInExperienceNamespace(key: string, messageType: string): boolean {
  return messageType.startsWith(`${experienceNamespace(key)}.`);
}
