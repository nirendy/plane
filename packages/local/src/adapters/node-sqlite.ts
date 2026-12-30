import { DatabaseSync, type SQLInputValue } from "node:sqlite";

export class Database extends DatabaseSync {
  constructor(path: string, options?: { readonly: boolean }) {
    super(path, { readOnly: options?.readonly ?? false });
  }

  run(sql: string, args: SQLInputValue[] = []) {
    this.prepare(sql).run(...args);
  }

  query(sql: string) {
    const statement = this.prepare(sql);
    return Object.assign(statement, {
      values: (...args: SQLInputValue[]) =>
        statement.all(...args).map(Object.values),
    });
  }

  transaction<A extends unknown[], T>(write: (...args: A) => T) {
    const start =
      (mode: string) =>
      (...args: A) => {
        if (this.isTransaction) return write(...args);
        this.exec(mode);
        try {
          const result = write(...args);
          this.exec("COMMIT");
          return result;
        } catch (error) {
          if (this.isTransaction) this.exec("ROLLBACK");
          throw error;
        }
      };
    return Object.assign(start("BEGIN"), {
      immediate: start("BEGIN IMMEDIATE"),
    });
  }
}
