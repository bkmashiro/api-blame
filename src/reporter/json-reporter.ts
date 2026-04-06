import { z } from 'zod';
import type { SymbolHistory } from '../git/history-analyzer.js';

const callsiteSchema = z.object({
  symbolName: z.string(),
  importedFrom: z.string(),
  usedInFile: z.string(),
  lineNumber: z.number(),
  columnNumber: z.number(),
  importStyle: z.enum(['named', 'default', 'namespace', 'dynamic']),
  isTestFile: z.boolean(),
});

const trendSchema = z.object({
  symbolName: z.string(),
  periodStart: z.string(),
  periodEnd: z.string(),
  callsiteCount: z.number(),
});

const symbolReportSchema = z.object({
  name: z.string(),
  filePath: z.string(),
  blastRadius: z.number(),
  removalConfidence: z.number(),
  isDecreasing: z.boolean(),
  isSingleConsumer: z.boolean(),
  callsites: z.array(callsiteSchema),
  trends: z.array(trendSchema),
});

export const reportSchema = z.object({
  generatedAt: z.string(),
  totalExports: z.number(),
  symbols: z.array(symbolReportSchema),
});

export type Report = z.infer<typeof reportSchema>;

export const generateJsonReport = (histories: Map<string, SymbolHistory>): string => {
  const symbols = Array.from(histories.values()).map(history => ({
    name: history.symbolName,
    filePath: history.filePath,
    blastRadius: history.callsiteHistory.filter(e => !e.callsite.isTestFile).length,
    removalConfidence: history.removalConfidence,
    isDecreasing: history.isDecreasing,
    isSingleConsumer: history.isSingleConsumer,
    callsites: history.callsiteHistory.map(e => e.callsite),
    trends: history.usageTrends,
  }));

  const report = reportSchema.parse({
    generatedAt: new Date().toISOString(),
    totalExports: symbols.length,
    symbols,
  });

  return JSON.stringify(report, null, 2);
};
