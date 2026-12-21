import type { Session, MapResult } from "../domain/session";
export interface SessionStore {
  sessions(): Session[];
  latest(id: string): Session | undefined;
  write(session: Session, undo?: Session): void;
  undo(id: string): Session | undefined;
  changes(
    id: string,
    since: number,
  ): { revision: number; topic: string; topics: string[] }[];
}
export interface ThreadGateway {
  threads(): Promise<{ id: string; title: string }[]>;
  ask(
    session: Session,
    target: string,
    text: string,
    reply?: boolean,
  ): Promise<MapResult>;
  signal(
    id: string,
    message: string,
    claim?: () => boolean,
    main?: string,
  ): Promise<string>;
}
export type ThreadActivity = {
  id: string;
  title: string;
  parent: string | null;
  status: string;
  link?: string;
};
export type ActivityReader = (ids: string[]) => ThreadActivity[] | null;
