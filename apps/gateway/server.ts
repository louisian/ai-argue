import { createAdaptorServer } from "@hono/node-server";
import { serveStatic } from "@hono/node-server/serve-static";
import { Hono } from "hono";
import { Server } from "socket.io";
import { api, local as createLocal } from "../worker/api";
import { Memory, hash } from "../worker/store";
export function gateway(remote?: string, db = new Memory()) {
  const local = api(
    db,
    createLocal(db, (room, comment) =>
      io.to(room).emit("comment:created", comment),
    ),
  );
  const app = new Hono();
  if (!remote) app.route("/", local);
  app.get("/health", (c) => c.text("ok"));
  app.use("*", serveStatic({ root: "./apps/web/dist" }));
  app.get("*", serveStatic({ path: "./apps/web/dist/index.html" }));
  const http = createAdaptorServer({ fetch: app.fetch });
  const io = new Server(http, {
    transports: ["websocket"],
    maxHttpBufferSize: 100000,
    serveClient: false,
  });
  const presence = new Map<string, Map<string, string>>();
  io.on("connection", (socket) => {
    const controller = new AbortController();
    const ticket = socket.handshake.auth.ticket;
    let room = "",
      identity = "";
    const relay = async (op: string, data: unknown) => {
      const req = new Request((remote ?? "http://local") + "/api/relay", {
        method: "POST",
        headers: { "content-type": "application/json", "x-argue": "1" },
        body: JSON.stringify({ op, data, ticket }),
        signal: controller.signal,
      });
      const response = await (remote ? fetch(req) : local.fetch(req));
      const result: any = await response.json();
      if (!response.ok) throw result;
      return result;
    };
    const update = () => {
      const map = presence.get(room);
      if (map?.size)
        io.to(room).emit("presence:changed", new Set(map.values()).size);
      else presence.delete(room);
    };
    socket.on("disconnect", () => {
      controller.abort();
      presence.get(room)?.delete(socket.id);
      update();
    });
    for (const [event, op] of Object.entries({
      "debate:send": "send_message",
      "comment:send": "comment",
      "end:review": "review_end",
      "debate:pass": "pass_turn",
      "end:request": "request_end",
      "end:respond": "respond_end",
      "end:cancel": "cancel_end_request",
    })) {
      socket.on(event, async (data, ack) => {
        if (!room || typeof ack !== "function") return;
        try {
          ack({ ok: true, data: await relay(op, data) });
        } catch (e: any) {
          ack({
            ok: false,
            error: e.error ?? "OFFLINE",
            retry_after_ms: e.retry_after_ms,
          });
        }
      });
    }
    async function listen() {
      let cursor = socket.handshake.auth.cursor ?? {};
      let first = true;
      while (socket.connected) {
        const snapshot = await relay("sync", cursor);
        if (!socket.connected) return;
        if (first) {
          room = snapshot.room.id;
          identity = snapshot.viewer ?? (await hash(ticket));
          if (!presence.has(room)) presence.set(room, new Map());
          presence.get(room)!.set(socket.id, identity);
          socket.join(room);
          update();
          first = false;
        }
        delete snapshot.viewer;
        socket.emit("room:sync", snapshot);
        const e =
            snapshot.events.at(-1)?.event_id ?? cursor.after_event_id ?? 0,
          c =
            snapshot.comments.at(-1)?.comment_id ??
            cursor.after_comment_id ??
            0;
        cursor = { after_event_id: e, after_comment_id: c };
        if (e >= snapshot.room.events && c >= snapshot.room.comments)
          await relay("watch", { ...cursor, version: snapshot.version });
      }
    }
    listen().catch((e) => {
      if (socket.connected) {
        socket.emit("room:error", e.error ?? "OFFLINE");
        socket.disconnect(true);
      }
    });
  });
  return { http, io, db };
}
