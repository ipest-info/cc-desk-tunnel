# CCDT + RoxyBrowser 登录工具包

本目录提供员工在 Windows 或 macOS 上，通过 RoxyBrowser 完成 Claude Code 授权的辅助脚本。脚本只访问本机的 RoxyBrowser Local API（默认 `127.0.0.1:50000`），不会把 Roxy API 密钥上传到 CCDT 管理后台。

## 使用前提

1. 从管理后台「客户端下载」安装与服务端匹配版本的 CCDT 桌面端或 CLI。
2. 从 RoxyBrowser 官方渠道安装客户端，并在 RoxyBrowser 的 API 页面开启 Local API。不要把 API 端口绑定到公网。若账号属于多个团队，脚本会要求选择管理员指定的工作空间。
3. 从管理后台「客户端参数」获取自己的工作空间编号、WSS 地址和连接凭据。连接凭据只用于 CCDT，不要写入脚本或提交到代码库。
4. 准备由管理员提供的、带账号密码的 HTTP/HTTPS/SOCKS5 代理。CCDT 企业环境不允许直连。

## Windows

在 PowerShell 中进入 `roxy/windows`，运行：

```powershell
Set-ExecutionPolicy -Scope Process Bypass
.\roxy-claude-auth.ps1
```

如果使用桌面端自带的 Node.js，脚本会优先使用系统 Node，找不到时再尝试 `C:\Users\<用户名>\AppData\Local\Programs\ccdt\node.exe`。脚本会检查 Roxy API、验证代理出口、创建或更新同名浏览器窗口，并打开自检页面和 Claude 登录页。

## macOS

在 Terminal 中进入 `roxy/macos`，运行：

```bash
bash ./roxy-claude-auth.sh
```

脚本会优先使用系统 Node，找不到时尝试 CLI 包内置的 Node。首次运行前请在 RoxyBrowser 中开启 Local API，并允许终端访问网络。

## 登录流程

1. 脚本提示 Roxy API 密钥时，在 RoxyBrowser API 页面复制密钥；也可以使用环境变量 `ROXY_API_KEY` 和 `ROXY_API_PORT`，但不要把它们写进 shell 历史或工单。
2. 输入管理员提供的代理，格式可以是 `IP:端口:账号:密码`，也可以是 URL 格式。密码中的特殊字符必须 URL 编码。
3. 脚本会通过多个出口检测服务核对 IP、国家/地区和时区。检测失败时不要强行打开窗口，先修复代理或联系管理员。
4. 窗口创建后，核对 Roxy 中的代理、时区、语言和“代理断开时禁止打开窗口”等安全选项。不要复用他人的窗口、Cookie 或 Claude 登录状态。
5. 在 Roxy 打开的 Claude 登录页中完成本人账号登录和多因素验证。管理员只能分配工作空间，不能代替员工完成账号授权。
6. 在 CCDT 桌面端连接自己的工作空间并按 `/login` 提示完成 Claude Code 授权。授权链接和一次性验证码不得发送给管理员或写入聊天记录。
7. 回到终端确认 Claude Code 登录成功，再在管理后台执行“测试出网”。浏览器代理和服务器工作空间是两条独立的网络路径，都需要单独验证。

## 安全边界

- 只使用管理员提供的带账号密码代理，禁止改成直连；如果 Roxy 账号有多个团队工作空间，必须选择管理员指定的团队。
- Local API 只监听 `127.0.0.1`；不要把 API 端口、API 密钥或 Claude Cookie 暴露给其他人。
- 这套工具不会读取或上传 Claude Cookie、Roxy 密码、管理后台密码或 CCDT 连接凭据。
- 第三方出口检测服务只能作为辅助信息，最终以管理员批准的网络策略为准。
- 脚本来自 CCDT 项目的集成包，参考 `Dgkncn/ccdt-roxy-claude-guide` 的 RoxyBrowser API 流程；不要直接使用该仓库中与本企业 PostgreSQL/SSH 管理方案不匹配的服务端部署脚本。
