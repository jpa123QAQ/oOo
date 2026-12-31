# oOo 0.9.0-rc.46

Windows x64 本地候选版，未签名。

## 朋友圈特别关注

在「朋友圈」打开「特别关注」，搜索朋友并点击「关注」。可分别查看发帖、点过的赞、发表的评论、收到的赞与评论。点击一条记录打开原帖，按 Esc 返回。点击「已关注」可取消关注。

- 「有更新」列出记录发生变化的朋友。打开列表、切换朋友或重新启动后仍会保留更新标记。点击「标为已读」确认当前朋友的全部变化，包括筛选以外的项目。
- 点击「只看变化」可定位新增或有变动的记录。旧帖上新出现的可见互动也能被识别。记录减少时仅显示可见范围的变化，无法判断原因。
- 每位朋友最多比较最近 512 条记录的摘要。更早的变化、时间相同且跨越比较边界的变化，以及从上版沿用的首次变化，可能只显示整体提示。仍可翻页查看全部可见记录。
- 仅根据当前账号在本地已同步的可见数据，在朋友圈页面检查新变化，也可手动刷新。不能查看不可见的内容。缺少互动时间的记录使用标注过的原帖时间。没有账号标识时不按昵称推断身份。
- 单份档案最多关注 200 人。关注设置与已读摘要按账号和档案保存在本机，没有另存朋友圈正文、评论和图片。没有增加外发数据或系统推送。
- 本地档案首次查询建立索引，后续切换朋友、筛选和翻页可复用，数据变化时更新。

## 验证

在已安装依赖的 Windows 开发环境中运行。使用合成记录和隔离测试档案。

- node --test scripts/check-sns-activity.cjs scripts/check-rebuild-sns-protection.cjs
- node scripts/sns-activity-browser.cjs 使用 Microsoft Edge 和 playwright-core。可通过 PLAYWRIGHT_CORE 指定模块路径，OOO_ACTIVITY_ARTIFACTS 指定截图目录。
- node node_modules/typescript/bin/tsc --noEmit -p tsconfig.json
- node node_modules/typescript/bin/tsc --noEmit -p tsconfig.node.json
- 打包应用测试使用 --rebuild-friend-activity-test 与 --rebuild-theme-test --rebuild-headless-audit --rebuild-conversation-tools-test，并设定 WEFLOW_SYNTHETIC_TEST=1 与独立的 WEFLOW_REBUILD_PROFILE。
