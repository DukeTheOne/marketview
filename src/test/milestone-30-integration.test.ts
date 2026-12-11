import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const PROJECT_ROOT = process.cwd();
const APP_PATH = path.resolve(PROJECT_ROOT, 'src/App.tsx');

function stripComments(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^\s*\/\/.*$/gm, '');
}

function extractRelativeSpecifiers(source: string): string[] {
  const cleaned = stripComments(source);
  const specifiers = new Set<string>();

  // import ... from './x' | export ... from './x'
  const fromRe = /\b(?:import|export)\b[\s\S]*?\bfrom\s+['"](\.[^'"]+)['"]/g;
  for (const match of cleaned.matchAll(fromRe)) {
    if (match[1]) {
      specifiers.add(match[1]);
    }
  }

  // Side-effect import './x'
  const sideEffectRe = /\bimport\s+['"](\.[^'"]+)['"]/g;
  for (const match of cleaned.matchAll(sideEffectRe)) {
    if (match[1]) {
      specifiers.add(match[1]);
    }
  }

  // Dynamic import('./x')
  const dynamicRe = /\bimport\s*\(\s*['"](\.[^'"]+)['"]\s*\)/g;
  for (const match of cleaned.matchAll(dynamicRe)) {
    if (match[1]) {
      specifiers.add(match[1]);
    }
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
    if (visited.has(current)) {
      continue;
    }
    visited.add(current);

    const source = fs.readFileSync(current, 'utf8');
    const specifiers = extractRelativeSpecifiers(source);
    for (const spec of specifiers) {
      const resolved = resolveModuleFile(current, spec);
      if (resolved && !visited.has(resolved)) {
        queue.push(resolved);
      }
    }
  }

  return Array.from(visited).map((filePath) =>
    path.relative(PROJECT_ROOT, filePath).replace(/\\/g, '/')
  );
}

describe('Milestone 30 Integration: Minimalist App Wiring & Bundle Tree-Shake', () => {
  it('verifies src/App.tsx imports TopHeaderBarCore and OverlayCanvasCore and wires minimalistMode & responsiveOverlay', () => {
    const appSource = fs.readFileSync(APP_PATH, 'utf8');

    expect(appSource).toContain("import { TopHeaderBarCore } from './ui/layout/TopHeaderBarCore';");
    expect(appSource).toContain(
      "import { OverlayCanvasCore } from './features/chart/overlays/OverlayCanvasCore';"
    );
    expect(appSource).not.toMatch(/from\s+['"]\.\/ui\/layout\/TopHeaderBar['"]/);
    expect(appSource).not.toMatch(
      /from\s+['"]\.\/features\/chart\/overlays\/OverlayCanvas['"]/
    );

    expect(appSource).toContain('<TopHeaderBarCore');
    expect(appSource).toContain('<OverlayCanvasCore');
    expect(appSource).not.toMatch(/<TopHeaderBar[\s>]/);
    expect(appSource).not.toMatch(/<OverlayCanvas[\s>]/);

    // DailySessionSplitView receives minimalistMode={true}
    const dailySplitMatch = appSource.match(/<DailySessionSplitView[\s\S]*?\/>/);
    expect(dailySplitMatch).not.toBeNull();
    expect(dailySplitMatch![0]).toContain('minimalistMode={true}');

    // WatchlistSidebar receives responsiveOverlay={true} and narrow-viewport props
    const watchlistMatch = appSource.match(/<WatchlistSidebar[\s\S]*?\/>/);
    expect(watchlistMatch).not.toBeNull();
    expect(watchlistMatch![0]).toContain('responsiveOverlay={true}');
    expect(watchlistMatch![0]).toContain('isMobileOverlayOpen={isMobileSidebarOpen}');
    expect(watchlistMatch![0]).toContain('onCloseMobileOverlay=');
  });

  it('verifies src/App.tsx has zero static import graph reachability to dormant non-minimalist UI modules', () => {
    const reachableFiles = collectReachableModules(APP_PATH);

    // Sanity check: core entry modules ARE reached from App.tsx
    expect(reachableFiles).toContain('src/ui/layout/TopHeaderBarCore.tsx');
    expect(reachableFiles).toContain('src/features/chart/overlays/OverlayCanvasCore.tsx');
    expect(reachableFiles).toContain('src/features/chart/DailySessionSplitView.tsx');
    expect(reachableFiles).toContain('src/ui/watchlist/WatchlistSidebar.tsx');

    const forbiddenModules = [
      'PriceAlertsPopover',
      'PriceAlertLinesLayer',
      'FibonacciPlugin',
      'TradeMarkerPlugin',
      'TradeJournalDrawer',
      'src/ui/layout/TopHeaderBar.tsx',
      'src/features/chart/overlays/OverlayCanvas.tsx',
    ];

    for (const forbidden of forbiddenModules) {
      const hits = reachableFiles.filter((file) => file.includes(forbidden));
      expect(hits).toEqual([]);
    }
  });
});
