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
