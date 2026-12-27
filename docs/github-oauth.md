# GitHub OAuth 登录

## GitHub OAuth App

应用主页设为 `https://fswd.wwxx.uk/`，Authorization callback URL 必须精确为：

```text
https://fswd.wwxx.uk/api/oauth/github/callback
```

登录仅请求 `user:email`，不申请仓库访问权限；身份重新验证只请求 `read:user`。授权码只在回调时兑换身份并立即丢弃 access token。首次注册请从注册页发起，并先勾选同意本站协议；登录页只允许已关联的 GitHub 账号登录。

OAuth `state` 使用 256 位随机值，并存入 10 分钟有效的
`__Host-fw_github_oauth` Cookie（`Secure`、`HttpOnly`、`SameSite=Lax`、
`Path=/`，不设置 `Domain`）。`__Host-` 前缀可阻止其他子域注入同名 Cookie；
回调会先验证 state 为 64 位十六进制并与 Cookie 精确匹配，再联系 GitHub。

账号设置中的邮箱绑定/解绑需要近期验证身份。密码账号可提交当前密码；
也可选择 GitHub 重新授权。重新授权仅接受当前本站账号已关联的 GitHub ID，
并会轮换当前 session；该 session 在 10 分钟内可用于邮箱变更。OAuth
重新授权不会创建新本站账号，也不会切换当前账号。

## Cloudflare Pages 环境变量

在 Pages 项目的 Production 环境配置：

| 变量 | 类型 | 内容 |
|---|---|---|
| `GITHUB_OAUTH_CLIENT_ID` | Variable | GitHub OAuth App 的 Client ID |
| `GITHUB_OAUTH_CLIENT_SECRET` | Secret | GitHub OAuth App 的 Client Secret |
| `GITHUB_OAUTH_REDIRECT_URI` | Variable | `https://fswd.wwxx.uk/api/oauth/github/callback` |

配置后重新部署。不要把 Client Secret 写进仓库或前端代码。

## D1 数据表

部署包含 OAuth 回调的版本前，先对生产 D1 执行：

```powershell
npx wrangler d1 execute facesworld --remote --file=sql/github-oauth.sql
```

OAuth 用户按 GitHub 稳定用户 ID 关联；新账号会导入 GitHub 已验证的主邮箱。若该邮箱已经绑定到其他本站账号，注册会停止并提示用户先登录原账号，不会创建无邮箱的重复账号或自动合并。
