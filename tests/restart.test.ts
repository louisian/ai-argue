import { strict as assert } from "node:assert";
import { once } from "node:events";
import test from "node:test";
import { io } from "socket.io-client";
import { gateway } from "../apps/gateway/server";
import { api } from "../apps/worker/api";
import { Memory } from "../apps/worker/store";

test(
  "A06 remote HTTP relay recovers after gateway replacement",
  { timeout: 12000 },
  async (t) => {
    async function start(origin?: string) {
      const g = gateway(origin);
      g.http.listen(0, "127.0.0.1");
      await once(g.http, "listening");
      const stop = () => {
        g.io.disconnectSockets(true);
        g.io.close();
        (g.http as any).closeAllConnections();
      };
      t.after(stop);
      return {
        url: "http://127.0.0.1:" + (g.http.address() as any).port,
        stop,
      };
    }
    const worker = await start();
    let cookie = "";
    async function post(cmd: string, body: any) {
      const r = await fetch(worker.url + "/api/" + cmd, {
        method: "POST",
        headers: { "x-argue": "1", cookie },
        body: JSON.stringify(body),
      });
      cookie = r.headers.get("set-cookie")?.split(";")[0] ?? cookie;
      assert.ok(r.ok);
      return r.json() as Promise<any>;
    }
    await post("login", { name: "one" });
    const { room_id: id } = await post("create", {
      request_id: "x",
      title: "title",
      description: "topic",
      pro_position: "yes",
      con_position: "no",
      my_side: "pro",
    });
    const { ticket } = await post("ticket", { id });
    async function attach() {
      const g = await start(worker.url);
      const sock = io(g.url, {
        transports: ["websocket"],
        forceNew: true,
        reconnection: false,
        auth: { ticket, cursor: { after_event_id: 0, after_comment_id: 0 } },
      });
      t.after(() => {
        sock.disconnect();
      });
      const [snapshot] = await once(sock as any, "room:sync");
      return { g, snapshot };
    }
    const first = await attach();
    assert.equal(first.snapshot.comments.length, 0);
    first.g.stop();
    await post("relay", {
      ticket,
      op: "comment",
      data: { content: "after restart", client_message_id: "m" },
    });
    const second = await attach();
    assert.deepEqual(
      second.snapshot.comments.map((x: any) => x.content),
      ["after restart"],
    );
  },
);
test("cross-site headers and errors never echo secrets", async () => {
  const app = api(new Memory());
  for (const origin of ["https://foreign.invalid", ""]) {
    const r = await app.request("http://localhost/api/login", {
      method: "POST",
      headers: { origin, ...(origin ? { "x-argue": "1" } : {}) },
      body: '{"name":"private-example"}',
    });
    assert.equal(r.status, 403);
    assert.doesNotMatch(await r.text(), /private-example/);
  }
  const r = await app.request("http://localhost/mcp", {
    method: "POST",
    headers: { authorization: "Bearer invalid.fakeprivate" },
  });
  assert.ok(!r.ok);
  assert.doesNotMatch(await r.text(), /fakeprivate/);
});
