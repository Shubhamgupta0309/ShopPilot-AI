const REDACT_KEYS = new Set([
  'password',
  'passwordHash',
  'secret',
  'token',
  'accessToken',
  'refreshToken',
  'apiKey',
  'encryptedSecrets',
  'authorization',
]);

export function redactSensitive(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(redactSensitive);
  }
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = REDACT_KEYS.has(k) ? '[REDACTED]' : redactSensitive(v);
    }
    return out;
  }
  return value;
}

export function createLogger(service: string) {
  const write = (level: 'info' | 'warn' | 'error' | 'debug', msg: string, meta?: unknown) => {
    const entry = {
      ts: new Date().toISOString(),
      level,
      service,
      msg,
      ...(meta !== undefined ? { meta: redactSensitive(meta) } : {}),
    };
    const line = JSON.stringify(entry);
    if (level === 'error') {
      console.error(line);
    } else if (level === 'warn') {
      console.warn(line);
    } else {
      console.log(line);
    }
  };

  return {
    info: (msg: string, meta?: unknown) => write('info', msg, meta),
    warn: (msg: string, meta?: unknown) => write('warn', msg, meta),
    error: (msg: string, meta?: unknown) => write('error', msg, meta),
    debug: (msg: string, meta?: unknown) => write('debug', msg, meta),
  };
}
