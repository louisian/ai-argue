import { test } from "node:test";
import { strict as assert } from "node:assert";
import { once } from "node:events";
import { WebSocketServer } from "ws";
import { io } from "socket.io-client";
import { SocketHub } from "../apps/worker/socket";
test(
  "edge Socket.IO v4 handshake, presence, sync and acknowledgement",
  { timeout: 5000 },
  async (t) => {
    const server = new WebSocketServer({ host: "127.0.0.1", port: 0 });
    await once(server, "listening");
    const hub = new SocketHub();
    server.on("connection", (ws) =>
      hub.open(ws as any, async (ticket, op, data, signal) => {
        assert.equal(ticket, "test");
        if (op === "sync")
          return {
            viewer: "v",
            version: 1,
            events: [],
            comments: [],
            room: { events: 0, comments: 0 },
          };
        if (op === "watch")
          return new Promise((_, reject) =>
            signal.addEventListener("abort", () => reject(Error("closed"))),
          );
        assert.equal(op, "send_message");
        return data;
      }),
    );
    const s = io("http://127.0.0.1:" + (server.address() as any).port, {
      auth: { ticket: "test" },
      transports: ["websocket"],
      reconnection: false,
    });
    t.after(() => {
      s.disconnect();
      server.close();
    });
    const n = once(s as any, "presence:changed");
    const [frame] = await once(s as any, "room:sync");
    assert.deepEqual(await n, [1]);
    assert.equal(frame.viewer, undefined);
    const pushed = once(s as any, "comment:created");
    hub.publish({ comment_id: 1, name: "guest", content: "推送", at: 1000 });
    assert.equal((await pushed)[0].content, "推送");
    const ack = await s.emitWithAck("debate:send", { content: "你好" });
    assert.deepEqual(ack, { ok: true, data: { content: "你好" } });
  },
);
