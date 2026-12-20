## oOo · 山顶见 · 模块壁纸与对话体验
**Windows 10 / 11 x64**　 ·　0.9.0-rc.34　 ·　未签名候选版

[下载安装包](https://github.com/jpa123QAQ/oOo/releases/download/v0.9.0-rc.34/oOo-0.9.0-rc.34-Setup.exe)　 ·　[便携版](https://github.com/jpa123QAQ/oOo/releases/download/v0.9.0-rc.34/oOo-0.9.0-rc.34-Portable.zip)　 ·　[下载「星河来信」风格](https://github.com/jpa123QAQ/oOo/releases/download/v0.9.0-rc.34/oOo-Starletter.json)　 ·　[官网指南](https://jpa123qaq.github.io/ooo-site/guide/)

![聊天、独立深色预览与配色编辑，使用合成示例](https://raw.githubusercontent.com/jpa123QAQ/oOo/v0.9.0-rc.34/docs/images/ooo-studio-rc32.png)

### 每一页都有自己的风景
在设置的自定义风格中展开「方案管理与导入导出 → 模块壁纸」。选择聊天、朋友圈或其他模块，分别添加图片、GIF 或 MP4。可以只恢复该模块的全局壁纸，保留配色与布局。动态文件留在本机。

### 微信连接
输入草稿时先进行只读连接检查。临时不可读时分阶段复查，发送前仍会核对收件人和草稿，不自动补发。

### AI 克隆与情感分析
使用已激活的模型档案，避免混用旧地址和凭证。兼容常见完整接口路径、JSON 包裹的模拟回复和字符串数组形式的建议。仅对已获授权的数据使用相关功能。模型可能收到你同意发送的对话，模拟内容不代表本人。

[观看《星星也在》](https://jpa123qaq.github.io/ooo-site/#film)

> [!IMPORTANT]
> 本次未在真实微信中验证投递。附件后台粘贴可能被微信拒绝。兼容模式依赖 Windows 中文文字识别，仅支持可核对的单行普通文字，最多 160 字。提交结果不明时请先到微信核对。

### 安装与校验
下载后请用 PowerShell 执行下列命令，与 SHA256SUMS.txt 中的安装包校验值对照。便携版需完整解压。
```powershell
Get-FileHash -Algorithm SHA256 -LiteralPath '.\oOo-0.9.0-rc.34-Setup.exe'
```

[测试范围](https://github.com/jpa123QAQ/oOo/releases/download/v0.9.0-rc.34/TEST-REPORT.md)　 ·　[校验值](https://github.com/jpa123QAQ/oOo/releases/download/v0.9.0-rc.34/SHA256SUMS.txt)　 ·　[源码快照](https://github.com/jpa123QAQ/oOo/releases/download/v0.9.0-rc.34/oOo-0.9.0-rc.34-source.zip)

oOo 是独立第三方软件，与腾讯及微信官方不存在隶属或授权关系。仅限合法授权的数据。基于 [WeFlow](https://github.com/hicccc77/WeFlow) 二次开发，遵循 CC BY-NC-SA 4.0。
