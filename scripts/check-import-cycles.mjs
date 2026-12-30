#!/usr/bin/env node
/**
 * Fails when runtime imports under src/ form a cycle. Type-only imports are
 * ignored (they are erased at compile time). Keeps the architecture free of
 * module-initialisation-order dependencies such as the old music/state/practice
 * strongly connected component.
 */
import { readdirSync, readFileSync, statSync, existsSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';

const root = resolve('src');

function walk(dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) out.push(...walk(full));
    else if (/\.(ts|tsx)$/.test(name) && !name.endsWith('.d.ts')) out.push(full);
  }
  return out;
}

function resolveImport(fromFile, specifier) {
  if (!specifier.startsWith('.')) return null;
  const base = resolve(dirname(fromFile), specifier);
  const candidates = [
    base,
    `${base}.ts`,
    `${base}.tsx`,
    join(base, 'index.ts'),
    join(base, 'index.tsx'),
  ];
  return candidates.find((candidate) => existsSync(candidate) && statSync(candidate).isFile()) ?? null;
}

function isTypeOnlyClause(clause) {
  const trimmed = clause.trim();
  if (trimmed.startsWith('type ')) return true;
  const named = /^\{([\s\S]*)\}$/.exec(trimmed);
  if (!named) return false;
  const entries = named[1]
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean);
  return entries.length > 0 && entries.every((entry) => entry.startsWith('type '));
}

function parseImports(file) {
  const source = readFileSync(file, 'utf8');
  const deps = new Set();
  const pattern = /(?:^|\n)\s*(import|export)\s+([\s\S]*?)\s+from\s+['"]([^'"]+)['"]/g;
  for (const match of source.matchAll(pattern)) {
    const [, , clause, specifier] = match;
    if (isTypeOnlyClause(clause)) continue;
    const resolved = resolveImport(file, specifier);
    if (resolved) deps.add(resolved);
  }
  const sideEffect = /(?:^|\n)\s*import\s+['"]([^'"]+)['"]/g;
  for (const match of source.matchAll(sideEffect)) {
    const resolved = resolveImport(file, match[1]);
    if (resolved) deps.add(resolved);
  }
  return deps;
}

function findCycles(graph) {
  const index = new Map();
  const low = new Map();
  const stack = [];
  const onStack = new Set();
  const cycles = [];
  let nextIndex = 0;

  function strongConnect(node) {
    index.set(node, nextIndex);
    low.set(node, nextIndex);
    nextIndex += 1;
    stack.push(node);
    onStack.add(node);

    for (const dep of graph.get(node) ?? []) {
      if (!index.has(dep)) {
        strongConnect(dep);
        low.set(node, Math.min(low.get(node), low.get(dep)));
      } else if (onStack.has(dep)) {
        low.set(node, Math.min(low.get(node), index.get(dep)));
      }
    }

    if (low.get(node) === index.get(node)) {
      const component = [];
      while (stack.length > 0) {
        const current = stack.pop();
        onStack.delete(current);
        component.push(current);
        if (current === node) break;
      }
      if (component.length > 1) cycles.push(component);
    }
  }

  for (const node of graph.keys()) {
    if (!index.has(node)) strongConnect(node);
  }
  return cycles;
}

const files = walk(root);
const graph = new Map(files.map((file) => [file, parseImports(file)]));
const cycles = findCycles(graph);

if (cycles.length > 0) {
  console.error(`Runtime import cycle${cycles.length === 1 ? '' : 's'} found:`);
  for (const component of cycles) {
    console.error(`  ${component.map((file) => relative(process.cwd(), file)).sort().join(' -> ')}`);
  }
  process.exit(1);
}

console.log(`No runtime import cycles across ${files.length} source modules.`);
