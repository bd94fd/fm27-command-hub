import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { builtinModules } from 'node:module';
import path from 'node:path';
import { parseSync } from 'oxc-parser';

interface ScriptBareImport {
  kind: 'static' | 'dynamic';
  specifier: string;
  packageName: string;
}

interface PackageJsonDeps {
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
}

const REPO_ROOT = process.cwd();
const SCRIPTS_DIR = path.join(REPO_ROOT, 'scripts');
const NODE_BUILTINS = new Set(builtinModules);

/**
 * Guarded optional dynamic imports inside scripts/ that wrap `import(...)`
 * in a `try/catch` fallback and are deliberately omitted from `package.json`.
 * Only dynamic `ImportExpression` calls are allowlisted here — a static top-level
 * import of any of these packages will still fail the contract.
 */
const GUARDED_OPTIONAL_DYNAMIC_IMPORTS: Readonly<Record<string, ReadonlySet<string>>> = {
  'scripts/benchmark-save-load.mjs': new Set(['playwright']),
};

function isIgnoredSpecifier(specifier: string): boolean {
  if (!specifier) return true;
  if (
    specifier.startsWith('./') ||
    specifier.startsWith('../') ||
    specifier.startsWith('/') ||
    specifier.startsWith('node:') ||
    specifier.startsWith('file:') ||
    specifier.startsWith('data:') ||
    specifier.startsWith('http:') ||
    specifier.startsWith('https:')
  ) {
    return true;
  }
  return NODE_BUILTINS.has(specifier);
}

function normalizePackageName(specifier: string): string {
  const parts = specifier.split('/');
  if (specifier.startsWith('@')) {
    return parts.length >= 2 ? `${parts[0]}/${parts[1]}` : specifier;
  }
  return parts[0] ?? specifier;
}

function isAstRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function walkAstNodes(node: unknown, visit: (node: Record<string, unknown>) => void): void {
  if (!isAstRecord(node)) return;
  if (Array.isArray(node)) {
    for (const item of node) walkAstNodes(item, visit);
    return;
  }
  if (typeof node.type === 'string') {
    visit(node);
  }
  for (const [key, value] of Object.entries(node)) {
    if (key === 'type' || key === 'start' || key === 'end' || key === 'loc') continue;
    if (isAstRecord(value)) {
      walkAstNodes(value, visit);
    }
  }
}

function readStaticStringLiteral(node: unknown): string | null {
  if (!isAstRecord(node)) return null;
  if (node.type === 'Literal' && typeof node.value === 'string') {
    return node.value;
  }
  if (
    node.type === 'TemplateLiteral' &&
    Array.isArray(node.expressions) &&
    node.expressions.length === 0 &&
    Array.isArray(node.quasis) &&
    node.quasis.length === 1 &&
    isAstRecord(node.quasis[0]) &&
    isAstRecord(node.quasis[0].value)
  ) {
    const cooked = node.quasis[0].value.cooked;
    const raw = node.quasis[0].value.raw;
    if (typeof cooked === 'string') return cooked;
    if (typeof raw === 'string') return raw;
  }
  return null;
}

function collectBareImportsFromSource(filePath: string, source: string): ScriptBareImport[] {
  const parsed = parseSync(filePath, source);
  assert.equal(
    parsed.errors.length,
    0,
    `Expected ${filePath} to parse without syntax errors: ${parsed.errors
      .map((err) => err.message)
      .join('; ')}`,
  );

  const imports: ScriptBareImport[] = [];
  walkAstNodes(parsed.program, (node) => {
    const nodeType = node.type;
    if (
      nodeType === 'ImportDeclaration' ||
      nodeType === 'ExportNamedDeclaration' ||
      nodeType === 'ExportAllDeclaration'
    ) {
      const specifier = readStaticStringLiteral(node.source);
      if (specifier && !isIgnoredSpecifier(specifier)) {
        imports.push({
          kind: 'static',
          specifier,
          packageName: normalizePackageName(specifier),
        });
      }
      return;
    }

    if (nodeType === 'ImportExpression') {
      const specifier = readStaticStringLiteral(node.source);
      if (specifier && !isIgnoredSpecifier(specifier)) {
        imports.push({
          kind: 'dynamic',
          specifier,
          packageName: normalizePackageName(specifier),
        });
      }
    }
  });

  return imports;
}

function collectScriptFiles(dir: string): string[] {
  const files: string[] = [];
  const walk = (currentDir: string) => {
    for (const entry of fs.readdirSync(currentDir, { withFileTypes: true })) {
      const fullPath = path.join(currentDir, entry.name);
      if (entry.isDirectory()) {
        walk(fullPath);
      } else if (entry.isFile() && /\.(?:mjs|js|ts)$/.test(entry.name)) {
        files.push(fullPath);
      }
    }
  };
  walk(dir);
  return files.sort();
}

function readDeclaredPackages(): {
  dependencies: Set<string>;
  devDependencies: Set<string>;
  all: Set<string>;
} {
  const pkg = JSON.parse(
    fs.readFileSync(path.join(REPO_ROOT, 'package.json'), 'utf8'),
  ) as PackageJsonDeps;
  const dependencies = new Set(Object.keys(pkg.dependencies ?? {}));
  const devDependencies = new Set(Object.keys(pkg.devDependencies ?? {}));
  const all = new Set([...dependencies, ...devDependencies]);
  return { dependencies, devDependencies, all };
}

test('normalizePackageName handles unscoped, scoped, and subpath specifiers', () => {
  assert.equal(normalizePackageName('oxc-parser'), 'oxc-parser');
  assert.equal(normalizePackageName('tsx/esm/api'), 'tsx');
  assert.equal(normalizePackageName('@sentry/node'), '@sentry/node');
  assert.equal(normalizePackageName('@scope/pkg/sub/path'), '@scope/pkg');
});

test('collectBareImportsFromSource extracts static and dynamic bare imports and ignores relatives and built-ins', () => {
  const sample = `
    import fs from 'node:fs';
    import path from 'path';
    import helper from './lib/helper.mjs';
    import rootCfg from '../config.mjs';
    import { parseSync } from 'oxc-parser';
    import { register } from 'tsx/esm/api';
    export { something } from '@sentry/node/extra';
    async function load() {
      await import('playwright');
      await import(\`@scope/dyn-pkg/entry\`);
      await import('./local-dynamic.mjs');
      await import('node:url');
    }
  `;
  const found = collectBareImportsFromSource('scripts/sample.mjs', sample);
  assert.deepEqual(found, [
    { kind: 'static', specifier: 'oxc-parser', packageName: 'oxc-parser' },
    { kind: 'static', specifier: 'tsx/esm/api', packageName: 'tsx' },
    { kind: 'static', specifier: '@sentry/node/extra', packageName: '@sentry/node' },
    { kind: 'dynamic', specifier: 'playwright', packageName: 'playwright' },
    { kind: 'dynamic', specifier: '@scope/dyn-pkg/entry', packageName: '@scope/dyn-pkg' },
  ]);
});

test('package.json declares oxc-parser directly in devDependencies (not production dependencies)', () => {
  const { dependencies, devDependencies } = readDeclaredPackages();
  assert.equal(
    devDependencies.has('oxc-parser'),
    true,
    'oxc-parser must be declared directly in package.json devDependencies',
  );
  assert.equal(
    dependencies.has('oxc-parser'),
    false,
    'oxc-parser is a dev/audit tool and must stay out of production dependencies',
  );
});

test('every bare package import in scripts/**/*.{mjs,js,ts} is declared in package.json', () => {
  const { all: declaredPackages } = readDeclaredPackages();
  const scriptFiles = collectScriptFiles(SCRIPTS_DIR);
  assert.ok(scriptFiles.length > 0, 'Expected at least one script file under scripts/');

  const undeclared: string[] = [];

  for (const fullPath of scriptFiles) {
    const relPath = path.relative(REPO_ROOT, fullPath).replace(/\\/g, '/');
    const source = fs.readFileSync(fullPath, 'utf8');
    const bareImports = collectBareImportsFromSource(relPath, source);
    const allowedOptional = GUARDED_OPTIONAL_DYNAMIC_IMPORTS[relPath];

    for (const imp of bareImports) {
      if (imp.kind === 'dynamic' && allowedOptional?.has(imp.packageName)) {
        continue;
      }
      if (!declaredPackages.has(imp.packageName)) {
        undeclared.push(
          `${relPath}: ${imp.kind} import '${imp.specifier}' (package '${imp.packageName}') is not declared in package.json`,
        );
      }
    }
  }

  assert.deepEqual(
    undeclared,
    [],
    `Found undeclared bare package imports in scripts/:\n${undeclared.join('\n')}`,
  );
});
