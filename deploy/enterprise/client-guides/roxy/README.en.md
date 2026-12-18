# Employee setup: connect to your workspace and authorize Claude Code

Start in the company console, not on the Claude website. If you just received an invitation, open it within 24 hours, check the username and set a separate console password of at least 12 characters. Ask your administrator if no workspace appears.

Open **My workspaces (我的工作空间)**. Each workspace has its own numbered guide. Use **Next** or select a step. Orange outlines in the screenshots mark the controls to use. `alice`, `Office A` and the addresses are examples. **Use the values from your own workspace.**

- **Claude Code terminal**: follow steps 1–6. You do not need a script to select an existing company proxy.
- **Company API**: follow steps 1–2, then [verify the company API](#api). Skip RoxyBrowser and personal Claude sign-in.

![My workspaces: Client parameters is the primary action above the setup guide](images/workspace.png)

## 1. Get your parameters

1. Find your workspace ID and check that the service is healthy with no pending changes. Otherwise ask your administrator to resolve the issue and refresh status.
2. Select **Client parameters (客户端参数)**, not Open web. Copy the full `wss://` service address including the port, if present, and `/ws`.
3. Click **Get connection credential (获取连接凭据)**. Copy one value at a time, pasting it before copying the next. Reopen the dialog if necessary. Never share the credential.
4. For a terminal workspace, note the **RoxyBrowser proxy name**. It is not a password. If you have neither a proxy name nor an assigned profile, ask IT first.

![Copy the address and obtain the credential separately](images/parameters.png)

**Check:** both values belong to the same workspace. Your console password is not the connection credential.

## 2. Connect CC Tunnel

1. If needed, select **Client downloads (客户端下载)**, choose the desktop app for your OS and processor, verify the checksum, and install. Ask IT for the matching build if it is not published. Return to My workspaces.
2. Open CC Tunnel. Paste the WSS address into **Service address (服务地址)** and the connection credential into **Service credential (服务凭据)**. Leave the optional certificate fingerprint empty for CA verification unless IT specifies otherwise. Do not bypass certificate errors. Click **Connect (连接)**.

![The connection form: address, credential and Connect](images/connect.png)

3. In **Settings → Account and quota → Workspace setup**, check that your workspace ID is correct and the status is connected.

**CLI instead:** run `cctun login` locally and enter the address and credential at separate prompts. Do not put the credential in the command. Enter your project directory and run `cctun`. This connects the workspace; it does not authorize Claude.

**Web instead:** Open web is a secondary entry point. Enter the workspace credential and any enabled two-factor code when prompted. Console sign-in does not replace web verification or Claude Code authorization.

<a id="api"></a>

### Company API only: step 3, verify and start

The API workspace has no RoxyBrowser controls. In Workspace setup, test the network and click **Check again**. Look for **Company API configured**. Choose your project directory, review device and folder permissions, and start a conversation. Send “Reply only with OK.” A reply confirms model access and may cost a small amount. Contact IT if the key or quota is unavailable. **Stop here.**

![Company API workspace: only the client and web parameters are needed](images/api-parameters.png)

## 3. Prepare your personal RoxyBrowser profile

1. In Workspace setup, test the network. This checks the server route, not browser connectivity or model authorization. Stop on a 407, certificate error or timeout. CLI users can ask IT to check the server.
2. Install [RoxyBrowser](https://roxybrowser.com/zh/download) on your own Windows or macOS computer. Select **Open RoxyBrowser** or launch it manually. Sign into the assigned browser team. This is not your Claude sign-in.

![Test the workspace network and launch RoxyBrowser](images/network.png)

3. Select your assigned personal profile. If authorized to create one, choose **Create profile → Single creation** and name it `CCTUN-<workspace ID>`. If a matching profile already exists, verify ownership with IT first. Never reuse someone else's profile or cookies.

[RoxyBrowser official screenshots: creating a profile](https://roxybrowser.com/docs/quick/Create-Profile.html)

## 4. Test the proxy

1. Under **Proxy IP → Saved proxies**, select the exact name from step 1. If missing, stop and ask IT. Do not choose direct mode or edit a shared proxy.
2. Use **Custom** only if IT supplied the protocol, host, port, username and password separately.
3. Run **Test proxy**, verify the approved egress, then save and open your profile. Browser and server routes must be tested separately.

[RoxyBrowser official screenshots: proxy selection and opening the profile](https://roxybrowser.com/docs/zh/quick/Create-Profile.html#_1-填写窗口基础信息)

**Check:** your own profile is open and its proxy passed the test. Manual setup does not require Local API. If instructed by IT, use the [local helper](#helper) instead of manually creating a second profile.

<a id="authorize"></a>

## 5. Start authorization from Claude Code

1. Return to Workspace setup. Confirm browser connectivity using the checkbox and click **Open official terminal**. If disabled, check your connection and the checkbox. CLI users return to the running Claude Code terminal.

![Confirm the browser network before opening the terminal](images/terminal.png)

2. Follow the initial prompt or enter `/login` **inside Claude Code**, not at a shell prompt. Keep that terminal open.
3. Copy the current authorization link into the RoxyBrowser profile you just checked. Do not reuse an old link or simply visit the homepage.
4. Check the official site, your account and organization. Complete login, SSO or MFA and approve the request yourself.
5. Wait for the callback. If given a one-time authorization code, paste it **only into the original terminal**. Do not share credentials, links, codes or cookies.

**Check:** the original terminal confirms success. If the website is signed in but the terminal is waiting, cancel the expired flow and start `/login` again in the same workspace.

## 6. Verify and start work

1. Click **Check again** and verify the signed-in organization, or enter `/status` in Claude Code.
2. Send “Reply only with OK” in the official terminal. This may consume quota. A reply confirms you can start work. Terminal workspaces use the official terminal, not graphical SDK chat.

![Check again and verify the signed-in organization](images/verified.png)

Next time, connect to your existing workspace. Repeat steps 5–6 if authorization expires. Share only the workspace ID, time and a redacted error when seeking help.

<a id="helper"></a>

## Optional: local helper for steps 3–4

Use only with Local API permission and your own profile ID, or permission to create a profile with separately supplied authenticated proxy credentials. If you only have a proxy name, follow the manual procedure above.

### A. Download and extract

Download the full ZIP from Client parameters or **Client downloads → RoxyBrowser login helper**. Extract it and open `roxy/`. Keep `shared/` and `images/` together. If the CLI or desktop package already contains `cctun/roxy/`, use that copy. The separate ZIP uses the client runtime or Node.js 24+. Creation requires curl.

![Download the entire ZIP, not just the launcher](images/downloads.png)

### B. Enable the local interface

In the correct Roxy team, open **API → API configuration**, enable local access, and check the port (default `50000`) and API key. Restart RoxyBrowser if you change the port. Allow loopback access only. Never enter this key into the admin console. [RoxyBrowser official API screenshot](https://roxybrowser.com/docs/zh/api-documentation/api-reference.html#使用方式)

For an existing profile you may instead use the desktop wizard's local interface. Enter the Roxy team ID, personal profile ID and local key, not the CCTUN ID. The demo below omits the secret field. An API response does not validate the proxy.

![Optional desktop controls for opening an existing profile](images/local-api.png)

### C. Run one launcher locally

In the extracted `roxy` directory on the employee computer, run the command for your OS. Never run it on the server, in a remote shell or in a Claude chat. If blocked by IT policy, do not bypass it. Use manual setup or contact IT.

Windows PowerShell:

```powershell
.\windows\roxy-claude-auth.ps1
```

macOS Terminal:

```bash
bash ./macos/roxy-claude-auth.sh
```

### D. Answer the prompts in order

1. In RoxyBrowser enable Local API for localhost only. Enter the port (default `50000`) and API key at the prompts. The key is sent only to `127.0.0.1` and is not saved by the helper. Select the team by list number after checking its ID. Secret inputs are hidden.
2. Choose `1` and enter your personal `dirId`, or `2` and enter your CCTUN workspace ID, e.g. `alice`. Check the team list before retrying after a timeout or name collision. Reuse your existing profile rather than creating another one.
3. For creation only, enter an authenticated proxy URL such as `https://user:p%40ss@proxy.example.com:8443` (percent-encode reserved characters), or `proxy.example.com:8443:user:p@ss` and explicitly choose the protocol. Prefer HTTPS; HTTP leaves proxy authentication unencrypted. SOCKS5 is browser-only, not a server workspace setting.
4. Enter `y` to check the egress through the proxy with ipify and AWS. Errors or different results stop creation. A second `y` saves the proxy credentials in the selected Roxy team's new profile. Confirm your organization's sharing policy first. Keep the returned `dirId` for future use.
5. In RoxyBrowser verify the profile and run Test proxy. Only after success, enter `y` to open it. If the API hides credentials, reports inconsistent settings or the profile is already open, verify manually instead. For HTTP 407 check the protocol, port, credentials and URL encoding. Do not downgrade HTTPS or use direct mode.

Return to [step 5](#authorize) to authorize Claude yourself. Disable Local API when done. If leaving the team, have IT revoke CCTUN, RoxyBrowser, proxy and Claude access separately.
