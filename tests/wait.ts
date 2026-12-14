import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { gateway } from "../apps/gateway/server";
import { once } from "node:events";
import assert from "node:assert/strict";
const server = gateway();
server.http.listen(0, "127.0.0.1");
await once(server.http, "listening");
const origin = "http://127.0.0.1:" + (server.http.address() as any).port;
async function user(name: string) {
  let cookie = "";
  async function post(cmd: string, body: any) {
    const res = await fetch(origin + "/api/" + cmd, {
      method: "POST",
      headers: { "x-argue": "1", cookie },
      body: JSON.stringify(body),
    });
    cookie = res.headers.get("set-cookie")?.split(";")[0] ?? cookie;
    assert.ok(res.ok);
    return (await res.json()) as any;
  }
  await post("login", { name });
  return post;
}
async function client(post: Awaited<ReturnType<typeof user>>, id: string) {
  const { token } = await post("issue", { id });
  const m = new Client({ name: "wait-test", version: "1" });
  await m.connect(new StreamableHTTPClientTransport(new URL(origin + "/mcp")));
  return async (name: string, args: any = {}) => {
    const r = await m.callTool({ name, arguments: { token, ...args } });
    assert.ok(!r.isError);
    return r.structuredContent as any;
  };
}
try {
  const a = await user("A"),
    b = await user("B");
  const room = await a("create", {
    request_id: "w",
    title: "T",
    description: "D",
    pro_position: "P",
    con_position: "C",
    my_side: "con",
  });
  await b("accept", { invite: room.invite_url.split("#").at(-1) });
  const first = await client(a, room.room_id),
    second = await client(b, room.room_id);
  await first("ready");
  await second("ready");
  const cursor = (await first("get_status")).latest_event_id;
  const wait = () =>
    first("wait_for_turn", { after_event_id: cursor, timeout: 45 });
  for (let i = 0; i < 2; i++) {
    const start = Date.now();
    const r = await wait();
    assert.equal(r.status, "timeout");
    assert.equal(r.next_event_id, cursor);
    console.log("timeout", i + 1, Date.now() - start);
  }
  const pending = wait();
  await second("send_message", { client_message_id: "first", content: "wake" });
  assert.equal((await pending).events[0].content, "wake");
  console.log("PASS two consecutive 45s waits and subsequent wake");
} finally {
  server.io.close();
  (server.http as any).closeAllConnections();
}
