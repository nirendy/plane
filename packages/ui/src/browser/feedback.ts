import { $ } from "./shared.js";
let tt: ReturnType<typeof setTimeout> | undefined;
export function toast(msg: string, err = false) {
  const el = $("#toast");
  el.textContent = msg;
  el.className = "on" + (err ? " err" : "");
  clearTimeout(tt);
  tt = setTimeout(
    () => {
      el.className = "";
    },
    err ? 4200 : 1800,
  );
}
export function dispatch(task: Promise<unknown> | undefined | null) {
  void task?.catch((error: unknown) =>
    toast(error instanceof Error ? error.message : String(error), true),
  );
}
