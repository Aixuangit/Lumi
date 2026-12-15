# 多品牌工作空间

侧栏「品牌空间」用于搜索、新建和切换品牌。「显示归档品牌」允许进入归档品牌查看历史；在品牌资料页恢复后可继续创作。默认迁移品牌「阿韦家」不能归档，有排队或运行任务的品牌也不能归档。未保存品牌资料在切换时提供保存、放弃、取消三个选项。

对话历史、作品、排期、灵感和发布草稿分别归属品牌；参考资料库、画像定义、模型设置和平台登录态共享。发布页展示当前品牌及平台登录账号，仍须主动提交发布。同平台同时只能运行一个发布任务。

新对话首次发送时，服务端保存品牌文本事实快照；快照版本在对话中展示。后续品牌修改不会改变旧对话快照。产品、账号和图片素材需要显式选择。品牌创作可以选择其他品牌，导入成功后进入该品牌的对话。

品牌选择优先使用当前标签记录，其次是上次使用的有效品牌，最后是默认品牌。双标签可以使用不同品牌；页面切换不会取消运行中的对话。断线或刷新沿用原来的会话 ID 和任务 ID 恢复。

## 历史迁移

前端首次加载调用 `/api/brand-workspace`，执行服务端迁移。默认品牌 ID 首次确定后保存到品牌数据库；只有首次确定时按名称查找「阿韦家」，空数据库会新建它。已有明确品牌归属的数据保留原归属，未标记数据归入默认品牌。

服务器在 `data/brands/migration-v1-backup/` 保留数据库与历史日历、灵感文件备份。作品不移动，通过 `workspace_outputs` 表记录归属；原路径继续可用。日历和灵感增加 `brandId`。迁移完成后保存版本标记，失败不会标记完成，修复数据后可重试。

浏览器备份键为 `lumi_workspace_backup_v1`；对话增加 `brandId`，发布草稿和活跃会话分别使用 `lumi_publish_draft:<brandId>`、`lumi_active_session:<brandId>`。只有全部写入成功才记录 `lumi_workspace_migration_v1`；旧发布草稿保留，存储空间不足时可重试。

## 接口与脚本

业务 API 使用查询参数 `brandId` 或请求头 `X-Lumi-Brand` 指定空间。响应记录包含 `brandId`；服务端校验具体记录归属。旧调用省略品牌时，列表和新建使用默认品牌，已绑定记录沿用原归属；显式冲突返回 403/409。归档品牌拒绝业务写入。

- `GET /api/brand-workspace`：品牌列表、默认品牌 ID、迁移版本。
- `POST /api/brand-workspace/sessions`：批量绑定历史会话，正文为 `{ "sessions": [{ "id": "...", "brandId": "..." }] }`。
- `GET /api/brand-workspace/sessions/{id}`：读取会话归属和已保存快照。
- `POST /api/brand-workspace/sessions/{id}/start`：准备首次发送快照，已有快照不覆盖。
- `PUT /api/brands/{id}/archive`：正文为 `{ "version": 1, "archived": true }`，恢复使用 `false`。

新作品使用 `outputs/<brandId>-<主题>/`，展示时隐藏 ID 前缀，清单保存 `brandId`。对话指令携带固定输出目录与品牌参数。`calendar_ops.py --brand-id <ID> ...` 按品牌读写日历，跨进程文件锁防止覆盖其他品牌记录；`manifest.py --brand-id <ID> ...` 自动添加目录前缀和清单归属，`output_paths.py <路径> --brand-id <ID>` 验证新作品目录。

本功能是本机单用户的业务空间组织；沿用现有工具执行权限，不提供团队访问控制或操作系统文件沙箱。

## 验证

前端构建：`npm run build --prefix web/frontend`。

后端测试：`python -m pytest tests/test_brand_workspace.py tests/test_brand_studio.py tests/test_references.py tests/test_publish_import.py -q`。测试运行时应将 `LUMI_BRAND_DIR` 和 `LUMI_REFERENCE_DIR` 指向临时目录。

存储测试：`node --test tests/test_brand_workspace_storage.js tests/test_brand_migration.js`。

浏览器验收：`python tests/browser/brand_workspace_smoke.py`、`python tests/browser/brand_studio_smoke.py`。两者使用临时数据库和合成素材，不调用真实模型、不实际发布。

## 本地品牌素材文件夹

在品牌表单的「本地素材文件夹」填写绝对路径或 `~/` 开头的路径，保存后即可直接引用运行 Lumi 的电脑上的素材，无需逐张上传。文件夹内及子文件夹中的 PNG、JPEG、WebP 会显示在品牌素材中，可与上传素材一起使用。隐藏文件和指向文件夹外的符号链接不纳入素材。

增删或修改本地图片后点击「刷新素材」。文件夹素材的名称随相对路径显示，直接在本地管理；清空路径并保存即可取消引用，不会删除原文件。文件夹不可访问时页面会显示错误，修复路径后才能导入创作。创作和对话导入时会保存图片快照，后续修改或删除本地素材不会改变已保存的快照。图片仍遵守单张 50MB、4000 万像素限制。
