# oOo 0.9.0-rc.45

Windows x64 本地候选版，未签名。

## 朋友圈特别关注

在朋友圈标题旁打开「特别关注」，搜索并选择朋友，点「关注」。也可在朋友圈页打开一位朋友的个人朋友圈，点「查看互动」。点击记录可查看原帖，按 Esc 返回。点击「已关注」可移除此人。

- 分开查看发布、点过赞、评论过、收到的赞与收到的评论。本人对自己帖子的互动只计入发出的记录。支持关键词搜索与翻页。
- 使用本机已经同步的当前账号可见数据。在朋友圈页面自动检查变化，也可手动刷新。入口数字是有变化的关注人数。首次关注建立基准，打开此人的全部记录首页后更新已读状态。
- 互动作者缺少账号标识时，不按昵称推断身份。缺少互动时间时显示原帖时间。内容与时间范围受本地档案限制。
- 每份档案最多关注 200 人。特别关注列表在本机保存账号标识与变化摘要，不额外存储朋友圈正文、图片和评论。未添加后台通知或对外发送。

## 验证

在已安装依赖的 Windows 开发环境中运行。使用合成记录和隔离测试档案。

- node --test scripts/check-sns-activity.cjs scripts/check-rebuild-sns-protection.cjs
- node scripts/sns-activity-browser.cjs 使用 Microsoft Edge 和 playwright-core。可通过 PLAYWRIGHT_CORE 指定模块路径，OOO_ACTIVITY_ARTIFACTS 指定截图目录。
- node node_modules/typescript/bin/tsc --noEmit -p tsconfig.json
- node node_modules/typescript/bin/tsc --noEmit -p tsconfig.node.json
- 打包应用测试使用 --rebuild-friend-activity-test 与 --rebuild-theme-test --rebuild-headless-audit --rebuild-conversation-tools-test，并设定 WEFLOW_SYNTHETIC_TEST=1 与独立的 WEFLOW_REBUILD_PROFILE。
