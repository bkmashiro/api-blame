import { simpleGit } from 'simple-git';
import type { CallsiteMap, Callsite } from '../analyzer/resolve-callsites.js';

export type CommitInfo = {
  readonly hash: string;
  readonly shortHash: string;
  readonly author: string;
  readonly email: string;
  readonly date: string;
  readonly message: string;
};

export type CallsiteHistoryEntry = {
  readonly callsite: Callsite;
  readonly introducedBy: CommitInfo;
  readonly lastModifiedBy: CommitInfo;
};

export type UsageTrend = {
  readonly symbolName: string;
  readonly periodStart: string;
  readonly periodEnd: string;
  readonly callsiteCount: number;
};

export type SymbolHistory = {
  readonly symbolName: string;
  readonly filePath: string;
  readonly callsiteHistory: readonly CallsiteHistoryEntry[];
  readonly usageTrends: readonly UsageTrend[];
  readonly isDecreasing: boolean;
  readonly isSingleConsumer: boolean;
  readonly removalConfidence: number;
};

type AnalyzeHistoryOptions = {
  readonly periods?: number;
  readonly periodDays?: number;
};

const DEFAULT_PERIODS = 6;
const DEFAULT_PERIOD_DAYS = 30;

const computeTrends = (
  symbolName: string,
  callsiteHistory: readonly CallsiteHistoryEntry[],
  periods: number,
  periodDays: number,
): readonly UsageTrend[] => {
  const now = new Date();
  const trends: UsageTrend[] = [];

  for (let i = periods - 1; i >= 0; i--) {
    const periodEnd = new Date(now.getTime() - i * periodDays * 86_400_000);
    const periodStart = new Date(periodEnd.getTime() - periodDays * 86_400_000);

    const count = callsiteHistory.filter(entry => {
      const introducedDate = new Date(entry.introducedBy.date);
      return introducedDate <= periodEnd;
    }).length;

    trends.push({
      symbolName,
      periodStart: periodStart.toISOString(),
      periodEnd: periodEnd.toISOString(),
      callsiteCount: count,
    });
  }

  return trends;
};

export const computeRemovalConfidence = (history: SymbolHistory): number => {
  let score = 0;

  if (history.isDecreasing) score += 0.4;
  if (history.isSingleConsumer) score += 0.3;
  if (history.callsiteHistory.length === 0) score += 0.3;

  const lastTrend = history.usageTrends[history.usageTrends.length - 1];
  if (lastTrend && lastTrend.callsiteCount === 0) score += 0.2;

  return Math.min(score, 1);
};

const isDecreasingTrend = (trends: readonly UsageTrend[]): boolean => {
  if (trends.length < 2) return false;
  let decreasing = true;
  for (let i = 1; i < trends.length; i++) {
    const prev = trends[i - 1];
    const curr = trends[i];
    if (!prev || !curr) continue;
    if (curr.callsiteCount > prev.callsiteCount) {
      decreasing = false;
      break;
    }
  }
  return decreasing;
};

const uniqueConsumers = (entries: readonly CallsiteHistoryEntry[]): Set<string> =>
  new Set(entries.map(e => e.callsite.usedInFile));

export const analyzeHistory = async (
  callsiteMap: CallsiteMap,
  repoRoot: string,
  options: AnalyzeHistoryOptions = {},
): Promise<Map<string, SymbolHistory>> => {
  const periods = options.periods ?? DEFAULT_PERIODS;
  const periodDays = options.periodDays ?? DEFAULT_PERIOD_DAYS;
  const git = simpleGit(repoRoot);
  const result = new Map<string, SymbolHistory>();

  for (const [key, callsites] of callsiteMap) {
    const symbolName = callsites[0]?.symbolName ?? key.split('/').pop() ?? key;
    const filePath = callsites[0]?.importedFrom ?? '';

    const callsiteHistory: CallsiteHistoryEntry[] = [];

    for (const callsite of callsites) {
      try {
        const blameResult = await git.raw([
          'log',
          '--follow',
          '--format=%H|%h|%an|%ae|%aI|%s',
          '--',
          callsite.usedInFile,
        ]);

        const lines = blameResult.trim().split('\n').filter(Boolean);
        const parseCommit = (line: string): CommitInfo | undefined => {
          const parts = line.split('|');
          if (parts.length < 6) return undefined;
          const [hash, shortHash, author, email, date, ...messageParts] = parts;
          if (!hash || !shortHash || !author || !email || !date) return undefined;
          return { hash, shortHash, author, email, date, message: messageParts.join('|') };
        };

        const firstCommit = parseCommit(lines[lines.length - 1] ?? '');
        const lastCommit = parseCommit(lines[0] ?? '');

        if (firstCommit && lastCommit) {
          callsiteHistory.push({
            callsite,
            introducedBy: firstCommit,
            lastModifiedBy: lastCommit,
          });
        }
      } catch {
        // Skip callsites that can't be blamed (new files, etc.)
      }
    }

    const usageTrends = computeTrends(symbolName, callsiteHistory, periods, periodDays);
    const isDecreasing = isDecreasingTrend(usageTrends);
    const consumers = uniqueConsumers(callsiteHistory);
    const isSingleConsumer = consumers.size <= 1;

    const partialHistory: Omit<SymbolHistory, 'removalConfidence'> = {
      symbolName,
      filePath,
      callsiteHistory,
      usageTrends,
      isDecreasing,
      isSingleConsumer,
    };

    const removalConfidence = computeRemovalConfidence({
      ...partialHistory,
      removalConfidence: 0,
    });

    result.set(key, { ...partialHistory, removalConfidence });
  }

  return result;
};
