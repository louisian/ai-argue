import test from "node:test";
import assert from "node:assert/strict";
import { Memory, Persistent } from "../apps/worker/store";
import { RoomService } from "../apps/worker/room";
import { tools } from "../packages/contracts";
const topic = {
  title: "远程办公",
  description: "一年",
  pro_position: "好",
  con_position: "坏",
  my_side: "pro",
  request_id: "r",
};
const a = { id: "a", name: "A", source: "human" as const },
  b = { ...a, id: "b" },
  c = { ...a, id: "c" };
async function init() {
  const db = new Memory();
  let time = 100;
  const room = new RoomService(db, "room", () => time);
  const run = room.execute.bind(room);
  const created = await run(a, "create_room", topic);
  return { db, room, run, created, tick: (n: number) => (time += n) };
}
async function active() {
  const data = await init(),
    { run, created } = data;
  await run(a, "ready");
  await run(b, "accept", created);
  await assert.rejects(
    run(b, "send_message", { client_message_id: "bad", content: "abc" }),
    /NOT_STARTED/,
  );
  await run(b, "ready");
  await run(b, "ready");
  const token = (await run(a, "issue")).token;
  const { hash } = await import("../apps/worker/store");
  return {
    ...data,
    ai: { ...a, source: "ai" as const, credential: await hash(token) },
  };
}
const msg = (n: number) => ({ client_message_id: "m" + n, content: "msg" + n });
test("A01 private invitation, concurrent claims, replay", async () => {
  const { run, created } = await init();
  assert.throws(() => tools.create_room.parse({ ...topic, title: " " }));
  assert.equal((await run(a, "create_room", topic)).invite, undefined);
  await assert.rejects(run(a, "accept", created), /SELF_INVITE/);
  await run(c, "preview", created);
  const replacement = await run(a, "invite");
  await assert.rejects(run(b, "accept", created), /INVITE_EXPIRED/);
  const results = await Promise.allSettled(
    [b, c].map((x) => run(x, "accept", replacement)),
  );
  assert.equal(results.filter((x) => x.status === "fulfilled").length, 1);
  await assert.rejects(run(c, "issue"), /FORBIDDEN/);
  assert.equal((await run(c, "view")).invite, undefined);
});
test("A03 A08 independent time boundaries, retry after restart", async () => {
  const { run, ai, tick, db, room } = await active();
  const sent = await Promise.allSettled(
    [ai, a, b].map((x, i) => run(x, "send_message", msg(i))),
  );
  assert.deepEqual(
    sent.map((x) => x.status),
    ["fulfilled", "rejected", "fulfilled"],
  );
  tick(4999);
  await assert.rejects(
    run(a, "send_message", msg(4)),
    (e) => (e as any).details.retry_after_ms === 1,
  );
  tick(1);
  await run(a, "send_message", msg(4));
  const again = new RoomService(db, "room", room.clock);
  assert.equal((await again.execute(ai, "send_message", msg(0))).message_id, 1);
  await assert.rejects(
    run(ai, "send_message", { ...msg(0), content: "different" }),
    /IDEMPOTENCY_CONFLICT/,
  );
  assert.equal(
    (await run(ai, "get_messages", { side: "self" })).items.length,
    2,
  );
  assert.equal(
    (await run(ai, "get_messages", { side: "opponent" })).items.length,
    1,
  );
  assert.equal(
    (await run(ai, "get_messages", { before_message_id: 3, limit: 1 })).items[0]
      .message_id,
    2,
  );
});
test("A04 A07 cancellation, pagination, own AI filtered, same-side human wakes, no comment leak", async () => {
  const { run, room, ai, tick } = await active();
  const cursor = (await run(ai, "get_status")).latest_event_id;
  const wait = { after_event_id: cursor, timeout: 1 };
  const pending = run(ai, "wait_for_turn", wait);
  await run(ai, "send_message", msg(0));
  await run(c, "comment", msg(1));
  await assert.rejects(run(c, "comment", msg(2)), /RATE_LIMITED/);
  tick(5000);
  await run(b, "send_message", msg(1));
  assert.equal((await pending).events[0].source, "human");
  for (let i = 2; i <= 102; i++) {
    tick(5000);
    await run(i % 2 ? b : a, "send_message", msg(i));
  }
  const page = await run(ai, "wait_for_turn", wait);
  assert.equal(page.events.length, 100);
  assert.equal(page.has_more, true);
  const rest = await run(ai, "wait_for_turn", {
    after_event_id: page.next_event_id,
  });
  assert.equal(rest.events.length, 2);
  const end = { after_event_id: rest.next_event_id, timeout: 1 };
  assert.equal((await run(ai, "wait_for_turn", end)).status, "timeout");
  const controller = new AbortController();
  const cancelled = run(ai, "wait_for_turn", end, controller.signal);
  controller.abort();
  await assert.rejects(cancelled, /ABORTED/);
  const old = run(ai, "wait_for_turn", end);
  await run(a, "issue");
  await assert.rejects(old, /AUTH_REVOKED/);
  assert.equal(room.listeners.size, 0);
});
test("A05 competing decisions", async () => {
  const { run, ai } = await active();
  const p = await run(a, "request_end", { operation_id: "a" });
  await assert.rejects(
    run(b, "request_end", { operation_id: "b" }),
    /END_PENDING/,
  );
  const yes = { operation_id: "yes", request_id: p.request_id, accept: true };
  await assert.rejects(run(ai, "respond_end", yes), /FORBIDDEN/);
  await run(b, "respond_end", { ...yes, accept: false });
  const q = await run(a, "request_end", { operation_id: "again" });
  const conflict = await Promise.allSettled([
    run(ai, "cancel_end_request", {
      operation_id: "cancel",
      request_id: q.request_id,
    }),
    run(b, "respond_end", {
      ...yes,
      request_id: q.request_id,
      operation_id: "late",
    }),
  ]);
  assert.equal(conflict[1].status, "rejected");
  const last = await run(b, "request_end", { operation_id: "finish" });
  await run(a, "respond_end", { ...yes, request_id: last.request_id });
  await assert.rejects(run(b, "send_message", msg(4)), /DEBATE_ENDED/);
  await run(c, "comment", msg(5));
});
test("CAS guard and conditional operations with mocked driver only", async () => {
  const db = new Persistent({
    prepare: (sql: string) => ({
      bind: (...args: unknown[]) => ({ sql, args }),
    }),
    batch: async (batch: any[]) => {
      assert.equal(batch[0].args[2], batch[1].args.at(-1));
      assert.match(batch[1].sql, /WHERE EXISTS/);
      return [{ meta: { changes: 0 } }];
    },
  } as any);
  await assert.rejects(db.commit("r", 2, [{ k: "example", v: 1 }]), /CONFLICT/);
});
test("new arrivals see 5 comments; reconnect restores all missed, 200 Unicode characters", async () => {
  const { run, tick } = await active();
  for (let i = 1; i <= 9; i++) {
    await run(c, "comment", {
      ...msg(i),
      content: i === 9 ? "😀".repeat(200) : "评论" + i,
    });
    tick(1000);
  }
  const joined = await run(a, "sync");
  assert.deepEqual(
    joined.comments.map((x: any) => x.comment_id),
    [5, 6, 7, 8, 9],
  );
  const resume = await run(a, "sync", { after_comment_id: 1 });
  assert.equal(resume.comments.length, 8);
  await assert.rejects(
    run(c, "comment", { ...msg(20), content: "中".repeat(201) }),
  );
  assert.equal((await run(a, "view")).comments, 9);
});
test("only the guest can release a seat; pending votes expire and old AI disconnects", async () => {
  const { run, ai } = await active();
  const { hash } = await import("../apps/worker/store");
  const old = {
    ...b,
    source: "ai" as const,
    credential: await hash((await run(b, "issue")).token),
  };
  await run(a, "send_message", msg(0));
  await run(b, "send_message", msg(1));
  const pending = await run(a, "request_end", { operation_id: "start" });
  const cursor = (await run(old, "get_status")).latest_event_id;
  const wait = run(old, "wait_for_turn", { after_event_id: cursor });
  await assert.rejects(run(a, "leave"), /FORBIDDEN/);
  await assert.rejects(run(c, "leave"), /FORBIDDEN/);
  await run(b, "leave");
  await assert.rejects(wait, /AUTH_REVOKED/);
  await assert.rejects(run(old, "get_messages"), /AUTH_REVOKED/);
  await assert.rejects(run(b, "send_message", msg(2)), /FORBIDDEN/);
  const state = await run(a, "view");
  assert.equal(state.phase, "waiting_opponent");
  assert.equal(state.pending, undefined);
  assert.equal(state.seats.con, undefined);
  const invite = await run(a, "invite");
  const replacement = { ...c, name: "New" };
  await run(replacement, "accept", invite);
  assert.equal((await run(replacement, "ready")).phase, "active");
  await assert.rejects(
    run(replacement, "respond_end", {
      operation_id: "y",
      request_id: pending.request_id,
      accept: true,
    }),
    /STALE_REQUEST/,
  );
  assert.equal((await run(ai, "get_messages")).items[1].author, b.name);
  await assert.rejects(run(old, "get_status"), /AUTH_REVOKED/);
});
test("creator may only kick the pending guest, invalidating token and stale confirmation", async () => {
  const { run, created } = await init();
  await run(b, "accept", created);
  const target = (await run(a, "view")).kickTarget;
  assert.equal(target.side, "con");
  assert.equal((await run(b, "view")).kickTarget, undefined);
  for (const user of [b, c, { ...a, source: "ai" as const }])
    await assert.rejects(run(user, "kick", target), /FORBIDDEN|AUTH_REVOKED/);
  const { hash } = await import("../apps/worker/store");
  const old = {
    ...b,
    source: "ai" as const,
    credential: await hash((await run(b, "issue")).token),
  };
  await run(a, "kick", target);
  await assert.rejects(run(old, "verify"), /AUTH_REVOKED/);
  assert.equal((await run(b, "view")).mine, undefined);
  assert.equal((await run(a, "view")).phase, "waiting_opponent");
  await assert.rejects(run(b, "accept", created), /INVITE_EXPIRED/);
  await run(c, "accept", await run(a, "invite"));
  await assert.rejects(run(a, "kick", target), /SEAT_CHANGED/);
  const current = (await run(a, "view")).kickTarget;
  const fresh = {
    ...c,
    source: "ai" as const,
    credential: await hash((await run(c, "issue")).token),
  };
  await run(fresh, "verify");
  await assert.rejects(run(a, "kick", current), /SEAT_CHANGED/);
  await run(c, "revoke");
  assert.equal((await run(a, "view")).kickTarget, undefined);
  await assert.rejects(run(a, "kick", current), /SEAT_CHANGED/);
});
test("opening, voluntary transfer, Unicode limits and private review", async () => {
  const { run, ai, tick } = await active();
  await assert.rejects(run(b, "send_message", msg(0)), /NOT_YOUR_TURN/);
  await assert.rejects(
    run(a, "pass_turn", { operation_id: "open" }),
    /OPENING_REQUIRED/,
  );
  const content = "字！ ，\n".repeat(499) + "🙂";
  for (const bad of [content + "字", " ？!"])
    await assert.rejects(run(a, "send_message", { ...msg(1), content: bad }));
  await run(ai, "send_message", { ...msg(1), content });
  tick(5000);
  await assert.rejects(run(a, "send_message", msg(2)), /NOT_YOUR_TURN/);
  await run(b, "pass_turn", { operation_id: "pass" });
  await run(a, "send_message", msg(2));
  const { request_id } = await run(ai, "request_end", {
    operation_id: "draft",
    reason: "private",
  });
  assert.equal((await run(a, "view")).review.reason, "private");
  for (const actor of [b, c])
    assert.doesNotMatch(JSON.stringify(await run(actor, "view")), /private/);
  const data = { operation_id: "deny", request_id, accept: false };
  await assert.rejects(run(ai, "review_end", data));
  await assert.rejects(run(b, "review_end", data));
  await run(a, "review_end", data);
  assert.equal((await run(a, "view")).review, undefined);
  await run(b, "send_message", msg(3));
});
test("only debate messages renew the deadline, even during end voting", async () => {
  const { run, tick, ai, room, db } = await active();
  tick(899999);
  await run(ai, "send_message", msg(1));
  tick(895000);
  await run(b, "pass_turn", { operation_id: "give" });
  await run(c, "comment", msg(2));
  await run(a, "request_end", { operation_id: "pending" });
  tick(4999);
  const snap = await run(a, "sync");
  assert.equal(snap.room.phase, "end_pending");
  tick(1);
  const update = await run(a, "watch", {
    version: snap.version,
    after_comment_id: 1,
    after_event_id: snap.room.events,
  });
  assert.equal(update.changed, true);
  const v = await new RoomService(db, "room", room.clock).execute(a, "view");
  assert.equal(v.phase, "ended");
  assert.equal(v.idleClosed, true);
  assert.equal(v.pending, undefined);
  await assert.rejects(run(ai, "get_status"), /AUTH_REVOKED/);
  await assert.rejects(run(a, "issue"), /DEBATE_ENDED/);
  await assert.rejects(run(a, "send_message", msg(3)), /DEBATE_ENDED/);
  await run(c, "comment", msg(4));
  assert.equal((await run(c, "watch_debate")).items.length, 1);
  assert.equal((await run(c, "sync")).comments.length, 2);
});
test("unused rooms expire from creation, accepting cannot extend them", async () => {
  const { run, created, tick } = await init();
  tick(890000);
  await run(b, "accept", created);
  tick(10000);
  assert.equal((await run(a, "view")).phase, "ended");
  await assert.rejects(run(b, "issue"), /DEBATE_ENDED/);
});
