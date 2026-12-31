# oOo 0.9.0-rc.47

Windows x64 本地候选版，未签名。

## 聊天与搜索

- 档案搜索首批结果带上会话标识，本地查询可跳过已确认没有匹配的会话。切换关键词或账号时清空旧结果，避免误点。进入折叠聊天与订阅号时清空外层过滤条件。
- 联系人高亮按原文处理方括号、加号、圆括号和表情。修复折叠入口未读角标与相对时间更新。支持键盘打开匹配结果和按 Esc 清空列表搜索。
- 多个会话共享时间更新，在时间标签需要变化时刷新。隐藏窗口时暂停计时，恢复显示时校准。

## 朋友圈特别关注

- 在「朋友圈 → 特别关注」添加朋友。选择「近7天」「近30天」或「不限」，可以同时筛选类型和关键词。按本地自然日计算且包含今天。若互动时间未知，改用原帖时间并作标注。
- 「下一位」切换到当前朋友列表中另一位有更新的朋友。切换会清空右侧筛选，保留未读状态。「标为已读」会确认所选朋友的全部变化，包括当前未显示的部分。
- 只使用已同步且当前账号可见的本地记录，进入朋友圈页检查更新。可手动刷新。每份档案最多关注 200 人，每人最多比较最近 512 条摘要，较早或时间边界上的记录可能仅有整体提示。
- 朋友圈查询直接定位日期范围，取满当前页后最多再取一个匹配项判定是否有下一页。

## 验证

在已安装依赖的 Windows 开发环境中运行。使用合成记录和隔离测试档案。

- node --test scripts/check-open-wcdb-core.cjs scripts/check-session-query.cjs scripts/check-rebuild-session-performance.cjs scripts/check-sns-activity.cjs scripts/check-rebuild-sns-protection.cjs
- node scripts/session-row-browser.cjs 和 node scripts/sns-activity-browser.cjs 使用 Microsoft Edge 和 playwright-core。可通过 PLAYWRIGHT_CORE 指定模块路径，OOO_ACTIVITY_ARTIFACTS 指定截图目录。
- node node_modules/typescript/bin/tsc --noEmit -p tsconfig.json
- node node_modules/typescript/bin/tsc --noEmit -p tsconfig.node.json
- 打包应用测试使用 --rebuild-friend-activity-test 与 --rebuild-theme-test --rebuild-headless-audit --rebuild-conversation-tools-test，并设定 WEFLOW_SYNTHETIC_TEST=1 与独立的 WEFLOW_REBUILD_PROFILE。
