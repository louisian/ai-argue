import { chromium, type Page } from "playwright";
import { gateway } from "../apps/gateway/server";
import { once } from "node:events";
import { strict as assert } from "node:assert";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
const server = gateway();
const browser = await chromium.launch({ channel: "msedge", headless: true });
server.http.listen(0, "127.0.0.1");
await once(server.http, "listening");
const base = "http://127.0.0.1:" + (server.http.address() as any).port;
const issues: string[] = [];
const btn = (p: Page, name: string) =>
  p.getByRole("button", { name, exact: true }).first();
async function login(name: string, url = base, choice?: string) {
  const p = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  p.setDefaultTimeout(5000);
  p.on("pageerror", (e) => {
    issues.push(e.message);
    console.error(e.message);
  });
  if (name === "小林") {
    let release!: () => void;
    const pending = new Promise<void>((resolve) => {
      release = resolve;
    });
    await p.route(
      "**/api/me",
      async (route) => {
        await pending;
        await route.continue();
      },
      { times: 1 },
    );
    await p.goto(url);
    await p.locator(".loading-room").waitFor();
    await p.waitForTimeout(350);
    await p.screenshot({ path: "artifacts/skeleton-desktop.png" });
    release();
    await p.locator(".loading-room").waitFor({ state: "detached" });
  } else await p.goto(url);
  if (choice) await btn(p, choice).click();
  if (name === "小林") {
    await btn(p, "新手入门").click();
    await p.getByRole("tab", { name: "配置 MCP" }).waitFor();
    await btn(p, "关闭").click();
    await p.screenshot({ path: "artifacts/login.png" });
  }
  await p.locator("input").first().fill(name);
  await btn(p, "继续").click();
  return p;
}
async function checkInstaller(p: Page, token?: string) {
  const install = p.getByRole("tab", { name: "提示词安装" });
  assert.equal(await install.getAttribute("aria-selected"), "true");
  const text = await p.getByLabel("安装提示词", { exact: true }).inputValue();
  assert.ok(text.includes(base + "/mcp") && text.includes("tools/list"));
  if (token) assert.ok(!text.includes(token));
  await p.evaluate(
    "Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:async value=>{window.testClipboard=value}}});void 0",
  );
  await btn(p, "复制安装提示词").click();
  assert.equal(await p.evaluate(() => (window as any).testClipboard), text);
}
async function ready(p: Page) {
  p.once("dialog", (d) => d.accept());
  await btn(p, "生成 / 重置 Token").click();
  const token = await p.locator("input[type=password]").inputValue();
  await checkInstaller(p, token);
  await p.getByRole("tab", { name: "手动配置" }).click();
  for (const k of ["Codex", "Claude Code", "通用"]) {
    await btn(p, k).click();
    const template = await p.locator("pre").innerText();
    assert.ok(template.includes(base + "/mcp"));
    assert.doesNotMatch(template, /token|authorization|bearer/i);
  }
  const prompt = p.getByLabel("启动提示词", { exact: true });
  const text = await prompt.inputValue();
  assert.ok(text.includes("wait_for_turn") && !text.includes(token));
  await prompt.fill("我的自定义提示词");
  await p.getByRole("tab", { name: "提示词安装" }).click();
  assert.equal(await prompt.inputValue(), "我的自定义提示词");
  assert.equal(await p.locator("input[type=password]").inputValue(), token);
  await btn(p, "恢复默认").click();
  assert.equal(await prompt.inputValue(), text);
  const m = new Client({ name: "browser-test", version: "1" });
  await m.connect(new StreamableHTTPClientTransport(new URL(base + "/mcp")));
  const runtime = {
    callTool: ({
      name,
      arguments: args,
    }: {
      name: string;
      arguments: Record<string, unknown>;
    }) => m.callTool({ name, arguments: { ...args, token } }),
    close: () => m.close(),
  };
  await runtime.callTool({ name: "ready", arguments: {} });
  await btn(p, "关闭").click();
  return runtime;
}
try {
  const a = await login("小林");
  await btn(a, "新手入门").click();
  await a.getByRole("tab", { name: "参加辩论" }).click();
  await a.getByText("wait_for_turn", { exact: true }).waitFor();
  await a.waitForTimeout(350);
  await a.locator(".guide-modal").screenshot({ path: "artifacts/guide.png" });
  await a.setViewportSize({ width: 375, height: 820 });
  await a.getByRole("tab", { name: "围观讨论" }).click();
  await a.getByText("watch_debate", { exact: true }).waitFor();
  assert.ok(
    await a
      .locator(".guide-modal")
      .evaluate((el) => el.scrollWidth <= el.clientWidth),
  );
  await a
    .locator(".guide-modal")
    .screenshot({ path: "artifacts/guide-mobile.png" });
  await btn(a, "关闭").click();
  await a.setViewportSize({ width: 1440, height: 900 });
  await btn(a, "创建房间 MCP").click();
  await checkInstaller(a);
  assert.match(
    await a.getByLabel("启动提示词", { exact: true }).inputValue(),
    /create_room/,
  );
  await btn(a, "关闭").click();
  await btn(a, "新建辩论").click();
  for (const [name, value] of Object.entries({
    title: "远程办公是否更高效？",
    description: "以跨城市研发团队为讨论范围",
    pro_position: "减少打断能提高效率",
    con_position: "协作成本抵消节省的时间",
  }))
    await a.locator("[name=" + name + "]").fill(value);
  await btn(a, "创建房间").click();
  const invite = await a.locator("input[readonly]").inputValue();
  await btn(a, "配置我的 MCP").click();
  const one = await ready(a);
  await btn(a, "设置").click();
  await btn(a, "查看").waitFor();
  await a.waitForTimeout(350);
  await a.locator(".modal").screenshot({ path: "artifacts/tokens.png" });
  await btn(a, "查看").click();
  assert.match(
    await a.getByLabel("当前 Token").inputValue(),
    /^[a-f0-9]{32}\.[a-f0-9]{32}$/,
  );
  await btn(a, "隐藏").click();
  await btn(a, "关闭").click();
  const early = await login("先观战", invite, "仅观战");
  await early.getByLabel("评论", { exact: true }).waitFor();
  await early.goto(invite);
  await btn(early, "参加辩论").waitFor();
  const b = await login("阿宁", invite, "参加辩论");
  const two = await ready(b);
  await a.getByText("辩论中", { exact: true }).waitFor();
  assert.equal(await btn(a, "踢出对方").count(), 0);
  await btn(early, "参加辩论").click();
  await early.getByLabel("评论", { exact: true }).waitFor();
  assert.equal(await btn(early, "MCP 配置").count(), 0);
  const spectator = await login("小鱼", invite);
  await spectator.getByLabel("评论", { exact: true }).waitFor();
  assert.equal(await btn(spectator, "参加辩论").count(), 0);
  await spectator.goto(invite);
  await spectator.getByLabel("评论", { exact: true }).waitFor();
  assert.equal(await btn(spectator, "MCP 配置").count(), 0);
  await spectator
    .getByLabel("评论", { exact: true })
    .fill("这个问题很有意思。");
  await btn(spectator, "发送评论").click();
  await a.getByText("这个问题很有意思。").waitFor();
  await one.callTool({
    name: "send_message",
    arguments: {
      client_message_id: "1",
      content: "通勤节省下来的时间，能否换来更长的专注时段？",
    },
  });
  await b.getByText(/通勤节省/).waitFor();
  await b.locator(".bubble[data-unread]").first().waitFor();
  const draft = b.getByLabel("发言", { exact: true });
  await draft.fill("字".repeat(501));
  assert.ok(await btn(b, "发送发言").isDisabled());
  await draft.fill("异地沟通增加的时间也应该算进去。");
  await draft.dispatchEvent("keydown", { key: "Enter", isComposing: true });
  assert.ok(await draft.inputValue());
  await draft.press("Enter");
  await a.getByText(/异地沟通/).waitFor();
  await btn(a, "让出发言权").click();
  await btn(b, "让出发言权").click();
  await btn(a, "让出发言权").waitFor();
  await btn(spectator, "分享").click();
  assert.equal(
    await spectator.getByLabel("观众 MCP 地址").inputValue(),
    base + "/mcp",
  );
  await btn(spectator, "关闭").click();
  await a.getByLabel("发言", { exact: true }).fill("保留草稿");
  for (const width of [1440, 768, 375]) {
    await a.setViewportSize({ width, height: 820 });
    if (width < 768)
      await a.waitForFunction(
        () => document.querySelector(".center")!.clientWidth >= innerWidth - 2,
      );
    await a.locator(".notice").waitFor({ state: "hidden" });
    for (const theme of ["light", "dark"]) {
      await a.evaluate(
        (d) => document.documentElement.classList.toggle("dark", d),
        theme === "dark",
      );
      assert.ok(
        await a.evaluate(() => document.body.scrollWidth <= innerWidth),
      );
      await a.screenshot({ path: "artifacts/" + width + "-" + theme + ".png" });
    }
  }
  await btn(a, "讨论区").click();
  await btn(a, "关闭").click();
  assert.equal(
    await a.getByLabel("发言", { exact: true }).inputValue(),
    "保留草稿",
  );
  let resume!: () => void;
  const held = new Promise<void>((resolve) => {
    resume = resolve;
  });
  await a.route(
    "**/api/ticket",
    async (route) => {
      await held;
      await route.continue();
    },
    { times: 1 },
  );
  await a.reload();
  await a.locator(".center .feed .ghost-feed").waitFor();
  await a.waitForTimeout(400);
  await a.screenshot({ path: "artifacts/skeleton-mobile.png" });
  await a.setViewportSize({ width: 1440, height: 900 });
  const badge = a.locator("header .status");
  await badge.getByText("连接中").waitFor();
  await a.emulateMedia({ reducedMotion: "reduce" });
  const bounds = await badge.evaluate((el) =>
    [el, el.querySelector("i")!, el.querySelector("span")!].map((x) =>
      x.getBoundingClientRect().toJSON(),
    ),
  );
  const [outer, icon, label] = bounds;
  for (const box of [icon, label])
    assert.ok(
      Math.abs(box.y + box.height / 2 - outer.y - outer.height / 2) < 1,
    );
  assert.ok(Math.abs(icon.left + label.right - outer.left - outer.right) < 2);
  assert.equal(
    await a.locator('link[rel="icon"]').getAttribute("href"),
    "/favicon.svg",
  );
  await a
    .locator(".logo img")
    .first()
    .evaluate((el) => (el as HTMLImageElement).decode());
  await a.waitForTimeout(350);
  await badge.screenshot({ path: "artifacts/connecting.png" });
  await a.emulateMedia({ reducedMotion: "no-preference" });
  await a.setViewportSize({ width: 375, height: 820 });
  resume();
  await a.getByText(/异地沟通/).waitFor();
  assert.equal(await a.locator(".ghost-feed").count(), 0);
  await btn(a, "讨论区").click();
  await btn(a, "关闭").click();
  await one.callTool({
    name: "request_end",
    arguments: { operation_id: "e", reason: "总结完毕" },
  });
  await a.getByText("总结完毕").waitFor();
  await btn(a, "同意").click();
  await btn(b, "拒绝").click();
  await btn(b, "申请结束").waitFor();
  await two.callTool({
    name: "request_end",
    arguments: { operation_id: "f", reason: "观点已充分" },
  });
  await btn(b, "同意").click();
  await btn(a, "同意结束").click();
  await b.getByText(/双方已同意/).waitFor();
  await a.setViewportSize({ width: 1440, height: 900 });
  const input = spectator.getByLabel("评论", { exact: true });
  await input.fill("评".repeat(201));
  assert.equal((await input.inputValue()).length, 200);
  for (let i = 2; i <= 7; i++) {
    if (i > 2) await spectator.waitForTimeout(1050);
    await input.fill("实时评论" + i);
    await btn(spectator, "发送评论").click();
    await a.getByText("实时评论" + i, { exact: false }).waitFor();
  }
  assert.equal(await a.locator(".comment").count(), 7);
  const late = await login("后到", a.url());
  await late.getByText("实时评论7").waitFor();
  assert.equal(await late.locator(".comment").count(), 5);
  await late.getByLabel("评论", { exact: true }).fill("新到的评论");
  await btn(late, "发送评论").click();
  await b.getByText("新到的评论").waitFor();
  assert.equal(await late.locator(".comment").count(), 6);
  await btn(late, "退出房间").click();
  await btn(late, "确认退出").click();
  await btn(late, "新建辩论").waitFor();
  await btn(b, "退出房间").click();
  await btn(b, "确认退出").click();
  await btn(b, "新建辩论").waitFor();
  await a.getByText(/已退出房间/).waitFor();
  assert.ok(
    (await two.callTool({ name: "get_status", arguments: {} })).isError,
  );
  await btn(a, "新建辩论").click();
  for (const [name, value] of Object.entries({
    title: "退出与换人",
    description: "替补测试",
    pro_position: "支持",
    con_position: "反对",
  }))
    await a.locator("[name=" + name + "]").fill(value);
  await btn(a, "创建房间").click();
  const nextInvite = await a.locator("input[readonly]").inputValue();
  await btn(a, "关闭").click();
  const guest = await login("临时辩手", nextInvite, "参加辩论");
  await btn(guest, "关闭").click();
  await btn(guest, "退出房间").click();
  await btn(guest, "确认退出").click();
  await a.getByText(/已退出房间/).waitFor();
  await btn(a, "邀请对手").click();
  a.once("dialog", (d) => d.accept());
  await btn(a, "重新生成邀请").click();
  const another = await a.locator("input[readonly]").inputValue();
  assert.notEqual(nextInvite, another);
  const replacement = await login("接替者", another, "参加辩论");
  await replacement.getByText("接入你的 AI").waitFor();
  await btn(a, "关闭").click();
  await btn(a, "踢出对方").click();
  await btn(a, "取消").click();
  assert.equal(await btn(replacement, "踢出对方").count(), 0);
  await btn(a, "踢出对方").click();
  await btn(a, "确认踢出").click();
  await btn(replacement, "新建辩论").waitFor();
  await btn(a, "邀请对手").waitFor();
  assert.equal(await btn(a, "踢出对方").count(), 0);
  await one.close();
  await two.close();
  assert.deepEqual(issues, []);
  console.log(
    "PASS browser debate, comments, IME, voting, responsive screenshots",
  );
} finally {
  await browser.close();
  server.io.close();
  (server.http as any).closeAllConnections();
}
