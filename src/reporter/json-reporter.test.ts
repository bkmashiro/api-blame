import { describe, it, expect } from 'vitest';
import { z } from 'zod';
import { generateJsonReport } from './json-reporter.js';
import type { SymbolHistory } from '../git/history-analyzer.js';
import type { ExportedSymbol } from '../analyzer/extract-exports.js';
import type { Callsite } from '../analyzer/resolve-callsites.js';

const makeSymbol = (overrides: Partial<ExportedSymbol> = {}): ExportedSymbol => ({
  name: 'myFunc',
  filePath: '/repo/src/lib.ts',
  kind: 'function',
  lineNumber: 1,
  isReExport: false,
  sourceFile: '/repo/src/lib.ts',
  ...overrides,
});

const makeCallsite = (overrides: Partial<Callsite> = {}): Callsite => ({
  symbolName: 'myFunc',
  importedFrom: '/repo/src/lib.ts',
  usedInFile: '/repo/src/consumer.ts',
  lineNumber: 10,
  columnNumber: 3,
  importStyle: 'named',
  isTestFile: false,
  ...overrides,
});

const makeHistory = (overrides: Partial<SymbolHistory> = {}): SymbolHistory => ({
  symbol: makeSymbol(),
  callsiteHistory: [
    {
      callsite: makeCallsite(),
      introducedBy: {
        hash: 'a'.repeat(40),
        shortHash: 'aaaaaaa',
        author: 'Alice',
        email: 'alice@example.com',
        date: new Date('2024-01-15T00:00:00Z'),
        message: 'Add myFunc',
      },
      lastModifiedBy: {
        hash: 'a'.repeat(40),
        shortHash: 'aaaaaaa',
        author: 'Alice',
        email: 'alice@example.com',
        date: new Date('2024-01-15T00:00:00Z'),
        message: 'Add myFunc',
      },
    },
  ],
  usageTrends: [
    { symbolName: 'myFunc', periodStart: new Date('2024-01-01'), periodEnd: new Date('2024-01-31'), callsiteCount: 3 },
    { symbolName: 'myFunc', periodStart: new Date('2024-02-01'), periodEnd: new Date('2024-02-28'), callsiteCount: 1 },
  ],
  isDecreasing: true,
  isSingleConsumer: true,
  removalConfidence: 0.6,
  ...overrides,
});

// Zod schema mirrors the output schema from the reporter
const reportSchema = z.object({
  generatedAt: z.string().datetime(),
  totalExports: z.number().int().nonnegative(),
  symbols: z.array(z.object({
    name: z.string(),
    file: z.string(),
    kind: z.enum(['function', 'class', 'type', 'const', 'interface', 'enum']),
    blastRadius: z.number().int().nonnegative(),
    removalConfidence: z.number(),
    isDecreasing: z.boolean(),
    isSingleConsumer: z.boolean(),
    callsites: z.array(z.object({
      file: z.string(),
      line: z.number(),
      author: z.string(),
      email: z.string(),
      introducedCommit: z.string(),
      introducedDate: z.string(),
    })),
    trends: z.array(z.object({
      period: z.string(),
      count: z.number(),
    })),
  })),
});

describe('generateJsonReport', () => {
  it('produces valid JSON that parses without error', () => {
    const map = new Map([['myFunc', makeHistory()]]);
    const output = generateJsonReport(map);
    expect(() => JSON.parse(output)).not.toThrow();
  });

  it('output validates against the report zod schema', () => {
    const map = new Map([['myFunc', makeHistory()]]);
    const output = generateJsonReport(map);
    const parsed = JSON.parse(output);
    expect(() => reportSchema.parse(parsed)).not.toThrow();
  });

  it('empty map produces valid output with zero symbols', () => {
    const output = generateJsonReport(new Map());
    const parsed = JSON.parse(output);
    const result = reportSchema.parse(parsed);
    expect(result.totalExports).toBe(0);
    expect(result.symbols).toHaveLength(0);
    expect(result.generatedAt).toBeTruthy();
  });

  it('sorts symbols by removalConfidence descending', () => {
    const low = makeHistory({ symbol: makeSymbol({ name: 'lowConf' }), removalConfidence: 0.2 });
    const high = makeHistory({ symbol: makeSymbol({ name: 'highConf' }), removalConfidence: 0.9 });
    const medium = makeHistory({ symbol: makeSymbol({ name: 'medConf' }), removalConfidence: 0.5 });

    const map = new Map<string, SymbolHistory>([
      ['lowConf', low],
      ['highConf', high],
      ['medConf', medium],
    ]);
    const output = generateJsonReport(map);
    const parsed = JSON.parse(output) as z.infer<typeof reportSchema>;

    expect(parsed.symbols[0].name).toBe('highConf');
    expect(parsed.symbols[1].name).toBe('medConf');
    expect(parsed.symbols[2].name).toBe('lowConf');
  });

  it('totalExports reflects the map size', () => {
    const map = new Map<string, SymbolHistory>([
      ['a', makeHistory({ symbol: makeSymbol({ name: 'a' }) })],
      ['b', makeHistory({ symbol: makeSymbol({ name: 'b' }) })],
    ]);
    const output = generateJsonReport(map);
    const parsed = JSON.parse(output) as z.infer<typeof reportSchema>;
    expect(parsed.totalExports).toBe(2);
  });

  it('blastRadius equals callsiteHistory length', () => {
    const history = makeHistory({
      callsiteHistory: [],
    });
    const map = new Map([['noCallsites', history]]);
    const output = generateJsonReport(map);
    const parsed = JSON.parse(output) as z.infer<typeof reportSchema>;
    expect(parsed.symbols[0].blastRadius).toBe(0);
    expect(parsed.symbols[0].callsites).toHaveLength(0);
  });

  it('uses 2-space indentation', () => {
    const map = new Map([['myFunc', makeHistory()]]);
    const output = generateJsonReport(map);
    // 2-space indent means second level keys start with 2 spaces
    expect(output).toMatch(/^  "generatedAt"/m);
  });

  it('trends map period to ISO date string and count', () => {
    const map = new Map([['myFunc', makeHistory()]]);
    const output = generateJsonReport(map);
    const parsed = JSON.parse(output) as z.infer<typeof reportSchema>;
    const trends = parsed.symbols[0].trends;
    expect(trends).toHaveLength(2);
    expect(trends[0].period).toBe('2024-01-01');
    expect(trends[0].count).toBe(3);
  });

  it('callsite introducedDate is ISO string', () => {
    const map = new Map([['myFunc', makeHistory()]]);
    const output = generateJsonReport(map);
    const parsed = JSON.parse(output) as z.infer<typeof reportSchema>;
    const date = parsed.symbols[0].callsites[0].introducedDate;
    expect(() => new Date(date)).not.toThrow();
    expect(new Date(date).toISOString()).toBe('2024-01-15T00:00:00.000Z');
  });
});
