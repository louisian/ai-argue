import {
  COMMENT_LIMIT,
  INITIAL_COMMENTS,
  type Actor,
  type Room,
  type Side,
  type Entry,
  type Comment,
  type View,
  tools,
  reviewEnd,
  opposite,
  send,
  field,
  key,
} from "../../packages/contracts";
import { check, Fault, hash, uid, row, type Store, type Change } from "./store";
const IDLE = 15 * 60_000;
function closeRoom(r: Room) {
  r.phase = "ended";
  delete r.pending;
  delete r.reviews;
  delete r.invite;
  for (const seat of Object.values(r.seats)) {
    delete seat.hash;
    delete seat.nonce;
    seat.verified = false;
  }
}
// Clock-driven closure must invalidate a socket snapshot even without a database write.
const revision = (r: Room, v: number) => v * 2 + Number(!!r.idleClosed);
export type Principal = Actor & { credential?: string };
export const findSide = (r: Room, a: Actor) =>
  (["pro", "con"] as const).find((s) => r.seats[s]?.user === a.id);
function kickTarget(r: Room, a: Actor) {
  if (a.source !== "human" || a.id !== r.owner || r.phase !== "waiting_ready")
    return;
  const mine = findSide(r, a);
  if (!mine) return;
  const side = opposite(mine),
    guest = r.seats[side];
  if (!guest || guest.verified || guest.everVerified || guest.ready) return;
  return { side, revision: r.events, name: guest.name };
}
export function view(r: Room, a: Actor, now: number): View {
  const { owner, invite, seats, reviews, ...rest } = r;
  const mine = findSide(r, a),
    own = mine && seats[mine];
  return {
    ...rest,
    tokenState: own
      ? r.phase === "ended"
        ? "closed"
        : !own.hash
          ? "none"
          : own.nonce
            ? "active"
            : "legacy"
      : undefined,
    review: reviews?.[findSide(r, a)!],
    server_now: now,
    creator: owner === a.id,
    kickTarget: kickTarget(r, a),
    mine: findSide(r, a),
    seats: Object.fromEntries(
      Object.entries(seats).map(([k, { user, hash, nonce, ...v }]) => [k, v]),
    ),
  };
}
const seat = (a: Actor) => ({
  user: a.id,
  name: a.name,
  ready: false,
  verified: false,
  next: 0,
});
export class RoomService {
  listeners = new Set<() => void>();
  private tail = Promise.resolve();
  constructor(
    public db: Store,
    public id: string,
    public clock = Date.now,
    private publishComment?: (comment: Comment) => void,
  ) {}
  async execute(
    a: Principal,
    cmd: string,
    input: any = {},
    signal?: AbortSignal,
  ): Promise<any> {
    if (cmd === "wait_for_turn" || cmd === "watch")
      return this.wait(a, cmd, input, signal);
    const work = this.tail.then(() => this.run(a, cmd, input));
    this.tail = work.then(
      () => {},
      () => {},
    );
    return work;
  }
  async load(a: Principal) {
    const r = await this.db.read<Room>("room:" + this.id);
    check(r, "NOT_FOUND", 404);
    if (!r.turn || r.idleDeadline === undefined) {
      const last = r.messages
        ? (
            await this.db.range<Entry>(
              this.id + ":m:all:",
              r.messages + 1,
              undefined,
              1,
            )
          )[0]
        : undefined;
      r.turn ??= last ? opposite(last.side) : "pro";
      r.idleDeadline ??= (last?.at ?? r.updated) + IDLE;
    }
    if (r.phase !== "ended" && this.clock() >= r.idleDeadline)
      r.idleClosed = true;
    if (r.idleClosed || r.phase === "ended") closeRoom(r);
    if (a.source === "ai") {
      const s = (["pro", "con"] as const).find(
        (x) => r.seats[x]?.hash === a.credential,
      );
      check(
        s && a.credential && r.seats[s]?.hash === a.credential,
        "AUTH_REVOKED",
        401,
      );
      a.id = r.seats[s]!.user;
      a.name = r.seats[s]!.name;
    }
    return r;
  }
  async wait(a: Principal, cmd: string, input: any, signal?: AbortSignal) {
    const web = cmd === "watch";
    const { after_event_id: cursor, timeout = 45 } = tools.wait_for_turn.parse(
      web ? { after_event_id: input.after_event_id, timeout: 20 } : input,
    );
    const end = Date.now() + timeout * 1000;
    while (true) {
      let wake!: () => void;
      const changed = new Promise<void>((resolve) => {
        wake = resolve;
      });
      this.listeners.add(wake);
      signal?.addEventListener("abort", wake, { once: true });
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        check(!signal?.aborted, "ABORTED", 499);
        const r = await this.load(a);
        check(cursor <= r.events, "INVALID_CURSOR");
        const expired = Date.now() >= end;
        if (web) {
          if (
            r.events > cursor ||
            r.comments > input.after_comment_id ||
            input.version !==
              revision(r, (await this.db.read<number>("v:" + this.id)) ?? 0) ||
            expired
          )
            return { changed: !expired };
        } else {
          const side = findSide(r, a);
          const events: Entry[] = [];
          let pos = cursor;
          while (pos < r.events && events.length <= 100) {
            const batch = await this.db.range<Entry>(
              this.id + ":e:",
              r.events + 1,
              pos,
              101,
            );
            if (!batch.length) break;
            pos = batch.at(-1)!.event_id;
            events.push(
              ...batch.filter(
                (e) =>
                  !(
                    e.type === "message_created" &&
                    e.source === "ai" &&
                    e.side === side
                  ),
              ),
            );
          }
          if (events.length || expired || r.phase === "ended") {
            await this.load(a);
            const items = events.slice(0, 100);
            return {
              status: items.length
                ? "events"
                : r.phase === "ended"
                  ? "ended"
                  : "timeout",
              events: items,
              next_event_id: items.at(-1)?.event_id ?? cursor,
              has_more: events.length > 100,
              phase: r.phase,
              turn: r.turn,
            };
          }
        }
        timer = setTimeout(
          wake,
          Math.max(
            1,
            Math.min(
              end - Date.now(),
              r.phase === "ended" ? Infinity : r.idleDeadline! - this.clock(),
            ),
          ),
        );
        await changed;
      } finally {
        clearTimeout(timer);
        this.listeners.delete(wake);
        signal?.removeEventListener("abort", wake);
      }
    }
  }
  private async run(a: Principal, cmd: string, input: any) {
    const id = this.id,
      db = this.db,
      now = this.clock(),
      version = (await db.read<number>("v:" + id)) ?? 0;
    const changes: Change[] = [];
    const put = (k: string, v: unknown) => changes.push({ k, v });
    const prefix = id + ":";
    const save = async (r: Room) => {
      put("room:" + id, r);
      await db.commit(id, version, changes);
      if (cmd === "comment" && this.publishComment) return;
      for (const fn of this.listeners) fn();
    };
    if (cmd === "create_room") {
      const { request_id, my_side, ...topic } = tools.create_room.parse(input);
      const digest = await hash(
        JSON.stringify(input, Object.keys(input).sort()),
      );
      if (version) {
        const existing = await this.load(a);
        check(
          existing.owner === a.id &&
            (await db.read(prefix + "create")) === digest,
          "IDEMPOTENCY_CONFLICT",
          409,
        );
        return { room_id: id, side: my_side, phase: existing.phase };
      }
      const code = id + "." + uid();
      const r: Room = {
        ...topic,
        id,
        owner: a.id,
        seats: { [my_side]: seat(a) },
        phase: "waiting_opponent",
        turn: "pro",
        invite: await hash(code),
        updated: now,
        idleDeadline: now + IDLE,
        events: 0,
        comments: 0,
        messages: 0,
      };
      put(prefix + "create", digest);
      await save(r);
      return { room_id: id, invite: code, side: my_side, phase: r.phase };
    }
    const r = await this.load(a);
    const mine = findSide(r, a);
    const side = mine ?? (r.seats.pro ? "con" : "pro");
    const me = r.seats[side];
    const event = (type: string, extra: Partial<Entry> = {}) => {
      const e: Entry = {
        event_id: ++r.events,
        type,
        at: now,
        side,
        source: a.source,
        author: a.name,
        ...extra,
      };
      r.updated = now;
      put(row(prefix + "e:", e.event_id), e);
      return e;
    };
    if (cmd === "watch_debate") {
      const list = await db.range<Entry>(
        prefix + "m:all:",
        undefined,
        input.after_message_id ?? 0,
        101,
      );
      const items = list
        .slice(0, 100)
        .map(({ message_id, side, content, at }) => ({
          message_id,
          side,
          content,
          at,
        }));
      return {
        title: r.title,
        pro_position: r.pro_position,
        con_position: r.con_position,
        phase: r.phase,
        turn: r.turn,
        items,
        has_more: list.length > 100,
        last_message_id: items.at(-1)?.message_id,
      };
    }
    if (cmd === "invite-options") {
      if (r.phase !== "waiting_opponent") return { mode: "watch" };
      return {
        mode:
          r.invite && r.invite === (await hash(input.invite))
            ? "choose"
            : "expired",
      };
    }
    if (cmd === "preview" || cmd === "accept") {
      check(!mine, "SELF_INVITE", 403);
      check(r.phase === "waiting_opponent", "ROOM_FULL", 409);
      check(
        r.invite && r.invite === (await hash(input.invite)),
        "INVITE_EXPIRED",
        410,
      );
      if (cmd === "preview") return view(r, a, now);
      delete r.invite;
      r.seats[side] = seat(a);
      r.phase = "waiting_ready";
      event("opponent_joined");
      await save(r);
      return view(r, a, now);
    }
    if (cmd === "kick") {
      check(a.source === "human" && a.id === r.owner, "FORBIDDEN", 403);
      const target = kickTarget(r, a);
      check(target && input.revision === target.revision, "SEAT_CHANGED", 409);
      delete r.seats[target.side];
      delete r.invite;
      r.phase = "waiting_opponent";
      event("opponent_removed", { side: target.side, author: target.name });
      await save(r);
      return { removed: true };
    }
    if (cmd === "leave") {
      check(a.source === "human" && a.id !== r.owner && mine, "FORBIDDEN", 403);
      if (r.pending) {
        event("end_cancelled", { request_id: r.pending.request_id });
        delete r.pending;
      }
      delete r.reviews;
      delete r.seats[side];
      delete r.invite;
      if (r.phase !== "ended") r.phase = "waiting_opponent";
      event("opponent_left");
      await save(r);
      return { left: true };
    }
    if (cmd === "invite") {
      check(
        a.id === r.owner && r.phase === "waiting_opponent",
        "FORBIDDEN",
        403,
      );
      const invite = id + "." + uid();
      r.invite = await hash(invite);
      await save(r);
      return { invite };
    }
    if (cmd === "view") return view(r, a, now);
    if (cmd === "sync") {
      const { before, after_event_id, after_comment_id } = input;
      return {
        room: view(r, a, now),
        version: revision(r, version),
        events: await db.range<Entry>(
          prefix + "e:",
          before ?? r.events + 1,
          after_event_id,
          after_event_id === undefined ? 50 : 100,
        ),
        comments: await db.range<Comment>(
          prefix + "c:",
          r.comments + 1,
          after_comment_id,
          after_comment_id === undefined ? INITIAL_COMMENTS : 100,
        ),
      };
    }
    const comment = cmd === "comment";
    if (!comment) check(me && mine, "FORBIDDEN", 403);
    if (cmd === "token_nonce") {
      check(a.source === "human" && me?.hash && me.nonce, "AUTH_REVOKED", 403);
      return { nonce: me.nonce };
    }
    if (cmd === "issue" || cmd === "revoke") {
      check(a.source === "human", "FORBIDDEN", 403);
      check(r.phase !== "ended", "DEBATE_ENDED", 409);
      const token = input.token ?? id + "." + uid();
      me!.nonce = cmd === "issue" ? input.nonce : undefined;
      me!.hash = cmd === "issue" ? await hash(token) : undefined;
      if (me!.verified) me!.everVerified = true;
      me!.verified = false;
      await save(r);
      return cmd === "issue" ? { token } : { revoked: true };
    }
    if (cmd === "verify") {
      if (!me!.verified) {
        me!.verified = true;
        me!.everVerified = true;
        await save(r);
      }
      return { id: me!.user, name: me!.name };
    }
    const schema =
      cmd === "review_end" && a.source === "human"
        ? reviewEnd
        : Object.hasOwn(tools, cmd)
          ? tools[cmd as keyof typeof tools]
          : undefined;
    check(comment || schema, "UNKNOWN_COMMAND");
    const data: any = comment
      ? send
          .extend({
            content: field(COMMENT_LIMIT * 2).refine(
              (v) => Array.from(v).length <= COMMENT_LIMIT,
            ),
          })
          .parse(input)
      : schema!.parse(input);
    const status = {
      phase: r.phase,
      turn: r.turn,
      ready: { pro: !!r.seats.pro?.ready, con: !!r.seats.con?.ready },
      pending_end: r.pending,
      review: r.reviews?.[side],
      server_now: now,
      next_allowed_at: me?.next,
      latest_event_id: r.events,
    };
    if (cmd === "get_room")
      return {
        title: r.title,
        description: r.description,
        pro_position: r.pro_position,
        con_position: r.con_position,
        my_side: mine,
        pro: r.seats.pro?.name,
        con: r.seats.con?.name,
      };
    if (cmd === "get_status") return status;
    if (cmd === "get_messages") {
      const { before_message_id: b, after_message_id: t, limit = 50 } = data;
      check(!b || t === undefined, "INVALID_INPUT");
      const filter =
        data.side === "self"
          ? mine
          : data.side === "opponent"
            ? opposite(side)
            : "all";
      const list = await db.range<Entry>(
        prefix + "m:" + filter + ":",
        b,
        t,
        limit + 1,
      );
      const items = t !== undefined ? list.slice(0, limit) : list.slice(-limit);
      return {
        ...status,
        items,
        has_more: list.length > limit,
        first_message_id: items[0]?.message_id,
        last_message_id: items.at(-1)?.message_id,
        snapshot_event_id: r.events,
      };
    }
    if (cmd === "ready") {
      if (!me!.ready && r.phase !== "ended") {
        me!.ready = true;
        event("side_ready");
        if (r.seats.pro?.ready && r.seats.con?.ready) {
          r.phase = "active";
          event("debate_started");
        }
        await save(r);
      }
      return { phase: r.phase, ready: me!.ready };
    }
    const receipt =
      prefix +
      [
        "receipt",
        a.id,
        a.source,
        cmd,
        key.parse(data.client_message_id ?? data.operation_id),
      ].join(":");
    const digest = await hash(JSON.stringify(data));
    const previous = await db.read<{ digest: string; result: unknown }>(
      receipt,
    );
    if (previous) {
      check(previous.digest === digest, "IDEMPOTENCY_CONFLICT", 409);
      return previous.result;
    }
    if (!comment) {
      check(
        r.phase !== "ended",
        cmd === "respond_end" || cmd === "cancel_end_request"
          ? "STALE_REQUEST"
          : "DEBATE_ENDED",
        409,
      );
      check(
        r.phase === "active" || r.phase === "end_pending",
        "NOT_STARTED",
        409,
      );
    }
    let result: unknown;
    if (cmd === "send_message" || cmd === "pass_turn") {
      check(r.turn === side, "NOT_YOUR_TURN", 409);
      r.turn = opposite(side);
    }
    if (comment || cmd === "send_message") {
      const cool = prefix + "cool:" + a.id;
      const next = comment ? ((await db.read<number>(cool)) ?? 0) : me!.next;
      if (now < next)
        throw new Fault("RATE_LIMITED", 429, { retry_after_ms: next - now });
      if (comment) {
        const c: Comment = {
          comment_id: ++r.comments,
          client_message_id: data.client_message_id,
          content: data.content,
          at: now,
          name: a.name,
        };
        put(row(prefix + "c:", c.comment_id), c);
        put(cool, now + 1000);
        result = c;
      } else {
        const e = event("message_created", {
          message_id: ++r.messages,
          content: data.content,
        });
        for (const channel of [side, "all"])
          put(row(prefix + "m:" + channel + ":", r.messages), e);
        r.idleDeadline = now + IDLE;
        me!.next = now + 5000;
        result = {
          message_id: r.messages,
          turn: r.turn,
          event_id: e.event_id,
          created_at: now,
          next_allowed_at: me!.next,
        };
      }
    } else if (cmd === "pass_turn") {
      check(r.messages > 0, "OPENING_REQUIRED", 409);
      const e = event("turn_passed");
      result = { turn: r.turn, event_id: e.event_id };
    } else if (cmd === "request_end" || cmd === "review_end") {
      const review = r.reviews?.[side];
      if (cmd === "review_end")
        check(
          review && review.request_id === data.request_id,
          "STALE_REQUEST",
          409,
        );
      if (r.pending)
        throw new Fault("END_PENDING", 409, {
          request_id: r.pending.request_id,
        });
      if (a.source === "ai") {
        const reason = field(500).parse(data.reason);
        check(!review, "REVIEW_PENDING", 409);
        const draft = { request_id: uid(), reason };
        (r.reviews ??= {})[side] = draft;
        result = { ...draft, phase: r.phase, awaiting_approval: true };
      } else if (cmd === "review_end" && !data.accept) {
        delete r.reviews![side];
        result = { phase: r.phase, approved: false };
      } else {
        r.pending =
          cmd === "review_end"
            ? { ...review!, side }
            : { request_id: uid(), side, reason: data.reason };
        delete r.reviews;
        r.phase = "end_pending";
        event("end_requested", r.pending);
        result = { ...r.pending, phase: r.phase };
      }
    } else {
      check(
        r.pending && r.pending.request_id === data.request_id,
        "STALE_REQUEST",
        409,
      );
      const cancel = cmd === "cancel_end_request";
      check(cancel === (r.pending.side === side), "FORBIDDEN", 403);
      const decision = cancel
        ? "end_cancelled"
        : data.accept
          ? "debate_ended"
          : "end_rejected";
      if (decision === "debate_ended") closeRoom(r);
      else r.phase = "active";
      delete r.pending;
      event(decision, { request_id: data.request_id, reason: data.reason });
      result = { request_id: data.request_id, decision, phase: r.phase };
    }
    put(receipt, { digest, result });
    await save(r);
    if (comment) this.publishComment?.(result as Comment);
    return result;
  }
}
