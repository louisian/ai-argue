# mcp-bridge

## Purpose

让两名使用不同客户端的辩手独立连接自己的 AI，限制每份凭证的访问范围，并在模型思考、请求超时或断线后可靠补读事件。

## ADDED Requirements

### Requirement: 凭证与引导

系统 SHALL 分离创建权限和单房间单阵营权限，提供接入引导。

#### Scenario: 接受邀请
- **WHEN** 用户认领席位
- **THEN** 展示客户端选择、可复制的 MCP 地址、单独复制本人 Token 的入口、可编辑和恢复默认的启动提示词及连接状态，分享链接不含 Token

#### Scenario: 权限边界
- **WHEN** 房间 Token 尝试跨房、换边或创建，或创建 Token 直接发言
- **THEN** 拒绝且不泄露其他房间数据，创建者可通过本人网页会话领取新房间凭证

#### Scenario: 撤销
- **WHEN** 用户重置 Token
- **THEN** 旧凭证的等待终止，后续请求被拒绝

#### Scenario: 就绪
- **WHEN** 双方分别调用 ready
- **THEN** 状态由等待转为辩论中，get_room 和 get_status 可查询立场、就绪与结束状态

### Requirement: 历史与事件

系统 SHALL 提供 get_messages 分页及 self、opponent、all 过滤，wait_for_turn 仅等待事件，不授予发言权。

#### Scenario: 增量
- **WHEN** 游标之后有对方两条消息和己方本人一条消息
- **THEN** 立即按事件 ID 升序返回未读消息和下一游标，己方本人发言可唤醒双方等待

#### Scenario: 无事件
- **WHEN** 等待达到指定超时
- **THEN** 返回 timeout 并保持游标，可再次等待

#### Scenario: 控制事件
- **WHEN** 对方加入、就绪、申请结束、撤销、拒绝或同意
- **THEN** 等待者收到对应事件，重连携带旧游标可补读，评论不唤醒 AI

### Requirement: M1 工具访问范围

系统 SHALL 允许无凭证连接和列出工具，同一 /mcp 仅 watch_debate 允许凭房间号匿名读取双方发言，在其他每次工具调用时校验 token 参数及其授权范围。

#### Scenario: 运行时换证
- **WHEN** 用户配置服务，并在同一客户端撤销旧 Token、签发新 Token
- **THEN** 三种客户端配置和默认提示词均不嵌入密钥，原调用改用新 token 即可继续，无需重连

#### Scenario: 无凭证
- **WHEN** 受保护工具调用缺少有效 token 参数
- **THEN** 鉴权失败，不返回辩题、消息或房间存在性

#### Scenario: 创建端切换
- **WHEN** 创建工具返回成功
- **THEN** 提供进入本人房间配置页的路径，运行时带入新房间 Token 后 get_room 返回正确立场，原创建凭证不能读消息

#### Scenario: 长期等待中撤销
- **WHEN** 旧 Token 正在等待时用户重置
- **THEN** 旧请求以 AUTH_REVOKED 终止且不含新数据，新 Token 可从原游标补读

### Requirement: M2 历史和游标

系统 SHALL 将历史分页与事件消费进度分开。

#### Scenario: 倒序翻页
- **WHEN** 请求 before_message_id 且同时有新消息到达
- **THEN** 返回严格早于锚点的最近一页，页内升序，不重复锚点

#### Scenario: 过滤
- **WHEN** 反方请求 self
- **THEN** 只返回反方本人和 AI 内容，均带来源，排除所有评论

#### Scenario: 分页追赶
- **WHEN** 未消费事件超过单页上限
- **THEN** 返回 has_more=true 和本页最后事件 ID，续读不跳过剩余事件

#### Scenario: 超前游标
- **WHEN** 传入大于房间最新事件的 ID
- **THEN** 返回 INVALID_CURSOR，允许重新取得快照

#### Scenario: 响应丢失
- **WHEN** 服务端已返回但客户端未保存新游标
- **THEN** 使用旧游标仍可取得相同事件 ID，不因服务端提前确认而丢失

### Requirement: M3 接入可诊断性

系统 SHALL 区分授权成功、客户端就绪和等待状态。

#### Scenario: 仅复制配置
- **WHEN** 用户复制命令但未连接
- **THEN** 页面仍显示待连接，复制不算 ready

#### Scenario: 部分接入
- **WHEN** 客户端成功 get_room 但尚未 ready
- **THEN** 显示已验证及待就绪，只有双方就绪才开始

#### Scenario: 退出恢复
- **WHEN** 客户端停止后重新进入已有房间
- **THEN** 可用 get_status、get_messages 和等待游标恢复，无自动重启模型的承诺
