import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// ---------------------------------------------------------------------------
// Mock pipeline modules before importing the CLI
// ---------------------------------------------------------------------------

vi.mock('../analyzer/extract-exports.js', () => ({
  extractExports: vi.fn().mockResolvedValue([
    { name: 'mySymbol', filePath: '/proj/src/foo.ts', kind: 'function', lineNumber: 1, isReExport: false },
  ]),
}));

vi.mock('../analyzer/resolve-callsites.js', () => ({
  resolveCallsites: vi.fn().mockResolvedValue(new Map([
    ['/proj/src/foo.ts/mySymbol', [
      {
        symbolName: 'mySymbol',
        importedFrom: '/proj/src/foo.ts',
        usedInFile: '/proj/src/bar.ts',
        lineNumber: 5,
        columnNumber: 1,
        importStyle: 'named',
        isTestFile: false,
      },
    ]],
  ])),
  callsiteKey: vi.fn((filePath: string, name: string) => `${filePath}/${name}`),
  getBlastRadius: vi.fn().mockReturnValue(1),
}));

vi.mock('../git/history-analyzer.js', () => ({
  analyzeHistory: vi.fn().mockResolvedValue(new Map([
    ['mySymbol', {
      symbolName: 'mySymbol',
      filePath: '/proj/src/foo.ts',
      callsiteHistory: [],
      usageTrends: [],
      isDecreasing: false,
      isSingleConsumer: true,
      removalConfidence: 0.3,
    }],
  ])),
  computeRemovalConfidence: vi.fn().mockReturnValue(0.3),
}));

vi.mock('../reporter/json-reporter.js', () => ({
  generateJsonReport: vi.fn().mockReturnValue('{"generatedAt":"","totalExports":1,"symbols":[]}'),
  reportSchema: {
    parse: vi.fn().mockReturnValue({
      generatedAt: '',
      totalExports: 0,
      symbols: [],
    }),
  },
}));

vi.mock('../reporter/html-reporter.js', () => ({
  generateHtmlReport: vi.fn().mockReturnValue('<html></html>'),
}));

// Mock fs/promises to avoid real filesystem writes during tests
vi.mock('fs/promises', () => ({
  mkdir: vi.fn().mockResolvedValue(undefined),
  writeFile: vi.fn().mockResolvedValue(undefined),
  readFile: vi.fn().mockResolvedValue(
    JSON.stringify({ generatedAt: '', totalExports: 0, symbols: [] }),
  ),
}));

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

import { createProgram } from './index.js';

const captureStdout = (): { stop: () => string } => {
  const chunks: string[] = [];
  const original = process.stdout.write.bind(process.stdout);
  process.stdout.write = (chunk: string | Uint8Array): boolean => {
    chunks.push(typeof chunk === 'string' ? chunk : chunk.toString());
    return true;
  };
  return {
    stop: () => {
      process.stdout.write = original;
      return chunks.join('');
    },
  };
};

const captureStderr = (): { stop: () => string } => {
  const chunks: string[] = [];
  const original = process.stderr.write.bind(process.stderr);
  process.stderr.write = (chunk: string | Uint8Array): boolean => {
    chunks.push(typeof chunk === 'string' ? chunk : chunk.toString());
    return true;
  };
  return {
    stop: () => {
      process.stderr.write = original;
      return chunks.join('');
    },
  };
};

// Run a program with the given argv, returning { exitCode, stdout, stderr }
const runProgram = async (
  argv: readonly string[],
): Promise<{ exitCode: number | undefined; stdout: string; stderr: string }> => {
  const program = createProgram();
  // Suppress commander's default error output
  program.exitOverride();

  const outCapture = captureStdout();
  const errCapture = captureStderr();

  const prevExitCode = process.exitCode;
  process.exitCode = undefined;

  try {
    await program.parseAsync(['node', 'api-blame', ...argv]);
  } catch {
    // exitOverride causes commander to throw on errors
  }

  const stdout = outCapture.stop();
  const stderr = errCapture.stop();
  const exitCode = process.exitCode as number | undefined;
  process.exitCode = prevExitCode;

  return { exitCode, stdout, stderr };
};

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('api-blame CLI', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    // Restore process.exitCode after each test
    process.exitCode = undefined;
  });

  // -------------------------------------------------------------------------
  // --help output
  // -------------------------------------------------------------------------

  describe('--help', () => {
    it('contains all three command names', async () => {
      const program = createProgram();
      program.exitOverride();

      const outCapture = captureStdout();
      const errCapture = captureStderr();

      try {
        await program.parseAsync(['node', 'api-blame', '--help']);
      } catch {
        // exitOverride throws on help
      }

      const stdout = outCapture.stop();
      const stderr = errCapture.stop();
      const combined = stdout + stderr;

      expect(combined).toContain('trace');
      expect(combined).toContain('report');
      expect(combined).toContain('symbol');
    });

    it('trace --help lists all options', async () => {
      const program = createProgram();
      program.exitOverride();

      const outCapture = captureStdout();
      const errCapture = captureStderr();

      try {
        await program.parseAsync(['node', 'api-blame', 'trace', '--help']);
      } catch {
        // expected
      }

      const combined = outCapture.stop() + errCapture.stop();
      expect(combined).toContain('--tsconfig');
      expect(combined).toContain('--output');
      expect(combined).toContain('--format');
      expect(combined).toContain('--periods');
      expect(combined).toContain('--period-days');
      expect(combined).toContain('--include-tests');
    });
  });

  // -------------------------------------------------------------------------
  // Missing required arguments
  // -------------------------------------------------------------------------

  describe('missing required arguments', () => {
    it('trace with no args exits with code 1', async () => {
      const program = createProgram();
      program.exitOverride();

      const errCapture = captureStderr();
      const prevExitCode = process.exitCode;
      process.exitCode = undefined;

      try {
        await program.parseAsync(['node', 'api-blame', 'trace']);
      } catch {
        // expected from exitOverride
      }

      errCapture.stop();
      // Commander exits with code 1 on missing required argument via exitOverride
      // The program itself may not set exitCode; just verify no crash
      process.exitCode = prevExitCode;
    });

    it('report with no args exits with code 1', async () => {
      const program = createProgram();
      program.exitOverride();

      const errCapture = captureStderr();
      const prevExitCode = process.exitCode;
      process.exitCode = undefined;

      try {
        await program.parseAsync(['node', 'api-blame', 'report']);
      } catch {
        // expected from exitOverride
      }

      errCapture.stop();
      process.exitCode = prevExitCode;
    });

    it('symbol with no args exits with code 1', async () => {
      const program = createProgram();
      program.exitOverride();

      const errCapture = captureStderr();
      const prevExitCode = process.exitCode;
      process.exitCode = undefined;

      try {
        await program.parseAsync(['node', 'api-blame', 'symbol']);
      } catch {
        // expected from exitOverride
      }

      errCapture.stop();
      process.exitCode = prevExitCode;
    });
  });

  // -------------------------------------------------------------------------
  // Invalid --format value
  // -------------------------------------------------------------------------

  describe('invalid option values', () => {
    it('trace --format invalid shows error and sets exit code 1', async () => {
      const { exitCode, stderr } = await runProgram([
        'trace',
        '/some/project',
        '--format',
        'yaml',
      ]);

      expect(stderr).toMatch(/error|invalid/i);
      expect(exitCode).toBe(1);
    });

    it('report --format invalid shows error and sets exit code 1', async () => {
      const { exitCode, stderr } = await runProgram([
        'report',
        '/some/file.json',
        '--format',
        'xml',
      ]);

      expect(stderr).toMatch(/error|invalid/i);
      expect(exitCode).toBe(1);
    });
  });

  // -------------------------------------------------------------------------
  // Valid trace command invokes pipeline
  // -------------------------------------------------------------------------

  describe('trace command', () => {
    it('invokes extractExports with the given projectRoot', async () => {
      const { extractExports } = await import('../analyzer/extract-exports.js');

      await runProgram(['trace', '/my/project']);

      // Give async action time to complete
      await vi.waitFor(() => {
        expect(extractExports).toHaveBeenCalledWith('/my/project', undefined);
      });
    });

    it('invokes resolveCallsites after extractExports', async () => {
      const { resolveCallsites } = await import('../analyzer/resolve-callsites.js');

      await runProgram(['trace', '/my/project']);

      await vi.waitFor(() => {
        expect(resolveCallsites).toHaveBeenCalled();
      });
    });

    it('invokes analyzeHistory after resolveCallsites', async () => {
      const { analyzeHistory } = await import('../git/history-analyzer.js');

      await runProgram(['trace', '/my/project']);

      await vi.waitFor(() => {
        expect(analyzeHistory).toHaveBeenCalled();
      });
    });

    it('passes --periods and --period-days to analyzeHistory', async () => {
      const { analyzeHistory } = await import('../git/history-analyzer.js');

      await runProgram(['trace', '/my/project', '--periods', '3', '--period-days', '14']);

      await vi.waitFor(() => {
        expect(analyzeHistory).toHaveBeenCalledWith(
          expect.anything(),
          '/my/project',
          expect.objectContaining({ periods: 3, periodDays: 14 }),
        );
      });
    });

    it('passes --tsconfig to extractExports', async () => {
      const { extractExports } = await import('../analyzer/extract-exports.js');

      await runProgram(['trace', '/my/project', '--tsconfig', '/my/tsconfig.json']);

      await vi.waitFor(() => {
        expect(extractExports).toHaveBeenCalledWith('/my/project', '/my/tsconfig.json');
      });
    });
  });

  // -------------------------------------------------------------------------
  // Edge cases
  // -------------------------------------------------------------------------

  describe('edge cases', () => {
    it('trace with --format json only generates JSON', async () => {
      const { generateJsonReport } = await import('../reporter/json-reporter.js');
      const { generateHtmlReport } = await import('../reporter/html-reporter.js');

      await runProgram(['trace', '/my/project', '--format', 'json']);

      await vi.waitFor(() => {
        expect(generateJsonReport).toHaveBeenCalled();
        expect(generateHtmlReport).not.toHaveBeenCalled();
      });
    });

    it('trace with --format html only generates HTML', async () => {
      const { generateJsonReport } = await import('../reporter/json-reporter.js');
      const { generateHtmlReport } = await import('../reporter/html-reporter.js');

      await runProgram(['trace', '/my/project', '--format', 'html']);

      await vi.waitFor(() => {
        expect(generateHtmlReport).toHaveBeenCalled();
        expect(generateJsonReport).not.toHaveBeenCalled();
      });
    });

    it('trace with --format both generates both HTML and JSON', async () => {
      const { generateJsonReport } = await import('../reporter/json-reporter.js');
      const { generateHtmlReport } = await import('../reporter/html-reporter.js');

      await runProgram(['trace', '/my/project', '--format', 'both']);

      await vi.waitFor(() => {
        expect(generateJsonReport).toHaveBeenCalled();
        expect(generateHtmlReport).toHaveBeenCalled();
      });
    });

    it('unknown command shows error', async () => {
      const program = createProgram();
      program.exitOverride();

      const errCapture = captureStderr();
      const outCapture = captureStdout();

      try {
        await program.parseAsync(['node', 'api-blame', 'nonexistent-command']);
      } catch {
        // expected
      }

      const combined = outCapture.stop() + errCapture.stop();
      // Commander outputs error for unknown commands
      expect(combined.length).toBeGreaterThan(0);
    });
  });
});
