## oOo · 五月八日 · 动态壁纸与自定义配色
**Windows 10 / 11 x64**　 ·　0.9.0-rc.33　 ·　未签名候选版

[下载安装包](https://github.com/jpa123QAQ/oOo/releases/download/v0.9.0-rc.33/oOo-0.9.0-rc.33-Setup.exe)　 ·　[便携版](https://github.com/jpa123QAQ/oOo/releases/download/v0.9.0-rc.33/oOo-0.9.0-rc.33-Portable.zip)　 ·　[下载「星河来信」风格](https://github.com/jpa123QAQ/oOo/releases/download/v0.9.0-rc.33/oOo-Starletter.json)　 ·　[官网指南](https://jpa123qaq.github.io/ooo-site/guide/)

![聊天、独立深色预览与配色编辑，使用合成示例](https://raw.githubusercontent.com/jpa123QAQ/oOo/v0.9.0-rc.33/docs/images/ooo-studio-rc32.png)

### 留下你喜欢的光线
- 设计室支持为每个方案改名、指定封面，分别调节聊天底色和背景的不透明度。调色面板沿用当前界面的颜色。
- 试试本机可播放的 MP4 或 GIF 动态壁纸，文件不超过 100 MB。导出的风格不含动态媒体，换电脑后需要重新选择。
- [观看两分钟短片《星星也在》](https://jpa123qaq.github.io/ooo-site/#film)

### 微信兼容性
改善搜索框中光标紧贴占位提示时的识别，减少部分窗口的重复等待。仅适用于能可靠核对会话与草稿的场景。

> [!IMPORTANT]
> 本次未在真实微信中验证投递。附件后台粘贴可能被微信拒绝。兼容模式依赖 Windows 中文文字识别，仅支持可核对的单行普通文字，最多 160 字。提交结果不明时请先到微信核对。

### 安装与校验
下载后请用 PowerShell 执行下列命令，与 SHA256SUMS.txt 中的安装包校验值对照。便携版需完整解压。
```powershell
Get-FileHash -Algorithm SHA256 -LiteralPath '.\oOo-0.9.0-rc.33-Setup.exe'
```

[测试范围](https://github.com/jpa123QAQ/oOo/releases/download/v0.9.0-rc.33/TEST-REPORT.md)　 ·　[校验值](https://github.com/jpa123QAQ/oOo/releases/download/v0.9.0-rc.33/SHA256SUMS.txt)　 ·　[源码快照](https://github.com/jpa123QAQ/oOo/releases/download/v0.9.0-rc.33/oOo-0.9.0-rc.33-source.zip)

oOo 是独立第三方软件，与腾讯及微信官方不存在隶属或授权关系。仅限合法授权的数据。基于 [WeFlow](https://github.com/hicccc77/WeFlow) 二次开发，遵循 CC BY-NC-SA 4.0。
