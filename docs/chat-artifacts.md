# 聊天产物画廊与 Markdown 预览

助手完成回复后，Lumi 会从本地产物链接中识别图片、HTML、视频、音频、PDF 与 Markdown，
在消息下方展示画廊。同一文件被多次提到只展示一份。流式回复期间保留原有显示，完成后再整理产物。

- 用左右按钮、文件标签切换产物；聚焦画廊后也可以按键盘左右方向键。
- Markdown 可在聊天中阅读，支持标题、表格、代码和图片；“内容库预览”会定位到实际文件并打开阅读抽屉。
- 文稿内的相对图片和本地文稿链接会按所在目录解析；预览与下载沿用当前品牌参数和服务端访问检查。
- HTML 在不允许同源访问的 iframe 沙箱中预览，静态图片、链接和内联 CSS 资源会解析为品牌范围内的媒体 URL。
- 原生 HTML 脚本动态拼出的资源请求、外部样式表内部的相对资源仍由原文件自身决定；画廊不重写脚本逻辑。
- 支持聊天中的裸路径、单独的行内代码路径，以及已有 Markdown 链接中的项目绝对路径。
  路径有空格时，使用 `[文稿](<outputs/项目 名/文稿.md>)` 形式。
- `#/outputs/<路径>` 可作为内容库文件或目录入口，页面首次打开时也会处理此链接。
- 文件被移动、删除或不属于当前品牌时会显示提示；加载失败时保留原文件打开和下载入口。

内容库定位使用真实文件路径，不依赖隐藏品牌前缀后的展示名称；不改变文件位置、消息原文或发布稿。
Markdown 仍经 DOMPurify 清理后渲染。外部网址、围栏代码块和命令示例不会被当作本地画廊产物。
此次没有自动解压 ZIP 文件。

## 验证

```sh
node --test tests/frontend/outputArtifacts.test.mjs
.venv/bin/python -m pytest tests/test_brand_workspace.py tests/test_web_security.py tests/test_output_paths.py tests/test_output_delete_protect.py
npm --prefix web/frontend run build
.venv/bin/python tests/browser/artifact_gallery_smoke.py
.venv/bin/python tests/browser/chat_scroll_smoke.py
```

浏览器验收使用临时品牌、图片与文稿，验证去重、键盘翻页、Markdown 与相对图片、HTML 沙箱、
加载失败、文件深链接、跨品牌拒绝与窄屏布局；不发起真实模型或发布请求。

画廊的 HTML 自适应预览与事件提取思路改编自
[Easel 上游](https://github.com/ZJU-REAL/Easel/tree/b29d0d72d7988c7fbacd9f8c6c793c596e4854f9/web/frontend/src/components)。
