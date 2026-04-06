import { z } from 'zod';
import type { SymbolHistory } from '../git/history-analyzer.js';

const callsiteSchema = z.object({
  file: z.string(),
  line: z.number(),
  author: z.string(),
  email: z.string(),
  introducedCommit: z.string(),
  introducedDate: z.string(),
});

const trendSchema = z.object({
  period: z.string(),
  count: z.number(),
});

const symbolSchema = z.object({
  name: z.string(),
  file: z.string(),
  kind: z.enum(['function', 'class', 'type', 'const', 'interface', 'enum']),
  blastRadius: z.number(),
  removalConfidence: z.number(),
  isDecreasing: z.boolean(),
  isSingleConsumer: z.boolean(),
  callsites: z.array(callsiteSchema),
  trends: z.array(trendSchema),
});

const reportSchema = z.object({
  generatedAt: z.string(),
  totalExports: z.number(),
  symbols: z.array(symbolSchema),
});

type ReportSymbol = z.infer<typeof symbolSchema>;

const toReportSymbol = (history: SymbolHistory): ReportSymbol => ({
  name: history.symbol.name,
  file: history.symbol.filePath,
  kind: history.symbol.kind,
  blastRadius: history.callsiteHistory.length,
  removalConfidence: history.removalConfidence,
  isDecreasing: history.isDecreasing,
  isSingleConsumer: history.isSingleConsumer,
  callsites: history.callsiteHistory.map(entry => ({
    file: entry.callsite.usedInFile,
    line: entry.callsite.lineNumber,
    author: entry.introducedBy.author,
    email: entry.introducedBy.email,
    introducedCommit: entry.introducedBy.shortHash,
    introducedDate: entry.introducedBy.date.toISOString(),
  })),
  trends: history.usageTrends.map(trend => ({
    period: trend.periodStart.toISOString().slice(0, 10),
    count: trend.callsiteCount,
  })),
});

export const generateJsonReport = (histories: ReadonlyMap<string, SymbolHistory>): string => {
  const symbols = Array.from(histories.values())
    .map(toReportSymbol)
    .sort((a, b) => b.removalConfidence - a.removalConfidence);

  const report = reportSchema.parse({
    generatedAt: new Date().toISOString(),
    totalExports: histories.size,
    symbols,
  });

  return JSON.stringify(report, null, 2);
};
