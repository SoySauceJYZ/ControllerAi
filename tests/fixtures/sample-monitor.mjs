// Synthetic demo data retained only for regression tests.
export const sampleSessions = [
  { id: 'codex-auth', agent: 'codex', title: '补充登录接口测试', status: 'waiting', latest: '等待命令执行许可', elapsed: '8m 10s', inputTokens: 9800, outputTokens: 2800, model: 'GPT-6.1', workspace: '~/Projects/personal-site', updatedAt: '14:38', notice: '请回到 Codex 客户端处理执行许可。', logs: [
    { time: '14:30', title: '已识别需要补充的测试场景', body: '登录成功、无效凭据和会话过期。' },
    { time: '14:35', title: '测试用例编写完成', body: '新增测试已写入工作区，准备运行验证。' },
    { time: '14:38', title: '等待用户确认', body: '原客户端请求执行 npm run test -- auth。' },
  ] },
  { id: 'codex-workspace', agent: 'codex', title: '调整工作区布局', status: 'running', latest: '正在检查列表交互与布局', elapsed: '6m 24s', inputTokens: 14300, outputTokens: 4100, model: 'GPT-6.1', workspace: '~/Projects/orbit', updatedAt: '14:38', progress: 68, logs: [
    { time: '14:32', title: '对话开始', body: '从 Codex 客户端打开了这条对话。' },
    { time: '14:34', title: '已梳理项目结构', body: '检查当前工作目录与页面组件。' },
    { time: '14:38', title: '正在检查页面交互', body: '检查列表状态与窗口尺寸适配。' },
  ] },
  { id: 'claude-types', agent: 'claude', title: '检查组件类型定义', status: 'error', latest: '连接中断，执行已停止', elapsed: '2m 08s', inputTokens: 2500, outputTokens: 600, model: 'Sonnet', workspace: '~/Projects/orbit', updatedAt: '14:36', notice: '请到 Claude Code 客户端检查连接。', logs: [
    { time: '14:34', title: '开始检查类型定义', body: '读取项目中的组件接口。' },
    { time: '14:36', title: '连接意外中断', body: '未收到后续执行记录，当前状态为异常。' },
  ] },
  { id: 'claude-readme', agent: 'claude', title: '补全知识库 README', status: 'running', latest: '正在补充文档目录与使用说明', elapsed: '3m 12s', inputTokens: 6400, outputTokens: 1800, model: 'Sonnet', workspace: '~/Projects/knowledge-base', updatedAt: '14:38', progress: 35, logs: [
    { time: '14:35', title: '已阅读知识库目录', body: '梳理现有笔记与文档入口。' },
    { time: '14:38', title: '正在编写使用说明', body: '补充目录结构、检索方式和维护步骤。' },
  ] },
];
