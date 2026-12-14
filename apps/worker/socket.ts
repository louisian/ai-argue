import type { Comment } from "../../packages/contracts";
// Engine.IO v4 WebSocket transport, Socket.IO default namespace, JSON events only.
type Wire = {
  send(data: string): void;
  close(): void;
  addEventListener(name: string, fn: (ev: any) => void): void;
};
type Relay = (
  ticket: string,
  op: string,
  data: unknown,
  signal: AbortSignal,
) => Promise<any>;
const commands = new Map(
  Object.entries({
    "debate:send": "send_message",
    "comment:send": "comment",
    "end:review": "review_end",
    "debate:pass": "pass_turn",
    "end:request": "request_end",
    "end:respond": "respond_end",
    "end:cancel": "cancel_end_request",
  }),
);
export class SocketHub {
  peers = new Map<Wire, string>();
  publish(comment: Comment) {
    const frame = "42" + JSON.stringify(["comment:created", comment]);
    for (const peer of this.peers.keys()) {
      try {
        peer.send(frame);
      } catch {
        this.peers.delete(peer);
      }
    }
  }
  update() {
    const size = new Set(this.peers.values()).size;
    for (const peer of this.peers.keys())
      try {
        peer.send("42" + JSON.stringify(["presence:changed", size]));
      } catch {
        this.peers.delete(peer);
      }
  }
  open(ws: Wire, relay: Relay) {
    const sid = crypto.randomUUID(),
      controller = new AbortController();
    let ticket = "",
      connected = false,
      alive = true;
    const stop = () => {
      if (controller.signal.aborted) return;
      controller.abort();
      clearInterval(timer);
      if (this.peers.delete(ws)) this.update();
      try {
        ws.close();
      } catch {}
    };
    const timer = setInterval(() => {
      if (!alive || !connected) return stop();
      alive = false;
      try {
        ws.send("2");
      } catch {
        stop();
      }
    }, 25000);
    const call = (op: string, data: unknown) =>
      relay(ticket, op, data, controller.signal);
    const listen = async (cursor: any) => {
      while (!controller.signal.aborted) {
        const snap = await call("sync", cursor);
        if (controller.signal.aborted) return;
        if (!connected) {
          connected = true;
          ws.send("40" + JSON.stringify({ sid }));
          this.peers.set(ws, snap.viewer);
          this.update();
        }
        delete snap.viewer;
        ws.send("42" + JSON.stringify(["room:sync", snap]));
        const e = snap.events.at(-1)?.event_id ?? cursor.after_event_id ?? 0;
        const c =
          snap.comments.at(-1)?.comment_id ?? cursor.after_comment_id ?? 0;
        cursor = { after_event_id: e, after_comment_id: c };
        if (e >= snap.room.events && c >= snap.room.comments)
          await call("watch", { ...cursor, version: snap.version });
      }
    };
    async function receive(frame: unknown) {
      if (typeof frame !== "string" || frame.length > 100000) return stop();
      if (frame === "3") {
        alive = true;
        return;
      }
      if (frame.startsWith("40") && !ticket) {
        const auth = JSON.parse(frame.slice(2));
        if (typeof auth.ticket !== "string" || !auth.ticket) return stop();
        ticket = auth.ticket;
        return listen(auth.cursor ?? {});
      }
      const packet = /^42(\d{1,15})(\[.*\])$/s.exec(frame);
      if (!connected || !packet) return stop();
      const [name, input] = JSON.parse(packet[2]);
      const op = commands.get(name);
      if (!op) return stop();
      let ack;
      try {
        ack = { ok: true, data: await call(op, input) };
      } catch (e: any) {
        ack = {
          ok: false,
          error: e.error ?? "OFFLINE",
          retry_after_ms: e.retry_after_ms,
        };
      }
      ws.send("43" + packet[1] + JSON.stringify([ack]));
    }
    ws.addEventListener("close", stop);
    ws.addEventListener("error", stop);
    ws.addEventListener("message", (e) => {
      receive(e.data).catch(stop);
    });
    ws.send(
      "0" +
        JSON.stringify({
          sid,
          upgrades: [],
          pingInterval: 25000,
          pingTimeout: 20000,
          maxPayload: 100000,
        }),
    );
  }
}
