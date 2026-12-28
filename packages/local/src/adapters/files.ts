import { mkdirSync, renameSync, writeFileSync } from "node:fs";
import { dataFolder } from "./sqlite";

export function pathFiles() {
  const folder = `${dataFolder()}/paths`;
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  return (thread: string, view: object) => {
    const file = `${folder}/${encodeURIComponent(thread)}.json`;
    writeFileSync(`${file}.new`, JSON.stringify(view), { mode: 0o600 });
    renameSync(`${file}.new`, file);
  };
}
