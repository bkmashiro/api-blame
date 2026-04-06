export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

export interface Logger {
  debug(msg: string, meta?: Record<string, unknown>): void;
  info(msg: string, meta?: Record<string, unknown>): void;
  warn(msg: string, meta?: Record<string, unknown>): void;
  error(msg: string, meta?: Record<string, unknown>): void;
}

const LOG_LEVEL_ORDER: Record<LogLevel, number> = {
  debug: 0,
  info: 1,
  warn: 2,
  error: 3,
};

const isTestEnv = (): boolean => process.env['NODE_ENV'] === 'test';

function formatLine(level: LogLevel, prefix: string | undefined, msg: string, meta?: Record<string, unknown>): string {
  const tag = `[${level.toUpperCase()}]`;
  const prefixPart = prefix ? ` ${prefix}:` : '';
  const metaPart = meta !== undefined ? ` ${JSON.stringify(meta)}` : '';
  return `${tag}${prefixPart} ${msg}${metaPart}\n`;
}

export function createLogger(options: { level: LogLevel; prefix?: string }): Logger {
  const { level, prefix } = options;
  const minOrder = LOG_LEVEL_ORDER[level];

  function log(msgLevel: LogLevel, msg: string, meta?: Record<string, unknown>): void {
    if (isTestEnv() && msgLevel !== 'error') return;
    if (LOG_LEVEL_ORDER[msgLevel] < minOrder) return;
    process.stderr.write(formatLine(msgLevel, prefix, msg, meta));
  }

  return {
    debug: (msg, meta) => log('debug', msg, meta),
    info: (msg, meta) => log('info', msg, meta),
    warn: (msg, meta) => log('warn', msg, meta),
    error: (msg, meta) => log('error', msg, meta),
  };
}

function resolveDefaultLevel(): LogLevel {
  const raw = process.env['LOG_LEVEL'];
  if (raw === 'debug' || raw === 'info' || raw === 'warn' || raw === 'error') return raw;
  return 'info';
}

export const logger: Logger = createLogger({ level: resolveDefaultLevel() });
