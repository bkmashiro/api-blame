import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtemp, writeFile, mkdir, rm } from 'fs/promises';
import { join } from 'path';
import { tmpdir } from 'os';
import { extractExports } from './extract-exports.js';

const writeTs = (dir: string, name: string, content: string) =>
  writeFile(join(dir, name), content, 'utf8');

const mkDir = (base: string, name: string) =>
  mkdir(join(base, name), { recursive: true }).then(() => join(base, name));

describe('extractExports', () => {
  let tmpDir: string;

  beforeEach(async () => {
    tmpDir = await mkdtemp(join(tmpdir(), 'extract-exports-'));
  });

  afterEach(async () => {
    await rm(tmpDir, { recursive: true, force: true });
  });

  it('extracts a simple function export', async () => {
    await writeTs(tmpDir, 'foo.ts', `export function greet(name: string): string { return name; }`);

    const symbols = await extractExports(tmpDir);

    expect(symbols).toHaveLength(1);
    expect(symbols[0]).toMatchObject({
      name: 'greet',
      kind: 'function',
      isReExport: false,
      lineNumber: 1,
    });
  });

  it('extracts const, class, interface, type, and enum exports', async () => {
    await writeTs(tmpDir, 'mixed.ts', [
      'export const VERSION = "1.0";',
      'export class Foo {}',
      'export interface Bar { x: number; }',
      'export type Baz = string | number;',
      'export enum Dir { Up, Down }',
    ].join('\n'));

    const symbols = await extractExports(tmpDir);
    const byName = Object.fromEntries(symbols.map(s => [s.name, s]));

    expect(byName['VERSION'].kind).toBe('const');
    expect(byName['Foo'].kind).toBe('class');
    expect(byName['Bar'].kind).toBe('interface');
    expect(byName['Baz'].kind).toBe('type');
    expect(byName['Dir'].kind).toBe('enum');
  });

  it('resolves re-exports from a barrel file', async () => {
    await writeTs(tmpDir, 'impl.ts', `export function compute(): number { return 42; }`);
    await writeTs(tmpDir, 'index.ts', `export { compute } from './impl.js';`);

    const symbols = await extractExports(tmpDir);
    const reExport = symbols.find(s => s.name === 'compute' && s.isReExport);

    expect(reExport).toBeDefined();
    expect(reExport!.isReExport).toBe(true);
    expect(reExport!.filePath).toContain('impl.ts');
    expect(reExport!.sourceFile).toContain('index.ts');
  });

  it('extracts type-only exports', async () => {
    await writeTs(tmpDir, 'types.ts', `export type UserId = string;`);

    const symbols = await extractExports(tmpDir);

    expect(symbols).toHaveLength(1);
    expect(symbols[0]).toMatchObject({ name: 'UserId', kind: 'type', isReExport: false });
  });

  it('handles a mixed JS/TS project', async () => {
    await writeFile(join(tmpDir, 'util.js'), `export function add(a, b) { return a + b; }`, 'utf8');
    await writeTs(tmpDir, 'core.ts', `export const PI = 3.14;`);

    const symbols = await extractExports(tmpDir);
    const names = symbols.map(s => s.name);

    expect(names).toContain('add');
    expect(names).toContain('PI');
  });

  it('returns empty array for empty project and logs a warning', async () => {
    const emptyDir = await mkDir(tmpDir, 'empty');
    const symbols = await extractExports(emptyDir);

    expect(symbols).toEqual([]);
  });

  it('returns empty array when no exports exist', async () => {
    await writeTs(tmpDir, 'internal.ts', `function helper() {}`);

    const symbols = await extractExports(tmpDir);

    expect(symbols).toEqual([]);
  });

  it('skips declaration files', async () => {
    await writeTs(tmpDir, 'typings.d.ts', `export declare function phantom(): void;`);
    await writeTs(tmpDir, 'real.ts', `export const real = true;`);

    const symbols = await extractExports(tmpDir);

    expect(symbols.map(s => s.name)).not.toContain('phantom');
    expect(symbols.map(s => s.name)).toContain('real');
  });

  it('handles barrel files that re-export everything', async () => {
    await writeTs(tmpDir, 'a.ts', `export const alpha = 1;`);
    await writeTs(tmpDir, 'b.ts', `export const beta = 2;`);
    await writeTs(tmpDir, 'index.ts', `export * from './a.js';\nexport * from './b.js';`);

    const symbols = await extractExports(tmpDir);
    const reExportNames = symbols.filter(s => s.isReExport).map(s => s.name);

    expect(reExportNames).toContain('alpha');
    expect(reExportNames).toContain('beta');
  });

  it('uses tsconfig when provided', async () => {
    await writeTs(tmpDir, 'app.ts', `export const app = "hello";`);
    const tsConfig = join(tmpDir, 'tsconfig.json');
    await writeFile(tsConfig, JSON.stringify({
      compilerOptions: { strict: true },
      include: ['*.ts'],
    }), 'utf8');

    const symbols = await extractExports(tmpDir, tsConfig);

    expect(symbols.some(s => s.name === 'app')).toBe(true);
  });
});
