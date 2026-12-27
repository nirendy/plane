import type { Session, MapResult } from "@plane/domain/session";
export interface SessionStore {
  sessions(this: void): Session[];
  latest(this: void, id: string): Session | undefined;
  write(this: void, session: Session, undo?: Session): void;
  undo(this: void, id: string): Session | undefined;
  changes(
    this: void,
    id: string,
    since: number,
  ): { revision: number; topic: string; topics: string[] }[];
}
export type SessionDiscovery = () => Promise<{ id: string; title: string }[]>;
export type ReplyRequest = {
  main: string;
  recipient: string;
  message: string;
  reply: boolean;
  phase: string;
};
export type ReplyRequester = (request: ReplyRequest) => Promise<MapResult>;
export type NotificationDelivery = (notice: {
  main: string;
  recipient: string;
  message: string;
  claim?: () => boolean;
}) => Promise<string>;
export type ThreadActivity = {
  id: string;
  title: string;
  parent: string | null;
  status: string;
  link?: string;
};
export type ActivityReader = (ids: string[]) => ThreadActivity[] | null;
export type TranscriptReader = (
  id: string,
  before: string | null,
) => {
  turns: { id: string; role: "user" | "assistant"; at: string; text: string }[];
  before: string | null;
};
export type ThreadRun = {
  title: string;
  status: string;
  end: string | null;
  heard: { id: string; at: string; count: number } | null;
};
export type ThreadReader = (id: string) => ThreadRun | null;
export interface CheckLog {
  asked(this: void, session: string, key: string): boolean;
  add(this: void, session: string, keys: string[]): void;
}
export type Said = { who: "user" | "agent"; text: string };
export type TurnReader = (thread: string, since: string) => Said[];
export type PathListener = (prompt: string) => Promise<unknown>;
export type ProjectList = () => Promise<string[]>;
