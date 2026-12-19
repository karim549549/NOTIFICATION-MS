export interface DatabaseError {
  code: string;
  constraint?: string;
}

const SQL_STATE = /^[0-9A-Z]{5}$/;

export function databaseErrorOf(error: unknown): DatabaseError | undefined {
  let current = error;
  while (current instanceof Error) {
    const { code, constraint, severity } = current as Error & {
      code?: unknown;
      constraint?: string;
      severity?: unknown;
    };
    if (typeof code === 'string' && SQL_STATE.test(code) && severity) {
      return { code, constraint };
    }
    current = (current as Error & { cause?: unknown }).cause;
  }
  return undefined;
}
