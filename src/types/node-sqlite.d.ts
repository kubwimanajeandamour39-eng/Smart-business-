declare module 'node:sqlite' {
  export type SQLInputValue = string | number | bigint | Uint8Array | null;

  export interface RunResult {
    changes: number | bigint;
    lastInsertRowid: number | bigint;
  }

  export class StatementSync {
    run(...params: SQLInputValue[]): RunResult;
    get(...params: SQLInputValue[]): Record<string, any> | undefined;
    all(...params: SQLInputValue[]): Record<string, any>[];
  }

  export class DatabaseSync {
    constructor(location: string, options?: { open?: boolean; readOnly?: boolean });
    exec(sql: string): void;
    prepare(sql: string): StatementSync;
    close(): void;
  }
}
