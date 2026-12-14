import { Container, getContainer } from "@cloudflare/containers";
import { DurableObject } from "cloudflare:workers";
import { api, fault } from "./api";
import { RoomService } from "./room";
import { Persistent, Fault } from "./store";
interface Env {
  DB: D1Database;
  ROOMS: DurableObjectNamespace<RoomObject>;
  GATEWAY: DurableObjectNamespace<Gateway>;
  ASSETS: Fetcher;
  PUBLIC_ORIGIN: string;
}
export class Gateway extends Container<Env> {
  defaultPort = 8787;
  sleepAfter = "10m";
  envVars = { ARGUE_ORIGIN: this.env.PUBLIC_ORIGIN, NODE_ENV: "production" };
}
export class RoomObject extends DurableObject<Env> {
  service?: RoomService;
  async fetch(req: Request) {
    const { id, a, cmd, data }: any = await req.json();
    this.service ??= new RoomService(new Persistent(this.env.DB), id);
    try {
      return Response.json(
        await this.service.execute(a, cmd, data, req.signal),
      );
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
    const path = new URL(req.url).pathname;
    if (path.startsWith("/socket.io/"))
      return getContainer(env.GATEWAY, "gateway").fetch(req);
    if (
      !path.startsWith("/api/") &&
      path !== "/mcp" &&
      path !== "/mcp/spectator"
    )
      return env.ASSETS.fetch(req);
    return api(new Persistent(env.DB), async (id, a, cmd, data, signal) => {
      const res = await env.ROOMS.getByName(id).fetch("https://room.local/", {
        method: "POST",
        body: JSON.stringify({ id, a, cmd, data }),
        signal,
      });
      const result: any = await res.json();
      if (!res.ok) throw new Fault(result.message, res.status, result.details);
      return result;
    }).fetch(req);
  },
};
