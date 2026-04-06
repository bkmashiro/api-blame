import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtemp, writeFile, mkdir, rm } from 'fs/promises';
import { join } from 'path';
import { tmpdir } from 'os';
import { resolveCallsites, getBlastRadius, callsiteKey } from './resolve-callsites.js';
import { ExportedSymbol } from './extract-exports.js';

const writeTs = (dir: string, name: string, content: string) =>
  writeFile(join(dir, name), content, 'utf8');

const mkDir = (base: string, name: string) =>
  mkdir(join(base, name), { recursive: true }).then(() => join(base, name));

const makeSymbol = (overrides: Partial<ExportedSymbol> & { name: string; filePath: string }): ExportedSymbol => ({
  kind: 'function',
  lineNumber: 1,
  isReExport: false,
  sourceFile: overrides.filePath,
  ...overrides,
});

describe('resolveCallsites', () => {
  let tmpDir: string;

  beforeEach(async () => {
    tmpDir = await mkdtemp(join(tmpdir(), 'resolve-callsites-'));
  });

  afterEach(async () => {
    await rm(tmpDir, { recursive: true, force: true });
  });

  it('finds a named import of an exported symbol', async () => {
    await writeTs(tmpDir, 'lib.ts', `export function greet(name: string): string { return name; }`);
    await writeTs(tmpDir, 'consumer.ts', `import { greet } from './lib.js';\ngreet('world');`);

    const sym = makeSymbol({ name: 'greet', filePath: join(tmpDir, 'lib.ts') });
    const callsites = await resolveCallsites([sym], tmpDir);

    const key = callsiteKey(join(tmpDir, 'lib.ts'), 'greet');
    const sites = callsites.get(key) ?? [];

    expect(sites).toHaveLength(1);
    expect(sites[0]).toMatchObject({
      symbolName: 'greet',
      importStyle: 'named',
      isTestFile: false,
    });
    expect(sites[0].usedInFile).toContain('consumer.ts');
  });

  it('finds a default import', async () => {
    await writeTs(tmpDir, 'lib.ts', `export default function handler() {}`);
    await writeTs(tmpDir, 'consumer.ts', `import handler from './lib.js';\nhandler();`);

    const sym = makeSymbol({ name: 'default', filePath: join(tmpDir, 'lib.ts') });
    const callsites = await resolveCallsites([sym], tmpDir);

    const key = callsiteKey(join(tmpDir, 'lib.ts'), 'default');
    const sites = callsites.get(key) ?? [];

    expect(sites).toHaveLength(1);
    expect(sites[0]).toMatchObject({
      symbolName: 'default',
      importStyle: 'default',
      isTestFile: false,
    });
  });

  it('finds a namespace import (import * as foo)', async () => {
    await writeTs(tmpDir, 'lib.ts', `export const alpha = 1;\nexport const beta = 2;`);
    await writeTs(tmpDir, 'consumer.ts', `import * as lib from './lib.js';\nconsole.log(lib.alpha);`);

    const sym = makeSymbol({ name: 'alpha', filePath: join(tmpDir, 'lib.ts') });
    const callsites = await resolveCallsites([sym], tmpDir);

    const key = callsiteKey(join(tmpDir, 'lib.ts'), 'alpha');
    const sites = callsites.get(key) ?? [];

    expect(sites.some(s => s.importStyle === 'namespace')).toBe(true);
  });

  it('finds a dynamic import()', async () => {
    await writeTs(tmpDir, 'lib.ts', `export function compute(): number { return 42; }`);
    await writeTs(tmpDir, 'consumer.ts', `async function load() { const m = await import('./lib.js'); return m.compute(); }`);

    const sym = makeSymbol({ name: 'compute', filePath: join(tmpDir, 'lib.ts') });
    const callsites = await resolveCallsites([sym], tmpDir);

    const key = callsiteKey(join(tmpDir, 'lib.ts'), 'compute');
    const sites = callsites.get(key) ?? [];

    expect(sites.some(s => s.importStyle === 'dynamic')).toBe(true);
  });

  it('includes test files in callsite list but excludes from blast radius', async () => {
    await writeTs(tmpDir, 'lib.ts', `export function compute(): number { return 42; }`);
    await writeTs(tmpDir, 'consumer.test.ts', `import { compute } from './lib.js';\nconsole.log(compute());`);

    const sym = makeSymbol({ name: 'compute', filePath: join(tmpDir, 'lib.ts') });
    const callsites = await resolveCallsites([sym], tmpDir);

    const key = callsiteKey(join(tmpDir, 'lib.ts'), 'compute');
    const sites = callsites.get(key) ?? [];

    expect(sites).toHaveLength(1);
    expect(sites[0].isTestFile).toBe(true);
    expect(getBlastRadius(sym, callsites)).toBe(0);
  });

  it('does not infinite loop on circular imports', async () => {
    await writeTs(tmpDir, 'a.ts', `import { b } from './b.js';\nexport function a() { return b(); }`);
    await writeTs(tmpDir, 'b.ts', `import { a } from './a.js';\nexport function b() { return a(); }`);

    const sym = makeSymbol({ name: 'a', filePath: join(tmpDir, 'a.ts') });

    // Must resolve without hanging
    const callsites = await resolveCallsites([sym], tmpDir);
    expect(callsites).toBeDefined();
  });

  it('returns empty callsites for a symbol that is imported but never called', async () => {
    await writeTs(tmpDir, 'lib.ts', `export function unused(): void {}`);
    // The symbol is NOT imported anywhere
    const sym = makeSymbol({ name: 'unused', filePath: join(tmpDir, 'lib.ts') });
    const callsites = await resolveCallsites([sym], tmpDir);

    const key = callsiteKey(join(tmpDir, 'lib.ts'), 'unused');
    const sites = callsites.get(key) ?? [];

    expect(sites).toHaveLength(0);
    expect(getBlastRadius(sym, callsites)).toBe(0);
  });

  it('records correct line and column numbers', async () => {
    await writeTs(tmpDir, 'lib.ts', `export const VALUE = 42;`);
    await writeTs(tmpDir, 'consumer.ts', [
      `// line 1`,
      `// line 2`,
      `import { VALUE } from './lib.js';`,
    ].join('\n'));

    const sym = makeSymbol({ name: 'VALUE', filePath: join(tmpDir, 'lib.ts') });
    const callsites = await resolveCallsites([sym], tmpDir);

    const key = callsiteKey(join(tmpDir, 'lib.ts'), 'VALUE');
    const sites = callsites.get(key) ?? [];

    expect(sites).toHaveLength(1);
    expect(sites[0].lineNumber).toBe(3);
  });

  it('distinguishes multiple symbols from the same file', async () => {
    await writeTs(tmpDir, 'lib.ts', `export const A = 1;\nexport const B = 2;`);
    await writeTs(tmpDir, 'consumer.ts', `import { A } from './lib.js';`);

    const symA = makeSymbol({ name: 'A', filePath: join(tmpDir, 'lib.ts') });
    const symB = makeSymbol({ name: 'B', filePath: join(tmpDir, 'lib.ts') });
    const callsites = await resolveCallsites([symA, symB], tmpDir);

    const keyA = callsiteKey(join(tmpDir, 'lib.ts'), 'A');
    const keyB = callsiteKey(join(tmpDir, 'lib.ts'), 'B');

    expect((callsites.get(keyA) ?? []).length).toBe(1);
    expect((callsites.get(keyB) ?? []).length).toBe(0);
  });

  it('counts blast radius only for non-test files', async () => {
    await writeTs(tmpDir, 'lib.ts', `export function fn(): void {}`);
    await writeTs(tmpDir, 'a.ts', `import { fn } from './lib.js';`);
    await writeTs(tmpDir, 'b.ts', `import { fn } from './lib.js';`);
    await writeTs(tmpDir, 'a.test.ts', `import { fn } from './lib.js';`);
    await writeTs(tmpDir, 'b.spec.ts', `import { fn } from './lib.js';`);

    const sym = makeSymbol({ name: 'fn', filePath: join(tmpDir, 'lib.ts') });
    const callsites = await resolveCallsites([sym], tmpDir);

    const key = callsiteKey(join(tmpDir, 'lib.ts'), 'fn');
    const sites = callsites.get(key) ?? [];

    expect(sites).toHaveLength(4);
    expect(getBlastRadius(sym, callsites)).toBe(2);
  });

  it('handles a project with no consumers (returns empty map entries)', async () => {
    const libDir = await mkDir(tmpDir, 'lib');
    await writeTs(libDir, 'lib.ts', `export const SOLO = true;`);

    const sym = makeSymbol({ name: 'SOLO', filePath: join(libDir, 'lib.ts') });
    const callsites = await resolveCallsites([sym], libDir);

    const key = callsiteKey(join(libDir, 'lib.ts'), 'SOLO');
    expect(callsites.get(key) ?? []).toHaveLength(0);
  });

  it('handles empty exports array', async () => {
    await writeTs(tmpDir, 'lib.ts', `export const X = 1;`);
    const callsites = await resolveCallsites([], tmpDir);
    expect(callsites.size).toBe(0);
  });
});
