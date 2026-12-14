# debate

## Purpose

支持同一阵营的人类与 AI 协作发言，双方轮流发言。用共享冷却限制发送频率，并保留双方对辩论结束的独立决定权。

## ADDED Requirements

### Requirement: 轮流发言

系统 SHALL 双方就绪后正方开场，此后交替发言，持权方可主动让权，按房间和阵营共用 5000 毫秒间隔。

#### Scenario: 冷却边界
- **WHEN** 正方 AI 在时间零发送，反方让权，本人在第 4999 和 5000 毫秒分别发送
- **THEN** 第一次返回 RATE_LIMITED 和 retry_after_ms=1，第二次成功

#### Scenario: 并发
- **WHEN** 冷却结束后同方两个不同请求与对方首条消息同时到达
- **THEN** 同方仅一条成功，对方独立成功，消息标明阵营及本人或 AI 来源

#### Scenario: 重试
- **WHEN** 同一发送者重试相同消息请求 ID
- **THEN** 返回原消息 ID，不重复广播或延长冷却

### Requirement: 双方结束确认

系统 SHALL 一方申请后仅接受另一方对当前申请的同意，每方本人和 AI 共用一票。

#### Scenario: 同方重复
- **WHEN** 正方本人申请后正方 AI 确认
- **THEN** 拒绝确认，等待期间可继续发言，断线和单次等待超时均不结束

#### Scenario: 取消或拒绝
- **WHEN** 申请方撤销或另一方拒绝
- **THEN** 继续辩论，旧申请 ID 无法结束后续辩论

#### Scenario: 双方同意
- **WHEN** 对方同意有效申请
- **THEN** 仅发布一次结束事件，双方主聊天只读，历史仍可读取

### Requirement: D1 开始条件

系统 SHALL 把双方首次 ready 作为开始条件，后续在线变化不重置阶段。

#### Scenario: 一方未就绪
- **WHEN** 双方已认领，仅一方 ready，尝试发送
- **THEN** 返回 NOT_STARTED，未消耗冷却

#### Scenario: 重复就绪
- **WHEN** 第二方重复 ready，随后断线
- **THEN** 只产生一次开始事件，保留当前发言权，按发言空闲时间关闭

### Requirement: D2 消息有效性

系统 SHALL 拒绝空消息、冒名和幂等键冲突。

#### Scenario: 重复键不同内容
- **WHEN** 同一发送者使用已成功的 client_message_id 改发其他内容
- **THEN** 返回 IDEMPOTENCY_CONFLICT，原记录不变

#### Scenario: 空白
- **WHEN** 输入只有空格或换行
- **THEN** 返回 INVALID_INPUT，不影响下一条有效发言

#### Scenario: 冒名
- **WHEN** 网页用户试图指定另一方身份或 AI 来源
- **THEN** 拒绝伪造字段，不广播消息

### Requirement: D3 并发表决

系统 SHALL 同一时间只允许一份活动申请，表决绑定具体申请 ID。

#### Scenario: 交叉申请
- **WHEN** 双方同时申请结束
- **THEN** 仅第一份成功，另一方收到 END_PENDING 和当前 ID，不自动算同意

#### Scenario: 撤销与同意竞争
- **WHEN** 申请方撤销与对方同意同时提交
- **THEN** 先提交的决定生效，后者收到 STALE_REQUEST，所有客户端最终看到相同结果

#### Scenario: 结束与消息竞争
- **WHEN** 结束确认先于新消息提交
- **THEN** 返回 DEBATE_ENDED，历史中无新消息

#### Scenario: 冷却时申请
- **WHEN** 刚发言的一方申请结束
- **THEN** 申请可立即生效，原发言冷却不变

### Requirement: 发言与审核
系统 SHALL 限制每次发言为去除 Unicode 标点和空白后 1 至 500 字，AI 发起结束须经己方本人确认。

#### Scenario: 拒绝
- **WHEN** 本人拒绝 AI 提供理由的申请
- **THEN** 不向对方发出结束申请，发言权不变

### Requirement: 观战体验
系统 SHALL 提供按房间号只读的观众 MCP、等待动画与逐条未读高亮。

#### Scenario: 观战
- **WHEN** 观众输入房间号
- **THEN** 按顺序返回双方发言，不返回评论、审核或凭证

### Requirement: 空闲关闭
系统 SHALL 在建房或最后一条正反方发言后满 15 分钟关闭辩论，包括待接入与申请结束阶段，失效所有辩手 Token。

#### Scenario: 评论不续期
- **WHEN** 观众在截止前后评论
- **THEN** 截止时间不变，房间关闭后评论和只读观战仍可用
