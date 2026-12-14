import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const PROJECT_ROOT = process.cwd();
const APP_PATH = path.resolve(PROJECT_ROOT, 'src/App.tsx');
const INDEX_HTML_PATH = path.resolve(PROJECT_ROOT, 'index.html');

function stripComments(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^\s*\/\/.*$/gm, '');
}

function extractRelativeSpecifiers(source: string): string[] {
  const cleaned = stripComments(source);
  const specifiers = new Set<string>();

  const fromRe = /\b(?:import|export)\b[\s\S]*?\bfrom\s+['"](\.[^'"]+)['"]/g;
  for (const match of cleaned.matchAll(fromRe)) {
    if (match[1]) specifiers.add(match[1]);
  }
  const sideEffectRe = /\bimport\s+['"](\.[^'"]+)['"]/g;
  for (const match of cleaned.matchAll(sideEffectRe)) {
    if (match[1]) specifiers.add(match[1]);
  }
  const dynamicRe = /\bimport\s*\(\s*['"](\.[^'"]+)['"]\s*\)/g;
  for (const match of cleaned.matchAll(dynamicRe)) {
    if (match[1]) specifiers.add(match[1]);
  }

  return Array.from(specifiers);
}

function resolveModuleFile(fromFile: string, specifier: string): string | null {
  const base = path.resolve(path.dirname(fromFile), specifier);
  const candidates = [
    base,
    `${base}.ts`,
    `${base}.tsx`,
    `${base}.js`,
    `${base}.jsx`,
    path.join(base, 'index.ts'),
    path.join(base, 'index.tsx'),
  ];

  for (const candidate of candidates) {
    if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
      return candidate;
    }
  }
  return null;
}

function collectReachableModules(entryFile: string): string[] {
  const visited = new Set<string>();
  const queue = [path.resolve(entryFile)];

  while (queue.length > 0) {
    const current = queue.shift()!;
    if (visited.has(current)) continue;
    visited.add(current);

    const source = fs.readFileSync(current, 'utf8');
    for (const spec of extractRelativeSpecifiers(source)) {
      const resolved = resolveModuleFile(current, spec);
      if (resolved && !visited.has(resolved)) {
        queue.push(resolved);
      }
    }
  }

  return Array.from(visited);
}

describe('Milestone 31: Integration & Minimalist Bundle Purity', () => {
  it('1. index.html title is MarketView with no stale Trade Journal reference', () => {
    const html = fs.readFileSync(INDEX_HTML_PATH, 'utf8');
    expect(html).toContain('<title>MarketView</title>');
    expect(html).not.toContain('Trade Journal');
  });

  it('2. src/App.tsx wires Milestone 31 ergonomics and preserves zero reachability to dormant non-minimalist UI modules', () => {
    const appSource = fs.readFileSync(APP_PATH, 'utf8');
    expect(appSource).toContain('formatWorkspaceDocumentTitle');
    expect(appSource).toContain('UndoToast');
    expect(appSource).toContain('compactMinimalist={true}');
    expect(appSource).toContain('areAnnotationsHidden');
    expect(appSource).toContain('clearTombstone');

    const reachable = collectReachableModules(APP_PATH);
    const dormantModules = [
      'PriceAlertsPopover.tsx',
      'PriceAlertLinesLayer.tsx',
      'TradeJournalDrawer.tsx',
      'FibonacciPlugin.tsx',
      'TradeMarkerPlugin.tsx',
    ];

    for (const dormant of dormantModules) {
      expect(reachable.some((p) => p.endsWith(dormant))).toBe(false);
    }
  });
});
