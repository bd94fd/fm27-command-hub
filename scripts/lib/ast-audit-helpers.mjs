import { readdirSync } from 'node:fs';
import { join } from 'node:path';

export function buildLineStarts(text) {
  const starts = [0];
  for (let i = 0; i < text.length; i += 1) {
    if (text.charCodeAt(i) === 10) starts.push(i + 1);
  }
  return starts;
}

export function getLineNumber(lineStarts, offset) {
  let lo = 0;
  let hi = lineStarts.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (lineStarts[mid] <= offset) lo = mid + 1;
    else hi = mid - 1;
  }
  return Math.max(1, hi + 1);
}

export function walkAst(node, visitor) {
  if (!node || typeof node !== 'object') return;
  if (Array.isArray(node)) {
    for (const item of node) walkAst(item, visitor);
    return;
  }
  if (typeof node.type === 'string') {
    visitor(node);
  }
  for (const key of Object.keys(node)) {
    if (key === 'type' || key === 'start' || key === 'end' || key === 'loc') continue;
    const value = node[key];
    if (value && typeof value === 'object') {
      walkAst(value, visitor);
    }
  }
}

export function collectLocalStringBindings(program) {
  const bindings = new Map();
  const addBinding = (name, expr) => {
    if (!name || !expr) return;
    const list = bindings.get(name);
    if (list) list.push(expr);
    else bindings.set(name, [expr]);
  };

  walkAst(program, (node) => {
    if (node.type === 'VariableDeclarator' && node.id?.type === 'Identifier' && node.init) {
      addBinding(node.id.name, node.init);
    } else if (
      node.type === 'AssignmentPattern' &&
      node.left?.type === 'Identifier' &&
      node.right
    ) {
      addBinding(node.left.name, node.right);
    }
  });
  return bindings;
}

export function collectStringSegments(
  node,
  out,
  bindings = null,
  visited = new Set(),
  options = {},
) {
  const { skipNonComputedKeys = false } = options;
  if (!node || typeof node !== 'object') return;
  if (Array.isArray(node)) {
    for (const item of node) collectStringSegments(item, out, bindings, visited, options);
    return;
  }

  if (node.type === 'Literal' && typeof node.value === 'string') {
    out.push({ text: node.value, offset: node.start ?? 0 });
    return;
  }
  if (node.type === 'TemplateElement') {
    const text = node.value?.cooked ?? node.value?.raw ?? '';
    out.push({ text, offset: node.start ?? 0 });
    return;
  }
  if (
    node.type === 'Identifier' &&
    bindings &&
    bindings.has(node.name) &&
    !visited.has(node.name)
  ) {
    visited.add(node.name);
    for (const expr of bindings.get(node.name)) {
      collectStringSegments(expr, out, bindings, visited, options);
    }
    return;
  }
  if (skipNonComputedKeys && node.type === 'MemberExpression') {
    collectStringSegments(node.object, out, bindings, visited, options);
    if (node.computed) {
      collectStringSegments(node.property, out, bindings, visited, options);
    }
    return;
  }
  if (skipNonComputedKeys && (node.type === 'Property' || node.type === 'ObjectProperty')) {
    if (node.computed) {
      collectStringSegments(node.key, out, bindings, visited, options);
    }
    collectStringSegments(node.value, out, bindings, visited, options);
    return;
  }

  for (const key of Object.keys(node)) {
    if (key === 'type' || key === 'start' || key === 'end' || key === 'loc') continue;
    const value = node[key];
    if (value && typeof value === 'object') {
      collectStringSegments(value, out, bindings, visited, options);
    }
  }
}

export function collectNonTestSourceFiles(rootDir, extensionPattern) {
  const files = [];
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
        continue;
      }
      if (!extensionPattern.test(entry.name)) continue;
      if (entry.name.includes('.test.')) continue;
      files.push(full);
    }
  };
  walk(rootDir);
  files.sort();
  return files;
}
