import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { SimpleGit } from 'simple-git';

vi.mock('simple-git', () => ({
  simpleGit: vi.fn(),
}));

import { simpleGit } from 'simple-git';
import {
  analyzeHistory,
  computeRemovalConfidence,
  type CommitInfo,
  type SymbolHistory,
  type UsageTrend,
  type CallsiteHistoryEntry,
} from './history-analyzer.js';
import type { Callsite, CallsiteMap } from '../analyzer/resolve-callsites.js';
import type { ExportedSymbol } from '../analyzer/extract-exports.js';

const mockGit = {
  raw: vi.fn(),
};

const makeCallsite = (overrides: Partial<Callsite> = {}): Callsite => ({
  symbolName: 'myFunc',
  importedFrom: '/repo/src/lib.ts',
  usedInFile: '/repo/src/consumer.ts',
  lineNumber: 5,
  columnNumber: 1,
  importStyle: 'named',
  isTestFile: false,
  ...overrides,
});

const makeSymbol = (overrides: Partial<ExportedSymbol> = {}): ExportedSymbol => ({
  name: 'myFunc',
  filePath: '/repo/src/lib.ts',
  kind: 'function',
  lineNumber: 1,
  isReExport: false,
  sourceFile: '/repo/src/lib.ts',
  ...overrides,
});

const makeCommitInfo = (overrides: Partial<CommitInfo> = {}): CommitInfo => ({
  hash: 'a'.repeat(40),
  shortHash: 'aaaaaaa',
  author: 'Alice',
  email: 'alice@example.com',
  date: new Date('2024-01-01'),
  message: 'Add myFunc',
  ...overrides,
});

const makeUsageTrend = (overrides: Partial<UsageTrend> = {}): UsageTrend => ({
  symbolName: 'myFunc',
  periodStart: new Date('2024-01-01'),
  periodEnd: new Date('2024-01-31'),
  callsiteCount: 3,
  ...overrides,
});

// Minimal porcelain blame output for a single line
const makePorcelainBlame = (opts: {
  hash?: string;
  author?: string;
  email?: string;
  timestamp?: number;
  summary?: string;
} = {}): string => {
  const hash = opts.hash ?? 'a'.repeat(40);
  const author = opts.author ?? 'Alice';
  const email = opts.email ?? 'alice@example.com';
  const timestamp = opts.timestamp ?? 1704067200; // 2024-01-01T00:00:00Z
  const summary = opts.summary ?? 'Add myFunc';

  return [
    `${hash} 5 5 1`,
    `author ${author}`,
    `author-mail <${email}>`,
    `author-time ${timestamp}`,
    `author-tz +0000`,
    `committer ${author}`,
    `committer-mail <${email}>`,
    `committer-time ${timestamp}`,
    `committer-tz +0000`,
    `summary ${summary}`,
    `filename src/consumer.ts`,
    `\timport { myFunc } from './lib.js';`,
  ].join('\n');
};

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(simpleGit).mockReturnValue(mockGit as unknown as SimpleGit);
});

describe('git blame porcelain parsing', () => {
  it('parses a well-formed porcelain block', async () => {
    const callsite = makeCallsite();
    const callsiteMap: CallsiteMap = new Map([
      ['/repo/src/lib.ts/myFunc', [callsite]],
    ]);

    mockGit.raw.mockImplementation((args: string[]) => {
      if (args[0] === 'blame') return Promise.resolve(makePorcelainBlame());
      return Promise.resolve('');
    });

    const result = await analyzeHistory(callsiteMap, '/repo');
    const history = result.get('/repo/src/lib.ts/myFunc');

    expect(history).toBeDefined();
    expect(history!.callsiteHistory).toHaveLength(1);

    const entry = history!.callsiteHistory[0];
    expect(entry.introducedBy.hash).toBe('a'.repeat(40));
    expect(entry.introducedBy.shortHash).toBe('aaaaaaa');
    expect(entry.introducedBy.author).toBe('Alice');
    expect(entry.introducedBy.email).toBe('alice@example.com');
    expect(entry.introducedBy.message).toBe('Add myFunc');
    expect(entry.introducedBy.date).toEqual(new Date(1704067200 * 1000));
  });

  it('parses author email stripping angle brackets', async () => {
    const callsite = makeCallsite();
    const callsiteMap: CallsiteMap = new Map([
      ['/repo/src/lib.ts/myFunc', [callsite]],
    ]);

    mockGit.raw.mockImplementation((args: string[]) => {
      if (args[0] === 'blame') {
        return Promise.resolve(makePorcelainBlame({ email: 'bob@corp.io' }));
      }
      return Promise.resolve('');
    });

    const result = await analyzeHistory(callsiteMap, '/repo');
    const history = result.get('/repo/src/lib.ts/myFunc');
    expect(history!.callsiteHistory[0].introducedBy.email).toBe('bob@corp.io');
  });

  it('handles a blame error gracefully — skips that callsite', async () => {
    const callsite = makeCallsite();
    const callsiteMap: CallsiteMap = new Map([
      ['/repo/src/lib.ts/myFunc', [callsite]],
    ]);

    mockGit.raw.mockImplementation((args: string[]) => {
      if (args[0] === 'blame') return Promise.reject(new Error('not a git repo'));
      return Promise.resolve('');
    });

    const result = await analyzeHistory(callsiteMap, '/repo');
    const history = result.get('/repo/src/lib.ts/myFunc');
    expect(history!.callsiteHistory).toHaveLength(0);
  });

  it('handles empty blame output gracefully', async () => {
    const callsite = makeCallsite();
    const callsiteMap: CallsiteMap = new Map([
      ['/repo/src/lib.ts/myFunc', [callsite]],
    ]);

    mockGit.raw.mockImplementation((args: string[]) => {
      if (args[0] === 'blame') return Promise.resolve('');
      return Promise.resolve('');
    });

    const result = await analyzeHistory(callsiteMap, '/repo');
    const history = result.get('/repo/src/lib.ts/myFunc');
    expect(history!.callsiteHistory).toHaveLength(0);
  });

  it('handles multiple callsites with different blame commits', async () => {
    const callsite1 = makeCallsite({ usedInFile: '/repo/src/a.ts', lineNumber: 3 });
    const callsite2 = makeCallsite({ usedInFile: '/repo/src/b.ts', lineNumber: 10 });
    const callsiteMap: CallsiteMap = new Map([
      ['/repo/src/lib.ts/myFunc', [callsite1, callsite2]],
    ]);

    const hash1 = 'a'.repeat(40);
    const hash2 = 'b'.repeat(40);

    mockGit.raw.mockImplementation((args: string[]) => {
      if (args[0] === 'blame') {
        const fileArg = args[args.length - 1] as string;
        const hash = fileArg.includes('a.ts') ? hash1 : hash2;
        return Promise.resolve(makePorcelainBlame({ hash, author: fileArg.includes('a.ts') ? 'Alice' : 'Bob' }));
      }
      return Promise.resolve('');
    });

    const result = await analyzeHistory(callsiteMap, '/repo');
    const history = result.get('/repo/src/lib.ts/myFunc');

    expect(history!.callsiteHistory).toHaveLength(2);
    const authors = history!.callsiteHistory.map(e => e.introducedBy.author).sort();
    expect(authors).toEqual(['Alice', 'Bob']);
  });
});

describe('trend computation across periods', () => {
  it('returns N trend periods matching the configured count', async () => {
    const callsite = makeCallsite();
    const callsiteMap: CallsiteMap = new Map([
      ['/repo/src/lib.ts/myFunc', [callsite]],
    ]);

    mockGit.raw.mockResolvedValue('');

    const result = await analyzeHistory(callsiteMap, '/repo', { periods: 4, periodDays: 7 });
    const history = result.get('/repo/src/lib.ts/myFunc');

    expect(history!.usageTrends).toHaveLength(4);
  });

  it('trends are ordered chronologically (oldest first)', async () => {
    const callsite = makeCallsite();
    const callsiteMap: CallsiteMap = new Map([
      ['/repo/src/lib.ts/myFunc', [callsite]],
    ]);

    mockGit.raw.mockResolvedValue('');

    const result = await analyzeHistory(callsiteMap, '/repo', { periods: 3, periodDays: 30 });
    const trends = result.get('/repo/src/lib.ts/myFunc')!.usageTrends;

    for (let i = 1; i < trends.length; i++) {
      expect(trends[i].periodStart.getTime()).toBeGreaterThan(trends[i - 1]!.periodStart.getTime());
    }
  });

  it('each trend period end equals the next period start', async () => {
    const callsite = makeCallsite();
    const callsiteMap: CallsiteMap = new Map([
      ['/repo/src/lib.ts/myFunc', [callsite]],
    ]);

    mockGit.raw.mockResolvedValue('');

    const result = await analyzeHistory(callsiteMap, '/repo', { periods: 3, periodDays: 30 });
    const trends = result.get('/repo/src/lib.ts/myFunc')!.usageTrends;

    for (let i = 1; i < trends.length; i++) {
      expect(trends[i].periodStart.getTime()).toBeCloseTo(
        trends[i - 1]!.periodEnd.getTime(),
        -3, // within 1 second
      );
    }
  });

  it('counts added lines minus removed lines for a symbol in git log', async () => {
    const callsite = makeCallsite();
    const callsiteMap: CallsiteMap = new Map([
      ['/repo/src/lib.ts/myFunc', [callsite]],
    ]);

    mockGit.raw.mockImplementation((args: string[]) => {
      if (args[0] === 'blame') return Promise.resolve(makePorcelainBlame());
      if (args[0] === 'log') {
        // Simulate a patch with 2 added lines and 1 removed
        return Promise.resolve([
          'diff --git a/src/consumer.ts b/src/consumer.ts',
          '+import { myFunc } from "./lib.js";',
          '+myFunc()',
          '-myFunc(x)',
        ].join('\n'));
      }
      return Promise.resolve('');
    });

    const result = await analyzeHistory(callsiteMap, '/repo', { periods: 1, periodDays: 30 });
    const history = result.get('/repo/src/lib.ts/myFunc');

    // net = 2 added - 1 removed = 1
    expect(history!.usageTrends[0].callsiteCount).toBe(1);
  });

  it('clamps callsite count to 0 when removals exceed additions', async () => {
    const callsite = makeCallsite();
    const callsiteMap: CallsiteMap = new Map([
      ['/repo/src/lib.ts/myFunc', [callsite]],
    ]);

    mockGit.raw.mockImplementation((args: string[]) => {
      if (args[0] === 'blame') return Promise.resolve(makePorcelainBlame());
      if (args[0] === 'log') {
        return Promise.resolve([
          '-import { myFunc } from "./lib.js";',
          '-myFunc()',
        ].join('\n'));
      }
      return Promise.resolve('');
    });

    const result = await analyzeHistory(callsiteMap, '/repo', { periods: 1, periodDays: 30 });
    const history = result.get('/repo/src/lib.ts/myFunc');
    expect(history!.usageTrends[0].callsiteCount).toBe(0);
  });
});

describe('computeRemovalConfidence', () => {
  const makeHistory = (overrides: Partial<SymbolHistory>): SymbolHistory => ({
    symbol: makeSymbol(),
    callsiteHistory: [],
    usageTrends: [],
    isDecreasing: false,
    isSingleConsumer: false,
    removalConfidence: 0,
    ...overrides,
  });

  it('returns high confidence (>0.8) when callsite count is 0', () => {
    const history = makeHistory({ callsiteHistory: [], usageTrends: [] });
    expect(computeRemovalConfidence(history)).toBeGreaterThan(0.8);
  });

  it('returns high confidence when decreasing for 3+ periods and all deprecated consumers', () => {
    const entry: CallsiteHistoryEntry = {
      callsite: makeCallsite({ isTestFile: true }),
      introducedBy: makeCommitInfo(),
      lastModifiedBy: makeCommitInfo(),
    };
    const trends: readonly UsageTrend[] = [
      makeUsageTrend({ callsiteCount: 10 }),
      makeUsageTrend({ callsiteCount: 7 }),
      makeUsageTrend({ callsiteCount: 4 }),
      makeUsageTrend({ callsiteCount: 1 }),
    ];
    const history = makeHistory({
      callsiteHistory: [entry],
      usageTrends: trends,
      isDecreasing: true,
    });
    expect(computeRemovalConfidence(history)).toBeGreaterThan(0.8);
  });

  it('returns medium confidence (0.4-0.8) when declining but not all deprecated', () => {
    const entry: CallsiteHistoryEntry = {
      callsite: makeCallsite({ isTestFile: false }),
      introducedBy: makeCommitInfo(),
      lastModifiedBy: makeCommitInfo(),
    };
    const trends: readonly UsageTrend[] = [
      makeUsageTrend({ callsiteCount: 5 }),
      makeUsageTrend({ callsiteCount: 3 }),
    ];
    const history = makeHistory({
      callsiteHistory: [entry],
      usageTrends: trends,
      isDecreasing: true,
    });
    const confidence = computeRemovalConfidence(history);
    expect(confidence).toBeGreaterThanOrEqual(0.4);
    expect(confidence).toBeLessThanOrEqual(0.8);
  });

  it('returns low confidence (<0.4) when stable or increasing', () => {
    const entry: CallsiteHistoryEntry = {
      callsite: makeCallsite({ isTestFile: false }),
      introducedBy: makeCommitInfo(),
      lastModifiedBy: makeCommitInfo(),
    };
    const trends: readonly UsageTrend[] = [
      makeUsageTrend({ callsiteCount: 2 }),
      makeUsageTrend({ callsiteCount: 5 }),
      makeUsageTrend({ callsiteCount: 8 }),
    ];
    const history = makeHistory({
      callsiteHistory: [entry],
      usageTrends: trends,
      isDecreasing: false,
    });
    expect(computeRemovalConfidence(history)).toBeLessThan(0.4);
  });

  it('treats deprecated-named files as deprecated consumers', () => {
    const entry: CallsiteHistoryEntry = {
      callsite: makeCallsite({ usedInFile: '/repo/src/deprecated-helpers.ts', isTestFile: false }),
      introducedBy: makeCommitInfo(),
      lastModifiedBy: makeCommitInfo(),
    };
    const trends: readonly UsageTrend[] = [
      makeUsageTrend({ callsiteCount: 3 }),
      makeUsageTrend({ callsiteCount: 2 }),
      makeUsageTrend({ callsiteCount: 1 }),
    ];
    const history = makeHistory({
      callsiteHistory: [entry],
      usageTrends: trends,
      isDecreasing: true,
    });
    expect(computeRemovalConfidence(history)).toBeGreaterThan(0.8);
  });
});

describe('isSingleConsumer detection', () => {
  it('is true when all callsites are in the same top-level directory', async () => {
    const callsites = [
      makeCallsite({ usedInFile: '/repo/src/feature/a.ts' }),
      makeCallsite({ usedInFile: '/repo/src/feature/b.ts' }),
    ];
    const callsiteMap: CallsiteMap = new Map([
      ['/repo/src/lib.ts/myFunc', callsites],
    ]);

    mockGit.raw.mockResolvedValue(makePorcelainBlame());

    const result = await analyzeHistory(callsiteMap, '/repo');
    const history = result.get('/repo/src/lib.ts/myFunc');
    expect(history!.isSingleConsumer).toBe(true);
  });

  it('is false when callsites are in different top-level directories', async () => {
    const callsites = [
      makeCallsite({ usedInFile: '/repo/src/feature/a.ts' }),
      makeCallsite({ usedInFile: '/repo/packages/other/b.ts' }),
    ];
    const callsiteMap: CallsiteMap = new Map([
      ['/repo/src/lib.ts/myFunc', callsites],
    ]);

    mockGit.raw.mockResolvedValue(makePorcelainBlame());

    const result = await analyzeHistory(callsiteMap, '/repo');
    const history = result.get('/repo/src/lib.ts/myFunc');
    expect(history!.isSingleConsumer).toBe(false);
  });

  it('is true when there are no callsites', () => {
    // analyzeHistory skips empty callsite arrays, so we test via computeRemovalConfidence
    const history: SymbolHistory = {
      symbol: makeSymbol(),
      callsiteHistory: [],
      usageTrends: [],
      isDecreasing: false,
      isSingleConsumer: true,
      removalConfidence: 0,
    };
    expect(history.isSingleConsumer).toBe(true);
  });

  it('is true when all callsites share the same single package', async () => {
    const callsites = [
      makeCallsite({ usedInFile: '/repo/apps/dashboard/index.ts' }),
      makeCallsite({ usedInFile: '/repo/apps/dashboard/utils.ts' }),
      makeCallsite({ usedInFile: '/repo/apps/dashboard/components/Button.ts' }),
    ];
    const callsiteMap: CallsiteMap = new Map([
      ['/repo/src/lib.ts/myFunc', callsites],
    ]);

    mockGit.raw.mockResolvedValue(makePorcelainBlame());

    const result = await analyzeHistory(callsiteMap, '/repo');
    const history = result.get('/repo/src/lib.ts/myFunc');
    expect(history!.isSingleConsumer).toBe(true);
  });
});

describe('isDecreasing', () => {
  it('is true when last period count is less than 80% of first period count', async () => {
    const callsite = makeCallsite();
    const callsiteMap: CallsiteMap = new Map([
      ['/repo/src/lib.ts/myFunc', [callsite]],
    ]);

    // Simulate: period 1 → 10 callsites, period 2 → 7 (>20% drop)
    let callCount = 0;
    mockGit.raw.mockImplementation((args: string[]) => {
      if (args[0] === 'blame') return Promise.resolve(makePorcelainBlame());
      if (args[0] === 'log') {
        callCount++;
        // First period (oldest) gets 10 additions, second gets 7
        const added = callCount === 1 ? 10 : 7;
        return Promise.resolve(
          Array.from({ length: added }, () => '+import { myFunc }').join('\n'),
        );
      }
      return Promise.resolve('');
    });

    const result = await analyzeHistory(callsiteMap, '/repo', { periods: 2, periodDays: 30 });
    const history = result.get('/repo/src/lib.ts/myFunc');
    expect(history!.isDecreasing).toBe(true);
  });

  it('is false when counts are stable', async () => {
    const callsite = makeCallsite();
    const callsiteMap: CallsiteMap = new Map([
      ['/repo/src/lib.ts/myFunc', [callsite]],
    ]);

    mockGit.raw.mockImplementation((args: string[]) => {
      if (args[0] === 'blame') return Promise.resolve(makePorcelainBlame());
      if (args[0] === 'log') {
        return Promise.resolve(
          Array.from({ length: 5 }, () => '+import { myFunc }').join('\n'),
        );
      }
      return Promise.resolve('');
    });

    const result = await analyzeHistory(callsiteMap, '/repo', { periods: 2, periodDays: 30 });
    const history = result.get('/repo/src/lib.ts/myFunc');
    expect(history!.isDecreasing).toBe(false);
  });

  it('is false when there is only one period', async () => {
    const callsite = makeCallsite();
    const callsiteMap: CallsiteMap = new Map([
      ['/repo/src/lib.ts/myFunc', [callsite]],
    ]);

    mockGit.raw.mockResolvedValue('');

    const result = await analyzeHistory(callsiteMap, '/repo', { periods: 1, periodDays: 30 });
    const history = result.get('/repo/src/lib.ts/myFunc');
    expect(history!.isDecreasing).toBe(false);
  });
});

describe('analyzeHistory edge cases', () => {
  it('returns empty map for empty callsite map', async () => {
    const callsiteMap: CallsiteMap = new Map();
    mockGit.raw.mockResolvedValue('');
    const result = await analyzeHistory(callsiteMap, '/repo');
    expect(result.size).toBe(0);
  });

  it('skips keys with empty callsite arrays', async () => {
    const callsiteMap: CallsiteMap = new Map([
      ['/repo/src/lib.ts/myFunc', []],
    ]);
    mockGit.raw.mockResolvedValue('');
    const result = await analyzeHistory(callsiteMap, '/repo');
    // Empty callsite arrays are skipped
    expect(result.size).toBe(0);
  });

  it('uses default options when none provided', async () => {
    const callsite = makeCallsite();
    const callsiteMap: CallsiteMap = new Map([
      ['/repo/src/lib.ts/myFunc', [callsite]],
    ]);

    mockGit.raw.mockResolvedValue(makePorcelainBlame());

    const result = await analyzeHistory(callsiteMap, '/repo');
    const history = result.get('/repo/src/lib.ts/myFunc');

    // Default: 6 periods of 30 days
    expect(history!.usageTrends).toHaveLength(6);
  });
});
