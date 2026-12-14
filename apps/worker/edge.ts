import { DurableObject } from "cloudflare:workers";
import { api, fault } from "./api";
import { RoomService } from "./room";
import { Persistent, Fault } from "./store";
import { SocketHub } from "./socket";
interface Env {
  DB?: D1Database;
  ROOMS?: DurableObjectNamespace<EdgeRoom>;
  ASSETS: Fetcher;
}
export class EdgeRoom extends DurableObject<Env> {
  service?: RoomService;
  hub = new SocketHub();
  async fetch(req: Request) {
    const id = new URL(req.url).searchParams.get("room")!;
    const db = new Persistent(this.env.DB!);
    this.service ??= new RoomService(db, id, Date.now, (comment) =>
      this.hub.publish(comment),
    );
    const room = this.service;
    if (room.id !== id) return new Response(null, { status: 403 });
    if (req.headers.get("upgrade")?.toLowerCase() === "websocket") {
      const pair = new WebSocketPair();
      pair[1].accept();
      const handler = api(db, (target, a, cmd, data, signal) => {
        if (target !== id) throw new Fault("FORBIDDEN", 403);
        return room.execute(a, cmd, data, signal);
      });
      this.hub.open(pair[1], async (ticket, op, data, signal) => {
        const res = await handler.request("https://edge.local/api/relay", {
          method: "POST",
          headers: { "x-argue": "1", "content-type": "application/json" },
          body: JSON.stringify({ ticket, op, data }),
          signal,
        });
        const result = await res.json();
        if (!res.ok) throw result;
        return result;
      });
      return new Response(null, { status: 101, webSocket: pair[0] });
    }
    const { a, cmd, data }: any = await req.json();
    try {
      return Response.json(await room.execute(a, cmd, data, req.signal));
    } catch (e) {
      const f = fault(e);
      return Response.json(
        { message: f.message, details: f.details },
        { status: f.status },
      );
    }
  }
}
export default {
  async fetch(req: Request, env: Env) {
    const url = new URL(req.url),
      path = url.pathname;
    const ready = !!(env.DB && env.ROOMS);
    if (path === "/api/health")
      return Response.json(
        { service: "ai-argue", configured: ready },
        { headers: { "cache-control": "no-store" } },
      );
    const socket = path.startsWith("/socket.io/");
    if (
      !socket &&
      !path.startsWith("/api/") &&
      path !== "/mcp" &&
      path !== "/mcp/spectator"
    )
      return env.ASSETS.fetch(req);
    if (!env.DB || !env.ROOMS)
      return Response.json(
        { error: "SETUP_REQUIRED" },
        { status: 503, headers: { "cache-control": "no-store" } },
      );
    const rooms = env.ROOMS;
    if (socket) {
      const id = url.searchParams.get("room") ?? "";
      if (
        !/^[a-f0-9]{32}$/.test(id) ||
        req.headers.get("upgrade")?.toLowerCase() !== "websocket" ||
        req.headers.get("origin") !== url.origin ||
        url.searchParams.get("transport") !== "websocket" ||
        url.searchParams.get("EIO") !== "4"
      )
        return new Response(null, { status: 403 });
      return rooms.getByName(id).fetch(req);
    }
    return api(new Persistent(env.DB), async (id, a, cmd, data, signal) => {
      const res = await rooms
        .getByName(id)
        .fetch("https://room.local/?room=" + encodeURIComponent(id), {
          method: "POST",
          body: JSON.stringify({ a, cmd, data }),
          signal,
        });
      const result: any = await res.json();
      if (!res.ok) throw new Fault(result.message, res.status, result.details);
      return result;
    }).fetch(req);
  },
};
