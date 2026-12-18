# Authorize Claude Code with RoxyBrowser

Use this guide on your **local Windows or macOS computer** for a Claude Code terminal workspace. For a company API key workspace, skip browser authorization and check the provisioned key in Settings → Account and usage.

## 1. Identify your workspace and profile

Open My workspaces → Client parameters in the console. Note the CCTUN ID, WSS URL and proxy alias. Ask IT which Roxy team and personal profile to use. A proxy alias is not a password. The CCTUN workspace ID, Roxy team ID and profile ID (`dirId`, not the profile number) are different identifiers.

- **Assigned profile:** use it manually, choose option 1 in the helper, or enter your Roxy team and profile IDs in the desktop workspace wizard.
- **Only an alias, no Local API, or restricted scripts:** use the manual steps below. You do not need the shared password for a saved proxy.
- **Authorized to create a profile with separate proxy credentials:** use option 2. The helper never overwrites or closes an existing profile.

**Manual path:** install [RoxyBrowser](https://roxybrowser.com/zh/download) and sign in to your company team. Create an individual profile named for the workspace. Under Proxy IP, choose the approved saved proxy, or enter the protocol, host, port, username and password provided by IT under Custom. Test the proxy, verify the egress, save and open the profile, then go to step 4. Never edit a shared proxy, switch to direct mode or share profiles or cookies.

## 2. Optional local helper

Download the ZIP from Client parameters or Client downloads → RoxyBrowser login helper. Extract it and open a terminal in `roxy/`. Builds from this branch also include `cctun/roxy/` in CLI archives and desktop resources. Keep `shared/` with the scripts. The separate ZIP uses the installed client runtime or Node.js 24+; new profiles require curl. Never run the helper in a remote shell or a Claude chat.

Windows PowerShell:

```powershell
.\windows\roxy-claude-auth.ps1
```

macOS Terminal:

```bash
bash ./macos/roxy-claude-auth.sh
```

## 3. Select the team and test the route

1. In RoxyBrowser enable Local API for localhost only. Enter the port (default `50000`) and API key at the prompts. The key is sent only to `127.0.0.1` and is not saved by the helper. Select the team by list number after checking its ID. Secret inputs are hidden.
2. Choose `1` and enter your personal `dirId`, or `2` and enter your CCTUN workspace ID, e.g. `alice`. Check the team list before retrying after a timeout or name collision. Reuse your existing profile rather than creating another one.
3. For creation only, enter an authenticated proxy URL such as `https://user:p%40ss@proxy.example.com:8443` (percent-encode reserved characters), or `proxy.example.com:8443:user:p@ss` and explicitly choose the protocol. Prefer HTTPS; HTTP leaves proxy authentication unencrypted. SOCKS5 is browser-only, not a server workspace setting.
4. Enter `y` to check the egress through the proxy with ipify and AWS. Errors or different results stop creation. A second `y` saves the proxy credentials in the selected Roxy team's new profile. Confirm your organization's sharing policy first. Keep the returned `dirId` for future use.
5. In RoxyBrowser verify the profile and run Test proxy. Only after success, enter `y` to open it. If the API hides credentials, reports inconsistent settings or the profile is already open, verify manually instead. For HTTP 407 check the protocol, port, credentials and URL encoding. Do not downgrade HTTPS or use direct mode.

## 4. Authorize in the original terminal

Connect with the desktop wizard or run `cctun login` with the WSS URL and connection credential, then run `cctun` in your project. This connects CCTUN only. In the official Claude Code terminal follow the initial prompt or enter `/login`. Open the **current terminal's authorization link** in your own verified Roxy profile. Check the domain, account and organization, then complete SSO or MFA yourself. Signing in to the website alone does not authorize the terminal.

Wait for the callback or paste a code from the official page only into the originating terminal. Never send passwords, cookies, links or codes to IT or support. If authorization expires, restart `/login` in that workspace. Verify `/status` or recheck in the wizard. Ask IT to test the server workspace separately. A small non-sensitive model request may consume quota. Disable Local API when done. On offboarding, revoke CCTUN, Roxy, proxy and Claude access separately.
