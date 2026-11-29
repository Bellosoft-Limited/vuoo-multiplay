#!/usr/bin/env node
// Language rule check (docs/localization.md §0): flags Portuguese in tracked source and docs.
// Usage: node scripts/check-source-language.mjs [--summary] [paths...]
import { execFileSync } from 'node:child_process';
import { readFileSync, existsSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const EXTENSIONS = /\.(ts|tsx|mjs|js|md|yml|yaml)$/;
const EXCLUDED = [
  /(^|\/)node_modules\//,
  /(^|\/)dist\//,
  /(^|\/)pnpm-lock\.yaml$/,
  /(^|\/)locales\/pt-BR\//,
  /(^|\/)locales\/pt-BR[^/]*$/,
  /^experiences\/[^/]+\/src\/content\//,
  /^scripts\/check-source-language\.mjs$/,
];

// Accented Latin letters, written as escapes so this file does not flag itself.
const ACCENTED = /[À-ÃÇÉÊÍÓ-ÕÚà-ãçéêíó-õú]/;
// Portuguese-only words (no English homograph in practice); matched case-insensitively as whole words.
const STOP_WORDS = [
  'não',
  'você',
  'também',
  'então',
  'uma',
  'sala',
  'salas',
  'participante',
  'participantes',
  'jogador',
  'jogadores',
  'deve',
  'devem',
  'quando',
  'sem',
  'ainda',
  'já',
  'está',
  'são',
  'isso',
  'esse',
  'essa',
  'para o',
  'para a',
  'para os',
  'para as',
  'com o',
  'com a',
  'pelo',
  'pela',
];
const EDGE = String.raw`[\p{L}\p{N}_-]`;
const WORDS = new RegExp(`(?<!${EDGE})(?:${STOP_WORDS.join('|')})(?!${EDGE})`, 'iu');

const args = process.argv.slice(2);
const summary = args.includes('--summary');
const given = args.filter((a) => !a.startsWith('--'));

const allowlistFile = join(root, 'scripts', 'language-allowlist.txt');
const allowlist = new Set(
  existsSync(allowlistFile)
    ? readFileSync(allowlistFile, 'utf8')
        .split(/\r?\n/)
        .map((l) => l.replace(/#.*/, '').trim())
        .filter(Boolean)
    : [],
);

const toRel = (p) => relative(root, resolve(p)).split(sep).join('/');
let files;
if (given.length > 0) {
  const tracked = execFileSync('git', ['ls-files', '--', ...given.map((g) => resolve(g))], {
    cwd: root,
    encoding: 'utf8',
  });
  files = tracked.split(/\r?\n/).filter(Boolean);
  if (files.length === 0) files = given.map(toRel); // untracked paths given explicitly
} else {
  files = execFileSync('git', ['ls-files'], {
    cwd: root,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  })
    .split(/\r?\n/)
    .filter(Boolean);
}
files = files.filter(
  (f) =>
    EXTENSIONS.test(f) &&
    !EXCLUDED.some((r) => r.test(f)) &&
    !allowlist.has(f) &&
    existsSync(join(root, f)),
);

const findings = [];
for (const file of files) {
  const lines = readFileSync(join(root, file), 'utf8').split(/\r?\n/);
  lines.forEach((line, i) => {
    const accent = line.match(ACCENTED);
    const word = line.match(WORDS);
    if (accent || word)
      findings.push({ file, line: i + 1, text: word ? word[0] : accent[0], source: line.trim() });
  });
}

if (summary) {
  const counts = new Map();
  for (const f of findings) {
    const top = f.file.includes('/') ? f.file.split('/')[0] : '(root)';
    counts.set(top, (counts.get(top) ?? 0) + 1);
  }
  for (const [k, v] of [...counts].sort()) console.log(`${k}: ${v}`);
  console.log(
    `total: ${findings.length} lines in ${new Set(findings.map((f) => f.file)).size} files`,
  );
} else {
  for (const f of findings)
    console.log(`${f.file}:${f.line}: ${f.text}  | ${f.source.slice(0, 100)}`);
}
process.exit(findings.length > 0 ? 1 : 0);
