# CCDT + RoxyBrowser login toolkit

This directory contains the employee-side helpers for opening a RoxyBrowser profile and completing Claude Code authorization. The runner talks only to RoxyBrowser's local API (by default `127.0.0.1:50000`); it does not upload the Roxy API key, proxy password, Claude cookies, or CCDT credentials to the admin console.

## Before you start

1. Install the CCDT desktop client or CLI build that matches the server version. The `roxy/` directory is included in the client archive.
2. Install RoxyBrowser from its official channel and enable Local API. Keep the API bound to `127.0.0.1`; do not publish the API port or key to the Internet.
3. In the admin console, open **My workspaces → Client parameters** and copy the workspace ID, WSS address, and CCDT connection credential. These are separate from the Roxy account, Claude account, and proxy credentials.
4. Obtain an administrator-approved authenticated HTTP, HTTPS, or SOCKS5 proxy. Enterprise workspaces do not support direct mode.

## Windows

Open PowerShell in `roxy/windows`:

```powershell
Set-ExecutionPolicy -Scope Process Bypass
.\roxy-claude-auth.ps1
```

The wrapper uses system Node.js first and then the Node.js runtime bundled with the CCDT package or desktop client. No separate Node installation is required when the package contains the runtime.

## macOS

Open Terminal in `roxy/macos`:

```bash
bash ./roxy-claude-auth.sh
```

The wrapper uses system Node.js first and then the runtime bundled with the CCDT package. Before the first run, enable RoxyBrowser Local API and allow the terminal to access the network if macOS asks.

## What the helper does

1. Asks for the Roxy Local API key and port. You may set `ROXY_API_KEY` and `ROXY_API_PORT` for a temporary session; do not store them in shell profiles or tickets.
2. Asks you to select the Roxy workspace when the account has more than one team workspace.
3. Accepts an authenticated proxy as `host:port:user:password` or as a URL such as `https://user:password@host:8443`. URL-encode special characters in URL form. Never paste an unauthenticated proxy or direct mode.
4. Checks the proxy exit IP and location using several independent public endpoints. These checks are advisory; if they disagree or fail, stop and fix the proxy instead of opening the profile.
5. Creates or updates a profile named for the workspace and exit IP, applies the selected proxy, timezone, English language, WebRTC/IP protection and the bundled CJK font shield, then opens the verification pages and the official Claude login page.
6. After the checks pass, review the profile settings in RoxyBrowser. Confirm the proxy, timezone, language, WebRTC protection, and “do not open when the proxy is unavailable” option.

## Claude Code authorization

1. Open the Claude Code terminal through CCDT and start the official `/login` flow.
2. Open the authorization URL only in your own RoxyBrowser profile. Confirm the official domain, your own Claude account, and the expected organization before approving.
3. Complete MFA yourself. If the terminal displays a one-time code, enter it only into the terminal that started the flow. Never send the URL, code, password, cookies, or proxy credentials to an administrator or in a chat.
4. Wait for the original terminal to confirm success, then verify the account and organization in the client. Finally ask the administrator to run the workspace outbound-network test. RoxyBrowser and the server workspace are separate network paths and both must be checked.

## Troubleshooting

- **API connection fails:** open RoxyBrowser, enable Local API, check the port and key, and ensure the API is still bound to localhost.
- **Proxy check fails:** verify the host, port, username, password and protocol with the administrator. Check that local VPN/TUN software is not rewriting the proxy route.
- **Multiple Roxy workspaces:** rerun the helper and select the team workspace assigned by the administrator. Do not create profiles in a personal or unrelated team.
- **Claude opens but authorization does not finish:** cancel the stale flow and start `/login` again from the same CCDT terminal; do not reuse an old URL or code.

The upstream RoxyBrowser integration is credited in `THIRD-PARTY-NOTICE.md`. Only the local API/profile and employee authorization portions are included; this package does not replace the enterprise PostgreSQL, SSH, authenticated-proxy, or workspace management design.
