import type { Helper } from "@plane/domain/marks";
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
export type EndedTurn = { thread: string; until: string };
export type HelperReader = (threads: string[]) => Helper[];
export type LastHeard = (turn: EndedTurn) => string | null;
export interface ReadingLog {
  until(this: void, thread: string): string;
  save(this: void, turn: EndedTurn): void;
}
export type Said = { who: "user" | "agent"; text: string };
export type TurnReader = (turn: EndedTurn, after: string) => Said[];
export type SmallModel = (prompt: string, schema: object) => Promise<unknown>;
export type ProjectList = () => Promise<string[]>;
