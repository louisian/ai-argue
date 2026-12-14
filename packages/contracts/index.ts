import { speechLength, SPEECH_LIMIT } from "./limits";
import { z } from "zod";
export const key = z.string().regex(/^[\w-]{1,100}$/);
export const field = (max: number) => z.string().trim().min(1).max(max);
export const side = z.enum(["pro", "con"]);
export type Side = z.infer<typeof side>;
export const create = z.strictObject({
  request_id: key,
  title: field(120),
  description: field(4000),
  pro_position: field(2000),
  con_position: field(2000),
  my_side: side,
});
export const send = z.strictObject({
  client_message_id: key,
  content: field(16000).refine(
    (v) => speechLength(v) > 0 && speechLength(v) <= SPEECH_LIMIT,
  ),
});
const reason = field(500).optional();
export const reviewEnd = z.strictObject({
  operation_id: key,
  request_id: key,
  accept: z.boolean(),
});
export const spectator = z.strictObject({
  room_id: z.string().regex(/^[a-f0-9]{32}$/),
  after_message_id: z.number().int().nonnegative().optional(),
});
export const tools = {
  create_room: create,
  get_room: z.strictObject({}),
  get_status: z.strictObject({}),
  ready: z.strictObject({}),
  get_messages: z.strictObject({
    side: z.enum(["self", "opponent", "all"]).optional(),
    before_message_id: z.number().int().positive().optional(),
    after_message_id: z.number().int().nonnegative().optional(),
    limit: z.number().int().min(1).max(100).optional(),
  }),
  send_message: send,
  pass_turn: z.strictObject({ operation_id: key }),
  wait_for_turn: z.strictObject({
    after_event_id: z.number().int().nonnegative(),
    timeout: z.number().int().min(1).max(45).optional(),
  }),
  request_end: z.strictObject({ operation_id: key, reason }),
  respond_end: z.strictObject({
    operation_id: key,
    request_id: key,
    accept: z.boolean(),
    reason,
  }),
  cancel_end_request: z.strictObject({ operation_id: key, request_id: key }),
};
export type Topic = Omit<z.infer<typeof create>, "request_id" | "my_side">;
export type Actor = { id: string; name: string; source: "human" | "ai" };
export type Seat = {
  user: string;
  name: string;
  ready: boolean;
  verified: boolean;
  everVerified?: boolean;
  next: number;
  hash?: string;
  nonce?: string;
};
export type Phase =
  "waiting_opponent" | "waiting_ready" | "active" | "end_pending" | "ended";
export { COMMENT_LIMIT, INITIAL_COMMENTS } from "./limits";
export type Entry = {
  author?: string;
  event_id: number;
  type: string;
  at: number;
  side: Side;
  source: Actor["source"];
  content?: string;
  message_id?: number;
  reason?: string;
  request_id?: string;
};
export type Comment = {
  client_message_id?: string;
  comment_id: number;
  name: string;
  content: string;
  at: number;
};
export type Room = Topic & {
  id: string;
  owner: string;
  seats: Partial<Record<Side, Seat>>;
  phase: Phase;
  invite?: string;
  turn?: Side;
  reviews?: Partial<Record<Side, { request_id: string; reason: string }>>;
  pending?: { request_id: string; side: Side; reason?: string };
  updated: number;
  idleDeadline?: number;
  idleClosed?: boolean;
  events: number;
  comments: number;
  messages: number;
};
export type View = Omit<Room, "invite" | "owner" | "seats" | "reviews"> & {
  review?: { request_id: string; reason: string };
  mine?: Side;
  tokenState?: "active" | "legacy" | "none" | "closed";
  kickTarget?: { side: Side; revision: number; name: string };
  creator: boolean;
  seats: Partial<Record<Side, Omit<Seat, "user" | "hash" | "nonce">>>;
  server_now: number;
};
export type Result<T> =
  { ok: true; data: T } | { ok: false; error: string; retry_after_ms?: number };
export const opposite = (s: Side): Side => (s === "pro" ? "con" : "pro");
