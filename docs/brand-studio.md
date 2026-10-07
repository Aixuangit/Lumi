# lumi 品牌创作

从侧栏「品牌创作」或资料库「按品牌创作」选择品牌与参考资料，点击「导入资料并开始新对话」。产品、账号、创作目标均可留空。

导入完整品牌信息、选定产品、账号及完整画像，以及参考正文、备注、作者、来源和所有已下载素材。素材复制到 `data/brands/chats/<导入ID>/`，原资料修改或移入回收站不影响对话。未下载的媒体保留状态，不会声称已读取。

导入后进入新对话，展开资料卡可以查看完整正文。在普通对话输入要求，使用对话原有模型和工具继续文案、图片创作。导入不调用模型、不创建独立创作草稿、不自动发布。资料上下文随会话保存并带入后续请求。

输入“根据参考资料进行改写改图，用于小红书发布”“复刻参考笔记”或“换成我的品牌”时，使用 `xhs-note-recreate`：逐张查看参考图，保留产品类别、构图、场景、数量、顺序和比例，整张重新生成，不要求保留原图像素。默认保留参考产品；只有用户明确选择或指定替换产品时才使用所选产品素材。仅选择品牌不等于选择产品。明确要求仅改文字或仅加 Logo 时才使用局部编辑。营销事实仍以品牌与用户提供的资料为依据；逐图与参考及所选产品核对，文件存在不等于内容验收成功。“用于发布”不会自动发布。当前行为以 [xhs-note-recreate](../skills/openclaw/xhs-note-recreate/SKILL.md) 为准。

独立文案生成、图片方案、生成任务和恢复草稿界面已移除。旧创作记录及后台兼容接口保留。

接口：`POST /api/brand-chat-import`，传入 `sessionId`、`brandId`、可选 `productId` / `accountId` / `goal` 和 `referenceIds`。每次选择 1–10 份资料；总文本超出容量时返回错误，不截断。

验证：`npm run build --prefix web/frontend`、`.venv/bin/python -m pytest tests/test_brand_studio.py tests/test_references.py -q`、`.venv/bin/python tests/browser/brand_studio_smoke.py`。浏览器验证使用隔离数据库与合成素材，不调用真实模型或发布。
