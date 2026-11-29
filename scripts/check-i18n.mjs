#!/usr/bin/env node
// Localization check (.claude/rules/localization.md, docs/localization.md §7): flags user-facing text written in code.
//
// Scope: tracked `.ts` and `.tsx` files in `apps/*/src/**` and `experiences/*/src/ui/**`, tests excluded.
// It reports:
//   - literal text nodes in JSX (`<p>Hello</p>`, `<p>{'Hello'}</p>`);
//   - string literals (or templates) given to the UI props aria-label, title, placeholder and alt;
//   - in plain DOM code, string literals assigned to `textContent` / `innerText` / `innerHTML` /
//     `outerText`, or passed to `createTextNode` and to `setAttribute('aria-label' | 'title' | 'placeholder' | 'alt', ...)`.
// A literal counts only when it contains a letter, so `'•'`, `'/'` or `''` are fine. Strings that come from
// `t(...)` are expressions, not literals, and pass.
//
// Allowlist: `scripts/i18n-allowlist.txt` lists files that still contain hard-coded text (one path per line,
// `#` starts a comment). Listed files are skipped, so lint stays green while they are migrated. An entry that no
// longer matches a file with findings is an error: remove it, so a migrated file is protected from then on.
//
// Usage: node scripts/check-i18n.mjs [--summary] [paths...]   (explicit paths ignore the allowlist)
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

import ts from 'typescript';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

const IN_SCOPE = /^(apps\/[^/]+\/src\/|experiences\/[^/]+\/src\/ui\/).+\.(ts|tsx)$/;
const TEST_FILE = /(\.test\.|\.spec\.|\.e2e\.)|(^|\/)(__tests__|testing)\//;
const UI_PROPS = new Set(['aria-label', 'title', 'placeholder', 'alt']);
const TEXT_PROPERTIES = new Set(['textContent', 'innerText', 'innerHTML', 'outerText']);
const HAS_LETTER = /\p{L}/u;

const args = process.argv.slice(2);
const summary = args.includes('--summary');
const given = args.filter((a) => !a.startsWith('--'));

const toRel = (p) => relative(root, resolve(p)).split(sep).join('/');

function trackedFiles() {
  const output = execFileSync('git', ['ls-files'], {
    cwd: root,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  });
  return output.split(/\r?\n/).filter(Boolean);
}

/** Text without HTML entities (`&nbsp;`, `&#8203;`) and whitespace, to decide whether a letter remains. */
function hasLetter(text) {
  return HAS_LETTER.test(text.replace(/&(?:#\d+|#x[0-9a-f]+|[a-z]+);/gi, ''));
}

/** True when the expression is, or may evaluate to, a literal containing text. */
function isTextLiteral(node) {
  if (ts.isStringLiteralLike(node)) return hasLetter(node.text);
  if (ts.isTemplateExpression(node)) {
    return (
      hasLetter(node.head.text) || node.templateSpans.some((span) => hasLetter(span.literal.text))
    );
  }
  if (
    ts.isParenthesizedExpression(node) ||
    ts.isAsExpression(node) ||
    ts.isNonNullExpression(node)
  ) {
    return isTextLiteral(node.expression);
  }
  if (ts.isConditionalExpression(node)) {
    return isTextLiteral(node.whenTrue) || isTextLiteral(node.whenFalse);
  }
  if (ts.isBinaryExpression(node)) {
    const op = node.operatorToken.kind;
    if (
      op === ts.SyntaxKind.PlusToken ||
      op === ts.SyntaxKind.BarBarToken ||
      op === ts.SyntaxKind.QuestionQuestionToken
    ) {
      return isTextLiteral(node.left) || isTextLiteral(node.right);
    }
  }
  return false;
}

function propertyName(node) {
  if (ts.isIdentifier(node)) return node.text;
  if (ts.isJsxNamespacedName(node)) return `${node.namespace.text}:${node.name.text}`;
  return node.getText();
}

function scan(file) {
  const text = readFileSync(join(root, file), 'utf8');
  const kind = file.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, kind);
  const found = [];
  const report = (node, reason) => {
    const { line } = source.getLineAndCharacterOfPosition(node.getStart(source));
    found.push({ file, line: line + 1, reason, source: node.getText(source).replace(/\s+/g, ' ') });
  };

  const visit = (node) => {
    if (ts.isJsxText(node) && hasLetter(node.text)) {
      report(node, 'literal JSX text');
    } else if (ts.isJsxExpression(node) && node.expression && ts.isJsxElement(node.parent)) {
      if (isTextLiteral(node.expression)) report(node, 'literal text in a JSX expression');
    } else if (ts.isJsxExpression(node) && node.expression && ts.isJsxFragment(node.parent)) {
      if (isTextLiteral(node.expression)) report(node, 'literal text in a JSX expression');
    } else if (ts.isJsxAttribute(node) && UI_PROPS.has(propertyName(node.name))) {
      const init = node.initializer;
      if (init) {
        const value = ts.isJsxExpression(init) ? init.expression : init;
        if (value && isTextLiteral(value))
          report(node, `literal text in ${propertyName(node.name)}`);
      }
    } else if (
      ts.isBinaryExpression(node) &&
      node.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
      ts.isPropertyAccessExpression(node.left) &&
      TEXT_PROPERTIES.has(node.left.name.text) &&
      isTextLiteral(node.right)
    ) {
      report(node, `literal text assigned to ${node.left.name.text}`);
    } else if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)) {
      const method = node.expression.name.text;
      const [first, second] = node.arguments;
      if (method === 'createTextNode' && first && isTextLiteral(first)) {
        report(node, 'literal text in createTextNode');
      } else if (
        method === 'setAttribute' &&
        first &&
        ts.isStringLiteralLike(first) &&
        UI_PROPS.has(first.text) &&
        second &&
        isTextLiteral(second)
      ) {
        report(node, `literal text in setAttribute('${first.text}')`);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

const allowlistFile = join(root, 'scripts', 'i18n-allowlist.txt');
const allowlist = new Set(
  existsSync(allowlistFile)
    ? readFileSync(allowlistFile, 'utf8')
        .split(/\r?\n/)
        .map((l) => l.replace(/#.*/, '').trim())
        .filter(Boolean)
    : [],
);

const explicit = given.length > 0;
const candidates = explicit ? given.map(toRel) : trackedFiles();
const files = candidates.filter(
  (f) => IN_SCOPE.test(f) && !TEST_FILE.test(f) && existsSync(join(root, f)),
);

const findings = [];
const filesWithFindings = new Set();
for (const file of files) {
  const found = scan(file);
  if (found.length > 0) filesWithFindings.add(file);
  if (explicit || !allowlist.has(file)) findings.push(...found);
}

const staleEntries = explicit
  ? []
  : [...allowlist].filter((entry) => !filesWithFindings.has(entry));

if (summary) {
  const counts = new Map();
  for (const f of findings) counts.set(f.file, (counts.get(f.file) ?? 0) + 1);
  for (const [file, count] of [...counts].sort()) console.log(`${file}: ${count}`);
  console.log(`total: ${findings.length} findings in ${counts.size} files`);
  console.log(
    `allowlisted files with findings: ${[...filesWithFindings].filter((f) => allowlist.has(f)).length}`,
  );
} else {
  for (const f of findings)
    console.log(`${f.file}:${f.line}: ${f.reason}  | ${f.source.slice(0, 100)}`);
  for (const entry of staleEntries) {
    console.log(
      `scripts/i18n-allowlist.txt: "${entry}" has no hard-coded UI text (or no longer exists); remove it from the allowlist`,
    );
  }
  if (findings.length > 0) {
    console.log(
      '\nUser-facing text goes through t(key, params) from @vuoo/i18n (docs/localization.md).',
    );
  }
}
process.exit(findings.length > 0 || staleEntries.length > 0 ? 1 : 0);
