import { mkdirSync, renameSync, writeFileSync } from "node:fs";
import { dataFolder } from "./sqlite";

export function sharedFiles() {
  const folder = dataFolder();
  mkdirSync(`${folder}/paths`, { recursive: true, mode: 0o700 });
  const save = (name: string, text: string) => {
    const file = `${folder}/${name}.json`;
    writeFileSync(`${file}.new`, text, { mode: 0o600 });
    renameSync(`${file}.new`, file);
  };
  return {
    path: (thread: string, text: string) =>
      save(`paths/${encodeURIComponent(thread)}`, text),
    consultations: (text: string) => save("consultations", text),
    waiting: (text: string) => save("waiting", text),
    projects: (text: string) => save("projects", text),
  };
}
