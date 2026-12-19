## oOo · 圆角工作区与实景设计室
**Windows 10 / 11 x64**　 ·　0.9.0-rc.32　 ·　未签名候选版

[下载安装包](https://github.com/jpa123QAQ/oOo/releases/download/v0.9.0-rc.32/oOo-0.9.0-rc.32-Setup.exe)　 ·　[便携版](https://github.com/jpa123QAQ/oOo/releases/download/v0.9.0-rc.32/oOo-0.9.0-rc.32-Portable.zip)　 ·　[下载「星河来信」风格](https://github.com/jpa123QAQ/oOo/releases/download/v0.9.0-rc.32/oOo-Starletter.json)　 ·　[官网指南](https://jpa123qaq.github.io/ooo-site/guide/)

![聊天、独立深色预览与配色编辑，使用合成示例](https://raw.githubusercontent.com/jpa123QAQ/oOo/v0.9.0-rc.32/docs/images/ooo-studio-rc32.png)

### 直接在工作区调整
- 从「设置 → 外观 → 自定义风格」打开设计室，切换模块即可在真实页面调节。收起面板恢复完整宽度，窄窗口下可以左右换边。
- 浅色、深色配色分开保存。局部调整仅覆盖指定参数，其他项继承全局设置。方案管理支持 JSON 导入导出，默认不包含个人壁纸。
- 统一导航、会话、弹窗和导出中心的圆角，调整深色模式下的文字对比度。

### 微信连接
短时间连续发送文字时复用已核对的连接。临时不可读时有限次只读复查，复查不会发送消息。发送前继续核对窗口、收件人和草稿。已存在相同草稿时，需要明确点击确认。

> [!IMPORTANT]
> 本次未在真实微信中验证投递。附件后台粘贴可能被微信拒绝。兼容模式依赖 Windows 中文文字识别，仅支持可核对的单行普通文字，最多 160 字。提交结果不明时请先到微信核对。

### 安装与校验
下载后请用 PowerShell 执行下列命令，与 SHA256SUMS.txt 中的安装包校验值对照。便携版需完整解压。
```powershell
Get-FileHash -Algorithm SHA256 -LiteralPath '.\oOo-0.9.0-rc.32-Setup.exe'
```

[测试范围](https://github.com/jpa123QAQ/oOo/releases/download/v0.9.0-rc.32/TEST-REPORT.md)　 ·　[校验值](https://github.com/jpa123QAQ/oOo/releases/download/v0.9.0-rc.32/SHA256SUMS.txt)　 ·　[源码快照](https://github.com/jpa123QAQ/oOo/releases/download/v0.9.0-rc.32/oOo-0.9.0-rc.32-source.zip)

oOo 是独立第三方软件，与腾讯及微信官方不存在隶属或授权关系。仅限合法授权的数据。基于 [WeFlow](https://github.com/hicccc77/WeFlow) 二次开发，遵循 CC BY-NC-SA 4.0。
