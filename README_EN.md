<p align="center"><img src="web/static/lumi-panda.png" width="150" alt="Lumi panda"></p>
<h1 align="center">Lumi</h1>
<p align="center">A local workspace connecting web references, brand creation, and publication drafts.</p>
<p align="center"><a href="README.md">简体中文 — detailed guide and 17 screenshots</a> · <strong>English</strong> · <a href="extensions/lumi-clipper/README.md">Browser extension</a></p>

> **Lumi is a fork and modified derivative of [ZJU-REAL/Easel](https://github.com/ZJU-REAL/Easel).** It retains the upstream architecture, skills, and Git history, and adds a local browser clipper, reference library, brand workspaces, and creation-to-publication workflows. It is maintained independently and is not an official Easel release or endorsed by the upstream authors or their institutions.
>
> Comparisons refer to the inherited commit `40f08d9`, not every future upstream version. The original social-media Agent and its content workflows originate in Easel. Original and third-party copyrights are retained; see [LICENSE](LICENSE), [NOTICE](NOTICE), and [acknowledgments](docs/ACKNOWLEDGMENTS.md).

![Lumi workspace with demonstration data](assets/readme/screenshots/01-workspace-light.png)

## What changed from Easel?

Easel supplies the OpenClaw Agent, account personas, trend discovery, planning, text/image/audio/video skills, content calendars, platform publishing, and analytics. Lumi builds on that foundation:

| Area | Lumi additions and changes |
| --- | --- |
| Browser clipping | Bundled Manifest V3 extension for pages, selected text, images, links, and supported social-media content; preview and edit before saving |
| Reference library | Persistent source URLs, authors, full text, notes, groups, tags, local media, download jobs, retries, and trash |
| Reference context | Chat cards and historical snapshots; changing a source does not rewrite an already-sent reference |
| Brand facts | Positioning, audience, voice, visual guidelines, products, prices, allowed claims, account links, and versioned brand assets |
| Multiple brands | Separate chats, outputs, schedules, ideas, and publication drafts; switching, archival, migration, and task ownership |
| Brand creation | Import complete brand/reference context and downloaded media into a new ordinary chat |
| Reference-note recreation | Added `xhs-note-recreate`: inspect references, retain composition/order, regenerate whole images; replace products only when explicitly selected |
| Draft import | Choose articles and corresponding media from the content library, extract publication sections, retain full copy and image order |
| Mobile handoff | Local-network Xiaohongshu QR preview followed by explicit review and confirmation in the phone app |
| Media and UI | Enlarged media viewer, zoom, image navigation, video playback, Lumi CLI/profile naming, panda styling, and day/night views |

The current skill validator identifies **115 skills**. This does not imply all providers or platform actions have been validated on every machine.

## Screenshots and workflow

All README screenshots show the current application with isolated databases, fictional brands, a synthetic webpage, and demonstration graphics. They contain no real user accounts, conversations, or pairing secrets. Demo images do not establish successful model generation or real-platform capture. The QR shown belongs to a terminated temporary service.

### Browser extension and references

The full extension source lives in [`extensions/lumi-clipper`](extensions/lumi-clipper), alongside the application. Click the toolbar action or use a context menu, review the extracted text/media, add tags and notes, and explicitly save. Duplicate sources offer update or separate-copy choices. Text saving and media downloading have separate statuses.

![Extension capture preview](assets/readme/screenshots/17-extension-capture.png)

The reference library preserves provenance and local files, supports search, editing, uploads, download retries, and trash/restore. Video references currently contribute title, text, notes, and source; they do not automatically transcribe or analyze frames.

![Reference library](assets/readme/screenshots/04-reference-library.png)
![Full reference details and local image](assets/readme/screenshots/05-reference-detail.png)
![Night mode](assets/readme/screenshots/15-reference-library-dark.png)

### Brand workspaces and context import

Store real brand/product facts and assets, then select references in Brand Creation and import them into a new chat. Optional product, account, and goal fields provide additional context. Importing saves independent copies of available media and does not call a model or publish. Continue with your own request in the regular chat.

![Brand facts](assets/readme/screenshots/02-brand-facts.png)
![Brand creation and selected reference](assets/readme/screenshots/09-brand-creation.png)
![Imported context in a new chat](assets/readme/screenshots/10-brand-chat-import.png)

Chats, outputs, schedules, ideas, and publication drafts belong to individual brands. References, persona definitions, model settings, and platform login sessions remain shared. Switching a brand does not switch the actual platform account. Archived brands are read-only; running tasks block archival. New conversations retain a versioned brand-fact snapshot.

Legacy migration currently creates or locates the compatibility default brand named “阿韦家”; you can edit its name. This is a local, single-user organizational feature, not team access control. See [workspace details](docs/brand-workspaces.md) and [brand creation](docs/brand-studio.md).

### Publication drafts and mobile QR

Select a content-library article, check the extracted publication text and ordered media, and import the set into the publication editor. Long text is retained with a warning rather than silently shortened. Process assets and production advice are excluded where recognized. Replacing an existing draft requires confirmation; import does not publish.

![Article and media import](assets/readme/screenshots/12-publish-import.png)
![Publication preview](assets/readme/screenshots/13-publish-preview.png)
![Mobile QR handoff, demonstration code expired](assets/readme/screenshots/14-mobile-qr.png)

QR handoff requires the computer and phone on the same network. The bridge uses port `9753`, holds a content snapshot for 30 minutes, and stops when Lumi exits. Supported content is 1–18 PNG/JPEG/WebP images or one MP4/H.264 video. App links and prefill vary across devices, browsers, and app versions; opening the app is not evidence of successful prefill or publication.

## Installation

Requirements: Python 3.10+, Git, `venv`, FFmpeg/ffprobe, and Playwright Chromium. The installer accepts Node 24.16+ (24.x), 26.1+ (26.x), or 27+; 25.x and 26.0 are excluded. A model provider and configured OpenClaw gateway are needed for AI creation.

macOS / Linux:

```bash
git clone https://github.com/Aixuangit/Lumi.git
cd Lumi
bash setup.sh
source .venv/bin/activate
lumi doctor
lumi ping
lumi web
```

Windows PowerShell:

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

Open **http://localhost:7860**. The installer creates the virtual environment, installs dependencies, builds the frontend, installs Chromium, configures a dedicated `lumi` OpenClaw profile, and guides model setup. Activate `.venv` in each new terminal or run the executable with its full path.

### Load and pair the extension

1. Start `lumi web`.
2. Visit `chrome://extensions`, enable Developer mode, and choose Load unpacked.
3. Select **`extensions/lumi-clipper`**, not the repository root.
4. Copy the extension ID from its details or connection settings.
5. In Lumi, open Reference Library → Extension Pairing and generate a credential for that ID.
6. Enter `http://localhost:7860` and the credential in extension settings, then save/check the connection.
7. Open a webpage and explicitly capture, review, and save it.

The extension is distributed as source and is not currently listed in the Chrome Web Store. It only accepts loopback receiver addresses. It uses active-tab/scripting/storage/context-menu permissions plus localhost access; Xiaohongshu site permission is requested when needed. Credentials are revocable; the backend stores a SHA-256 digest. Never publish an active credential. Reload the unpacked extension after updating its files.

## Model configuration

Use the setup wizard or copy `.env.example` to `.env` and fill only the required services:

```dotenv
ANTHROPIC_API_KEY=REPLACE_ME
CLAUDE_MODEL=anthropic/claude-sonnet-4-6
```

Or an OpenAI-compatible service:

```dotenv
OPENAI_API_KEY=REPLACE_ME
OPENAI_BASE_URL=https://api.openai.com/v1
OPENAI_MODEL=YOUR_MODEL_ID
```

Other Anthropic-compatible services use `LUMI_LLM_API_KEY`, `LUMI_LLM_BASE_URL`, and `CLAUDE_MODEL`. The wizard syncs settings into OpenClaw. Optional media providers are listed in `.env.example` and relevant skill documentation. Independent embeddings use `LUMI_EMBEDDING_API_KEY`, `LUMI_EMBEDDING_BASE_URL`, and `LUMI_EMBEDDING_MODEL`; otherwise keyword memory retrieval is used.

Browsing local references, maintaining brands, importing drafts, and opening mobile previews do not require a model key. AI generation uses your provider and its billing.

## Storage and limitations

- `data/references/`: SQLite, media, jobs, pairing digests, and snapshots.
- `data/brands/`: brand facts/assets, imported chat media, and migration backups.
- `outputs/`: project deliverables, manifests, schedules, ideas, and server-side conversation state.
- Browser local storage: chat history, drafts, and preferences. Preserve it together with backend data for recovery.
- `profiles/`, `.env`, and the OpenClaw profile directory contain private settings, memory, and login state; they are not part of public source distribution.

Stop the application before backing up whole data directories. Environment variables `LUMI_REFERENCE_DIR` and `LUMI_BRAND_DIR` can select isolated storage.

The current application targets local single-user use, not an authenticated multi-tenant SaaS. A reference operation accepts up to 10 records and 100,000 serialized text characters. Capture allows up to 50 selected images, 50MB per image and 500MB per video. Actual Xiaohongshu/Douyin video downloads are not fully validated end to end; network, login, CAPTCHA, and platform changes can affect them. A saved URL is not a successful media download. Platform publishing depends on current interfaces and valid accounts. See [extension details](extensions/lumi-clipper/README.md) and [known issues](docs/known-issues_EN.md).

## Development and validation

```bash
npm ci --prefix web/frontend
npm run build --prefix web/frontend
LUMI_BRAND_DIR=/tmp/lumi-test-brands LUMI_REFERENCE_DIR=/tmp/lumi-test-refs python -m pytest -q
node --test tests/test_brand_workspace_storage.js tests/test_brand_migration.js
node tests/test_xhs_clipper.js
python scripts/validate_skills.py
python scripts/validate_skill_commands.py
python tests/browser/brand_workspace_smoke.py
python tests/browser/brand_studio_smoke.py
python tests/browser/xhs_clipper_smoke.py
```

Release preparation on 2026-10-07: **508 Python tests passed, 1 skipped**; frontend build, 8 Node storage tests, clipper parsing, 115 skill contracts, and 276 documented command schemas passed. Browser checks use isolated fixtures and do not perform real model generation or publication. See [browser test notes](tests/browser/README.md).

## Credits and license

Original project: **[ZJU-REAL/Easel](https://github.com/ZJU-REAL/Easel)**. Derivative: **[Aixuangit/Lumi](https://github.com/Aixuangit/Lumi)**. Upstream history and Apache-2.0 licensing are retained. Inherited showcase videos/cards belong to the upstream distribution and are not claimed as new Lumi creations. Extension structure observations are documented in [REFERENCE-NOTES](extensions/lumi-clipper/REFERENCE-NOTES.md); public Xiaohongshu state-format references are attributed in its README.

Please submit reproducible, sanitized issues and focused pull requests. Do not include API keys, cookies, pairing credentials, login profiles, or private conversations. See [CONTRIBUTING](CONTRIBUTING.md).
