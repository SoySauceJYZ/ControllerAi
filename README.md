# ControllerAi · Todo With Agent

ChatGPT 风格的 Windows 桌面客户端，页面沿用当前 Demo。整个应用当前只有一个功能入口：**Todo With Agent**。

## Windows 客户端

- `release/0.4.22/ControllerAi-0.4.22-win-x64-setup.exe`：Windows x64 安装包。退出旧版后双击安装，默认安装给当前用户，可选择安装目录。安装后可从开始菜单启动，并在 Windows「已安装的应用」中卸载。
- 页面资源、字体和图标随客户端打包，使用本地 `orbit://app/` 协议加载。
- 提供 Windows 原生标题栏、最小化、最大化、关闭和单实例运行；关闭后会保存窗口大小、位置与最大化状态。
- Todo、想法、草稿和面板宽度保存在 `%APPDATA%\Orbit`。安装版沿用这份资料，升级或卸载会保留资料。
- 浏览器 Demo 的记录仍在原来的浏览器存储中；客户端使用独立资料，不会自动读取或覆盖浏览器数据。

本机构建尚未配置代码签名或自动更新。Agent 监控支持 Codex、Claude Code、DeepSeek Harness、WorkBuddy、Kimi、ZCode、千问办公、Antigravity、MiniMax Code、TRAE、OpenCode、GitHub Copilot、Cursor、Qwen Code 和 Qoder。Antigravity 包含 T3 Code 托管的会话。

## 真实 Agent 监控

- Codex：读取 `CODEX_HOME` 或 `%USERPROFILE%\.codex` 下的会话 JSONL、归档会话与只读原生索引，显示实际标题、工作目录、项目、最新事件和用量。
- Claude Code：读取 `CLAUDE_CONFIG_DIR` 或 `%USERPROFILE%\.claude` 下的 `projects` 会话，按消息去重，并合并同一对话下的子代理用量。
- DeepSeek Harness：读取 `DSH_HOME` 或 `%USERPROFILE%\.dsh` 下的 v4 多帧 zstd / JSONL 会话，按模型消息去重，输入包含缓存读取和写入。
- WorkBuddy：读取 `WORKBUDDY_HOME` 或 `%USERPROFILE%\.workbuddy` 下的项目 JSONL 与只读会话索引；同一模型消息的工具/回复副本只计一次，积分和上下文大小不计入 Tokens。
- Kimi：支持 `KIMI_SHARE_DIR` / `KIMI_HOME` 或 `%USERPROFILE%\.kimi` 下的 CLI wire 日志，以及桌面 Kimi Work 的旧版与 v2 内核会话（`KIMI_WORK_HOME` 可覆盖桌面资料路径）；合并 v2 子代理并去重。
- Antigravity：读取独立客户端 `%USERPROFILE%\.gemini\antigravity` 及 T3 Code 的 `.t3\userdata\providers\antigravity\<profile-hash>\antigravity-acp` 下的会话索引和 `conversations\*.db` 模型用量。按请求标识合并步骤、生成、重试和复制历史中的重复记录，今日用量按原始请求时间统计。详情标明 `T3 Code · Antigravity` 来源。只有摘要或缺少时间的用量保留未知/部分，不从积分或配额推算。
- Antigravity 路径可通过 `ANTIGRAVITY_HOME`、`ANTIGRAVITY_DATA_DIR`（逗号分隔的数据目录，亦接受其 `conversations` 子目录）覆盖；`ORBIT_T3_HOME` 可覆盖 `.t3` 根目录。不读取 T3 配置或认证文件。
- ZCode：读取 `.zcode/cli/db/db.sqlite` 的本地会话、轮次和模型用量，并通过 `.zcode/v2/tasks-index.sqlite` 补充原生项目与标题。按模型请求开始日期统计今日用量，输入已含缓存，不再重复加算。
- 千问办公：读取 QwenWorkCN 的本地任务/项目索引和 Flash 引擎的会话库。通过原生会话 ID 对应任务，今日用量按有日期的助手消息计入。
- MiniMax Code：只读读取 `.minimax/v2/sqlite/runtime-state.sqlite` 和原生会话 `messages.jsonl`，支持 `MINIMAX_DATA_DIR` 或 `MAVIS_DATA_DIR`。项目及执行状态来自本地索引，Tokens 按模型消息去重，输入含缓存读取和写入。没有可用消息用量的会话从原生 Pi 请求用量记录读取。
- TRAE：只读读取 Windows 桌面端诊断日志中的会话标题、原生项目和明确的执行事件，详情标明 TRAE、TRAE CN 或 TRAE SOLO 来源。日志覆盖范围取决于客户端保留的记录，Tokens 显示为「—」。在 Agent 监控勾选「含无用量」即可查看。
- OpenCode：只读读取 `opencode.db` 内项目、会话和模型消息记录，按单条模型消息统计用量。支持 `XDG_DATA_HOME` 和文件路径形式的 `OPENCODE_DB`。
- GitHub Copilot：只读读取 CLI 与 Copilot 桌面应用共享的 `~/.copilot/session-state` 和本地会话索引。请求用量取自事件日志，索引投影只用于没有事件用量的会话。
- Cursor：只读读取桌面端的会话和工作区索引，展示项目、会话和已记录的状态。当前可读索引缺少可核实的逐次用量时，Tokens 显示「—」。
- Qwen Code：读取 `~/.qwen/projects/*/chats/*.jsonl`，支持 `QWEN_HOME`，从消息用量和原生回合结果统计。
- Qoder：读取 Qoder 与 Qoder CN 的 CLI 会话和 IDE 原生 transcript 日志，支持 `QODER_CONFIG_DIR`。记录提供模型用量时显示 Tokens，缺少实际计数时显示「—」。
- 后台线程首次建立索引，之后每 3 秒增量读取新增记录。刷新按钮会重新检查本地来源。
- 执行状态来自原日志：明确开始/结束/交互事件与“近期活动”“状态未知”分开展示。长时间没有新执行记录时，不假定任务仍在运行或已经完成。
- 今日用量按 UTC+8 的用量记录日期计算：Codex 取累计计数的当日增量，Claude Code 取当天去重后的消息用量；不会把今日更新对话的历史累计消耗算作今日用量。
- 用量缺失显示“—”；部分会话未记录用量或有未解析记录时，汇总显示“≥”下限。输入、输出、缓存读取和缓存写入有各自的原始口径，不重复相加。
- 只有索引、没有本地日志的 Codex 历史对话仍可查看真实标题和项目；状态与用量保持未知。
- Todo、项目、想法及会话关联的操作只修改 ControllerAi 本地记录。监控统计按原客户端会话计算。
- 不读取凭据或认证文件，不修改客户端的配置/日志，不安装 hooks，也不提供任务派发、许可批准或会话控制。
- 当前时间、项目和状态范围没有已记录用量的客户端会隐藏，底部来源行也一起隐藏。可见客户端内的未知用量对话仍保留“— / ≥”口径。
- 底部刷新说明和更新时间保持同一行；所有客户端使用本地品牌图标，Codex 自动匹配浅色/深色外观。
- 网页预览不读取本机记录，也不回退到演示会话；真实监控请使用 Windows 客户端。

数据口径和边界见 [真实监控说明](docs/real-monitor.md)。

## 页面结构

- **侧栏**：只有 Todo With Agent 一个导航项。
- **中间上方 — Todo**：按项目分层管理个人待办，支持新增、编辑、完成、重新打开、删除、按文字/标签搜索与优先级筛选。项目和任务均可单独设置截止日期、自定义标签。
- **中间下方 — 想法**：每次启动默认收起；展开后独立保存文字和图片记录，支持编辑、删除、草稿保留与高度调整。每条想法最多 4 张图片（PNG/JPG/WebP），可通过按钮选择、粘贴或拖拽添加；图片在本机压缩后随想法一起保存在本地，卡片显示缩略图，点击看大图，编辑弹窗可增删图片，也支持只发图片。
- **右侧 — Agent 监控**：按“客户端 → 客户端项目 / 工作目录 → 对话”独立展示真实执行记录，支持项目、活跃/需关注筛选与只读详情。

想法只用于记录。Todo 与 Agent 监控各自管理项目和筛选。用户可以手动关联会话与任务。

监控中没有派发、启动、暂停、重试、执行许可或会话发送功能。需要处理的会话提示回到原客户端操作。

## 项目层级

- Todo 上方的项目条提供全部项目、默认项目、已有项目和项目管理入口，侧栏仍只有一个功能入口。
- 未指定或无法识别的 Todo 项目统一归入默认项目；从“全部项目”创建时默认使用它，在具体项目里创建则继承当前项目。
- Todo 项目切换、创建和删除只影响个人 Todo，监控与想法不受影响。
- 支持创建、编辑、同名检查和删除项目。项目分组右侧的编辑图标可直接修改名称、截止日期和标签；默认项目也可设日期/标签，其名称保持固定。
- 点击 Todo 行右侧的状态即可切换并立即保存。待确认和搁置也可在列表中筛选。
- 截止日期按日设置，采用自定义日历，支持“今天 / 明天 / 清除日期”和键盘选日。未完成任务今天到期或逾期时显示提示，完成后仍保留日期；跨日按 UTC+8 更新。
- 项目和任务的日期、标签分别保存，修改项目不会覆盖任务。自定义标签支持 Enter 或逗号添加、点击移除、复用已有标签；支持多词名称，每项最多 10 个标签、每个 24 字。搜索可匹配任务标签和项目标签。
- 默认项目不可删除；删除其他项目会把其中的 Todo 移入默认项目，不会删除 Todo 或操作 Agent。
- 工作目录、项目路径、来源日志和来源目录提示采用 Windows 常见路径形式，隐藏盘符/UNC 路径的内部前缀；网络共享与非 Windows 路径保留自身语义，等价的 Windows 路径不会分成多个项目。
- 点击项目路径或工作目录可在系统资源管理器中打开，点击来源日志可定位对应文件。监控底部的文件夹图标可打开来源目录。
- 会话卡片右上角的箭头支持 Codex、WorkBuddy，以及能在本地索引中精确匹配的 Claude Desktop 和 T3 Code 会话。存在多个可打开的客户端时，点击箭头选择客户端。卡片正文打开本地日志。
- Codex 和 Claude Code 的详情可切到「对话」，按 Markdown 格式只读查看本地用户与助手消息，支持表格、代码块和加载更早的消息。
- Codex 问答回执显示问题和答案。附件消息保留正文和文件名，有内嵌 PNG 原图时直接显示截图。
- 对话详情的「来源日志」旁可以复制本地会话路径，Codex 和 Claude Code 的「对话」页也提供复制入口。接手的 Agent 需要能访问该路径。
- 右键会话卡片可关联到现有 Todo，也可更换或解除关联。Todo 详情列出关联会话。关联保存在本地，删除任务时一并清理其关联。
- Todo 行上的「查看会话」显示关联会话的状态，可查看会话列表和日志。收到本轮完成记录后，入口会提示待查看，打开后清除提醒。Todo 与会话各自保留自己的状态。
- Agent 监控可切换「分组 / 列表」。列表按最近更新展开会话，显示 Agent 和原生项目，沿用当前筛选、日志详情与客户端跳转。显示方式会在本地记住。
- 监控从客户端的原生索引或实际会话工作目录生成项目列表。同名目录、不同客户端中的同名项目不会混合；未知归属使用监控自己的“未识别项目”。
- 监控项目和客户端默认全部收起；右侧筛选不改变 Todo 项目或想法。Todo 项目管理仅统计 Todo。
- 监控日期可选今日、昨日、近一周、全部和自定义。默认显示今日，近一周包含今天和前六天，自定义包含起止日期。对话、项目、来源计数及 Token 小计按 UTC+8 记录日期筛选。缺失用量显示“—”，部分可用的汇总标记下限。
- 自建项目与当前项目选择也保存在浏览器中，刷新后保留。

## 开发与构建

```sh
npm install
npm run desktop
npm run pack:win
npm run test:todo
npm run test:desktop
npm run test:monitor
npm run test:real-monitor
```

只调试网页时：

```sh
npm run dev -- --host 127.0.0.1 --port 4173 --strictPort
npm run build
```

## 本地记录

项目、Todo、想法和想法草稿使用不同的本地存储键。想法图片压缩后存在想法记录内，不产生额外文件；想法总容量有上限，超出时会提示先删除部分图片。文字草稿照旧保留，未保存的草稿图片只在当前页面内存中。桌面版在稳定的应用资料目录持久化这些记录。首次读取旧版数据时会保留 Todo 的标题、描述、项目和优先级，转换任务状态，并移除任务派发和旧对话关联字段；旧存储键保留不动。

顶部设置提供“清空数据”，确认后删除全部 Todo、自建项目及会话关联，并重置默认项目的日期与标签。想法、草稿和界面偏好继续保留。新工作区从默认项目和空列表开始。

## 快捷键与窗口适配

- `N`：新建 Todo。
- `Ctrl/Cmd + K`：聚焦 Todo 搜索。
- `Ctrl/Cmd + Enter`：保存想法。
- 想法分隔条支持鼠标拖动，聚焦后可用上下方向键调整高度。
- 小于 950px 的窗口将监控区收起为抽屉，支持焦点约束与 Escape 关闭。
- 支持浅色、深色外观与侧栏折叠。
- 拖动 Agent 监控左侧边界可调整宽度，范围为 300–640px，并根据窗口大小保留中间 Todo 的可用空间。宽度偏好单独保存，窗口临时变窄不会丢失原来的偏好。
- 监控分隔条支持左右方向键、Home/End；双击恢复响应式默认宽度。小窗口的监控抽屉也支持调整。
- 所有下拉框使用统一的自定义菜单，包含图标、选中勾、悬停态与浅色/深色主题；不使用原生 `select`。
- 下拉菜单支持方向键、Home/End、Enter/空格、字母定位、Tab 和 Escape；空间不足时自动向上展开，不被弹窗或面板裁切。

## 当前范围

支持 Codex、Claude Code、DeepSeek Harness、WorkBuddy、Kimi、Antigravity（含 T3 Code 托管）的已知本地记录格式。日志能证明的信息直接展示，缺失的状态或 Tokens 保持未知。没有用量的客户端按当前规则隐藏。

当前交付包含 Windows x64 免安装客户端、个人本地记录和只读 Agent 监控。

## 代码与检查记录

- `docs/v13-t3-antigravity-checks.json`：T3 Code 反重力采集、89 项自动检查、包内真实数据核对和交付文件校验。
- [会话跳转核对记录](docs/conversation-navigation.md)：各客户端支持的链接和本机读数。
- `desktop/main.mjs`：桌面入口、本地资源协议、窗口生命周期和资料目录。
- `desktop/preload.cjs`：桥接监控读取、刷新、订阅和打开来源位置。
- `desktop/monitor/`：后台采集、增量 JSONL / zstd 读取、客户端解析与只读原生索引。
- `src/assets/agents/README.md`：品牌资源来源。
- `docs/client-adapters.md`：新增客户端的数据格式、计数口径、证据和边界。
- `tests/additional-monitor.test.mjs`：DSH 压缩帧、WorkBuddy 去重、Kimi 新旧内核、只读索引和客户端可见性检查。
- `desktop/policy.mjs`：本地资源边界与窗口位置恢复。
- `src/assets/controllerai.png` 与 `desktop/assets/controllerai.ico`：ControllerAi 的网页与 Windows 图标。
- `electron-builder.yml`：Windows x64 免安装打包配置。
- `tests/desktop.test.mjs`：资源边界、原生窗口恢复与输入校验。
- `src/App.jsx`：单入口工作区、Todo、数据保存与分区布局。
- `src/data.js`：个人 Todo、项目、想法和旧版记录迁移，沿用现有存储键并保留截止日期/标签。
- `src/todo-metadata.js`：日期校验、UTC+8 日期、日历导航和标签规范化。
- `src/components/DeadlineField.jsx`、`TagInput.jsx`、`MetadataBadges.jsx`：自定义日历、标签输入与紧凑展示。
- `tests/todo-metadata.test.mjs`：日期边界、标签、旧数据保存/重载与项目/任务元数据独立性检查。
- `src/monitor-data.js`：独立的状态、项目身份和用量显示口径，不含演示会话，也不依赖 Todo 项目。
- `src/hooks/useMonitor.js`：订阅桌面后台快照，保持监控筛选独立。
- `src/monitor-layout.js`：监控宽度边界与偏好读取。
- `src/time.js`：共用的时间格式化。
- `src/components/IdeasPanel.jsx`：想法记录。
- `src/components/AgentMonitor.jsx`：只读会话监控与日志。
- `src/components/TodoDialog.jsx`：个人 Todo 编辑表单。
- `src/components/ProjectDialog.jsx`：项目创建、切换与安全移除。
- `src/components/Ui.jsx`：弹窗、图标和反馈组件。
- `src/components/Select.jsx`：共用的自定义下拉与键盘交互。
- `src/styles.css`：ChatGPT 风格主题与尺寸适配。
- `tests/monitor-data.test.mjs`：客户端项目身份、用量汇总与旧 Todo 迁移检查。
- `tests/monitor-layout.test.mjs`：桌面/抽屉宽度限制与窗口收窄行为检查。
- `tests/real-monitor.test.mjs`：真实格式兼容、去重、生命周期、增量读取、损坏/半写入记录、原生索引只读与后台刷新检查。
- `scripts/probe-monitor.mjs`：只输出数量和耗时的后台诊断；`--packaged` 检查已打包采集模块，不输出对话文本。
- `docs/v5-interaction-checks.json`：监控独立性检查；历史检查记录保留在同目录。
- `docs/v6-dropdown-checks.json`：五处自定义下拉的交互、主题与窗口适配检查。
- `docs/v7-monitor-checks.json`：Tokens 汇总、实际拖动、宽度持久化与窗口适配检查。
- `tests/monitor-period.test.mjs`：跨日增量、重复用量、基线缺失、UTC+8 午夜、今日筛选和后台日期切换。
- `design-qa.md`：本次自动检查记录；交互验收由用户完成。

React 19、Vite 6、Phosphor 图标；图标随应用打包，没有远程字体或图片依赖。
