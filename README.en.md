<div align="center">

<img src="apps/desktop/public/assets/icon-192.png" width="88" alt="CC Tunnel icon">

# CC Tunnel

**Run Claude Code on your own server. Continue a session across devices or give each employee a separate workspace on one host.**

[![Latest release](https://img.shields.io/github/v/release/ipest-info/cc-tunnel?label=release&color=2ea44f)](https://github.com/ipest-info/cc-tunnel/releases/latest)
[![Downloads](https://img.shields.io/github/downloads/ipest-info/cc-tunnel/total?label=downloads)](https://github.com/ipest-info/cc-tunnel/releases)
[![Clients](https://img.shields.io/badge/clients-Windows%20%7C%20macOS%20%7C%20Linux-0078d4)](#2-install-a-client)
[![Server](https://img.shields.io/badge/server-Linux%20%2B%20Docker-f0883e)](#1-deploy-the-service)
[![License](https://img.shields.io/github/license/ipest-info/cc-tunnel)](LICENSE)

[简体中文](README.md) · **English**

[📥 Download](https://github.com/ipest-info/cc-tunnel/releases/latest) ·
[Team demo](#try-team) · [Team setup](#install-team) · [Provider](#provider) · [Personal setup](#quick-start) ·
[🖼️ Screenshots](#screenshots) ·
[🔒 Security](#security) ·
[📖 Documentation](#documentation) ·
[🩺 Troubleshooting](docs/troubleshooting.en.md)

</div>

## 💡 What it is

Claude Code runs on a Linux server. Your computers open encrypted outbound connections, so they need no public IP or inbound ports. Projects and toolchains can stay on each computer. Claude uses the tunnel to read files, edit them and run commands. The server stores sessions, memory and model credentials in a workspace dedicated to one person.

| Your role | Where to start |
| --- | --- |
| Team administrator | [Understand the layout](#enterprise) → [Try the demo](#try-team) → [Install the console](#install-team) → [Provision employees](#provision-team) |
| Employee | [Connect a workspace, configure the proxy and sign in](#employee) |
| Service provider | [Deploy separate customer nodes and track seats and reporting](#provider) |
| Individual user | [Use one instance across your devices](#personal) → [Install the personal version](#quick-start) |

> [!WARNING]
> **This project is mostly written by AI**, maintained by one person, and has not had a professional security audit. It lets a server run commands on your computers: read [Security](#security) and [Your account](docs/account.en.md) first and judge the risk for yourself.
>
> This project is not affiliated with Anthropic. "Claude" and "Claude Code" are trademarks of Anthropic. The team and provider consoles use Chinese labels. Most detailed guides are in Chinese.

<a id="enterprise"></a>

## Team deployment across Linux hosts

Administrators deploy workspaces on the console host or on Linux servers managed over SSH. Each workspace isolates its network, files, device authorizations and service token. An authenticated outbound proxy is mandatory and can be shared. Employees activate invited accounts and see only the workspaces assigned to them.

| Employee | Desktop connection | Gateway forwards to | Workspace network | Model access |
| --- | --- | --- | --- | --- |
| Alice | `wss://alice.ai.example.com/ws` | `127.0.0.1:18001` | `office`, an approved HTTPS proxy | `terminal`, Alice signs in through the official CLI |
| Bob | `wss://bob.ai.example.com/ws` | `127.0.0.1:18002` | `west`, an HTTP proxy | `api-key`, the administrator provisions a key for Bob |

Each computer connects out to its assigned hostname. The gateway terminates TLS and forwards WebSocket traffic to the workspace running Claude Code. Projects can stay on the employee’s computer. File excerpts and command output read by the model pass through the server. The administrator manages containers and configuration through a separate HTTPS console. The table uses the hostnames, ports and networks from the [sample manifest](deploy/enterprise/workspaces.example.json).

> [!IMPORTANT]
> **Use a shared host for a trusted internal team.** Containers share the host kernel, and host administrators can access the instances. Give each external customer a separate VM or a host they control. You can monitor those hosts through the [provider console](#provider).

<a id="try-team"></a>

### Try the demo with sample data

The `codex/roxy-claude-guide` branch includes the team console and the RoxyBrowser login helper. For a new checkout, run the commands below. If you already have the branch, run the last line from the repository root. The demo requires Bash, Node.js 24 and npm. The first run may download dependencies.

```sh
git clone --branch codex/roxy-claude-guide https://github.com/ipest-info/cc-tunnel.git cc-tunnel
cd cc-tunnel
bash deploy/enterprise/install-admin.sh --demo
```

Existing checkouts do not need to be cloned again. Check `git remote -v`. If `origin` still points to this project’s old repository, use `git remote set-url origin https://github.com/ipest-info/cc-tunnel.git` for HTTPS. For SSH, keep your host alias and change only the repository path to `ipest-info/cc-tunnel.git`. Leave forks unchanged.

Open the private URL printed in the terminal. Create a workspace under 工作空间管理, then invite a user under 用户管理. Open the invite in a second browser to try the employee view. SSH, deployments and proxy checks are simulated in this demo.

![Workspace management and client access](docs/images/enterprise-admin.png)

**Try the employee wizard** in a separate terminal. Run `npm run dev` at the repository root and append `/workspace-demo.html` to the printed GUI address. Switch between Alice and Bob and simulate proxy authentication, certificate errors and timeouts. This wizard and the admin demo use separate sample data. Changes do not sync between them. Keep real credentials out of both demos.

<a id="install-team"></a>

### Install the admin console on Linux

Use a Linux host with systemd, local Docker Engine, Compose v2 supporting `up --wait`, Bash, curl and flock. Point the console domain to the host. Review the [installer](deploy/enterprise/install-admin.sh) before granting root and Docker access. Run these commands from the enterprise branch root with internet access.

```sh
sudo bash deploy/enterprise/install-admin.sh
sudo systemctl status cctun-admin --no-pager
sudo cat /run/cctun-admin/admin-url
```

1. **Domain** Enter your domain, such as `ai.example.com`. The console binds to `0.0.0.0:17890`. Remote users open `https://ai.example.com:17890/`. Alice’s workspace uses `alice.ai.example.com`.
2. **HTTPS** The default ACME option obtains and renews the console certificate. HTTP-01 requires a free TCP port 80 reachable from the internet. Alternatively, upload the PEM certificate chain and unencrypted key to the server and enter their absolute paths.
3. **PostgreSQL** Docker starts PostgreSQL 16 on `127.0.0.1:15432` by default. For an external database enter the host, port, database, username, TLS preference and password. Password input is hidden. PostgreSQL stores console accounts, invitations, budgets and audit history.
4. **First login** Open the full private HTTPS link printed by the last command and create the first administrator within 15 minutes. The link works once. If it expires before setup, run `sudo systemctl restart cctun-admin` and read the URL again. Subsequent logins use the console domain directly without an SSH tunnel.

**Upgrade the console** by running `sudo ./install-admin.sh` again from the repository root. The installer detects the existing installation, fetches the Git upstream, reuses settings, backs up and migrates the console database, switches releases and checks HTTPS. The console stops briefly. Running workspaces stay online by default. Use `--local` to build the current sources or add `--with-workspaces` during a maintenance window to update running workspaces one at a time. See [upgrades, backups and rollback](deploy/enterprise/README.md#一键升级企业后台) (in Chinese).

**New workspaces reuse the console hostname and certificate by default.** Allow the assigned HTTPS port on the console host. For example, use `https://ai.example.com:28001/` for the browser and `wss://ai.example.com:28001/ws` for desktop and CLI. Existing workspaces keep their addresses until you change the access mode and apply the configuration.

**The table above shows the independent subdomain option.** For this mode, follow the [Nginx example](deploy/nginx.conf.example) to route each hostname to its loopback port in the table above, preserving the WebSocket upgrade. Define `map` once. Give each employee a separate `server` block and replace the sample hostname, certificate paths and every occurrence of port `8787` in that block. Use a [desktop build](#building-from-source) from the same revision as the service with the workspace setup wizard. The personal installer below follows `main` and does not install the team console.

<a id="provision-team"></a>

### Provision an employee

1. **Select a host.** Use the local server or open 服务器管理, add the deployment public key to the remote account’s `authorized_keys`, verify its Ed25519 host key, test SSH and sync the image. Use Linux hosts of the same architecture with Docker, Compose v2 and root or non-interactive sudo.
2. **Create the workspace.** Under 工作空间管理 → 新增工作空间, set the ID, server, port, mode, resource limits and an HTTP or HTTPS proxy with an explicit port. Both the proxy username and password are required. You can paste a proxy URL containing both. Prefer HTTPS to protect Basic credentials in transit. Add the matching RoxyBrowser alias if applicable. The server cannot be changed in place.
3. **Prepare access and start the instance.** Alice uses `terminal` and signs in later. For Bob’s `api-key` workspace, use a secret manager to write his single-line key to `/srv/cctun-workspaces/keys/bob` with mode `0600` before first provisioning. Under 工作空间管理, click Provision / Retry (开通 / 重试) and wait for Healthy (服务健康).
4. **Assign access.** In 用户管理, send a one-time invitation valid for 24 hours. Each employee may have zero or more workspaces. Each workspace has a single employee owner. Removing a grant stops the affected workspace and rotates its service token.
5. **Connect.** Employees can retrieve their WSS URL and token under 我的工作空间 → 客户端参数 or open the CCTUN web login. Configure DNS, TLS and reverse proxy routing on each node only for independent subdomains. For legacy workspaces, sync the updated image to remote nodes, stop the instance, enter the proxy credentials, apply the configuration, resume and test connectivity.

**Shared proxies.** Enter the same endpoint manually or select 复用已有工作空间代理 to copy another workspace’s saved proxy and credentials. The editor previews the new count. The list counts bindings by scheme, hostname and port, including disabled and unprovisioned workspaces. A copy is independent: editing or deleting the source does not change other workspaces. Update each copy after a provider password rotation.

**Removal.** Stop a provisioned workspace first. Select 删除 and type its ID. The console removes containers, grants and the budget, retaining audit history. The deployment host keeps the workspace directory and preloaded key under `.deleted-<id>-<random>` in the private workspace root. Protect and expire these archives separately.

**Downloads and help.** 客户端下载 links to this repository’s desktop and CLI builds, checksums, RoxyBrowser and the [login helper and guide](deploy/enterprise/client-guides/roxy/README.en.md). Terminal users can also download the ZIP from Client parameters. Use a saved proxy manually if you only have its alias.

> On first provisioning, the company API key is copied into a plaintext credentials file protected by filesystem permissions. Assume the employee can access their key. Use individually revocable keys with appropriate limits. Provisioning an existing workspace again does not rotate its key. See [key handling and workspace setup](deploy/enterprise/README.md#开通前准备) (in Chinese).

<a id="employee"></a>

### Connect and sign in as an employee

Start with **Client parameters** in My workspaces. Each workspace includes a step-by-step guide: six steps for terminal access, three for company API access. See the [illustrated employee guide](deploy/enterprise/client-guides/roxy/README.en.md).

Connect the desktop app with your own `wss://…/ws` URL and service token. Open **Settings → Account and quota → Workspace setup**, check the workspace ID and select **Test connection**. This probes a fixed endpoint from the workspace. An HTTP response alone cannot confirm account access or model availability.

| Mode | Who authorizes access | First use |
| --- | --- | --- |
| `terminal` | The employee | Sign in and work in the official CLI through `cctun`. This mode disables graphical SDK chat. Keep passwords and verification codes private |
| `api-key` | The administrator | Select **Check again** to verify company API configuration. No personal Claude sign-in is needed. An actual model request may incur charges |

**Alice’s RoxyBrowser workflow**

The workspace proxy handles outbound traffic from the server. The RoxyBrowser proxy handles the sign-in page on Alice’s computer. Test each separately. Bob uses a company API key and can skip browser authorization.

1. In your own browser profile, select `Office A` under Proxy IP → Saved proxies, test it and save. Verify that the profile and server workspace share the intended egress. The wizard does not change the browser proxy automatically.
2. Follow the initial prompt or run `/login` in the official terminal for your workspace. Paste the link from that session into your profile, verify the organization and authenticate. Enter any one-time code only in the terminal that initiated sign-in.
3. Select **Check again** in the wizard and confirm the account. Send a short message with no sensitive information to verify that the model responds. See the [employee setup guide](docs/enterprise-onboarding.md) (in Chinese).

### Operate the team

| Situation | What to do |
| --- | --- |
| Proxy, CPU or memory change | Save the change, then stop, apply and resume each instance individually. Stopping interrupts tasks. The proxy check samples one healthy workspace with the current configuration. Test the browser separately |
| Cost review | Usage (用量统计) groups requests and tokens by UTC calendar month. Company API estimates trigger in-console alerts at 80% and 100% of the employee’s budget. Budget changes take effect immediately. Tasks continue. Set hard limits with the model provider and use its invoice for reconciliation |
| Review changes | Audit log (审计日志) shows the 100 most recent console events. Verify the actual state for any unconfirmed result (结果待确认). Independent CLI operations are outside this log. Back it up separately |
| Offboarding | Disable console access, stop and verify the instance, remove its gateway route and rotate service tokens or revoke keys and seats as appropriate. Disabling the console account alone leaves the workspace running |
| Console unavailable | Check DNS, certificate validity and firewall rules, then run `sudo journalctl -u cctun-admin -n 60` on the host. The console and workspace containers run independently. See the [operations guide](deploy/enterprise/README.md#日常管理) (in Chinese) |

<a id="provider"></a>

## Provider pilot · Manage customer nodes

Each customer administers employees, networks and credentials on their own host. The provider uses a separate local console to maintain customer records, seat allowances, expiration dates and node registrations. Reporting is off by default. Customers can choose to send signed resource summaries. The console has no remote execution or customer Docker controls.

From the enterprise branch with Node.js 24 and npm, install dependencies on first use and start the demo. Open the local URL printed by the command and select **Customers and licenses** (客户与授权).

```sh
npm ci
npm run fleet -- demo
```

![Provider demo showing customer records, lower bounds for seat usage, missing reports and expiration reminders](docs/images/enterprise-customers.png)

### Connect a customer

1. **Provider** — Run `npm run fleet -- manage "$HOME/cctun-provider"` and open the full private URL to create customer `org-01`. The administrator field is a contact label. The customer manages logins in their own console.
2. **Customer** — On the node, prepare the same source branch and dependencies. Run `node deploy/enterprise/fleet.mjs init-node "$HOME/cctun-signing" org-01 east-01` with a new private directory. Send the generated Ed25519 public key only. Keep the private key on the node.
3. **Provider** — Verify the customer ID, node ID and public key through a trusted channel, then select Register node (登记节点). Registration establishes a reporting relationship. The customer can deliver signed files manually or use `receive` and `watch` for scheduled reporting. Between hosts, forward only `POST /v1/heartbeat` through a restricted HTTPS endpoint. See [signing, import and reporting](deploy/enterprise/fleet.md) (in Chinese).
4. **Read-only operators** — Once the customer has a registered node, run `npm run fleet -- view "$HOME/cctun-provider" org-01` to start a local node view scoped to that customer. It omits customer profiles and change history. Both the management and viewing URLs contain access credentials. Keep them private.

Reports include customer and node IDs, sampling time, workspace and sample counts, host CPU and memory capacity, total configured quotas and a signature. Employee lists, chats and model credentials stay with the customer. The signature verifies origin and integrity. The file is unencrypted, so use a secure channel.

**Why does the console say “at least 10 / 8 seats”?** One node has reported ten workspaces and a second node’s summary is over 15 minutes old. The dashboard counts only fresh reports, flags the missing data and shows at least two seats over the allowance. Counts include disabled and unprovisioned workspaces in the manifest. These seats track the service contract independently of Claude accounts, subscriptions and the number of users online.

The dashboard flags an interruption after three minutes without an expected automatic report. Expiration dates use Beijing time (UTC+8), include the last day and trigger reminders 14 days in advance. Overages and expiration generate alerts only. The pilot has no automatic billing, renewal or suspension. Revoking a node clears its summary and rejects new reports while leaving the customer’s host running.

<a id="personal"></a>

## Personal use · One workspace across devices

- 🧠 **One place for everything**: switch computers or open a browser or your phone, and carry on in the same session.
- 🔌 **No public address needed**: computers connect out; no inbound ports, no VPN or port forwarding.
- 🤝 **Shared by every client**: the desktop client, the browser and phone, `cctun` in your terminal, and other agents such as Codex all work on the same sessions.

### How it differs from the usual setups

A personal agent usually lives on the computer that has the code, and remote or web access extends that one computer; or the code is cloned again into a cloud sandbox. CC Tunnel turns this around: **the agent lives on the server, and your computers are its hands.**

| The usual way | What gets in the way | With CC Tunnel |
| --- | --- | --- |
| Install and sign in to Claude Code on every computer | Sessions and memory stay on each computer, so switching breaks the thread; credentials are scattered across machines | Sessions, memory and the account live on the service and continue anywhere; no Claude credentials on your computers |
| Move the project to a server or cloud sandbox and develop there | The toolchain is set up again; your local editor, emulators, desktop software and private network are out of reach | Project and toolchain stay where they are and commands run there; the server only runs Claude Code, so a small one is enough |
| Reach private machines through a VPN, port forwarding or remote desktop | Needs a public entry point or a network overlay, with ports and keys to manage; remote desktop lags | Computers connect out; one session can work on every online computer by name |
| Use the command-line interface as it is | Several projects and sessions are hard to keep apart; the process scrolls by in one stream of text | Sessions grouped by project, the process folded into summaries; the official CLI is still there in `cctun` |

### What it is good for

- 🔁 **Hand work between computers**: start a session on the office desktop, continue on the laptop at home or on your phone on the way.
- 🗄️ **Run a fleet of private machines from one place**: a NAS, a home lab, test machines and Raspberry Pis each keep `cctun online` running. Ask "check the disks and services on these", and Claude goes through them with `ssh device-<name>`; before changing anything it asks you, and the approval card shows which machine runs what.
- 📱 **Keep up when away from your desk**: long tasks run on your computer while you follow progress, approve and add instructions from a phone; the computer being worked on exposes no port.
- 🤖 **Work with other agents**: other agents and scripts hand tasks to Claude with `cctun -p` and get its approvals back; editors connect with `cctun acp`. The other way round, Claude can run Codex and other command-line agents on your computers.

If you have one computer and Claude Code runs well on it locally, the local version is simpler and has less latency.

<a id="screenshots"></a>

## 🖼️ Personal client screenshots

<table>
  <tr>
    <td width="50%"><img src="docs/images/preview-files.png" alt="File panel: switch between this computer, the server and other online computers in one panel, browsing and previewing a script on build-server"></td>
    <td width="50%"><img src="docs/images/preview-mobile.png" alt="Phone browser: the session list with other devices on the left, a session waiting for approval on the right"></td>
  </tr>
  <tr>
    <td align="center"><b>📂 File panel</b><br><sub>Files of this computer, the server and every online computer: browse, view in tabs, copy between them</sub></td>
    <td align="center"><b>📱 Browser and phone</b><br><sub>Optional: follow progress, approve, add instructions</sub></td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/images/preview-schedule.png" alt="Scheduled tasks: a list of tasks such as a daily check and a weekly report draft, and the form to edit one"></td>
    <td width="50%"><img src="docs/images/cctun-session.png" alt="Terminal client cctun: the official Claude Code in your own terminal, creating and running a script in a local project"></td>
  </tr>
  <tr>
    <td align="center"><b>⏰ Scheduled tasks</b><br><sub>Send a prepared prompt to a session at a set time; Claude can set these up for you</sub></td>
    <td align="center"><b>⌨️ Terminal client cctun</b><br><sub>The official Claude Code terminal interface, sharing sessions with the desktop client</sub></td>
  </tr>
</table>

## ✨ Personal features

| | |
| --- | --- |
| 🖥️ **Several computers** | Projects and sessions of every computer in one list, offline ones included; start a session on another online computer or move one there; a session reaches your other online computers by name; `cctun online` keeps a machine without a desktop online; forward a service on a computer (such as a dev server) for Claude on the server to use; MCP servers configured on a computer serve that computer’s sessions |
| 🔁 **Background services** | Claude hands dev servers, watchers and other long-running processes to the client on a computer, which keeps them running across reconnects and server restarts; logs, stop and restart in the side panel |
| 🗂️ **Projects and sessions** | Projects are registered on the server and shared by every client; rename or remove them; create, search, fork, export to Markdown; edit and resend any of your own messages |
| 💬 **The conversation** | Streaming replies, thinking summaries, tool calls with their input and results; add messages during a run, stop at any time; plans shown as documents you can edit before they run |
| 🎛️ **Native controls** | Model, reasoning effort, approval mode, context usage and manual compaction, common Claude Code settings; open the current session in `cctun` with one click |
| ⌨️ **Terminal client** | `cctun` opens the official Claude Code in your own terminal, sharing sessions, context and usage statistics with the desktop client, and a session open in a terminal can be messaged or taken over from any client; it uses less of the 5-hour quota (see [Your account](docs/account.en.md)) |
| 🤖 **Working with other agents** | Other agents and scripts hand out and follow tasks and answer approvals through `cctun -p`, editors connect through `cctun acp`; Claude can also run command-line agents on your computers |
| 📂 **File panel** | Browse the files of this computer, the server and other online computers: view them in tabs (line numbers, syntax highlighting, search), upload and download, copy and paste between them; click a file path in a reply to open it here |
| 📱 **Browser and phone** | Optional: work on sessions of online computers, start sessions in their existing projects, or start plain sessions that run on the server; install it as an app on a phone; adds no port or container |
| 📊 **Account and usage** | Sign the server's Claude account in or out from the client; see quota, reset times and usage statistics; compact automatically before the prompt cache expires |
| ⏰ **Scheduled tasks** | The client sends a prepared prompt to a session, or a new one, at a set time; Claude can set these up for you |
| ⬆️ **Upgrades and backups** | Upgrade the server and the Windows client with one click in the client, without logging in to the server machine; back up and restore the server with one command |
| 🧩 **Convenience** | Runs in the tray, remembers the sign-in, keeps unsent text per session |
| 🌐 **Languages** | Simplified Chinese and English, following the system or chosen in the settings; the whole help and `cctun` speak both |

## ⚙️ How the personal version works

- Between the server and each computer there is a single **encrypted WSS tunnel**, on one address and port. It carries two kinds of connection: the conversation between client and service, and the execution channel through which Claude Code works on the computer over SSH.
- Computers **connect out**, so they need no public IP and no inbound port. SSH keys are generated each time the client starts and discarded when it exits; nothing is installed as a permanent service.
- Each session runs on the computer its project is on, and can reach your other online computers by name.
- The project is glue on top of the official Claude Code: the desktop client runs it through the official Agent SDK, and `cctun` runs the interactive official CLI directly. It does not change the CLI or replace its tools, approvals or context management.

![How it works: a WSS tunnel between a Windows computer and a Linux server carries two kinds of connection. One links the desktop client and the proxy service, carrying user messages, Claude's output and approval requests; the other is SSH between the local OpenSSH and the channel forwarding on the server, carrying commands, files and results. Claude Code's tool calls reach the local project through the channel forwarding and SSH](docs/images/workflow.png)

<p align="center"><sub>Connection diagram, with one Windows computer as the example. More in <a href="docs/architecture.md">Architecture</a> (in Chinese).</sub></p>

This repository publishes all of its own client, server, build and deployment source, with no separate closed-source features. **This does not make Claude Code open source**: the official CLI and Agent SDK are installed from official channels and remain subject to Anthropic's terms. Bundled third-party components keep their own licenses; see [NOTICE](NOTICE).

<a id="quick-start"></a>

## 🚀 Personal quick start

The following commands install the single-user service from `main`. The hardware guidance applies to personal use. For teams, follow the [console installation guide](#install-team) and size the host for concurrent workloads.

**Requirements**

- 🐧 **A server**: Linux with a public IP or domain name and Docker installed, Ubuntu recommended; x86_64, or arm64 as experimental support. Builds and tests run on your computers, so **an entry-level machine with 2 vCPUs and 1 GB of memory is enough**.
- 💻 **Computers**: Windows 10 / 11 x64, macOS 13 or later (Apple silicon or Intel), or Linux x64. The desktop client and `cctun` on macOS and Linux are experimental; use `cctun` on Linux without a desktop.

### 1. Deploy the service

On the server:

```sh
sudo env CC_TUNNEL_LANG=en bash -c "$(curl -fsSL https://raw.githubusercontent.com/ipest-info/cc-tunnel/main/deploy/install-source.sh)"
```

`CC_TUNNEL_LANG=en` has the script, and the `cc-tunnel` command it leaves, speak English (Chinese without it); later commands keep it. Press Enter through the questions. At the end it prints what the client needs — **service address, certificate fingerprint, service token** — and the port to open in the firewall (TCP 8787 by default, the only one). The service is built on the server from this repository's sources and does not follow the releases, so the client offers no service upgrades; to upgrade, run `sudo cc-tunnel upgrade` on the server.

<details>
<summary>What the script does · everyday commands</summary>

1. Checks for git, Docker, Docker Compose and a few tools. If something is missing it tells you the command to install it; it does not install system software itself.
2. Clones this repository's `main` branch to `/opt/cc-tunnel`; if it is cloned already, fetches the branch's newest commit. If `install.sh` installed a deployment there from a release, it takes that over: the configuration and data stay, and the old program folder is renamed and kept.
3. Asks for the public address, certificate mode, ports and data directory (all with defaults), then builds the image on the server from those sources and starts it; the first build takes a few minutes.
4. Prints the three values for the client and the port to open. The script does not touch the firewall, nginx or SSH.

`CC_TUNNEL_REF` picks another branch or tag, `CC_TUNNEL_REPO=OWNER/NAME` another repository and `CC_TUNNEL_DIR` another folder; put them after `sudo env`. With a checkout of this repository already on the server, `sudo bash deploy/install-source.sh` run in it installs that checkout as it is.

Manage the service with the `cc-tunnel` command, from any directory:

```sh
sudo cc-tunnel status    # is it running
sudo cc-tunnel logs      # follow the log (Ctrl+C to stop)
sudo cc-tunnel upgrade   # fetch the branch's newest commit, rebuild and replace the container; data, accounts and settings stay
sudo cc-tunnel help      # every command: new token, backup and restore, certificates
```

</details>

Manual installation, the three certificate modes, backup and restore are in the [deployment manual](deploy/README.md); if you already run nginx with a domain, see [reverse proxying with nginx](deploy/nginx.md) (both in Chinese).

### 2. Install a client

Install either client or both. Each must be the **same version** as the service.

| | Good for | Get it |
| --- | --- | --- |
| 🖥️ **Desktop client** | Managing sessions on all your computers by project, the process folded into summaries | The table at the top of the [latest release](https://github.com/ipest-info/cc-tunnel/releases/latest): Windows `.exe`; macOS Apple silicon or Intel `.dmg` and Linux `.deb` (experimental, see [macOS](docs/macos.md) · [Linux](docs/linux.md), in Chinese) |
| ⌨️ **Terminal client** | `cctun`: the official Claude Code in your own terminal; also machines without a desktop | Included with the desktop client; to use only the terminal, install it on its own with the commands below |

The Windows installer bundles PowerShell 7, OpenSSH and `cctun`; nothing else is needed. Start it, enter the three values from step 1 and connect.

> [!NOTE]
> The Windows installers are not code-signed. When Windows shows "Windows protected your PC" on first run, choose "More info → Run anyway"; if security software quarantines a bundled component, pops up on Claude's commands or blocks port forwarding, check it as [Antivirus and SmartScreen](docs/troubleshooting.en.md#antivirus-and-smartscreen) describes and allow only the specific file. The macOS app has an ad hoc signature and has not been notarized by Apple. On macOS, update from the app to download, install and restart. On Linux, download and install the new package.

To install `cctun` on its own (for the current user, no administrator rights needed; then run `cctun login`):

```powershell
# Windows (PowerShell)
irm https://github.com/ipest-info/cc-tunnel/releases/latest/download/install-cctun.ps1 | iex
```

```sh
# macOS, Linux (experimental)
curl -fsSL https://github.com/ipest-info/cc-tunnel/releases/latest/download/install-cctun.sh | sh
```

The script installs the newest release and checks it against `SHA256SUMS`; if the service is not on the newest release, install the same version as the service, see [Terminal client](docs/cli.md#安装) (in Chinese).

### 3. Sign in to Claude

Open Settings → Account and quota in the client, sign in to your Claude account, add a project folder and start a conversation.

- **Normal sign-in**: open the official authorization page and paste back the code it gives you, the same as the official `claude auth login`.
- **Setup token sign-in**: the service runs the official command to create one and saves it after authorization; you can also paste a token you already have. The token is stored on the service only and shared by the desktop client and `cctun`. Account details and the full quota are usually not visible this way; see [authentication details](docs/native-runtime.md#登录方式) (in Chinese).
- **API key**: paste an API key from the Claude Console; it is billed by usage and no plan quota applies. It is stored on the service only, can be kept beside the subscription sign-in above, and is switched to under “In use” without signing out of either; a switch applies to conversations and terminals started afterwards. `cctun account` shows, adds, switches and removes it too.

### 4. Add more computers

- **Other computers**: install the desktop client or `cctun` and sign in to the same service. Their projects and sessions appear under "Other devices" in every client, and sessions can reach them by name. On a machine without a desktop, `cctun online` keeps it online; to start it at boot, see [Staying online](docs/cli.md#保持在线) (in Chinese).
- **Browser and phone**: turn it on in the desktop client under Settings → Browser access, then sign in at the address shown with the service token; two-step verification is recommended. The browser is not a place where commands run: it works on sessions of online computers, starts sessions in their existing projects, or starts plain sessions that run on the service. See [Browser access](docs/server-web.md) (in Chinese); leave it off when unused.

<a id="security"></a>

## 🔒 Security

> [!IMPORTANT]
> **Connect only to a server you trust. Team members must also trust the host administrators.** While connected, the server can run any command as your user on every connected computer. A compromised server means compromised computers, and the more you connect, the more is at stake.

1. 🔑 **The service token is full control.** Whoever has it can use your Claude account and run any command on every connected computer. Use the random token the script generates, do not replace it with a short password, and do not paste it into screenshots, chats or issues. For a personal deployment, replace a leaked token with `sudo cc-tunnel token` on the server. For a team, have the administrator stop the affected instance immediately and rotate its token before resuming it.
2. 🧱 **It is not a sandbox.** Claude can reach everything your user can reach on that computer, not just the project folder, and can reach your other online computers. Approvals are Claude Code's own: the service tells auto approval where the project is, so work inside it goes by the rules of a local project, and changes outside it go ahead only when you asked for them; other computers are judged as any host reached over SSH. That is a judgment of each command, which can be wrong, not isolation. A command that would delete a whole drive or a home folder (or, with `rm`, the project) asks you first in every approval mode when it runs on the server; sent to one of your computers, the service refuses it outright in every approval mode, and it cannot be approved: if you really want it, run it yourself on that computer. Where the server's kernel has Landlock, Claude and the plugins cannot read the service token or change the service's program, so they cannot pass for your clients.
3. 📤 **Data leaves your computer.** File excerpts and command output that Claude reads pass through your server to the model service. The server stores session history and the Claude login; backups contain these secrets too.
4. 🔏 **Get the fingerprint from a trusted place.** With a self-signed certificate, the fingerprint should come from the installation summary you saw yourself on the server, not from a forwarded message.

🌐 **Team ports** Employees connect on their assigned HTTPS port or on TCP 443 for independent subdomains. Restrict HTTPS port `17890` to authorized sources. Keep workspace and database ports local.

**Personal deployment ports** The server opens a single TCP port (8787 by default; 443 with nginx). The SSH port leading to your computers, and any port forward you turn on, listen only inside the container and cannot be reached from outside, and your computers need no inbound port at all. You can also allow only your own egress IP in your cloud provider's security group. Details in [Deployment and security boundaries](docs/deployment.md#端口与协议) (in Chinese).

> If an AI assistant deploys this for you, have it read this section first and remind you to: open only the one port, keep the service token safe, and make sure the server is trustworthy.

The full threat model, existing protections and how to report a vulnerability are in [SECURITY.md](SECURITY.md).

## 👤 Your account

The project runs an official Claude Code on your server: signed in through the official flow, unmodified, with no handling or rewriting of its requests to the model service and no faked region, device or client identity. That describes the structure; **it is not a guarantee about your account**:

- 📍 **Check network egress.** Model requests originate in the workspace. With a company proxy, the egress location can differ from the host location. Check that your usage and egress locations comply with [Anthropic’s supported countries and regions](https://www.anthropic.com/supported-countries).
- 📜 **Review the terms.** See Anthropic’s [legal and compliance notes](https://code.claude.com/docs/en/legal-and-compliance) for subscription sign-in and the Agent SDK. Personal users can switch to a usage-based API key under Account and quota. Team administrators should confirm organizational access before assigning a mode to each employee.
- ⏱️ **The 5-hour quota**: community tests ([upstream #136](https://github.com/sun168567/cc-desk-tunnel/issues/136)) found that work run through the Agent SDK counts about twice as much toward the 5-hour quota as in the interactive CLI; the weekly quota is not affected. When it is tight, run long tasks in `cctun`.
- 👤 **One person per instance.** Teams can share a host. Give each person a separate workspace and authorization. Never share or resell a personal account.

Read all of it in [Your account](docs/account.en.md).

<a id="documentation"></a>

## 📖 Documentation

| Document | Contents |
| --- | --- |
| [Team administration](deploy/enterprise/README.md) (in Chinese) | Installation, employee manifest, permissions, resources, usage, audit and troubleshooting |
| [Workspace and RoxyBrowser setup](docs/enterprise-onboarding.md) (in Chinese) | Server and browser proxies, sign-in, connection tests and pilot scope |
| [Provider operations](deploy/enterprise/fleet.md) (in Chinese) | Customers, node signatures, imports, scheduled reports and revocation |
| 🚀 [Step-by-step guide](docs/tutorial.md) (in Chinese) | From deployment to daily use: connecting clients, signing in, switching computers, browser and phone, operations, troubleshooting, security |
| 🩺 [Troubleshooting](docs/troubleshooting.en.md) | Connection failures, dropped connections, antivirus and SmartScreen |
| 👤 [Your account](docs/account.en.md) | What this looks like to Anthropic, location, terms, quota, scope |
| 📦 [Deployment manual](deploy/README.md) | Installation, upgrades, three TLS modes, backup and restore, operations |
| 🛡️ [Deployment and security boundaries](docs/deployment.md) · [Security](SECURITY.md) | Ports, certificates, credentials, trust boundaries; threat model, known gaps, reporting |
| ⌨️ [Terminal client cctun](docs/cli.md) | Installation, sign-in, commands, staying online, use by other agents |
| 🌐 [Browser access](docs/server-web.md) | The optional web workspace, sign-in, domain and path, certificates and reverse proxies |
| 🍎 [macOS client](docs/macos.md) · 🐧 [Linux client](docs/linux.md) | Experimental: installation, differences from Windows, what has been verified |
| 🏗️ [Architecture](docs/architecture.md) · [Native runtime and session storage](docs/native-runtime.md) | Components and how a connection is made; how the official CLI is driven, context, approvals, retention |
| 🧭 [Roadmap and status](docs/roadmap.md) · [Changelog](CHANGELOG.md) | Done, unverified and planned; changes per version |

Module notes: [desktop client](apps/desktop/README.md) · [service](apps/server/README.md) · [message contract](packages/protocol/README.md). Apart from Troubleshooting and Your account, the documents are in Chinese.

This repository is a fork of [sun168567/cc-desk-tunnel](https://github.com/sun168567/cc-desk-tunnel) and merges its updates; links marked "upstream" in the documents point to that project's issues and pull requests.

<a id="building-from-source"></a>

## 🛠️ Building from source

You need Git, Node.js 24 and npm; on Windows, PowerShell 7.

```powershell
npm ci
npm run dev               # local simulated service + browser UI, no account needed
npm test                  # unit tests; also typecheck, test:ui, check
npm run package:windows   # builds the Windows installer; preparation in apps/desktop/README.md
npm run package:macos     # on a Mac, builds a DMG for its CPU in artifacts/macos/
npm run package:server    # builds the server archive; on the server, run its deploy/install-source.sh
```

<details>
<summary>Repository layout</summary>

```text
apps/desktop/       Desktop client: UI (React, shared with browser access), Electron main process, connection bridge, local execution components
apps/cli/           Terminal client cctun
apps/server/        Service: sessions and projects, Claude Code adapter, device execution channel, files, usage statistics, release tracking
packages/protocol/  Message contract between the two sides (Zod)
deploy/             Docker deployment and operations scripts
scripts/            Checks, development launcher, packaging, release
docs/               Architecture, deployment and development documentation
```

</details>

See [Development conventions](docs/development.md) (in Chinese).

## 🤝 Community

We recognize [LINUX DO](https://linux.do/) and its values of sincerity, friendliness, solidarity and professionalism, and appreciate the community's discussions of remote development and open-source tools. Feedback is welcome; redact account details, service tokens, server addresses and private project information first. Report security vulnerabilities through the [private reporting channel](SECURITY.md#报告漏洞).

## ⭐ Star history

[![Star history chart](https://api.star-history.com/svg?repos=ipest-info/cc-tunnel&type=Date)](https://star-history.com/#ipest-info/cc-tunnel&Date)

## 📄 License

[Apache License 2.0](LICENSE). Bundled third-party components and their licenses are listed in [NOTICE](NOTICE).
