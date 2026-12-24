type Level = 'debug' | 'info' | 'warn' | 'error';
const ORDER: Record<Level, number> = { debug: 10, info: 20, warn: 30, error: 40 };
const SECRET_KEY = /pass|secret|token|authorization|cookie|credential/i;

export function redact(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(redact);
  if (value === null || typeof value !== 'object') return value;
  return Object.fromEntries(
    Object.entries(value).map(([k, v]) => [k, SECRET_KEY.test(k) ? '[redacted]' : redact(v)]),
  );
}

export type Logger = Record<Level, (message: string, fields?: Record<string, unknown>) => void>;

export function createLogger(
  min: Level = 'info',
  write: (line: string) => void = (l) => void process.stderr.write(l + '\n'),
): Logger {
  const at = (level: Level) => (message: string, fields: Record<string, unknown> = {}) => {
    if (ORDER[level] < ORDER[min]) return;
    write(JSON.stringify({ ...(redact(fields) as object), time: new Date().toISOString(), level, message }));
  };
  return { debug: at('debug'), info: at('info'), warn: at('warn'), error: at('error') };
}
