import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { dataFolder } from "./sqlite";

export function sharedFiles() {
  const folder = dataFolder();
  mkdirSync(`${folder}/paths`, { recursive: true, mode: 0o700 });
  const save = (name: string, text: string) => {
    const file = `${folder}/${name}.json`;
    if (existsSync(file) && readFileSync(file, "utf8") === text) return;
    writeFileSync(`${file}.new`, text, { mode: 0o600 });
    renameSync(`${file}.new`, file);
  };
  return {
    path: (thread: string, text: string) =>
      save(`paths/${encodeURIComponent(thread)}`, text),
    waiting: (text: string) => save("waiting", text),
    projects: (text: string) => save("projects", text),
  };
}
