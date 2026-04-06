export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

const LOG_LEVELS: Record<LogLevel, number> = {
  debug: 0,
  info: 1,
  warn: 2,
  error: 3,
} as const;

export type Logger = {
  readonly debug: (message: string, ...args: unknown[]) => void;
  readonly info: (message: string, ...args: unknown[]) => void;
  readonly warn: (message: string, ...args: unknown[]) => void;
  readonly error: (message: string, ...args: unknown[]) => void;
};

type LoggerOptions = {
  readonly level?: LogLevel;
  readonly prefix?: string;
};

export const createLogger = (options: LoggerOptions = {}): Logger => {
  const minLevel = LOG_LEVELS[options.level ?? 'info'];
  const prefix = options.prefix ? `[${options.prefix}] ` : '';

  const log = (level: LogLevel, message: string, ...args: unknown[]): void => {
    if (LOG_LEVELS[level] < minLevel) return;
    const formatted = `${prefix}${message}`;
    if (level === 'error' || level === 'warn') {
      process.stderr.write(`${formatted}${args.length ? ' ' + JSON.stringify(args) : ''}\n`);
    } else {
      process.stdout.write(`${formatted}${args.length ? ' ' + JSON.stringify(args) : ''}\n`);
    }
  };

  return {
    debug: (message, ...args) => log('debug', message, ...args),
    info: (message, ...args) => log('info', message, ...args),
    warn: (message, ...args) => log('warn', message, ...args),
    error: (message, ...args) => log('error', message, ...args),
  };
};

const resolveLogLevel = (): LogLevel => {
  const env = process.env['LOG_LEVEL'];
  if (env === 'debug' || env === 'info' || env === 'warn' || env === 'error') return env;
  return 'info';
};

export const logger: Logger = createLogger({ level: resolveLogLevel() });
