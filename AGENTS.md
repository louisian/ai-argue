## 关键规则

1. **数据库安全：** 禁止执行任何数据库写入或修改指令，包括 Alembic 操作和修改数据的测试。提供相应 SQL 或命令，由用户自行执行。
2. **开发规范：** 所有计划必须使用 OpenSpec，禁止在 `docs/plans` 中编写计划。
3. **后端优先：** 前后端均可完成的业务逻辑（如排序、账号提交等）统一由后端实现。
4. **UI 开发：**
   - 全站统一采用 **shadcn/ui** 视觉风格，通用组件使用 **shadcn/ui**，主辩论聊天界面使用 **assistant-ui**。观众评论区及 MCP 接入界面保持相同风格。
   - 不引入 Ant Design 或 Ant Design X。
   - 涉及 UI 操作时必须使用对应 UI 库的 MCP。本项目使用 shadcn MCP 查询组件和示例。
   - 除非用户明确要求，禁止使用任何 Card 组件。
5. **UI 提示规范：**
   - 禁止在数据、数值、图表、表格、表单字段及内容区下方直接添加解释性提示、辅助说明、备注或使用指南。
   - 必要的解释性信息统一收纳在对应标题旁的问号（?）图标中，通过悬浮或点击显示 Tooltip。
   - Tooltip 必须简洁，不得默认展开或占用固定页面空间。
   - 禁止使用独立提示卡片、说明框、Banner、底部注释、灰色辅助文字等方式绕过规范。
   - 数据、单位、必要字段名称及操作反馈不受此限制。非必要说明直接省略。
6. **代码检查：** 每次前端修改后，必须执行 `pnpm run format` 和 `pnpm run verify:policy`。

## Git 提交规则

提交消息必须使用英文，格式为 `<type>(<scope>): <subject>`。冒号后必须有空格，scope 选填，type 和 subject 必填。

提交类型包括 feat（新功能）、fix（修复 Bug）、docs（文档注释）、style（代码格式）、refactor（重构、优化）、perf（性能优化）、test（增加测试）、chore（构建或辅助工具变动）、revert（回退）、build（打包）。

示例：`feat(miniprogram): add template messaging support`
