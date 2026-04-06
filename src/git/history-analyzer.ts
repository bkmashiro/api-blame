import { simpleGit } from 'simple-git';
import { basename, dirname } from 'path';
import { Callsite, CallsiteMap } from '../analyzer/resolve-callsites.js';
import { ExportedSymbol } from '../analyzer/extract-exports.js';

export type CommitInfo = {
  readonly hash: string;
  readonly shortHash: string;
  readonly author: string;
  readonly email: string;
  readonly date: Date;
  readonly message: string;
};

export type CallsiteHistoryEntry = {
  readonly callsite: Callsite;
  readonly introducedBy: CommitInfo;
  readonly lastModifiedBy: CommitInfo;
};

export type UsageTrend = {
  readonly symbolName: string;
  readonly periodStart: Date;
  readonly periodEnd: Date;
  readonly callsiteCount: number;
};

export type SymbolHistory = {
  readonly symbol: ExportedSymbol;
  readonly callsiteHistory: readonly CallsiteHistoryEntry[];
  readonly usageTrends: readonly UsageTrend[];
  readonly isDecreasing: boolean;
  readonly isSingleConsumer: boolean;
  readonly removalConfidence: number;
};

type PorcelainBlock = {
  readonly hash: string;
  readonly author: string;
  readonly email: string;
  readonly timestamp: number;
  readonly summary: string;
};

type AnalyzeOptions = {
  readonly periodDays?: number;
  readonly periods?: number;
};

// Parses a single porcelain blame block into a CommitInfo-like structure
const parsePorcelainBlock = (lines: readonly string[]): PorcelainBlock | undefined => {
  const hashLine = lines[0];
  if (hashLine === undefined || hashLine.length < 40) return undefined;

  const hash = hashLine.slice(0, 40);
  let author = '';
  let email = '';
  let timestamp = 0;
  let summary = '';

  for (const line of lines) {
    if (line.startsWith('author ') && !line.startsWith('author-')) {
      author = line.slice('author '.length);
    } else if (line.startsWith('author-mail ')) {
      email = line.slice('author-mail '.length).replace(/^<|>$/g, '');
    } else if (line.startsWith('author-time ')) {
      timestamp = parseInt(line.slice('author-time '.length), 10);
    } else if (line.startsWith('summary ')) {
      summary = line.slice('summary '.length);
    }
  }

  return { hash, author, email, timestamp, summary };
};

const blockToCommitInfo = (block: PorcelainBlock): CommitInfo => ({
  hash: block.hash,
  shortHash: block.hash.slice(0, 7),
  author: block.author,
  email: block.email,
  date: new Date(block.timestamp * 1000),
  message: block.summary,
});

// Splits raw porcelain blame output into per-line blocks
const splitPorcelainBlocks = (raw: string): readonly PorcelainBlock[] => {
  const blocks: PorcelainBlock[] = [];
  const lines = raw.split('\n');
  let current: string[] = [];

  for (const line of lines) {
    // A new block starts when we see a 40-char hex hash at line start
    if (/^[0-9a-f]{40} /.test(line) && current.length > 0) {
      const block = parsePorcelainBlock(current);
      if (block !== undefined) blocks.push(block);
      current = [line];
    } else {
      current.push(line);
    }
  }
  if (current.length > 0) {
    const block = parsePorcelainBlock(current);
    if (block !== undefined) blocks.push(block);
  }

  return blocks;
};

// Returns the commit info for the line in a file where callsite lives
const blameCallsite = async (
  callsite: Callsite,
  repoRoot: string,
): Promise<{ introducedBy: CommitInfo; lastModifiedBy: CommitInfo } | undefined> => {
  const git = simpleGit(repoRoot);

  let raw: string;
  try {
    raw = await git.raw([
      'blame',
      '--porcelain',
      `-L${callsite.lineNumber},${callsite.lineNumber}`,
      callsite.usedInFile,
    ]);
  } catch {
    return undefined;
  }

  const blocks = splitPorcelainBlocks(raw);
  if (blocks.length === 0) return undefined;

  // For single-line blame, introduced and last-modified are the same commit
  const commitInfo = blockToCommitInfo(blocks[0]);
  return { introducedBy: commitInfo, lastModifiedBy: commitInfo };
};

const buildCallsiteHistory = async (
  callsites: readonly Callsite[],
  repoRoot: string,
): Promise<readonly CallsiteHistoryEntry[]> => {
  const entries = await Promise.all(
    callsites.map(async (callsite): Promise<CallsiteHistoryEntry | undefined> => {
      const blame = await blameCallsite(callsite, repoRoot);
      if (blame === undefined) return undefined;
      return { callsite, ...blame };
    }),
  );
  return entries.filter((e): e is CallsiteHistoryEntry => e !== undefined);
};

// Counts lines matching an import pattern in git log patches for a period
const countCallsitesInPeriod = async (
  symbolName: string,
  periodStart: Date,
  periodEnd: Date,
  repoRoot: string,
): Promise<number> => {
  const git = simpleGit(repoRoot);
  const after = periodStart.toISOString().slice(0, 10);
  const before = periodEnd.toISOString().slice(0, 10);

  let logOutput: string;
  try {
    logOutput = await git.raw([
      'log',
      `--after=${after}`,
      `--before=${before}`,
      '--all',
      '-p',
      '--unified=0',
      `--grep=${symbolName}`,
      '-S', symbolName,
    ]);
  } catch {
    return 0;
  }

  const matches = logOutput.match(new RegExp(`^\\+[^+].*\\b${symbolName}\\b`, 'gm')) ?? [];
  const removedMatches = logOutput.match(new RegExp(`^-[^-].*\\b${symbolName}\\b`, 'gm')) ?? [];
  return Math.max(0, matches.length - removedMatches.length);
};

const buildPeriods = (
  periodDays: number,
  periods: number,
): readonly { start: Date; end: Date }[] => {
  const now = Date.now();
  const periodMs = periodDays * 24 * 60 * 60 * 1000;

  return Array.from({ length: periods }, (_, i) => {
    const end = new Date(now - i * periodMs);
    const start = new Date(now - (i + 1) * periodMs);
    return { start, end };
  }).reverse();
};

const buildUsageTrends = async (
  symbolName: string,
  periodDays: number,
  periods: number,
  repoRoot: string,
): Promise<readonly UsageTrend[]> => {
  const periodWindows = buildPeriods(periodDays, periods);

  return Promise.all(
    periodWindows.map(async ({ start, end }): Promise<UsageTrend> => {
      const callsiteCount = await countCallsitesInPeriod(symbolName, start, end, repoRoot);
      return { symbolName, periodStart: start, periodEnd: end, callsiteCount };
    }),
  );
};

// Top-level package is the first path segment relative to repoRoot
const topLevelPackage = (filePath: string, repoRoot: string): string => {
  const relative = filePath.startsWith(repoRoot)
    ? filePath.slice(repoRoot.length).replace(/^\//, '')
    : basename(dirname(filePath));
  return relative.split('/')[0] ?? '';
};

const computeIsDecreasing = (trends: readonly UsageTrend[]): boolean => {
  if (trends.length < 2) return false;
  const first = trends[0].callsiteCount;
  const last = trends[trends.length - 1].callsiteCount;
  if (first === 0) return false;
  return last < first * 0.8;
};

const computeIsSingleConsumer = (
  callsites: readonly Callsite[],
  repoRoot: string,
): boolean => {
  if (callsites.length === 0) return true;
  const packages = new Set(callsites.map(c => topLevelPackage(c.usedInFile, repoRoot)));
  return packages.size === 1;
};

const isDeprecatedOrTestConsumer = (callsite: Callsite): boolean =>
  callsite.isTestFile ||
  callsite.usedInFile.toLowerCase().includes('deprecated') ||
  callsite.usedInFile.toLowerCase().includes('legacy');

export const computeRemovalConfidence = (history: SymbolHistory): number => {
  const { callsiteHistory, usageTrends, isDecreasing } = history;
  const currentCount = callsiteHistory.length;

  if (currentCount === 0) return 0.95;

  const onlyDeprecatedConsumers =
    currentCount > 0 && callsiteHistory.every(e => isDeprecatedOrTestConsumer(e.callsite));

  const decreasingPeriods = usageTrends.length >= 3
    ? countDecreasingPeriods(usageTrends)
    : 0;

  if ((isDecreasing && decreasingPeriods >= 3) || onlyDeprecatedConsumers) return 0.85;
  if (isDecreasing) return 0.6;
  return 0.2;
};

const countDecreasingPeriods = (trends: readonly UsageTrend[]): number => {
  let count = 0;
  for (let i = 1; i < trends.length; i++) {
    if (trends[i].callsiteCount < (trends[i - 1]?.callsiteCount ?? 0)) count++;
  }
  return count;
};

const buildSymbolHistory = async (
  symbol: ExportedSymbol,
  callsites: readonly Callsite[],
  repoRoot: string,
  periodDays: number,
  periods: number,
): Promise<SymbolHistory> => {
  const [callsiteHistory, usageTrends] = await Promise.all([
    buildCallsiteHistory(callsites, repoRoot),
    buildUsageTrends(symbol.name, periodDays, periods, repoRoot),
  ]);

  const isDecreasing = computeIsDecreasing(usageTrends);
  const isSingleConsumer = computeIsSingleConsumer(callsites, repoRoot);
  const partialHistory: Omit<SymbolHistory, 'removalConfidence'> = {
    symbol,
    callsiteHistory,
    usageTrends,
    isDecreasing,
    isSingleConsumer,
  };

  const removalConfidence = computeRemovalConfidence({
    ...partialHistory,
    removalConfidence: 0,
  });

  return { ...partialHistory, removalConfidence };
};

export const analyzeHistory = async (
  callsiteMap: CallsiteMap,
  repoRoot: string,
  options: AnalyzeOptions = {},
): Promise<ReadonlyMap<string, SymbolHistory>> => {
  const periodDays = options.periodDays ?? 30;
  const periods = options.periods ?? 6;

  const result = new Map<string, SymbolHistory>();

  await Promise.all(
    Array.from(callsiteMap.entries()).map(async ([key, callsites]) => {
      if (callsites.length === 0) return;

      // Derive a minimal ExportedSymbol from the callsite data
      const firstCallsite = callsites[0];
      const symbol: ExportedSymbol = {
        name: firstCallsite.symbolName,
        filePath: firstCallsite.importedFrom,
        kind: 'function',
        lineNumber: 0,
        isReExport: false,
        sourceFile: firstCallsite.importedFrom,
      };

      const history = await buildSymbolHistory(
        symbol,
        callsites,
        repoRoot,
        periodDays,
        periods,
      );
      result.set(key, history);
    }),
  );

  return result;
};
