import {
  existsSync,
  rmSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  statSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { visible } from "./records";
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
    consulted: (thread: string, text?: string) => {
      const name = `glossary-reads/${encodeURIComponent(thread)}`;
      if (!text) return rmSync(`${folder}/${name}.json`, { force: true });
      mkdirSync(`${folder}/glossary-reads`, { recursive: true, mode: 0o700 });
      save(name, text);
    },
    allowed(thread: string, hidden: string[]) {
      return visible(
        hidden,
        readFileSync(
          `${folder}/glossary-reads/${encodeURIComponent(thread)}.json`,
          "utf8",
        ),
      );
    },
    consultations() {
      const dir = `${folder}/glossary-reads`;
      return existsSync(dir)
        ? readdirSync(dir)
            .filter((name) => name.endsWith(".json"))
            .map(
              (name) =>
                [
                  decodeURIComponent(name.slice(0, -5)),
                  statSync(`${dir}/${name}`).mtimeMs,
                ] as const,
            )
        : [];
    },
    path: (thread: string, text: string) =>
      save(`paths/${encodeURIComponent(thread)}`, text),
    consultations: (text: string) => save("consultations", text),
    glossary: (text?: string) =>
      text
        ? save("glossary", text)
        : rmSync(`${folder}/glossary.json`, { force: true }),
    waiting: (text: string) => save("waiting", text),
    projects: (text: string) => save("projects", text),
  };
}
