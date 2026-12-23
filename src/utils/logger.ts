type LogLevel = 'debug' | 'info' | 'warn' | 'error' | 'silent';

const LEVEL_WEIGHT: Record<LogLevel, number> = {
  debug: 10,
  info: 20,
  warn: 30,
  error: 40,
  silent: 100,
};

const secrets = new Set<string>();
let currentLevel: LogLevel = normalizeLevel(process.env.LOG_LEVEL);

function normalizeLevel(value: string | undefined): LogLevel {
  switch (value?.toLowerCase()) {
    case 'debug':
    case 'info':
    case 'warn':
    case 'error':
    case 'silent':
      return value.toLowerCase() as LogLevel;
    default:
      return 'info';
  }
}

export function setLogLevel(level: LogLevel): void {
  currentLevel = level;
}

export function registerSecret(value: string | undefined | null): void {
  const trimmed = value?.trim();
  if (trimmed && trimmed.length >= 6) secrets.add(trimmed);
}

export function redactText(input: string): string {
  let output = input;
  for (const secret of secrets) {
    output = output.split(secret).join('[REDACTED]');
  }
  return output
    .replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer [REDACTED]')
    .replace(/\b(sk|nvapi|sk-or|gsk|hf)[-_][A-Za-z0-9._-]{8,}\b/gi, '[REDACTED]')
    .replace(/\bAIza[0-9A-Za-z_-]{20,}\b/g, '[REDACTED]')
    .replace(/([?&](?:key|api_key|token)=)[^&\s]+/gi, '$1[REDACTED]');
}

function sanitize(value: unknown, depth = 0, seen = new WeakSet<object>()): unknown {
  if (value === null || value === undefined) return value;
  if (typeof value === 'string') return redactText(value);
  if (typeof value === 'number' || typeof value === 'boolean') return value;
  if (typeof value === 'bigint') return value.toString();
  if (value instanceof Date) return value.toISOString();
  if (value instanceof Error) {
    return {
      name: value.name,
      message: redactText(value.message),
      stack: value.stack ? redactText(value.stack) : undefined,
    };
  }
  if (typeof value !== 'object') return redactText(String(value));
  if (depth > 4) return '[MAX_DEPTH]';
  if (seen.has(value)) return '[CIRCULAR]';
  seen.add(value);
  if (Array.isArray(value)) return value.slice(0, 50).map((item) => sanitize(item, depth + 1, seen));
  const result: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
    result[key] = sanitize(entry, depth + 1, seen);
  }
  return result;
}

function write(level: Exclude<LogLevel, 'silent'>, context: string, message: string, meta?: Record<string, unknown>): void {
  if (LEVEL_WEIGHT[level] < LEVEL_WEIGHT[currentLevel]) return;
  const entry: Record<string, unknown> = {
    time: new Date().toISOString(),
    level,
    context,
    message: redactText(message),
    ...(meta ? (sanitize(meta) as Record<string, unknown>) : {}),
  };
  const line = JSON.stringify(entry);
  if (level === 'error') console.error(line);
  else if (level === 'warn') console.warn(line);
  else console.log(line);
}

export class Logger {
  constructor(private readonly context = 'veltri') {}

  child(context: string): Logger {
    return new Logger(`${this.context}:${context}`);
  }

  debug(message: string, meta?: Record<string, unknown>): void {
    write('debug', this.context, message, meta);
  }

  info(message: string, meta?: Record<string, unknown>): void {
    write('info', this.context, message, meta);
  }

  warn(message: string, meta?: Record<string, unknown>): void {
    write('warn', this.context, message, meta);
  }

  error(message: string, meta?: Record<string, unknown>): void {
    write('error', this.context, message, meta);
  }
}

export const logger = new Logger('veltri');
