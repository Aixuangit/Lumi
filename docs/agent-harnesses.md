# Lumi 多执行引擎

Web 设置 → 模型配置 → 对话与脚本 → 执行引擎，可选择 OpenClaw、Codex 或 OpenCode。
默认继续使用 OpenClaw；保存新选择后新建对话，已有对话保留原引擎、原生会话 ID、模型和 Codex 文件权限。
已有 OpenClaw 对话根据历史记录识别，不会因切换默认引擎丢失历史。

## 接入方式

| 引擎 | 协议 | 认证与模型 |
| --- | --- | --- |
| OpenClaw | 现有 gateway / CLI | 保留 Lumi 现有供应商与网关配置 |
| Codex | `codex app-server`，私有 stdio | 沿用 Codex CLI 自身配置；模型列表从 `model/list` 读取 |
| OpenCode | `opencode acp`，ACP v1 stdio | 沿用 OpenCode 自身配置；模型列表从 `opencode models` 读取 |

引擎选择与媒体供应商配置独立。生图、视频和配音仍使用原有通道。
在 Codex / OpenCode 的引擎设置中，模型留空表示使用原生默认值；可拉取列表或手动填写。
更改默认模型后新建对话，旧会话继续使用创建时保存的模型。会话内模型切换按钮仍用于 OpenClaw。
当前集成覆盖 Web 流式与非流式聊天；终端 `lumi chat` 和其它 OpenClaw 专用 CLI 命令仍沿用原实现。

## 安装与登录

CLI 必须安装在运行 Lumi Web 的同一用户账户下：

```sh
npm install -g @openai/codex
codex login
npm install -g opencode-ai
opencode auth login
```

Lumi 不复制、迁移或显示原生引擎的认证文件。设置页的“已检测到”要求 CLI 能成功响应 `--version`，
实际账号认证和模型权限仍以原生 CLI 为准。安装或修复后重新打开设置。
非交互启动时会补充常见 npm、nvm、fnm、Homebrew、OpenCode 和 Lumi 本地 Node 安装目录，保留 PATH 已有优先级。
可通过 `LUMI_AGENT_RUNTIME=codex|opencode|openclaw` 固定默认引擎，此时设置页禁止保存切换。

## 会话与权限

- 每轮继续注入 Lumi 的品牌快照、画像、当前会话附件和资料引用，技能路径仍是 `skills/openclaw/`。
- 原生进程以 Lumi 项目根为工作目录。提示文档仍来自 `openclaw/workspace/`，没有重命名原有目录。
- 原生会话 ID 保存在 `outputs/_sessions/harness/`；默认引擎配置保存在 `outputs/_harness/config.json`。
- 同一会话依然使用进程内锁和跨进程文件锁。网络断线只断开前端转发，后台继续完成并保存恢复记录。
- “停止”会发送原生取消请求并清理进程树；ACP 在有限预算内等待取消确认。
- Codex 可选择只读或项目工作区写入，额外权限通过聊天题卡逐次确认。本次集成不开放自动批准开关。
- OpenCode 沿用自身权限策略，通过 ACP 转发本次授权请求；它不自动获得 Codex 的操作系统文件沙箱。
- 权限问答的读取和回答检查品牌访问权限。过期、错误或跨品牌的回答不会解锁操作。
- 切换默认引擎不会迁移已有原生历史；删除 Lumi 会话绑定也不删除对应 CLI 的原生历史。

原生 CLI 具有自己的工具和登录态。品牌上下文与 Web API 访问检查继续生效，但不构成对原生 CLI 的操作系统级品牌文件隔离。

## 验证

```sh
.venv/bin/python -m pytest tests/test_agent_harnesses.py tests/test_rpc_client_pressure.py tests/test_harness_workspace.py
cd web/frontend && npm run build
# 回到项目根后
.venv/bin/python tests/browser/harness_smoke.py
```

协议测试通过独立 stdio 子进程覆盖流式事件、原生续接、授权允许/拒绝、异常、并发压力、取消确认和进程树清理。
浏览器验收使用临时品牌与输出目录，不调用模型、不发布内容、不改真实引擎配置。
真实 CLI 的模型目录和 ACP 初始化可独立测试，不代表已验证账号的付费推理能力。

实现改编自 [Easel 上游适配层](https://github.com/ZJU-REAL/Easel/tree/b29d0d72d7988c7fbacd9f8c6c793c596e4854f9/easel/harnesses)，
并遵循 [Codex app-server 文档](https://developers.openai.com/codex/app-server/)
与 [OpenCode ACP 文档](https://opencode.ai/docs/acp/)。

## 本机验证记录（2026-10-17）

- 修复损坏的 Codex CLI，安装稳定版 0.163.0；安装 OpenCode 1.19.3。
- 真实 Codex app-server 成功返回 7 个模型；OpenCode 返回 12 个模型，ACP v1 初始化成功且声明支持历史续接。
- 相关 Python 回归 230 项通过；前端构建与隔离浏览器验收通过。
- 运行中的 Lumi 服务已重新加载，默认引擎仍为 OpenClaw；从实际 Web 接口验证了原生模型列表。
- 没有发起真实模型推理、工具执行或社媒发布；没有切换用户的默认执行引擎。
