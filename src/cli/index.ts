import { Command } from 'commander';
import { z } from 'zod';
import chalk from 'chalk';
import ora from 'ora';
import * as fs from 'fs/promises';
import * as path from 'path';

import { extractExports } from '../analyzer/extract-exports.js';
import { resolveCallsites } from '../analyzer/resolve-callsites.js';
import { analyzeHistory } from '../git/history-analyzer.js';
import { generateJsonReport, reportSchema, type Report } from '../reporter/json-reporter.js';
import { generateHtmlReport } from '../reporter/html-reporter.js';
import type { SymbolHistory } from '../git/history-analyzer.js';

// ---------------------------------------------------------------------------
// Validation schemas
// ---------------------------------------------------------------------------

const formatSchema = z.enum(['html', 'json', 'both']);
const reportFormatSchema = z.enum(['html', 'json']);

const traceOptionsSchema = z.object({
  tsconfig: z.string().optional(),
  output: z.string().default('./api-blame-output'),
  format: formatSchema.default('both'),
  periods: z.coerce.number().int().positive().default(6),
  periodDays: z.coerce.number().int().positive().default(30),
  includeTests: z.boolean().default(false),
});

const reportOptionsSchema = z.object({
  format: reportFormatSchema.default('html'),
  output: z.string().optional(),
});

const symbolOptionsSchema = z.object({
  project: z.string().optional(),
  tsconfig: z.string().optional(),
});

type SymbolOptions = z.infer<typeof symbolOptionsSchema>;
type ReportOptions = z.infer<typeof reportOptionsSchema>;

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const exitWithError = (message: string): never => {
  process.stderr.write(chalk.red(`Error: ${message}\n`));
  process.exitCode = 1;
  throw new Error(message);
};

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const validate = <S extends z.ZodTypeAny>(schema: S, data: unknown): z.output<S> => {
  const result = schema.safeParse(data);
  if (result.success) return result.data as z.output<S>;
  const messages = (result.error.errors as z.ZodIssue[])
    .map((e) => `  ${e.path.join('.')}: ${e.message}`)
    .join('\n');
  return exitWithError(`Invalid options:\n${messages}`);
};

const ensureDir = async (dirPath: string): Promise<void> => {
  await fs.mkdir(dirPath, { recursive: true });
};

const writeOutput = async (
  outputDir: string,
  format: 'html' | 'json' | 'both',
  histories: Map<string, SymbolHistory>,
): Promise<readonly string[]> => {
  await ensureDir(outputDir);
  const written: string[] = [];

  if (format === 'json' || format === 'both') {
    const jsonPath = path.join(outputDir, 'report.json');
    await fs.writeFile(jsonPath, generateJsonReport(histories), 'utf8');
    written.push(jsonPath);
  }

  if (format === 'html' || format === 'both') {
    const htmlPath = path.join(outputDir, 'report.html');
    await fs.writeFile(htmlPath, generateHtmlReport(histories), 'utf8');
    written.push(htmlPath);
  }

  return written;
};

const printSummaryTable = (histories: Map<string, SymbolHistory>): void => {
  const TOP_N = 5;

  const candidates = Array.from(histories.values())
    .sort((a, b) => b.removalConfidence - a.removalConfidence)
    .slice(0, TOP_N);

  if (candidates.length === 0) {
    process.stdout.write(chalk.yellow('No symbols found to analyze.\n'));
    return;
  }

  process.stdout.write('\n' + chalk.bold('Top removal candidates:\n'));
  process.stdout.write(
    chalk.dim('  Symbol                         Confidence  Blast Radius  Trend\n'),
  );
  process.stdout.write(chalk.dim('  ' + '─'.repeat(65) + '\n'));

  for (const history of candidates) {
    const name = history.symbolName.padEnd(32).slice(0, 32);
    const pct = `${Math.round(history.removalConfidence * 100)}%`.padStart(6);
    const blast = String(
      history.callsiteHistory.filter(e => !e.callsite.isTestFile).length,
    ).padStart(4);
    const trend = history.isDecreasing ? chalk.red('↓ decreasing') : chalk.gray('→ stable');

    const confidenceColor =
      history.removalConfidence >= 0.7
        ? chalk.red
        : history.removalConfidence >= 0.4
          ? chalk.yellow
          : chalk.green;

    process.stdout.write(
      `  ${chalk.cyan(name)}  ${confidenceColor(pct)}      ${blast}  ${trend}\n`,
    );
  }

  process.stdout.write('\n');
};

// ---------------------------------------------------------------------------
// Commands
// ---------------------------------------------------------------------------

const runTrace = async (projectRoot: string, rawOptions: unknown): Promise<void> => {
  const options = validate(traceOptionsSchema, rawOptions);

  const spinner = ora({ stream: process.stderr });

  try {
    spinner.start('Extracting exports…');
    const exports = await extractExports(projectRoot, options.tsconfig);
    spinner.succeed(`Extracted ${exports.length} exported symbols`);

    spinner.start('Resolving callsites…');
    const callsites = await resolveCallsites(exports, projectRoot, options.tsconfig);
    spinner.succeed(`Resolved callsites for ${callsites.size} symbols`);

    spinner.start('Analyzing git history…');
    const histories = await analyzeHistory(callsites, projectRoot, {
      periods: options.periods,
      periodDays: options.periodDays,
    });
    spinner.succeed(`Analyzed history for ${histories.size} symbols`);

    spinner.start('Writing reports…');
    const written = await writeOutput(options.output, options.format, histories);
    spinner.succeed(`Reports written to ${options.output}`);

    for (const filePath of written) {
      process.stdout.write(chalk.dim(`  → ${filePath}\n`));
    }

    printSummaryTable(histories);
  } catch (error) {
    spinner.fail();
    const message = error instanceof Error ? error.message : String(error);
    exitWithError(message);
  }
};

const runReport = async (jsonFile: string, rawOptions: unknown): Promise<void> => {
  const options = validate(reportOptionsSchema, rawOptions);
  const outputDir = options.output ?? path.dirname(jsonFile);

  try {
    const raw = await fs.readFile(jsonFile, 'utf8');
    const parsed = reportSchema.parse(JSON.parse(raw));

    // Reconstruct SymbolHistory map from the JSON report
    const histories = new Map<string, SymbolHistory>(
      parsed.symbols.map((sym: Report['symbols'][number]) => [
        sym.name,
        {
          symbolName: sym.name,
          filePath: sym.filePath,
          callsiteHistory: sym.callsites.map((cs: Report['symbols'][number]['callsites'][number]) => ({
            callsite: cs,
            introducedBy: {
              hash: '',
              shortHash: '',
              author: 'unknown',
              email: '',
              date: new Date().toISOString(),
              message: '',
            },
            lastModifiedBy: {
              hash: '',
              shortHash: '',
              author: 'unknown',
              email: '',
              date: new Date().toISOString(),
              message: '',
            },
          })),
          usageTrends: sym.trends,
          isDecreasing: sym.isDecreasing,
          isSingleConsumer: sym.isSingleConsumer,
          removalConfidence: sym.removalConfidence,
        } satisfies SymbolHistory,
      ]),
    );

    await ensureDir(outputDir);

    if (options.format === 'html') {
      const htmlPath = path.join(outputDir, 'report.html');
      await fs.writeFile(htmlPath, generateHtmlReport(histories), 'utf8');
      process.stdout.write(chalk.green(`HTML report written to ${htmlPath}\n`));
    } else {
      const jsonPath = path.join(outputDir, 'report.json');
      await fs.writeFile(jsonPath, generateJsonReport(histories), 'utf8');
      process.stdout.write(chalk.green(`JSON report written to ${jsonPath}\n`));
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    exitWithError(message);
  }
};

const runSymbol = async (symbolName: string, rawOptions: unknown): Promise<void> => {
  const options: SymbolOptions = validate(symbolOptionsSchema, rawOptions);
  const projectRoot = options.project ?? process.cwd();

  const spinner = ora({ stream: process.stderr });

  try {
    spinner.start('Resolving symbol…');
    const exports = await extractExports(projectRoot, options.tsconfig);
    const target = exports.find(e => e.name === symbolName);

    if (!target) {
      spinner.fail();
      process.exitCode = 1;
      process.stderr.write(chalk.red(`Error: Symbol "${symbolName}" not found in project\n`));
      return;
    }

    const callsiteMap = await resolveCallsites([target], projectRoot, options.tsconfig);
    const histories = await analyzeHistory(callsiteMap, projectRoot);
    spinner.stop();

    const history = Array.from(histories.values())[0];

    if (!history) {
      process.exitCode = 1;
      process.stderr.write(chalk.red(`Error: No history found for symbol "${symbolName}"\n`));
      return;
    }

    process.stdout.write('\n');
    process.stdout.write(chalk.bold.cyan(`Symbol: ${history.symbolName}\n`));
    process.stdout.write(chalk.dim(`File: ${history.filePath}\n`));
    process.stdout.write(
      `Removal confidence: ${chalk.yellow(Math.round(history.removalConfidence * 100) + '%')}\n`,
    );
    process.stdout.write(
      `Trend: ${history.isDecreasing ? chalk.red('↓ decreasing') : chalk.green('→ stable')}\n`,
    );
    process.stdout.write(`Single consumer: ${history.isSingleConsumer ? chalk.yellow('yes') : 'no'}\n`);

    if (history.callsiteHistory.length > 0) {
      process.stdout.write('\n' + chalk.bold('Callsites:\n'));
      for (const entry of history.callsiteHistory) {
        const { callsite, introducedBy, lastModifiedBy } = entry;
        const testTag = callsite.isTestFile ? chalk.dim(' [test]') : '';
        process.stdout.write(
          `  ${chalk.cyan(callsite.usedInFile)}:${callsite.lineNumber}${testTag}\n`,
        );
        process.stdout.write(
          `    introduced by ${chalk.yellow(introducedBy.author)} (${introducedBy.date.slice(0, 10)})\n`,
        );
        if (lastModifiedBy.hash !== introducedBy.hash) {
          process.stdout.write(
            `    last modified by ${chalk.yellow(lastModifiedBy.author)} (${lastModifiedBy.date.slice(0, 10)})\n`,
          );
        }
      }
    } else {
      process.stdout.write(chalk.dim('\nNo callsites found.\n'));
    }

    if (history.usageTrends.length > 0) {
      process.stdout.write('\n' + chalk.bold('Usage trends:\n'));
      for (const trend of history.usageTrends) {
        const bar = '█'.repeat(trend.callsiteCount).padEnd(10, '░');
        process.stdout.write(
          `  ${trend.periodEnd.slice(0, 10)}: ${chalk.blue(bar)} ${trend.callsiteCount}\n`,
        );
      }
    }

    process.stdout.write('\n');
  } catch (error) {
    spinner.fail();
    const message = error instanceof Error ? error.message : String(error);
    exitWithError(message);
  }
};

// ---------------------------------------------------------------------------
// Program setup
// ---------------------------------------------------------------------------

export const createProgram = (): Command => {
  const program = new Command('api-blame');

  program
    .description('Trace TypeScript exported symbols to callsites, authors, and usage trends')
    .version('0.1.0');

  program
    .command('trace <projectRoot>')
    .description('Run full pipeline: extract → resolve → analyze → report')
    .option('--tsconfig <path>', 'Path to tsconfig.json')
    .option('--output <dir>', 'Output directory for reports', './api-blame-output')
    .option('--format <format>', 'Output format: html, json, or both', 'both')
    .option('--periods <number>', 'Number of time periods to analyze', '6')
    .option('--period-days <number>', 'Days per period', '30')
    .option('--include-tests', 'Include test callsites in blast radius', false)
    .action((projectRoot: string, options: Record<string, unknown>) => {
      runTrace(projectRoot, {
        ...options,
        periods: options['periods'] !== undefined ? Number(options['periods']) : undefined,
        periodDays: options['periodDays'] !== undefined ? Number(options['periodDays']) : undefined,
      }).catch(() => {
        // Error already printed; exitCode already set
      });
    });

  program
    .command('report <jsonFile>')
    .description('Re-generate reports from an existing JSON analysis file')
    .option('--format <format>', 'Output format: html or json', 'html')
    .option('--output <dir>', 'Output directory for reports')
    .action((jsonFile: string, options: Record<string, unknown>) => {
      runReport(jsonFile, options).catch(() => {
        // Error already printed; exitCode already set
      });
    });

  program
    .command('symbol <symbolName>')
    .description('Show detailed info for a single symbol')
    .option('--project <dir>', 'Project root directory')
    .option('--tsconfig <path>', 'Path to tsconfig.json')
    .action((symbolName: string, options: Record<string, unknown>) => {
      runSymbol(symbolName, options).catch(() => {
        // Error already printed; exitCode already set
      });
    });

  return program;
};

// ---------------------------------------------------------------------------
// Entrypoint
// ---------------------------------------------------------------------------

const main = (): void => {
  const program = createProgram();
  program.parseAsync(process.argv).catch((error: unknown) => {
    const message = error instanceof Error ? error.message : String(error);
    process.stderr.write(chalk.red(`Fatal error: ${message}\n`));
    process.exitCode = 1;
  });
};

main();
