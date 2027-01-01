import { createHash } from "node:crypto";
import {
  closeSync,
  constants,
  existsSync,
  fstatSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import type { Review } from "./publications";
import { localEnvironment } from "./controlAccess";
import { records } from "./records";
import { dataFolder } from "./sqlite";

const filename =
  /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}\.json$/;
const minute = 60_000;
const results = () => join(dataFolder(), "control-results");
const announce = () => join(dataFolder(), "controls.json");

function publish(path: string, value: unknown) {
  const temp = `${path}.${crypto.randomUUID()}`;
  writeFileSync(temp, JSON.stringify(value), { mode: 0o600, flag: "wx" });
  try {
    renameSync(temp, path);
  } catch (error) {
    rmSync(temp, { force: true });
    throw error;
  }
}

function publishReceipt(path: string, reply: unknown) {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      publish(path, reply);
      return;
    } catch {
      if (attempt === 1) console.error("Review receipt not confirmed.");
    }
  }
}

export function heartbeat() {
  const config = records();
  const { controls } = config;
  if (!controls || !(process.env.PLANE_MAY_READ ?? config.mayRead).trim()) {
    rmSync(announce(), { force: true });
    return;
  }
  const environment = localEnvironment();
  const { inbox, devices } = controls;
  if (
    !Array.isArray(devices) ||
    !devices.every((id) => typeof id === "string" && /^[a-f0-9]{64}$/.test(id))
  )
    throw Error("Invalid device list.");
  mkdirSync(results(), { recursive: true, mode: 0o700 });
  for (const name of readdirSync(results())) {
    const path = join(results(), name);
    if (
      filename.test(name) &&
      Date.now() - lstatSync(path).mtimeMs > 10 * minute
    )
      rmSync(path, { force: true });
  }
  publish(announce(), {
    version: 1,
    inbox,
    devices,
    environment,
    expiresAt: Date.now() + 90_000,
  });
}

type Request = {
  id: string;
  thread: string;
  environment: string;
  at: number;
  action: Review | { kind: "rate" };
};

function read(path: string) {
  const fd = openSync(
    path,
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
  );
  try {
    const stat = fstatSync(fd);
    if (
      !stat.isFile() ||
      stat.nlink !== 1 ||
      stat.uid !== process.getuid?.() ||
      stat.size > 65536
    )
      return;
    return JSON.parse(readFileSync(fd, "utf8")) as {
      request: Request;
      publicKey: string;
      signature: string;
    };
  } finally {
    closeSync(fd);
  }
}

async function verified(path: string, name: string, devices: string[]) {
  const envelope = read(path);
  if (!envelope) return;
  const { request, publicKey, signature } = envelope;
  if (
    typeof request?.id !== "string" ||
    request.id + ".json" !== name ||
    typeof publicKey !== "string" ||
    typeof signature !== "string"
  )
    return;
  const raw = Buffer.from(publicKey, "base64");
  const device = createHash("sha256").update(raw).digest("hex");
  if (!devices.includes(device)) return;
  const key = await crypto.subtle.importKey(
    "raw",
    raw,
    { name: "ECDSA", namedCurve: "P-256" },
    false,
    ["verify"],
  );
  if (
    await crypto.subtle.verify(
      { name: "ECDSA", hash: "SHA-256" },
      key,
      Buffer.from(signature, "base64"),
      new TextEncoder().encode(JSON.stringify(request)),
    )
  )
    return { request, device };
  return;
}

export async function nextControl() {
  const config = records();
  if (!config.controls) return;
  const { inbox, devices } = config.controls;
  if (!Array.isArray(devices) || !devices.length) return;
  const environment = localEnvironment();
  for (const name of readdirSync(inbox)) {
    if (!filename.test(name)) continue;
    const path = join(inbox, name);
    const result = join(results(), name);
    const entry = await verified(path, name, devices).catch(() => undefined);
    if (!entry) continue;
    rmSync(path);
    const { request, device } = entry;
    if (existsSync(result)) continue;
    if (
      request.environment !== environment ||
      !Number.isSafeInteger(request.at) ||
      Math.abs(Date.now() - request.at) > 2 * minute
    ) {
      publishReceipt(result, {
        ok: false,
        message: "Wrong computer or expired request. Please try again.",
      });
      continue;
    }
    const authorized = () => {
      const current = records().controls;
      return (
        current?.inbox === inbox &&
        Array.isArray(current.devices) &&
        current.devices.includes(device) &&
        localEnvironment() === environment
      );
    };
    return {
      request,
      authorized,
      finish: (reply: unknown) => publishReceipt(result, reply),
    };
  }
  return;
}
