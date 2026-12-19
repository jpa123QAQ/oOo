## oOo · 风格设计室
**Windows 10 / 11 x64**　 ·　0.9.0-rc.30　 ·　未签名候选版

[下载安装包](https://github.com/jpa123QAQ/oOo/releases/download/v0.9.0-rc.30/oOo-0.9.0-rc.30-Setup.exe)　 ·　[便携版](https://github.com/jpa123QAQ/oOo/releases/download/v0.9.0-rc.30/oOo-0.9.0-rc.30-Portable.zip)　 ·　[下载「星河来信」风格](https://github.com/jpa123QAQ/oOo/releases/download/v0.9.0-rc.30/oOo-Starletter.json)　 ·　[官网指南](https://jpa123qaq.github.io/ooo-site/guide/)

![聊天、独立深色预览与配色编辑，使用合成示例](https://raw.githubusercontent.com/jpa123QAQ/oOo/v0.9.0-rc.30/docs/images/ooo-studio-rc30.png)

### 让一个方案适合白天，也适合夜晚
- 在设置中打开设计室，边调色边比较聊天、任务选择、AI 助手三种示例页面。
- 深浅配色分别保存。自定义方案会出现在界面风格列表中，可复制、导入或导出。默认不导出个人壁纸。
- 在设计室点「导入」，选择本页附件 oOo-Starletter.json，即可使用图中的星空方案。

### 微信连接与发送
切回应用时复查连接，发送前核对会话。切换联系人时隔离草稿。附件提交结果不明时停止，避免重复发送。

> [!IMPORTANT]
> 本机已成功连接文件传输助手，但微信未接受后台粘贴的测试图片和 TXT。Ctrl 辅助方式尚未验证实际送达。兼容模式依赖 Windows 中文文字识别，只支持能核对的单行普通文字，最多 160 字。请在微信内确认实际结果。

### 安装与校验
下载后请用 PowerShell 执行下列命令，与 SHA256SUMS.txt 中的安装包校验值对照。便携版需完整解压。
```powershell
Get-FileHash -Algorithm SHA256 -LiteralPath '.\oOo-0.9.0-rc.30-Setup.exe'
```

[测试范围](https://github.com/jpa123QAQ/oOo/releases/download/v0.9.0-rc.30/TEST-REPORT.md)　 ·　[校验值](https://github.com/jpa123QAQ/oOo/releases/download/v0.9.0-rc.30/SHA256SUMS.txt)　 ·　[源码快照](https://github.com/jpa123QAQ/oOo/releases/download/v0.9.0-rc.30/oOo-0.9.0-rc.30-source.zip)

oOo 是独立第三方软件，与腾讯及微信官方不存在隶属或授权关系。仅限合法授权的数据。基于 [WeFlow](https://github.com/hicccc77/WeFlow) 二次开发，遵循 CC BY-NC-SA 4.0。
