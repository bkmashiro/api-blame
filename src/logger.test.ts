import { createLogger, type LogLevel } from './logger.js';

// Capture stderr writes
function captureStderr(fn: () => void): string {
  const chunks: string[] = [];
  const original = process.stderr.write.bind(process.stderr);
  process.stderr.write = (chunk: unknown) => {
    chunks.push(String(chunk));
    return true;
  };
  try {
    fn();
  } finally {
    process.stderr.write = original;
  }
  return chunks.join('');
}

describe('createLogger', () => {
  const originalNodeEnv = process.env['NODE_ENV'];

  afterEach(() => {
    if (originalNodeEnv === undefined) {
      delete process.env['NODE_ENV'];
    } else {
      process.env['NODE_ENV'] = originalNodeEnv;
    }
  });

  describe('output format', () => {
    it('writes [INFO] tag with message', () => {
      process.env['NODE_ENV'] = 'production';
      const log = createLogger({ level: 'info' });
      const out = captureStderr(() => log.info('hello world'));
      expect(out).toBe('[INFO] hello world\n');
    });

    it('includes prefix when provided', () => {
      process.env['NODE_ENV'] = 'production';
      const log = createLogger({ level: 'info', prefix: 'git' });
      const out = captureStderr(() => log.info('cloning'));
      expect(out).toBe('[INFO] git: cloning\n');
    });

    it('appends JSON meta when provided', () => {
      process.env['NODE_ENV'] = 'production';
      const log = createLogger({ level: 'info' });
      const out = captureStderr(() => log.info('found', { count: 3 }));
      expect(out).toBe('[INFO] found {"count":3}\n');
    });

    it('omits meta when undefined', () => {
      process.env['NODE_ENV'] = 'production';
      const log = createLogger({ level: 'info' });
      const out = captureStderr(() => log.info('plain'));
      expect(out).not.toContain('{');
    });

    it('uses uppercase level tag', () => {
      process.env['NODE_ENV'] = 'production';
      const log = createLogger({ level: 'debug' });
      const out = captureStderr(() => log.debug('trace'));
      expect(out).toMatch(/^\[DEBUG\]/);
    });
  });

  describe('log level filtering', () => {
    it('suppresses debug when level is info', () => {
      process.env['NODE_ENV'] = 'production';
      const log = createLogger({ level: 'info' });
      const out = captureStderr(() => log.debug('hidden'));
      expect(out).toBe('');
    });

    it('suppresses debug and info when level is warn', () => {
      process.env['NODE_ENV'] = 'production';
      const log = createLogger({ level: 'warn' });
      const debugOut = captureStderr(() => log.debug('hidden'));
      const infoOut = captureStderr(() => log.info('also hidden'));
      expect(debugOut).toBe('');
      expect(infoOut).toBe('');
    });

    it('passes warn through when level is warn', () => {
      process.env['NODE_ENV'] = 'production';
      const log = createLogger({ level: 'warn' });
      const out = captureStderr(() => log.warn('visible'));
      expect(out).toContain('visible');
    });

    it('passes error through at every level', () => {
      process.env['NODE_ENV'] = 'production';
      const levels: LogLevel[] = ['debug', 'info', 'warn', 'error'];
      for (const level of levels) {
        const log = createLogger({ level });
        const out = captureStderr(() => log.error('boom'));
        expect(out).toContain('boom');
      }
    });
  });

  describe('stderr, not stdout', () => {
    it('writes to stderr and not stdout', () => {
      process.env['NODE_ENV'] = 'production';
      const stderrChunks: string[] = [];
      const stdoutChunks: string[] = [];

      const originalStderr = process.stderr.write.bind(process.stderr);
      const originalStdout = process.stdout.write.bind(process.stdout);

      process.stderr.write = (chunk: unknown) => { stderrChunks.push(String(chunk)); return true; };
      process.stdout.write = (chunk: unknown) => { stdoutChunks.push(String(chunk)); return true; };

      try {
        const log = createLogger({ level: 'info' });
        log.info('should be stderr');
      } finally {
        process.stderr.write = originalStderr;
        process.stdout.write = originalStdout;
      }

      expect(stderrChunks.join('')).toContain('should be stderr');
      expect(stdoutChunks.join('')).toBe('');
    });
  });

  describe('NODE_ENV=test suppression', () => {
    it('suppresses debug in test environment', () => {
      process.env['NODE_ENV'] = 'test';
      const log = createLogger({ level: 'debug' });
      const out = captureStderr(() => log.debug('suppressed'));
      expect(out).toBe('');
    });

    it('suppresses info in test environment', () => {
      process.env['NODE_ENV'] = 'test';
      const log = createLogger({ level: 'debug' });
      const out = captureStderr(() => log.info('suppressed'));
      expect(out).toBe('');
    });

    it('suppresses warn in test environment', () => {
      process.env['NODE_ENV'] = 'test';
      const log = createLogger({ level: 'debug' });
      const out = captureStderr(() => log.warn('suppressed'));
      expect(out).toBe('');
    });

    it('still emits error in test environment', () => {
      process.env['NODE_ENV'] = 'test';
      const log = createLogger({ level: 'debug' });
      const out = captureStderr(() => log.error('must surface'));
      expect(out).toContain('must surface');
    });

    it('error output respects level filter even in test env', () => {
      process.env['NODE_ENV'] = 'test';
      // error level is always >= any min level, so it always passes
      const log = createLogger({ level: 'error' });
      const out = captureStderr(() => log.error('still shown'));
      expect(out).toContain('still shown');
    });
  });
});
