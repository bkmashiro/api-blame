import { describe, it, expect } from 'vitest';
import { generateHtmlReport } from './html-reporter.js';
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
    { symbolName: 'myFunc', periodStart: new Date('2024-01-01'), periodEnd: new Date('2024-01-31'), callsiteCount: 5 },
    { symbolName: 'myFunc', periodStart: new Date('2024-02-01'), periodEnd: new Date('2024-02-28'), callsiteCount: 2 },
  ],
  isDecreasing: true,
  isSingleConsumer: false,
  removalConfidence: 0.6,
  ...overrides,
});

describe('generateHtmlReport', () => {
  it('returns a string starting with <!DOCTYPE html>', () => {
    const output = generateHtmlReport(new Map());
    expect(output.trimStart()).toMatch(/^<!DOCTYPE html>/i);
  });

  it('empty map produces valid HTML with no symbol rows', () => {
    const output = generateHtmlReport(new Map());
    expect(output).toContain('<html');
    expect(output).toContain('</html>');
    // tbody should be empty — no <tr class="symbol-row"> elements in the table body
    expect(output).not.toMatch(/<tr class="symbol-row"/);
  });

  it('contains search input', () => {
    const output = generateHtmlReport(new Map());
    expect(output).toContain('id="search"');
    expect(output).toContain('type="search"');
  });

  it('contains kind filter select', () => {
    const output = generateHtmlReport(new Map());
    expect(output).toContain('id="kind-filter"');
  });

  it('contains export CSV button', () => {
    const output = generateHtmlReport(new Map());
    expect(output).toContain('id="export-csv"');
    expect(output).toContain('Export CSV');
  });

  it('contains sortable column headers', () => {
    const output = generateHtmlReport(new Map());
    expect(output).toContain('data-sort="name"');
    expect(output).toContain('data-sort="blast"');
    expect(output).toContain('data-sort="confidence"');
  });

  it('has no external CDN script or link tags', () => {
    const output = generateHtmlReport(new Map());
    // Should not reference any external URL in script src or link href
    expect(output).not.toMatch(/<script[^>]+src="https?:/);
    expect(output).not.toMatch(/<link[^>]+href="https?:/);
  });

  it('inlines CSS in a style tag', () => {
    const output = generateHtmlReport(new Map());
    expect(output).toMatch(/<style>/);
  });

  it('inlines JavaScript in a script tag without src', () => {
    const output = generateHtmlReport(new Map());
    expect(output).toMatch(/<script>/);
  });

  describe('XSS sanitization', () => {
    it('escapes < > & " in author names', () => {
      const history = makeHistory({
        callsiteHistory: [
          {
            callsite: makeCallsite(),
            introducedBy: {
              hash: 'b'.repeat(40),
              shortHash: 'bbbbbbb',
              author: '<script>alert("xss")</script>',
              email: 'evil@example.com',
              date: new Date('2024-01-01'),
              message: 'evil',
            },
            lastModifiedBy: {
              hash: 'b'.repeat(40),
              shortHash: 'bbbbbbb',
              author: '<script>alert("xss")</script>',
              email: 'evil@example.com',
              date: new Date('2024-01-01'),
              message: 'evil',
            },
          },
        ],
      });
      const output = generateHtmlReport(new Map([['myFunc', history]]));
      expect(output).not.toContain('<script>alert(');
      expect(output).toContain('&lt;script&gt;');
      // double-quotes in text content should be escaped as &quot;
      expect(output).toContain('&quot;xss&quot;');
    });

    it('escapes < > & " in file paths', () => {
      const history = makeHistory({
        symbol: makeSymbol({ filePath: '/repo/<evil>/lib.ts', name: 'evilPath' }),
        callsiteHistory: [],
      });
      const output = generateHtmlReport(new Map([['evilPath', history]]));
      expect(output).not.toContain('/repo/<evil>/lib.ts');
      expect(output).toContain('&lt;evil&gt;');
    });

    it('escapes ampersand in email addresses', () => {
      const history = makeHistory({
        callsiteHistory: [
          {
            callsite: makeCallsite(),
            introducedBy: {
              hash: 'c'.repeat(40),
              shortHash: 'ccccccc',
              author: 'Bob',
              email: 'bob&admin@example.com',
              date: new Date('2024-01-01'),
              message: 'commit',
            },
            lastModifiedBy: {
              hash: 'c'.repeat(40),
              shortHash: 'ccccccc',
              author: 'Bob',
              email: 'bob&admin@example.com',
              date: new Date('2024-01-01'),
              message: 'commit',
            },
          },
        ],
      });
      const output = generateHtmlReport(new Map([['myFunc', history]]));
      expect(output).not.toContain('bob&admin@example.com');
      expect(output).toContain('bob&amp;admin@example.com');
    });

    it('escapes double quotes in symbol names used in data attributes', () => {
      const history = makeHistory({
        symbol: makeSymbol({ name: 'func"WithQuote' }),
        callsiteHistory: [],
      });
      const output = generateHtmlReport(new Map([['func"WithQuote', history]]));
      expect(output).not.toContain('data-name="func"WithQuote"');
      expect(output).toContain('func&quot;WithQuote');
    });
  });

  describe('confidence badges', () => {
    it('uses badge-red for confidence > 0.8', () => {
      const history = makeHistory({ removalConfidence: 0.9, callsiteHistory: [] });
      const output = generateHtmlReport(new Map([['highConf', history]]));
      expect(output).toContain('badge-red');
    });

    it('uses badge-yellow for confidence between 0.4 and 0.8', () => {
      const history = makeHistory({ removalConfidence: 0.6, callsiteHistory: [] });
      const output = generateHtmlReport(new Map([['medConf', history]]));
      expect(output).toContain('badge-yellow');
    });

    it('uses badge-green for confidence < 0.4', () => {
      const history = makeHistory({ removalConfidence: 0.2, callsiteHistory: [] });
      const output = generateHtmlReport(new Map([['lowConf', history]]));
      expect(output).toContain('badge-green');
    });

    it('uses badge-yellow for confidence exactly 0.4', () => {
      const history = makeHistory({ removalConfidence: 0.4, callsiteHistory: [] });
      const output = generateHtmlReport(new Map([['boundConf', history]]));
      expect(output).toContain('badge-yellow');
    });

    it('uses badge-red for confidence exactly 0.8 (boundary above threshold)', () => {
      // confidence > 0.8 means 0.8 itself should be yellow
      const history = makeHistory({ removalConfidence: 0.8, callsiteHistory: [] });
      const output = generateHtmlReport(new Map([['boundHigh', history]]));
      expect(output).toContain('badge-yellow');
    });
  });

  describe('sparkline SVG', () => {
    it('includes inline SVG polyline for trends', () => {
      const output = generateHtmlReport(new Map([['myFunc', makeHistory()]]));
      expect(output).toContain('<svg');
      expect(output).toContain('<polyline');
      expect(output).toContain('</svg>');
    });

    it('omits sparkline SVG when there are no trends', () => {
      const history = makeHistory({ usageTrends: [], callsiteHistory: [] });
      const output = generateHtmlReport(new Map([['noTrends', history]]));
      expect(output).not.toContain('<polyline');
    });
  });

  describe('symbol rendering', () => {
    it('renders symbol name in output', () => {
      const output = generateHtmlReport(new Map([['myFunc', makeHistory()]]));
      expect(output).toContain('myFunc');
    });

    it('renders expand button when callsites exist', () => {
      const output = generateHtmlReport(new Map([['myFunc', makeHistory()]]));
      expect(output).toContain('expand-btn');
      expect(output).toContain('aria-expanded="false"');
    });

    it('omits expand button when no callsites', () => {
      const history = makeHistory({ callsiteHistory: [] });
      const output = generateHtmlReport(new Map([['noCallsites', history]]));
      // The JS string contains "expand-btn" as a selector — check no button element with that class
      expect(output).not.toMatch(/<button class="expand-btn"/);
    });

    it('shows decreasing trend indicator for decreasing symbols', () => {
      const output = generateHtmlReport(new Map([['myFunc', makeHistory({ isDecreasing: true, callsiteHistory: [] })]]));
      expect(output).toContain('↓');
    });

    it('shows stable indicator for non-decreasing symbols', () => {
      const output = generateHtmlReport(new Map([['myFunc', makeHistory({ isDecreasing: false, callsiteHistory: [] })]]));
      expect(output).toContain('→');
    });
  });
});
