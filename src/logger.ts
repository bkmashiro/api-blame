type LogLevel = 'debug' | 'info' | 'warn' | 'error';

type LogEntry = {
  readonly level: LogLevel;
  readonly message: string;
  readonly context?: Record<string, unknown>;
  readonly timestamp: string;
};

const formatEntry = (entry: LogEntry): string =>
  JSON.stringify(entry);

const log = (level: LogLevel) =>
  (message: string, context?: Record<string, unknown>): void => {
    const entry: LogEntry = {
      level,
      message,
      ...(context !== undefined ? { context } : {}),
      timestamp: new Date().toISOString(),
    };
    const output = formatEntry(entry);
    if (level === 'error' || level === 'warn') {
      process.stderr.write(output + '\n');
    } else {
      process.stdout.write(output + '\n');
    }
  };

export const logger = {
  debug: log('debug'),
  info: log('info'),
  warn: log('warn'),
  error: log('error'),
} as const;
