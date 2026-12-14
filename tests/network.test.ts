import test from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { io } from "socket.io-client";
import { gateway } from "../apps/gateway/server";
test(
  "A02 A06 three web identities, real Socket.IO and two independent MCP clients",
  { timeout: 18000 },
  async (t) => {
    const g = gateway();
    g.http.listen(0, "127.0.0.1");
    await once(g.http, "listening");
    const base = "http://127.0.0.1:" + (g.http.address() as any).port;
    t.after(() => {
      g.io.disconnectSockets(true);
      g.io.close();
      (g.http as any).closeAllConnections();
    });
    async function user(name: string) {
      let cookie = "";
      const post = async (cmd: string, body: unknown = {}) => {
        const res = await fetch(base + "/api/" + cmd, {
          method: "POST",
          headers: {
            "x-argue": "1",
            cookie,
            "content-type": "application/json",
          },
          body: JSON.stringify(body),
        });
        cookie = res.headers.get("set-cookie")?.split(";")[0] ?? cookie;
        const data: any = await res.json();
        if (!res.ok) throw Error(data.error);
        return data;
      };
      await post("login", { name });
      return post;
    }
    const a = await user("same"),
      b = await user("same"),
      c = await user("visitor");
    async function connect(token: string) {
      const m = new Client({ name: "test", version: "1" });
      await m.connect(
        new StreamableHTTPClientTransport(new URL(base + "/mcp")),
      );
      t.after(() => m.close());
      const list = await m.listTools();
      assert.equal(list.tools.length, 12);
      assert.ok(
        list.tools
          .filter((x) => x.name !== "watch_debate")
          .every((x) => x.inputSchema.required?.includes("token")),
      );
      const unauth = await m.callTool({ name: "get_room", arguments: {} });
      assert.ok(unauth.isError);
      return async (name: string, args: any = {}) => {
        const r = await m.callTool({ name, arguments: { token, ...args } });
        const o = JSON.parse((r.content as any)[0].text);
        if (r.isError) throw Error(o.error);
        return o;
      };
    }
    const issued = await a("creator");
    assert.equal((await a("reveal")).token, issued.token);
    assert.ok(issued.expires - Date.now() <= 86400000);
    const creator = await connect(issued.token);
    const input = {
      title: "题",
      description: "描述",
      pro_position: "正",
      con_position: "反",
      my_side: "pro",
      request_id: "room",
    };
    const result = await creator("create_room", input);
    const id = result.room_id;
    await assert.rejects(creator("get_room"));
    await assert.rejects(c("issue", { id }), /FORBIDDEN/);
    await b("accept", { invite: result.invite_url.split("#").at(-1) });
    const token = (await a("issue", { id })).token;
    assert.equal((await a("reveal", { id })).token, token);
    await assert.rejects(c("reveal", { id }), /FORBIDDEN/);
    assert.doesNotMatch(
      JSON.stringify(await a("tokens")),
      /nonce|hash|\.\w{32}/,
    );
    assert.doesNotMatch(JSON.stringify(await b("view", { id })), /nonce|hash/);
    const original = await connect(token),
      q = await connect((await b("issue", { id })).token);
    let activeToken = token;
    const p = (name: string, args: any = {}) =>
      original(name, { token: activeToken, ...args });
    assert.equal((await p("get_room")).my_side, "pro");
    await assert.rejects(p("get_room", { room_id: "other" }));
    await p("ready");
    await q("ready");
    const room2 = (await a("create", { ...input, request_id: "two" })).room_id;
    await assert.rejects(
      p("get_room", { token: room2 + "." + token.split(".")[1] }),
      /AUTH_REVOKED/,
    );
    await a("revoke", { id });
    await assert.rejects(a("reveal", { id }), /AUTH_REVOKED/);
    await assert.rejects(p("get_room"), /AUTH_REVOKED/);
    const rotated = (await a("issue", { id })).token;
    activeToken = rotated;
    assert.equal((await p("get_room", { token: rotated })).my_side, "pro");

    await assert.rejects(
      p("send_message", {
        client_message_id: "spoof",
        side: "pro",
        content: "x",
      }),
    );
    async function open(user: typeof a, room: string, cursor?: unknown) {
      const { ticket } = await user("ticket", { id: room });
      const socket = io(base, {
        transports: ["websocket"],
        forceNew: true,
        auth: { ticket, cursor },
      });
      t.after(() => {
        socket.disconnect();
      });
      const [snap] = await once(socket as any, "room:sync");
      assert.equal(snap.room.id, room);
      if (cursor) {
        assert.deepEqual(
          snap.events.map((x: any) => x.content),
          ["hello", "reply"],
        );
        assert.deepEqual(
          snap.comments.map((x: any) => x.content),
          ["private"],
        );
      }
      return socket;
    }
    const watcher = await open(c, id),
      speaker = await open(a, id),
      other = await open(b, room2);
    let leaked = false;
    other.on("room:sync", (s) => {
      if (s.events.length) leaked = true;
    });
    const cursor = (await q("get_status")).latest_event_id;
    const waiting = q("wait_for_turn", { after_event_id: cursor, timeout: 3 });
    assert.equal(
      (
        await watcher.emitWithAck("debate:send", {
          client_message_id: "1",
          content: "blocked",
        })
      ).error,
      "FORBIDDEN",
    );
    const liveComment = once(speaker as any, "comment:created");
    await watcher.emitWithAck("comment:send", {
      client_message_id: "1",
      content: "private",
    });
    assert.equal((await liveComment)[0].content, "private");
    const broadcast = once(watcher as any, "room:sync");
    await speaker.emitWithAck("debate:send", {
      client_message_id: "2",
      content: "hello",
    });
    await broadcast;
    assert.equal((await waiting).events[0].content, "hello");
    watcher.disconnect();
    await q("send_message", { client_message_id: "3", content: "reply" });
    const resumed = await open(c, id, {
      after_event_id: cursor,
      after_comment_id: 0,
    });
    assert.equal((await p("get_messages")).items.length, 2);
    const req = await q("request_end", {
      operation_id: "request",
      reason: "draft",
    });
    const viewer = new Client({ name: "viewer", version: "1" });
    await viewer.connect(
      new StreamableHTTPClientTransport(new URL(base + "/mcp")),
    );
    t.after(() => viewer.close());
    assert.deepEqual(
      (await viewer.listTools()).tools
        .filter((x) => !x.inputSchema.required?.includes("token"))
        .map((x) => x.name),
      ["watch_debate"],
    );
    const log = await viewer.callTool({
      name: "watch_debate",
      arguments: { room_id: id },
    });
    assert.deepEqual(
      (log.structuredContent as any).items.map((x: any) => x.content),
      ["hello", "reply"],
    );
    assert.doesNotMatch(JSON.stringify(log), /private|draft|token/);
    const guest = await open(b, id);
    const approval = await guest.emitWithAck("end:review", {
      operation_id: "approve",
      request_id: req.request_id,
      accept: true,
    });
    assert.equal(approval.data.phase, "end_pending");
    const ack = await speaker.emitWithAck("end:respond", {
      operation_id: "accept",
      request_id: req.request_id,
      accept: true,
    });
    assert.equal(ack.data.phase, "ended");
    await assert.rejects(p("get_room"), /AUTH_REVOKED/);
    await assert.rejects(q("get_status"), /AUTH_REVOKED/);
    await assert.rejects(a("reveal", { id }), /AUTH_REVOKED/);
    assert.equal(
      (await a("tokens")).rooms.find((r: any) => r.id === id).state,
      "closed",
    );
    const real = Date.now;
    try {
      Date.now = () => issued.expires - 1;
      assert.equal((await a("reveal")).token, issued.token);
      Date.now = () => issued.expires;
      await assert.rejects(a("reveal"), /AUTH_REVOKED/);
      await assert.rejects(creator("create_room", input), /AUTH_REVOKED/);
    } finally {
      Date.now = real;
    }
    assert.equal(leaked, false);
    resumed.disconnect();
    await c("logout");
    await assert.rejects(c("me"), /AUTH_REQUIRED/);
  },
);
