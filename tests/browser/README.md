# 资料库浏览器验收

从仓库根目录运行。测试使用隔离 Chromium 配置目录及 `/tmp/lumi-reference-ui-test` 数据，不操作用户 Chrome，不发送模型请求或执行发布。

```sh
LUMI_REFERENCE_DIR=/tmp/lumi-reference-ui-test PYTHONPATH=. .venv/bin/python -m uvicorn web.app:app --host 127.0.0.1 --port 7870
# 另一个终端
PW_TEST_SCREENSHOT_NO_FONTS_READY=1 PYTHONPATH=. .venv/bin/python tests/browser/reference_library_smoke.py
```

测试会回收此测试服务上的资料并撤销原有测试配对，不能改成真实业务服务地址。覆盖实际加载 MV3、配对、网页/摘录/图片/链接采集及当前社媒作品定位、重复来源另存、资料搜索、图片放大及缩放、引用草稿刷新恢复、日夜模式、配对撤销。截图输出到 `output/ui-previews`。

平台视频使用真实账号与真实链接单独验收，不用假文件代替；当前网络限制记录在插件 README。

小红书修复集成测试：

```sh
node tests/test_xhs_clipper.js
.venv/bin/python tests/browser/xhs_clipper_smoke.py
```

该测试自行启动 7871 隔离服务，创建临时扩展和 Chromium 配置，结束后清理。测试扩展预授予模拟小红书站点权限；不修改用户 Chrome。短链测试通过临时页执行跳转；为了让 Playwright 在 API 创建的标签页开始导航前安装路由，测试夹具延迟导航，并屏蔽真实站点 DNS。测试夹具不打包进正式插件。真实 Chrome 采集与真实图片下载需另行验收。

账号画像独立验收（临时画像目录与隔离服务，不调用模型、不修改真实画像）：

```sh
.venv/bin/python tests/browser/profile_smoke.py
```

覆盖画像列表、切页草稿恢复、保存失败重试、刷新持久化、应用到创作、切换账号新建对话、新建时列表刷新失败、后台完善成功/失败与删除。预览截图写入 `/tmp/lumi-profile-library.png`。

执行引擎设置验收（临时配置、无模型调用）：

```sh
.venv/bin/python tests/browser/harness_smoke.py
```

覆盖引擎选择、原生模型列表、Codex 权限设置、保存、模型隔离和刷新恢复。

聊天产物画廊与 Markdown 预览验收（独立临时品牌与文件，不调用模型）：

```sh
.venv/bin/python tests/browser/artifact_gallery_smoke.py
```

覆盖画廊去重、键盘翻页、文稿表格与相对图片、HTML 沙箱、加载失败、文件深链接、跨品牌拒绝和窄屏布局。
截图输出到 `/tmp/lumi-artifact-gallery.png` 与 `/tmp/lumi-markdown-preview.png`。
