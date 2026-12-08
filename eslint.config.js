// @ts-check
import js from '@eslint/js';
import { defineConfig } from 'eslint/config';
import prettier from 'eslint-config-prettier';
import globals from 'globals';
import tseslint from 'typescript-eslint';

/**
 * Package boundaries (docs/stack.md §2). Enforced by lint, not by convention.
 */
const transportAndInfra = [
  { name: 'ws', message: 'Domain is transport-independent (invariant 7).' },
  { name: 'fastify', message: 'Domain is transport-independent (invariant 7).' },
  { name: 'pg', message: 'Database access only in apps/server/src/persistence.' },
  { name: 'drizzle-orm', message: 'Database access only in apps/server/src/persistence.' },
  { name: 'react', message: 'Core packages do not depend on React.' },
];
const transportAndInfraPatterns = [
  'ws/*',
  'fastify/*',
  '@fastify/*',
  'drizzle-orm/*',
  'react/*',
  'react-dom',
  'react-dom/*',
  'node:*',
];

/** Runtime module: only the server and the conformance suite use it (ADR-0007). */
const experienceRuntimeImport = {
  group: ['@vuoo/experience-sdk/runtime', '@vuoo/experience-sdk/runtime/*'],
  message:
    'Experiences do not access the Runtime; they publish only through the context (docs/experience-sdk.md §7, §12).',
};
const experienceTestingImport = {
  group: ['@vuoo/experience-sdk/testing', '@vuoo/experience-sdk/testing/*'],
  message: 'Test utilities only in *.test.ts files.',
};

/**
 * @param {string[]} allowedInternal pacotes @vuoo permitidos
 * @param {{ core?: boolean, extra?: ({ group: string[], message: string } | { regex: string, message: string })[] }} [options]
 */
function boundaries(allowedInternal, { core = false, extra = [] } = {}) {
  const forbiddenInternal = [
    'domain',
    'contracts',
    'multiplayer-core',
    'experience-sdk',
    'i18n',
    'realtime-client',
    'ui',
    'server',
    'admin',
    'display',
    'controller',
    'typeshot',
    'stackles',
    'superautorama',
    'firewater',
  ]
    .filter((p) => !allowedInternal.includes(p))
    .map((p) => `@vuoo/${p}`);
  return {
    'no-restricted-imports': [
      'error',
      {
        paths: core ? transportAndInfra : [],
        patterns: [
          ...extra,
          ...(core
            ? [
                {
                  group: transportAndInfraPatterns,
                  message: 'Forbidden in a core package (docs/stack.md §2).',
                },
              ]
            : []),
          ...(forbiddenInternal.length
            ? [
                {
                  group: forbiddenInternal.flatMap((p) => [p, `${p}/*`]),
                  message: 'Dependency between packages not allowed (docs/stack.md §2).',
                },
              ]
            : []),
        ],
      },
    ],
  };
}

export default defineConfig(
  {
    ignores: [
      '**/dist/**',
      '**/coverage/**',
      '**/node_modules/**',
      'apps/server/drizzle/**',
      '**/test-results/**',
      '**/playwright-report/**',
      // Source art and its generator script are not shipped code.
      'experiences/*/art/**',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.strictTypeChecked,
  {
    languageOptions: {
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
      globals: { ...globals.node },
    },
    rules: {
      '@typescript-eslint/no-floating-promises': 'error',
      '@typescript-eslint/no-misused-promises': 'error',
      '@typescript-eslint/switch-exhaustiveness-check': 'error',
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/restrict-template-expressions': ['error', { allowNumber: true }],
    },
  },
  // Standalone Node scripts outside any tsconfig: lint them without type information.
  { files: ['scripts/**/*.mjs'], ...tseslint.configs.disableTypeChecked },
  { files: ['packages/domain/**'], rules: boundaries([], { core: true }) },
  { files: ['packages/contracts/**'], rules: boundaries(['domain'], { core: true }) },
  {
    files: ['packages/multiplayer-core/**'],
    rules: boundaries(['domain', 'contracts'], { core: true }),
  },
  // The client side builds the experience translator (`context.t`, ADR-0011), so the SDK may also import i18n.
  {
    files: ['packages/experience-sdk/**'],
    rules: boundaries(['contracts', 'i18n'], { core: true }),
  },
  // Localization (docs/localization.md): same ring as the SDK, depends only on contracts (the locale list); no React, DOM or transport.
  { files: ['packages/i18n/**'], rules: boundaries(['contracts'], { core: true }) },
  // Realtime client of the web apps: only contracts and browser APIs, no React or `ws`.
  {
    files: ['packages/realtime-client/**'],
    rules: boundaries(['contracts', 'i18n'], { core: true }),
    languageOptions: { globals: { ...globals.browser } },
  },
  // Experiences speak only through the SDK context (invariant 4; docs/experience-sdk.md §12): neither the Runtime, which links the
  // context to the LiveRoom, nor test utilities outside tests.
  {
    files: ['experiences/**'],
    rules: boundaries(['experience-sdk', 'i18n'], {
      core: true,
      extra: [experienceRuntimeImport, experienceTestingImport],
    }),
  },
  {
    files: ['experiences/**/*.test.ts'],
    rules: boundaries(['experience-sdk', 'i18n'], { core: true, extra: [experienceRuntimeImport] }),
  },
  // Core package tests may use Node.js APIs (e.g. reading fixtures); the code may not.
  {
    files: ['packages/contracts/**/*.test.ts'],
    rules: boundaries(['domain']),
  },
  {
    files: ['packages/multiplayer-core/**/*.test.ts'],
    rules: boundaries(['domain', 'contracts']),
  },
  // Web apps (ADR-0009): only the client side of the SDK; experience UIs only through `import()` from
  // the app registry (`src/experiences.ts`). `no-restricted-imports` does not see dynamic `import()`,
  // so any static import of an experience package (`@vuoo/typeshot`) is rejected.
  {
    files: ['apps/web/**', 'apps/display/**'],
    rules: boundaries(['contracts', 'ui', 'realtime-client', 'experience-sdk', 'i18n'], {
      extra: [
        {
          regex: '^@vuoo/experience-sdk(?!/client$)(/.*)?$',
          message: 'Web apps use only @vuoo/experience-sdk/client (docs/stack.md §2).',
        },
        {
          group: [
            '@vuoo/typeshot',
            '@vuoo/typeshot/*',
            '@vuoo/stackles',
            '@vuoo/stackles/*',
            '@vuoo/superautorama',
            '@vuoo/superautorama/*',
            '@vuoo/firewater',
            '@vuoo/firewater/*',
          ],
          message: 'Experience UIs only through import() in the app registry (ADR-0009).',
        },
      ],
    }),
    languageOptions: { globals: { ...globals.browser } },
  },
  {
    files: ['packages/ui/**'],
    rules: boundaries(['i18n']),
    languageOptions: { globals: { ...globals.browser } },
  },
  prettier,
);
