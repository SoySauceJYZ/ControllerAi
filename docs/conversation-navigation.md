# 会话跳转核对记录

Orbit 0.4.5 从监控快照解析会话 ID。卡片右上角的箭头打开精确匹配的会话。多个客户端都能定位时，由用户选择。卡片正文打开 Orbit 日志。

| 客户端 | 路由依据与范围 |
| --- | --- |
| Codex | `codex://threads/<id>` 打开现有本地会话。[官方说明](https://learn.chatgpt.com/docs/app/commands#deep-links) |
| WorkBuddy 5.11.3 | 安装包 `renderer/assets/deeplink-CUHVo-tH.js` 将 `workbuddy://chat/<id>` 映射到 `/task/<id>`。REA 证据 `ev_3e2cb3c366af0d89b54d8b0a3f121b7628ecd7cf8c542a91e8c058700444c7e1`。 |
| Claude Desktop 5.11492.2 | 安装包的 Claude Code 快捷入口以 `claude://code/continue?session=<local_id>` 打开已有且未归档的桌面会话。Orbit 仅在已登记的 `cliSessionId` 与日志精确且唯一匹配时提供此入口。桌面端账号需能访问该会话。REA 对主包的完整分析超时，部分证据 `ev_2837446ee2e4d9514694201d679e7f5dce6dce1c28fcf7a00fe87c4e45d7b205`。路由判断另外核对了 ASAR `.vite/build/index.chunk-C8fqCNNh.js` 的实际分发与会话查找逻辑。 |
| T3 Code | `t3code://threads/<environmentId>/<threadId>`。Orbit 通过本地环境 ID 及原生提供方会话的强标识，匹配到唯一未删除的 T3 会话。适用于采集到的反重力托管记录和可匹配的 Codex、Claude Code 日志。[官方路由源码](https://github.com/pingdotgg/t3code/blob/main/packages/shared/src/promptLinks.ts#L193-L222) |
| DeepSeek Harness 0.2.2-rc.3 | 已检查安装包 `lib/main.js` 的协议处理和 Windows 二次启动路径。`dsh://open` 唤起窗口，已查路径没有会话定位参数。REA 证据 `ev_c67f28dc621a27e7abd193dc26e46df61a4b6320d18b2641525b094cd8768dd3`。[官方说明](https://github.com/deepseek-ai/deepseek-harness/blob/master/apps/desktop/README.md) |
| Kimi Work 3.2.24 | 已检查安装包 `out/main/index.js` 的 Windows 协议分发。`kimi-work:` 有通用工作区、分享和插件入口，已查分支没有传入本地 Work 会话 ID。较早的 REA 主包检查为部分证据 `ev_cf18e6e327592204cf0ee62655d945d7d433487fae2ea66b59a290c5b57a7f43`。 |
| 独立 Antigravity 2.32.2 | 已查 ASAR 主进程和内置 Hub 的协议接收分支。普通 `open` 链接处理首页、项目或草稿参数，已查分支没有用会话 ID 开启旧会话。REA 证据 `ev_b16a53e79fd28c70871d8cfb634e33110384aa1d0979277673ad6933bd67b676`。[官方会话查找方式](https://antigravity.google/docs/search) |

安装包检查为静态证据。包内采集器在本机读到 38 条可定位的 WorkBuddy 记录和 6 条可定位的 T3 反重力记录。当前 36 条 Claude Code 日志没有匹配到 Claude Desktop 的本地会话条目。95 项自动检查通过，包含合成的 Claude Desktop 和 T3 匹配验证。交互验收由用户完成。
