<p align="center"><img src="web/static/lumi-panda.png" width="150" alt="Lumi 熊猫"></p>
<h1 align="center">Lumi</h1>
<p align="center">从网页参考到品牌创作，再到发布草稿的本地社媒工作台</p>
<p align="center"><strong>简体中文</strong> · <a href="README_EN.md">English</a> · <a href="extensions/lumi-clipper/README.md">浏览器插件</a> · <a href="LICENSE">Apache-2.0</a></p>

> **项目来源声明：Lumi 是基于 [ZJU-REAL/Easel](https://github.com/ZJU-REAL/Easel) 复刻与二次开发的衍生项目。**
> 保留 Easel 的基础架构、技能体系与上游 Git 历史，在此基础上增加浏览器采集、资料库、多品牌工作空间和创作到发布的衔接功能。本项目由衍生项目维护者独立维护，非 Easel 官方版本，也不代表浙江大学、北京大学或原作者团队。原项目及第三方组件版权归各自作者所有。
>
> 差异对照以本仓库继承的 Easel 提交 `40f08d9` 为基线，不意味着这些功能在上游未来版本中不会出现。原项目是社媒 Agent 与内容工作流的来源，不能把这些既有能力全部归为 Lumi 原创。

![Lumi 本地工作台，演示品牌和演示作品](assets/readme/screenshots/01-workspace-light.png)

## 目录

- [相较 Easel 增加了什么](#相较-easel-增加了什么)
- [截图与功能详解](#截图与功能详解)
- [快速开始](#快速开始)
- [浏览器插件安装与配对](#浏览器插件安装与配对)
- [完整使用流程](#完整使用流程)
- [模型与配置](#模型与配置)
- [数据保存与备份](#数据保存与备份)
- [能力边界与常见问题](#能力边界与常见问题)
- [开发与验证](#开发与验证)
- [目录结构](#目录结构)
- [来源与许可证](#来源与许可证)

## 相较 Easel 增加了什么

Easel 已经提供基于 OpenClaw 的社媒 Agent，以及热点发现、选题策划、图文与音视频生成、账号画像、内容日历、多平台发布和归因等基础能力。Lumi 主要围绕「参考资料怎样进来」「多个品牌怎样分别管理」「如何把成品接到发布流程」继续开发。

| 方向 | 继承的 Easel 基线 | Lumi 新增或改造 |
| --- | --- | --- |
| 浏览器采集 | 基线没有此独立采集扩展 | 自带 Manifest V3 插件「保存到 lumi」，支持网页、摘录、图片、链接和部分社媒媒体采集 |
| 参考资料 | 素材附件与内容产物管理 | 独立资料库，保存来源、作者、全文、备注、分组、标签及本地媒体，支持任务状态、重试和回收站 |
| 创作引用 | 对话、账号画像与附件 | 资料引用卡片、历史引用快照、完整参考上下文导入，原资料修改后历史引用仍可复现 |
| 品牌事实 | 账号画像与运营记忆 | 品牌介绍、定位、人群、语气、产品规格、卖点、允许宣传信息、关联账号与品牌素材 |
| 多品牌 | 通用项目、会话、日历与草稿 | 品牌空间切换；会话、作品、排期、灵感、发布草稿分别归属品牌；支持归档与旧数据迁移 |
| 品牌创作 | 既有 Agent 和内容技能 | 选品牌、产品、账号及参考资料后，完整导入到新对话；继续用常规聊天与工具创作 |
| 参考笔记改写改图 | 原有小红书创作、图像生成编辑 | 增加 `xhs-note-recreate`，逐图查看参考，保留叙事与顺序，整张重新生成；只有明确选择产品时才替换产品 |
| 发布草稿 | 发布中心与项目内容库 | 从内容库按文章、素材组导入；优先提取发布章节，过滤过程素材，保留完整正文和配图顺序 |
| 小红书手机交接 | 平台登录与浏览器发布 | 手机扫码发布预览，局域网交接文案及素材，在手机 App 内检查并确认 |
| 媒体查看 | 成品展示 | 统一放大预览、缩放、前后切换与视频播放，接入资料库、品牌素材和发布导入 |
| 界面与命名 | Easel 命名与原有界面 | Lumi CLI、独立 OpenClaw profile、熊猫视觉、日夜模式与更集中导航 |

本版本技能契约校验识别 **115 个技能**。技能数量并不代表所有第三方模型或平台操作都已在当前机器验收；模型配置、平台登录、外部接口与网络仍影响实际执行。

## 截图与功能详解

**以下 17 张截图来自当前代码运行的真实界面，使用隔离数据库、虚构品牌、演示网页和合成配图。** 未使用真实账号、聊天内容或配对密钥；演示素材不是 AI 实际生成或平台采集成功的证明。手机二维码来自临时演示服务，服务已关闭，图片仅展示交互。截图说明与功能边界应一起阅读。

### 1. 独立浏览器插件：把看到的内容保存下来

插件源码与主项目一起开源，目录为 [`extensions/lumi-clipper`](extensions/lumi-clipper)。无需另一个桌面采集软件，插件直接连接本机 Lumi。

- 点击工具栏可预览网页标题、正文、作者和图片。
- 右键页面、选中文字、图片或链接，选择对应保存入口。
- 保存前可修改正文、分组、标签、备注，勾选需要下载的媒体。
- 对重复来源选择更新或另存，避免把重复内容当成新资料。
- 小红书图文支持按目标笔记 ID 解析详情页状态和图片顺序；短链接按需申请站点权限并打开临时页。
- 正文入库与媒体下载分别进行，逐图显示状态；下载失败仍保留正文和来源。

![插件采集预览：编辑正文、分组、标签与备注](assets/readme/screenshots/17-extension-capture.png)

插件使用 `activeTab`、`scripting`、`storage`、`contextMenus` 和本机接收地址权限。仅在主动点击或右键时采集；小红书详情与短链接按需申请权限。插件当前仅支持 `localhost` / `127.0.0.1`，尚不支持远程服务器配对。

![插件连接设置：扩展 ID、接收地址与配对凭证](assets/readme/screenshots/16-extension-settings.png)

### 2. 资料库：参考与成品分开保存

资料库管理网页、摘录、图片和视频参考，内容库管理创作产物。每份资料有独立标题、作者、来源、正文、备注、标签、分组及下载任务。可搜索、编辑、手动上传媒体、移入回收站、恢复或重试下载。

![资料库的演示参考、标签与操作入口](assets/readme/screenshots/04-reference-library.png)

资料详情保留全文及来源，媒体保存到本地后才能作为本地素材使用。对于视频，当前引用的是标题、正文、备注和来源，不自动转写，也不自动做画面分析。

![资料详情：完整正文、备注与本地配图](assets/readme/screenshots/05-reference-detail.png)

统一媒体查看器支持放大、缩放、切换图片和播放视频，便于在引用或发布前逐个核对素材。

![本地图片放大预览](assets/readme/screenshots/06-media-preview.png)

夜间模式覆盖新增资料库及相关对话组件。

![资料库夜间模式](assets/readme/screenshots/15-reference-library-dark.png)

### 3. 配对凭证：插件只获得采集入口

在资料库生成绑定扩展 ID 的凭证，复制到插件设置后使用。服务端保存 SHA-256 摘要，凭证只在生成时展示；可随时撤销配对，旧凭证失效。不要把有效凭证放入截图、网页或仓库。

![资料库内的插件配对入口，未生成任何密钥](assets/readme/screenshots/07-extension-pairing.png)

### 4. 引用创作：资料直接进入对话

从资料库选择资料后「引用创作」，或在输入框点击「资料」。对话以卡片展示引用内容，历史消息绑定服务端快照；修改、回收原资料不会改变已发送引用，重试沿用原快照。

引用资料不会立即请求模型。你需要主动输入要求并发送，例如：

```text
参考这篇内容的组织方式，结合我的品牌事实，写一篇工作日带饭主题的小红书文案。
保留自然语气，不编造产品卖点，配图使用我上传的素材。
```

![对话输入区的资料引用卡片](assets/readme/screenshots/08-chat-reference.png)

### 5. 品牌资料与多品牌工作空间

品牌资料保存定位、受众、语气、视觉风格、常用标签、禁用说法，以及产品规格、价格、卖点、场景和允许宣传的信息。素材可按 Logo、商品实拍、包装、视觉参考分类；替换素材保留版本。

![品牌事实表单及品牌空间选择](assets/readme/screenshots/02-brand-facts.png)

![品牌产品资料：规格、卖点、价格与宣传依据](assets/readme/screenshots/03-brand-products.png)

侧栏「品牌空间」支持搜索、新建、切换与显示归档品牌。**会话、作品、排期、灵感和发布草稿按品牌分别保存；参考资料库、画像定义、模型配置与平台登录态共享。** 品牌账号名称用于创作语气，不会自动切换实际平台登录账号，发布前应查看发布页显示的实际账号。

新对话第一次发送时保存品牌文本事实快照，后续品牌变更不会改写旧对话。双标签页可分别选择不同品牌；切换空间不取消已运行的对话任务。归档品牌只读，有运行任务时不能归档。未保存表单切换时可保存、放弃或取消。

首次运行会迁移旧会话、作品、日历和草稿；目前默认迁移品牌名为「阿韦家」，这是实现中的兼容默认值，可在品牌页调整名称。具体归属与备份规则见 [多品牌工作空间](docs/brand-workspaces.md)。本机品牌空间是业务组织功能，不是团队租户或操作系统权限隔离。

### 6. 品牌创作：把完整资料导入新对话

选择品牌、可选产品与账号、创作目标和参考资料，点击「导入资料并开始新对话」。系统导入品牌事实、完整画像、参考正文、备注、来源与已下载媒体，并保存独立素材副本。

![品牌创作：选择参考资料与创作目标](assets/readme/screenshots/09-brand-creation.png)

导入后继续使用普通对话中的模型和工具，没有独立的生成草稿流程。原资料修改或回收不影响已导入素材；尚未下载的图片会保留状态，不会被声明为已读取。导入本身不调用模型、不收费、不自动发布。

![导入品牌与参考资料后的新对话](assets/readme/screenshots/10-brand-chat-import.png)

参考笔记改写改图流程使用 [`xhs-note-recreate`](skills/openclaw/xhs-note-recreate/SKILL.md)：先逐张查看原图，保留构图、场景类型、数量、顺序与比例，整张重新生成并逐图对照自检，不要求像素完全相同。默认保留参考产品，只有明确选择或指定产品时才按所选产品素材替换；选择品牌不等于选择产品。品牌营销事实仍以自己的资料为准。只有明确要求仅改文字、仅加 Logo 等局部修改时才切换局部编辑。需要可用的图像模型与有权使用的参考素材；缺少原图或明确替换所需素材时会说明缺项。流程细节见 [品牌创作](docs/brand-studio.md)。

### 7. 内容库 → 发布中心：文章与素材整组导入

作品仍按项目保存到 `outputs/`，在内容库预览、继续修改并导入发布草稿。

![当前品牌的内容库与演示项目](assets/readme/screenshots/11-content-library.png)

导入弹窗按文章展示正文及媒体，优先提取「小红书文案」等发布章节，去除制作建议与 Markdown 排版符号。正文超限时提示修改，**不会静默缩写**。有 `.lumi.json` 成品清单时优先使用清单；没有时按目录分组，按编号排列配图，并排除过程素材。

![选择发布文章、编辑正文与勾选配图](assets/readme/screenshots/12-publish-import.png)

导入替换当前文案和附件，清空旧的平台适配文本，保留平台选择；草稿保存来源和素材顺序，刷新仍可恢复。已有草稿时会提示确认替换，导入操作不会发布。

![发布中心：导入后的文案、配图与小红书预览](assets/readme/screenshots/13-publish-preview.png)

### 8. 小红书手机扫码发布

发布预览卡片提供「手机扫码发布」。安装 `cloudflared`（macOS 可执行 `brew install cloudflared`）后，生成二维码时会自动建立临时 HTTPS 中转。iPhone / iPad 用 Safari 打开二维码页面，等待图片准备完成，点击「保存全部图片到相册」，在系统分享面板选择「存储图像」。然后复制标题、正文，在小红书中选图并粘贴。安卓保留原有 App 跳转流程。无需在 Lumi 登录小红书，也不需要模型 Key。

![小红书手机扫码发布弹窗；临时演示二维码已失效](assets/readme/screenshots/14-mobile-qr.png)

二维码绑定生成时的内容快照，有效期 30 分钟，修改内容后需重新生成，重启 Lumi 后失效。手机中转服务默认使用 `9753` 端口，电脑需保持运行并联网。HTTPS 链接和图片通过 Cloudflare 临时中转，不要求同一 Wi-Fi；链接包含随机访问令牌，请仅分享给需要访问的人。Lumi 关闭时中转随之停止。HTTPS 连接失败时会明确提示并回退局域网 HTTP，此时 iPhone 无法调用系统批量图片分享，只能保存单图或下载 ZIP。支持 1–18 张 PNG/JPEG/WebP 图片，或一个 MP4/H.264 视频。iOS、安卓与不同浏览器的跳转行为存在差异；打开 App 不等于预填成功或发布成功，系统不会据此标记已发布。

## 快速开始

### 环境

- Linux、macOS 或 Windows 10/11；Python 3.10+、Git 与 `venv`。
- Node.js：安装器接受 24.16+（24.x）、26.1+（26.x）或 27+；不接受 25.x 或 26.0。
- FFmpeg / ffprobe 用于音视频处理与校验，Playwright Chromium 用于相关浏览器功能。
- 对话与 AI 创作需要配置自己的模型服务；浏览资料、维护品牌、导入草稿和手机扫码预览不要求模型 Key。

### macOS / Linux

```bash
git clone https://github.com/Aixuangit/Lumi.git
cd Lumi
bash setup.sh
source .venv/bin/activate
lumi doctor
lumi ping
lumi web
```

### Windows PowerShell

```powershell
git clone https://github.com/Aixuangit/Lumi.git
cd Lumi
Set-ExecutionPolicy -Scope Process Bypass
.\setup.ps1
.\.venv\Scripts\Activate.ps1
lumi doctor
lumi ping
lumi web
```

安装器创建 `.venv`、安装依赖与 OpenClaw、构建前端、安装 Chromium、同步技能并引导填写模型设置。使用独立 `lumi` OpenClaw profile。Windows 安装器优先通过 `winget` 处理缺失工具。完成后访问 **http://localhost:7860**；每次新终端需激活虚拟环境，或使用 `.venv/bin/lumi`（Windows：`.venv\Scripts\lumi.exe`）。

如果只是手动准备开发环境：

```bash
python3 -m venv .venv
source .venv/bin/activate
python -m pip install -e . pytest
python -m playwright install chromium
npm ci --prefix web/frontend
npm run build --prefix web/frontend
# 对话还需要安装并配置 OpenClaw、同步技能与启动 gateway；建议用 setup.sh 完成。
lumi web
```

## 浏览器插件安装与配对

插件已包含在同一仓库，不需要额外下载源码，也尚未上架 Chrome 商店。

1. 启动 `lumi web`，确认本机工作台可打开。
2. Chrome 访问 `chrome://extensions`，开启「开发者模式」。
3. 点击「加载已解压的扩展程序」，选择 **`extensions/lumi-clipper`** 文件夹，而非仓库根目录。
4. 在插件详情页或插件连接设置中复制扩展 ID。
5. 打开 Lumi「资料库 → 插件配对」，粘贴 ID，点击「生成配对凭证」。
6. 插件连接设置中填写 `http://localhost:7860` 和凭证，点击「保存并检查连接」。
7. 打开目标网页，点击工具栏「保存到 lumi」或右键保存；预览后点击「保存资料」。

源码更新后，在扩展管理页点击「重新加载」。插件版本、采集策略、权限、下载限制和故障处理见 [插件完整说明](extensions/lumi-clipper/README.md)。Edge 等 Chromium 浏览器可尝试加载，但目前主要验收环境是 Chrome / Chromium。

## 完整使用流程

1. **建品牌**：填写真实产品事实、受众与表达风格，上传自己的 Logo 和实拍素材。
2. **收资料**：从插件或手动新建参考，保存正文、来源和备注，确认媒体下载状态。
3. **开始创作**：直接引用资料，或用品牌创作导入完整上下文；主动发送具体要求。
4. **检查产物**：在内容库核对文案、图片顺序、品牌事实及对照结果。
5. **导入草稿**：按文章选择正文和配图，编辑平台文案，检查实际平台账号。
6. **发布或手机交接**：按需执行已登录平台的发布流程，或用小红书扫码入口在手机确认。
7. **排期与复盘**：延用 Easel 的内容日历、发布记录和账号归因能力。

## 模型与配置

复制 `.env.example` 为 `.env`，仅填写实际需要的服务，不要把 `.env` 提交到 Git。安装向导也会帮助完成设置。

```dotenv
# Anthropic
ANTHROPIC_API_KEY=REPLACE_ME
CLAUDE_MODEL=anthropic/claude-sonnet-4-6
```

或配置 OpenAI-compatible 服务：

```dotenv
OPENAI_API_KEY=REPLACE_ME
OPENAI_BASE_URL=https://api.openai.com/v1
OPENAI_MODEL=YOUR_MODEL_ID
```

其他 Anthropic-compatible 服务使用 `LUMI_LLM_API_KEY`、`LUMI_LLM_BASE_URL` 与 `CLAUDE_MODEL`。媒体生成支持多个 provider，具体名称和参数以 `.env.example`、技能说明及工作台设置为准。更换服务后需同步 OpenClaw 配置；正常安装流程通过安装器完成。

| 能力 | 配置 / 入口 | 说明 |
| --- | --- | --- |
| 对话与文本创作 | LLM Key、Base URL、模型，OpenClaw gateway | 使用自己的模型服务 |
| 图片生成与编辑 | 技能库中的模型设置，相关图片技能 | 多图输入与费用取决于 provider |
| 视频 / 音乐 / TTS | `VIDEO_PROVIDER` / `MUSIC_PROVIDER` / `VOICE_PROVIDER` 等 | `.env.example` 列出可选变量 |
| 平台浏览器操作 | 工作台「账号」页登录 | 需要平台账号与 Chromium |
| 公众号 | 账号页与公众号集成配置 | 见 [公众号集成说明](WECHAT_OA_INTEGRATION.md) |
| Embedding | `LUMI_EMBEDDING_API_KEY` / `BASE_URL` / `MODEL` | 未配置独立向量服务时使用关键词记忆检索 |

配置 Embedding provider 后可用 `openclaw --profile lumi memory index --force` 重建索引。模型服务的调用费用由你选择的服务商收取；保存资料、导入上下文和草稿不触发模型生成。

| CLI 命令 | 用途 |
| --- | --- |
| `lumi web --port 7860` | Web 工作台 |
| `lumi chat` | 终端对话 |
| `lumi skill <name> -i "要求" [-p <画像>]` | 执行指定技能 |
| `lumi doctor` / `lumi ping` | 环境检查 / 真实连通性检查 |
| `lumi gateway start\|stop\|restart\|status\|logs` | Gateway 管理 |

## 数据保存与备份

| 路径 / 存储 | 内容 |
| --- | --- |
| `data/references/` | 资料 SQLite、媒体、任务、引用快照及配对摘要 |
| `data/brands/` | 品牌数据库、素材版本、导入对话素材副本及迁移备份 |
| `outputs/` | 项目成品、清单、日历、灵感及服务端会话相关数据 |
| `profiles/` | 本地账号画像；仓库只公开 `_template` |
| `.env` | 模型配置与凭证，禁止公开 |
| 浏览器本地存储 | 聊天历史、草稿与部分界面偏好 |
| OpenClaw profile 状态目录 | Agent 配置、记忆与平台浏览器登录态等 |

备份时先停止服务，保留完整数据目录及相应浏览器历史；仅备份源码不能还原聊天或参考素材。`LUMI_REFERENCE_DIR`、`LUMI_BRAND_DIR` 可指定隔离数据目录。仓库排除真实数据、生成产物、凭证和登录态，仅公开模板、源码和精选演示截图。

## 能力边界与常见问题

- **这是什么版本？** 独立维护的 Easel 衍生版。本文差异针对继承提交，不保证上游当前功能完全相同。
- **可直接部署成多人 SaaS 吗？** 当前按本机单用户设计；没有完成云端认证、团队权限、配额与租户隔离。不应直接当作公网多人服务。
- **网页内容保存了但图片没保存？** 正文与媒体是不同阶段；查看下载状态，等待、重试或手动上传。保存来源链接不等于成功下载。
- **视频下载是否都已验证？** 小红书与抖音视频路径受网络、登录、验证码与协议变更影响，目前没有完成真实平台视频全链路验收。图文解析测试不替代真实视频验收；详见插件说明。
- **资料限制？** 每次引用最多 10 份，总序列化文本不超过 10 万字符，超限提示减少选择；单次最多选择 50 张图，图片上限 50MB、视频上限 500MB。
- **历史资料改了，会影响旧对话吗？** 历史引用与品牌导入采用快照；新的引用可使用新版，旧消息保留已有版本。
- **切换品牌后会换发布账号吗？** 不会。平台登录共享，必须核对发布页显示的实际账号。
- **扫码打不开或素材没带入？** 确认二维码有效、电脑仍运行并联网；HTTPS 中转失败时重新生成。局域网 HTTP 回退模式需同一 Wi-Fi 和可访问的 9753 端口，无法调用 iPhone 系统批量图片分享。微信内可转到 Safari。App 协议兼容性随手机和版本不同。
- **命令找不到？** 激活 `.venv` 或使用完整路径；Gateway / 模型问题先运行 `lumi doctor` 和 `lumi ping`。
- **自动发布边界？** 继承的多平台能力依赖真实登录态与当前平台接口；仍需按页面提示检查内容并主动操作。平台协议可能变更，不能把 UI 入口视为成功发布保证。

其他排障见 [已知问题](docs/known-issues.md)、[插件文档](extensions/lumi-clipper/README.md)、[品牌空间](docs/brand-workspaces.md)、[参考工作流评审](docs/xhs-reference-workflow-review.md)。

## 开发与验证

```bash
# 前端 TypeScript 与生产构建
npm run build --prefix web/frontend

# 全仓库 Python 测试（包含技能自己的测试）
LUMI_BRAND_DIR=/tmp/lumi-test-brands LUMI_REFERENCE_DIR=/tmp/lumi-test-refs python -m pytest -q

# 本地存储与插件解析
node --test tests/test_brand_workspace_storage.js tests/test_brand_migration.js
node tests/test_xhs_clipper.js

# 技能契约与文档命令
python scripts/validate_skills.py
python scripts/validate_skill_commands.py

# 隔离浏览器验收：不调用模型、不执行真实发布
python tests/browser/brand_workspace_smoke.py
python tests/browser/brand_studio_smoke.py
python tests/browser/xhs_clipper_smoke.py
```

2026-10-07 开源准备时，本机完整 Python 测试 **508 passed / 1 skipped**，前端生产构建通过，8 项 Node 存储测试与插件解析测试通过；115 个技能契约、276 条文档命令校验通过。浏览器验收范围见 [测试说明](tests/browser/README.md)。这些结果不等于所有模型调用、手机 App 预填或真实平台发布已验收。

## 目录结构

```text
Lumi/
├── lumi/                    # CLI、品牌/资料/发布导入/扫码等后端模块
├── web/
│   ├── app.py               # FastAPI API 与 Web 服务
│   ├── frontend/            # React + TypeScript 工作台
│   └── static/              # 图标、演示素材与静态页面
├── extensions/lumi-clipper/ # MV3 浏览器插件完整源码
├── skills/openclaw/        # 继承技能与新增参考笔记技能
├── skills/shared/          # 配置、图片、清单与工作区工具
├── openclaw/               # Gateway 配置与同步脚本
├── profiles/_template/     # 可复用画像模板
├── assets/readme/screenshots/ # 17 张当前版本演示截图
├── docs/                   # 架构、品牌工作区、来源与排障
├── tests/                  # Python、Node 与隔离浏览器验收
└── setup.sh / setup.ps1     # 安装向导
```

## 来源与许可证

- **原项目：[ZJU-REAL/Easel](https://github.com/ZJU-REAL/Easel)**。Lumi 在 README、仓库说明和 NOTICE 中明确标注复刻与二次开发关系，保留上游 Git 历史，感谢原作者提供基础架构、技能和社媒工作流。
- **本仓库：[Aixuangit/Lumi](https://github.com/Aixuangit/Lumi)**。新增代码与改造范围可在提交差异中查看；本项目不是 Easel 官方发行版。
- 继续使用 [Apache License 2.0](LICENSE)，派生关系与修改说明见 [NOTICE](NOTICE)。第三方组件按各自许可证使用。
- Easel 已有的第三方来源记录保留在 [ACKNOWLEDGMENTS](docs/ACKNOWLEDGMENTS.md)。插件交互参考与独立实现说明见 [REFERENCE-NOTES](extensions/lumi-clipper/REFERENCE-NOTES.md)；小红书状态字段解析参考项目在插件文档中单独标注。
- 原仓库保留的展示视频、卡片等属于继承的上游资产，不应据此宣称由 Lumi 新增实现产出。本文功能截图使用本次独立的演示素材。

欢迎通过 Issue 报告可复现问题，通过 PR 改善源码与文档；请使用脱敏示例，不提交 Key、Cookie、登录目录或私人聊天。参与方式见 [CONTRIBUTING](CONTRIBUTING.md)。

### 领用网站上传记录

在内容库项目卡片或项目目录顶部点击“上传到领用网站”，进入“发布到内容中心”编辑页面。先调整标题、正文、话题、选图及图片顺序，再在页面下方选择“起号库 / 日常库”，点击“确认上传到内容中心”后上传。进入编辑页面、修改文案或切换库不会触发上传；失败保留编辑内容，可直接重试。分类通过 multipart 的 `category=starter` / `daily` 传到领用网站，旧调用未传分类时默认日常库。


内容中心每个项目仅可成功上传一次。成功后入口显示“已上传到领用网站”，文案或图片调整后仍不可再次上传。记录保存在 `data/content-center/uploads.sqlite3`，备份 Lumi 时请一并保留。失败可重试；网站已有的相同内容返回幂等结果后也会记为已上传。


### 多执行引擎

Web 设置现支持 OpenClaw、Codex 与 OpenCode。保存引擎后新建对话；已有会话保留原引擎与历史，媒体供应商配置继续独立使用。安装、原生登录与权限说明见 [多执行引擎文档](docs/agent-harnesses.md)。

### 聊天产物预览

聊天完成后可直接翻阅图片、HTML、视频、音频、PDF 和 Markdown 产物；文稿支持表格与相对图片，并可定位到内容库阅读。现有消息里的本地产物链接同样生效，文件访问仍按品牌检查。详见 [聊天产物画廊与 Markdown 预览](docs/chat-artifacts.md)。
