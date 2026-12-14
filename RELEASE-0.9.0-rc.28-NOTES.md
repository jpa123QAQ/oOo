<p align="center"><strong>oOo　 /　 光影与琉璃</strong><br><sub>0.9.0-rc.28　 ·　 Windows x64　 ·　 候选版</sub></p>

## 对话不止于当下。

**[下载 Windows 安装包](https://github.com/jpa123QAQ/oOo/releases/download/v0.9.0-rc.28/oOo-0.9.0-rc.28-Setup.exe)**　　[便携版](https://github.com/jpa123QAQ/oOo/releases/download/v0.9.0-rc.28/oOo-0.9.0-rc.28-Portable.zip)　　[源代码](https://github.com/jpa123QAQ/oOo/releases/download/v0.9.0-rc.28/oOo-0.9.0-rc.28-source.zip)

![琉璃首页，使用合成数据](https://raw.githubusercontent.com/jpa123QAQ/oOo/v0.9.0-rc.28/docs/images/ooo-glass-rc28.png)

### 界面与性能

- **十五种风格**　调整首页插画、层次、侧栏与焦点，修正琉璃小窗口溢出和雾景月亮变形。
- **液态玻璃**　细化随指针移动的边缘高光，长消息弹窗会重新对齐停靠位置。支持减少动态效果。
- **消息缓存**　复用未变化的会话数据，跳过失效的排队写入。

### 微信会话核对

调整标题识别范围，修复部分短中文名、窗口缩放和首字被裁切时的误判。当前微信聊天与收件人不符时，草稿会保留。请在微信打开目标会话，再点「重新核对」。核对不会自动补发。

兼容模式依赖 Windows 中文文字识别，只支持能完整核对的单行普通文字，最多 160 字。微信版本、同名会话和遮挡可能影响识别。截图与自动化测试使用合成数据，未向真实联系人发送消息。

### 安装前

适用于 Windows 10 / 11 x64。安装包未做数字签名。便携版请完整解压后运行 `oOo.exe`。仅处理获授权的记录。启用在线 AI 时，所选数据可能发给配置的模型服务。

[SHA-256 校验值](https://github.com/jpa123QAQ/oOo/releases/download/v0.9.0-rc.28/SHA256SUMS.txt)　·　[测试报告](https://github.com/jpa123QAQ/oOo/releases/download/v0.9.0-rc.28/TEST-REPORT.md)　·　[使用指南](https://jpa123qaq.github.io/ooo-site/guide/)　·　[历史版本](https://github.com/jpa123QAQ/oOo/releases)
