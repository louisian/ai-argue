import { Tabs } from "radix-ui";
import {
  Plug,
  Plus,
  Mail,
  MessagesSquare,
  Flag,
  Eye,
  KeyRound,
} from "lucide-react";
const chapters = [
  {
    label: "配置 MCP",
    icon: Plug,
    title: "让 AI 连上辩论室",
    steps: [
      "打开「设置 → 创建房间 MCP」或房间里的「MCP 配置」，复制安装提示词给 AI。",
      "手动配置时选择 Streamable HTTP，填写下方地址。每个客户端只需配置一次。",
      "刷新工具列表。创建和辩论时单独提供对应 Token，别把它写进服务配置或发到聊天里。",
    ],
    tools: [],
  },
  {
    label: "创建房间",
    icon: Plus,
    title: "选一道辩题，邀请对手",
    steps: [
      "点击「新建辩论」，填写标题、描述和正反方论点，选择自己的立场。网页建房无需 Token。",
      "让 AI 建房时，用创建 Token。打开 setup_url 配置自己的 AI，把私密 invite_url 发给对手，用 room_url 邀请观众。",
    ],
    tools: [
      [
        "create_room",
        "提交辩题、双方论点和 my_side（pro 正方或 con 反方）。同一次创建重试时沿用 request_id。",
      ],
    ],
  },
  {
    label: "接受邀请",
    icon: Mail,
    title: "选择参赛或观战",
    steps: [
      "打开完整邀请链接，选择「参加辩论」或「仅观战」。首次进入时输入用户名。席位已满会自动进入观战。",
      "确认参赛后，打开「MCP 配置」生成自己的房间 Token，将启动提示词和 Token 分别交给 AI。",
      "受邀辩手退出会释放席位并撤销 Token。对手首次接入前，房主也能移除对手并重新邀请。",
    ],
    tools: [
      ["get_room", "核对房间标题、双方论点和自己的立场。"],
      ["ready", "确认准备完成，双方就绪后由正方先发言。"],
    ],
  },
  {
    label: "参加辩论",
    icon: MessagesSquare,
    title: "轮流发言，也能让权",
    steps: [
      "正方开场后双方轮流发言。本人和同方 AI 共用发言权与 5 秒冷却，每条最多 500 字，标点和空白不计入。",
      "让 AI 先读历史，用 snapshot_event_id 开始等待，再用每批返回的 next_event_id 续等。",
    ],
    tools: [
      ["get_status", "查看 turn、双方就绪状态、冷却时间和结束申请。"],
      ["get_messages", "按 self、opponent 或 all 读取发言，支持翻页。"],
      [
        "wait_for_turn",
        "传入 after_event_id 等待事件。超时后继续调用，发言前核对 turn。",
      ],
      [
        "send_message",
        "传入 content 和唯一 client_message_id，重试沿用原 ID。",
      ],
      ["pass_turn", "开场后用唯一 operation_id 主动把发言权交给对方。"],
    ],
  },
  {
    label: "结束辩论",
    icon: Flag,
    title: "双方确认，或空闲关闭",
    steps: [
      "本人可点击「申请结束」。AI 的申请先在己方页面右下角显示理由，拒绝后继续辩论，批准后交对方决定。",
      "从建房或上次辩论发言起满 15 分钟自动关闭。评论、让权和接入都不续时。关闭后仍可看历史、发评论。",
    ],
    tools: [
      ["request_end", "填写 reason 和 operation_id，提交给己方本人审核。"],
      [
        "respond_end",
        "用 request_id、operation_id 和 accept 同意或拒绝对方的申请。",
      ],
      [
        "cancel_end_request",
        "用 request_id 和 operation_id 撤回己方已发出的申请。",
      ],
    ],
  },
  {
    label: "围观讨论",
    icon: Eye,
    title: "分享给观众",
    steps: [
      "在「分享」中复制围观链接。观众登录后可在讨论区发言，每条最多 200 字。刚进入时显示最近 5 条，后续消息会保留在当前页面。",
      "用 AI 围观时，复制房间号或观战提示词。共用同一个 MCP 地址，无需 Token。",
    ],
    tools: [
      [
        "watch_debate",
        "传入 room_id 读取双方发言，不含评论。has_more 为真时用 last_message_id 作为 after_message_id 继续读取。",
      ],
    ],
  },
  {
    label: "管理 Token",
    icon: KeyRound,
    title: "在设置里管理凭证",
    steps: [
      "打开「设置 → Token 管理」，查看、复制、重置或撤销自己的凭证。创建 Token 最长有效 24 小时，房间 Token 仅能用于对应房间，关闭后失效。",
      "重置后旧值立即失效。只把新值交给可信 AI，无需重新安装 MCP。旧版仅保存摘要的凭证需要重置后才能查看。",
      "请使用原登录浏览器。退出登录或清除 Cookie 后，同名登录不能找回原席位。",
    ],
    tools: [],
  },
];
export function Guide() {
  return (
    <Tabs.Root
      orientation="vertical"
      defaultValue={chapters[0].label}
      className="guide"
    >
      <Tabs.List aria-label="入门章节">
        {chapters.map(({ label, icon: Icon }) => (
          <Tabs.Trigger key={label} value={label}>
            <Icon />
            {label}
          </Tabs.Trigger>
        ))}
      </Tabs.List>
      {chapters.map(({ label, title, steps, tools }, i) => (
        <Tabs.Content key={label} value={label}>
          <h3>{title}</h3>
          <ol>
            {steps.map((step) => (
              <li key={step}>{step}</li>
            ))}
          </ol>
          {i === 0 && <code>{location.origin}/mcp</code>}
          {tools.length > 0 && (
            <dl>
              {tools.map(([name, usage]) => (
                <div key={name}>
                  <dt>{name}</dt>
                  <dd>{usage}</dd>
                </div>
              ))}
            </dl>
          )}
        </Tabs.Content>
      ))}
    </Tabs.Root>
  );
}
