# ChatGPT 对话目录

ChatGPT 网页版的 Tampermonkey 用户脚本，全部实现在 `chatgpt-table-of-contents.user.js`，无构建步骤。README 分为中文 `README.md` 与英文 `README.en.md`，内容保持一致。

## 发布

Greasy Fork 通过 GitHub webhook 同步代码，webhook 只监听 Release 事件，单纯 push 不会更新 Greasy Fork。

1. 修改脚本头部的 `@version`（语义化版本）。
2. 提交并 `git push origin main`。远程仓库属于 `Jujuanel`，推送前用 `gh auth status` 确认激活账户。
3. 发布 Release，附上脚本文件，说明写一句英文：
   `gh release create v<版本> chatgpt-table-of-contents.user.js --target main --title v<版本> --notes "<说明>"`
4. 验收：`curl -sL https://greasyfork.org/scripts/589167-chatgpt-table-of-contents.json` 返回的 `version` 在数秒内变为新版本。

Greasy Fork 页面的中英文简介在 Greasy Fork 后台单独维护，不随 README 同步。简介中的截图直接引用 `main` 分支的 `assets/` 文件，改名或移动会导致该页图片失效。

## 验证

在已登录 chatgpt.com 的真实浏览器中测试。完整对话接口 `/backend-api/conversation/{id}` 与网页加载历史共用限流额度，频繁整页加载会让 ChatGPT 暂时无法打开对话，测试时控制页面加载频率。
