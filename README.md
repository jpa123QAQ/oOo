# oOo · 对话档案

oOo 是以 WeFlow 为基础的本地档案工具，可以回看会话和影像、检索消息、导出记录，并生成聊天统计与年度回顾。此源码包与同版 Windows x64 安装包对应。

## 使用

打开 Windows 安装包，选择程序目录。首次启动后，按向导选择已获授权的微信数据目录和账号。在「设置 → 外观」中可以选择界面风格，以及显示或隐藏聊天发送入口。

档案默认保存在本机。配置 AI 服务后，相应功能会提示确认提交的内容，其范围以各模块的授权界面为准。微信后台发送需要客户端提供可核对的输入框及发送按钮。

## 开发

`src/` 包含界面，`electron/` 包含桌面主进程和数据服务，`resources/` 包含第三方运行组件与合成测试数据。`package-lock.json` 记录 JavaScript 依赖。`npm run typecheck` 检查类型，`npm run check:rebuild` 运行回归用例。Windows 安装向导位于 `scripts/standalone/`。

本项目依据 CC BY-NC-SA 4.0 发行。第三方组件保留各自许可。 [许可证](./LICENSE) · [署名与第三方许可](./NOTICE.md)
