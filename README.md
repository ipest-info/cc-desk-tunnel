<div align="center">

<img src="apps/desktop/public/assets/icon-192.png" width="88" alt="CC Tunnel 图标">

# CC Tunnel

**在自己的服务器上运行 Claude Code。个人可以跨设备接续会话，团队可以在一台主机上为每位员工开通独立工作空间。**

[![最新版本](https://img.shields.io/github/v/release/ipest-info/cc-tunnel?label=%E6%9C%80%E6%96%B0%E7%89%88%E6%9C%AC&color=2ea44f)](https://github.com/ipest-info/cc-tunnel/releases/latest)
[![下载量](https://img.shields.io/github/downloads/ipest-info/cc-tunnel/total?label=%E4%B8%8B%E8%BD%BD)](https://github.com/ipest-info/cc-tunnel/releases)
[![客户端](https://img.shields.io/badge/%E5%AE%A2%E6%88%B7%E7%AB%AF-Windows%20%7C%20macOS%20%7C%20Linux-0078d4)](#2-安装客户端)
[![服务端](https://img.shields.io/badge/%E6%9C%8D%E5%8A%A1%E7%AB%AF-Linux%20%2B%20Docker-f0883e)](#1-部署服务端)
[![许可](https://img.shields.io/github/license/ipest-info/cc-tunnel?label=%E8%AE%B8%E5%8F%AF)](LICENSE)

**简体中文** · [English](README.en.md)

[📥 下载](https://github.com/ipest-info/cc-tunnel/releases/latest) ·
[团队演示](#try-team) · [企业安装](#install-team) · [服务商](#provider) · [个人版快速开始](#快速开始) ·
[🖼️ 界面预览](#界面预览) ·
[🔒 安全须知](#安全须知) ·
[📖 文档](#文档) ·
[🩺 常见问题](docs/troubleshooting.md)

</div>

## 💡 这是什么

Claude Code 运行在 Linux 服务器上。你的电脑主动建立加密通道，无需公网 IP 或入站端口。项目和工具链可以留在电脑上，Claude 通过通道读写文件、执行命令。服务器保存该工作空间的会话、记忆和模型凭据。每个工作空间只供一人使用。

| 你的角色 | 从哪里开始 |
| --- | --- |
| 团队管理员 | [了解单机多实例](#enterprise) → [试用模拟后台](#try-team) → [安装后台](#install-team) → [开通员工](#provision-team) |
| 员工 | [连接工作空间、设置代理、完成登录](#employee) |
| 服务商 | [为不同客户部署独立节点，查看席位和上报状态](#provider) |
| 个人用户 | [在多台设备上使用同一个实例](#个人版) → [安装个人版](#快速开始) |

> [!WARNING]
> **本项目主要由 AI 编写**，个人维护，没有经过专业安全审计。它让一台服务器能在你的电脑上执行命令，使用前请读完[安全须知](#安全须知)和[账号须知](docs/account.md)，自行评估风险。
>
> 本项目与 Anthropic 没有隶属或合作关系；“Claude”“Claude Code”是 Anthropic 的商标。

<a id="enterprise"></a>

## 企业管理 · 多服务器与独立工作空间

管理员可以在本机或经 SSH 管理的 Linux 服务器部署工作空间。每个工作空间必须绑定一个带账密的网络代理，可与其他工作空间共用，独立运行 CCTUN，隔离网络、工作目录、设备授权和连接凭据。员工通过后台邀请开通账号，登录后只看到获授权的工作空间。

| 员工 | 桌面端连接地址 | 网关转发目标 | 工作空间网络 | 模型授权 |
| --- | --- | --- | --- | --- |
| Alice | `wss://alice.ai.example.com/ws` | `127.0.0.1:18001` | `office`，企业 HTTPS 代理 | `terminal`，本人在官方终端登录 |
| Bob | `wss://bob.ai.example.com/ws` | `127.0.0.1:18002` | `west`，HTTP 代理 | `api-key`，管理员为 Bob 配置专用密钥 |

电脑主动连接各自的域名。网关负责 TLS 和 WebSocket 转发，工作空间负责运行 Claude Code。项目可以留在员工电脑上，模型读取的内容和命令输出会经过服务器。管理员通过独立的 HTTPS 后台管理容器和配置。示例中的域名、端口和网络名称与[示例清单](deploy/enterprise/workspaces.example.json)一致。

> [!IMPORTANT]
> **同一主机适合互相信任的内部团队。** 容器共享宿主机内核，宿主机管理员有能力访问各实例。为不同客户交付时，给每家客户分配独立虚拟机或自有主机，再接入[服务商看板](#provider)。

<a id="try-team"></a>

### 先用模拟数据体验

`codex/roxy-claude-guide` 包含企业后台和 RoxyBrowser 登录助手。新检出可使用下面的命令。已有该分支源码时，直接在仓库根目录运行最后一行。演示需要 Bash、Node.js 24 和 npm，首次运行可能下载依赖。

```sh
git clone --branch codex/roxy-claude-guide https://github.com/ipest-info/cc-tunnel.git cc-tunnel
cd cc-tunnel
bash deploy/enterprise/install-admin.sh --demo
```

已有检出无需重新克隆。用 `git remote -v` 检查远端；若仍指向本项目的旧仓库，HTTPS 用户可执行 `git remote set-url origin https://github.com/ipest-info/cc-tunnel.git`，SSH 用户保留原主机和别名，只将仓库路径改为 `ipest-info/cc-tunnel.git`。不要覆盖自己的 fork 地址。

打开终端输出的完整链接，在「工作空间管理」试用新增工作空间和开通，在「用户管理」邀请员工并分配工作空间。用另一个浏览器打开邀请链接即可查看员工端。演示中 SSH、代理和容器为模拟操作，不生成部署密钥。

![工作空间管理与客户端入口](docs/images/enterprise-admin.png)

**体验员工端**　另开终端，在仓库根目录运行 `npm run dev`。在输出的 GUI 地址后加上 `/workspace-demo.html`，切换 Alice 和 Bob，模拟代理认证、证书错误和超时。员工向导和后台演示各自使用模拟数据，修改不会互相同步。请勿输入真实凭据。

<a id="install-team"></a>

### 在 Linux 服务器安装管理后台

准备启用 systemd 的 Linux 主机、本机 Docker Engine、支持 `up --wait` 的 Compose v2、Bash、curl 和 flock。安装需要联网并使用 root 和 Docker 权限。核对[安装脚本](deploy/enterprise/install-admin.sh)后，在企业分支仓库根目录执行。先将后台域名解析到服务器，再按向导选择证书和数据库。

```sh
sudo bash deploy/enterprise/install-admin.sh
sudo systemctl status cctun-admin --no-pager
sudo cat /run/cctun-admin/admin-url
```

1. **域名**　输入 `ai.example.com` 这样的实际域名。后台会监听 `0.0.0.0:17890`，远端用户访问 `https://ai.example.com:17890/`。员工 Alice 的域名为 `alice.ai.example.com`。
2. **HTTPS**　默认用 ACME 自动申请并定期续签后台证书。HTTP-01 验证要求公网 TCP 80 能直达本机且端口空闲。也可以先把 PEM 证书链和未加密私钥上传到服务器，在向导中填写两个绝对路径。
3. **PostgreSQL**　默认由 Docker 启动 PostgreSQL 16，数据库仅监听 `127.0.0.1:15432`。选择外部数据库时输入主机、端口、库名、用户名、TLS 选项及密码。密码输入不回显。后台账号、邀请、预算和审计记录保存在 PostgreSQL。
4. **初始化**　私下打开最后一条命令给出的完整 HTTPS 链接，15 分钟内创建首位管理员。链接只能使用一次。若过期且尚未创建管理员，运行 `sudo systemctl restart cctun-admin` 后重新读取。随后直接用后台域名登录，无需 SSH 转发。

**升级后台**　在服务器仓库根目录再次运行 `sudo ./install-admin.sh`。脚本自动识别已有安装，获取 Git 上游版本，复用配置，备份并迁移管理数据库，切换版本并检查 HTTPS。升级期间后台会短暂停服，现有员工容器默认继续运行。指定 `--local` 使用当前源码，维护窗口内可加 `--with-workspaces` 逐个更新运行中的员工容器。详见[升级、备份和回滚](deploy/enterprise/README.md#一键升级企业后台)。

**新工作空间默认复用后台域名和证书。** 在管理机放行分配的员工 HTTPS 端口，例如 `28001`。网页使用 `https://ai.example.com:28001/`，桌面端使用 `wss://ai.example.com:28001/ws`。旧工作空间在「编辑工作空间 → 访问方式」切换后需应用配置。详见[员工网关说明](deploy/enterprise/README.md#员工-https-和-websocket-入口)。

**上表为独立子域名示例。** 选择这种方式时，参照 [Nginx 示例](deploy/nginx.conf.example) 将每个员工域名转发到表中相应的本机端口，保留 WebSocket 升级。`map` 只定义一次，每名员工单独配置一个 `server` 块，替换示例域名、证书路径和该块内所有 `8787` 端口。请使用与服务端同一版本、包含工作空间向导的[桌面客户端](#从源码构建)。个人版安装命令使用 `main` 分支，不能用来安装这套后台。

<a id="provision-team"></a>

### 管理员如何开通员工

1. **选择部署节点。** 默认使用本机。如需其他服务器，进入「服务器管理 → 添加服务器」，安装部署公钥，核对目标机的 Ed25519 主机公钥，测试 SSH 后同步镜像。详见[节点接入说明](deploy/enterprise/README.md#服务器管理)。
2. **创建工作空间。** 在「工作空间管理 → 新增工作空间」一次填写编号、节点、端口、授权方式、资源上限和HTTP 或 HTTPS 代理。代理地址必须带端口，账号和密码均为必填。可以粘贴带账密的代理 URL 自动拆分。建议使用 HTTPS 代理，避免通过明文链路发送 Basic 凭据。按需填写 RoxyBrowser 中对应的代理名称。保存后不能直接更换节点。
3. **准备授权并开通。** Alice 选择 `terminal`，由本人稍后登录。Bob 选择 `api-key`，管理员在首次开通前用秘密管理工具将单行专用密钥写入 `/srv/cctun-workspaces/keys/bob`，权限 `0600`。进入「工作空间管理」点击「开通 / 重试」，等待「服务健康」。
4. **授权用户。** 在「用户管理」创建一次性邀请，员工在 24 小时内设置后台密码。可先开通账号，再通过「分配工作空间」授予一个或多个工作空间。每个工作空间只分配给一名员工。撤销授权会停用相应工作空间并轮换连接令牌。
5. **连接工作空间。** 员工进入「我的工作空间 → 客户端参数」复制 WSS 地址和连接凭据，或点击「打开网页版」。浏览器仍需通过 CCTUN 登录验证。仅独立子域名方式需在节点配置单独的域名、证书及反向代理。旧工作空间请先为远程节点同步新版镜像，再停用实例、补齐网络代理账密、应用配置并恢复，最后测试出网。

**共享代理。** 新增或编辑工作空间时，可直接填写相同的代理地址，或选择「复用已有工作空间代理」并指定来源。表单预览保存后的数量，列表按协议、主机和端口统计已绑定的工作空间，包括已停用和未开通的空间。各空间独立保存凭据，修改或删除来源不会同步修改其他空间。代理商换密后需逐个更新。

**删除工作空间。** 已开通的空间先停用，未开通的可直接删除。输入编号确认后解除授权和预算，移除容器；工作目录和预置密钥留在部署节点的私有归档中。详见[删除与归档](deploy/enterprise/README.md#删除与归档)。

**客户端与登录教程。** 后台「客户端下载」提供本仓库的桌面端、CLI、校验文件、RoxyBrowser 官网及[中英文登录助手与教程](deploy/enterprise/client-guides/roxy/README.md)。员工也可在终端工作空间的「客户端参数」下载完整 ZIP。已有本人窗口可直接使用，只有代理名称时按手动教程选择已有代理。

> 企业 API 密钥首次开通时会复制到实例内受文件权限保护的凭据文件中，以明文保存。请按员工可能接触该密钥来规划权限和额度，逐人分配可撤销的密钥。再次开通不会自动轮换密钥。详见[密钥与工作空间管理](deploy/enterprise/README.md#开通前准备)。

<a id="employee"></a>

### 员工第一次连接与登录

先在「我的工作空间」点击 **客户端参数**。每个工作空间下方有独立的「首次使用」指引，按「下一步」操作即可。终端模式共六步，企业 API 模式共三步。详见[带截图的员工操作教程](deploy/enterprise/client-guides/roxy/README.md)。

使用自己的 `wss://…/ws` 地址和服务凭据连接桌面端，打开「设置 → 账号与额度 → 工作空间设置」，核对员工编号并点击「测试出网」。这一步只从工作空间访问固定服务端点，收到 HTTP 响应仍需核实账号和模型权限。

| 授权方式 | 谁完成授权 | 首次使用步骤 |
| --- | --- | --- |
| `terminal` | 员工本人 | 通过 `cctun` 打开官方 Claude Code 终端，由本人登录并在终端工作。此模式关闭图形界面的 SDK 对话。管理员无需收集员工密码或验证码 |
| `api-key` | 管理员预配 | 点击「重新检查」确认企业 API 已配置。无需登录个人 Claude 账号。首次实际模型请求可能产生费用 |

**Alice 使用 RoxyBrowser 的流程**

工作空间代理影响服务器出网，RoxyBrowser 代理影响本机授权网页，两处需要分别验证。Bob 使用企业 API 密钥，可跳过浏览器授权。

1. 打开自己的浏览器窗口。在「代理 IP → 已有代理」选择 `Office A`，测试后保存。确保与工作空间代理使用同一出口。可手动打开已有窗口，或在桌面端确认后通过本机接口打开。向导不会创建窗口或自动修改代理。
2. 在对应工作空间的官方终端按提示操作，或输入 `/login`。将本次登录链接粘贴到本人窗口，核对组织并完成验证。若需要一次性代码，仅在发起登录的原终端输入。
3. 回到向导点击「重新检查」，核对账号。用一条不含敏感信息的消息验证模型能否正常回复。详见[员工网络与登录向导](docs/enterprise-onboarding.md)。

### 上线后怎么维护

| 场景 | 操作和判断依据 |
| --- | --- |
| 修改代理、CPU 或内存上限 | 保存后逐人「停用 → 应用配置 → 恢复」。停用会中断任务。代理检查只抽取一名已应用配置的健康员工，浏览器网络仍须单独测试 |
| 查看成本 | 「用量统计」按 UTC 自然月汇总请求与 Token。企业 API 估算费用达到个人预算的 80% 或 100% 时页面提醒，调整预算立即生效，任务继续运行。需要强制限额时在模型提供方设置，正式对账以其账单为准 |
| 核对变更 | 「审计日志」展示最近 100 条后台事件。遇到「结果待确认」请检查实际状态。独立 CLI 操作不在日志内，另行安排审计备份 |
| 员工离职 | 停用后台账号、停用并核实实例、关闭网关路由，按需轮换服务凭据、撤销密钥或回收席位。单独停用后台账号后，工作空间仍会运行 |
| 后台打不开 | 先核对 DNS、证书和防火墙，再在服务器运行 `sudo journalctl -u cctun-admin -n 60`。后台和工作空间独立运行。更多命令见[运维手册](deploy/enterprise/README.md#日常管理) |

<a id="provider"></a>

## 服务商试点 · 管理多个客户节点

客户管理员在自己的主机上维护员工、网络和凭据。服务商在独立的本机控制台维护客户档案、服务席位、到期日和节点登记。客户可选择是否交付签名的资源摘要，默认关闭上报。服务商看板没有远程执行和客户 Docker 管理功能。

在已安装 Node.js 24 和 npm 的企业分支源码目录运行下列命令。第一次使用先安装依赖。打开终端给出的本机地址，进入「客户与授权」。

```sh
npm ci
npm run fleet -- demo
```

![服务商演示中的客户档案、席位下限、待核实节点和授权到期提醒](docs/images/enterprise-customers.png)

### 接入一家客户

1. **服务商**运行 `npm run fleet -- manage "$HOME/cctun-provider"`，用完整私有链接创建客户 `org-01`。管理员称呼仅用于联系，客户自己的后台负责账号权限。
2. **客户**在节点上准备同一分支的源码和依赖，执行 `node deploy/enterprise/fleet.mjs init-node "$HOME/cctun-signing" org-01 east-01`。使用尚不存在的私有目录。只交付生成的 Ed25519 公钥，私钥留在节点上。
3. **服务商**通过可信渠道核对客户代号、节点代号和公钥，点击「登记节点」。登记只建立上报关系。客户可手工交接签名文件，或配置 `receive` 和 `watch` 定时上报。跨主机时仅通过受控 HTTPS 入口转发 `POST /v1/heartbeat`。详见[签名、导入和上报步骤](deploy/enterprise/fleet.md)。
4. **只读运维**在客户已有登记节点后，可用 `npm run fleet -- view "$HOME/cctun-provider" org-01` 启动限定客户的本机节点看板。此入口隐藏客户档案与变更记录。管理链接和只读链接均含访问凭据，请勿转发给客户。

摘要包含客户和节点代号、采样时间、工作空间总数、采样数、主机 CPU 和内存容量、清单总配额及签名。员工名单、对话和模型凭据留在客户侧。签名用于验证来源和完整性，文件内容未加密，请通过安全渠道传输。

**如何理解「至少 10 / 8 席」？** 假设一台节点上报了 10 个工作空间，另一台的摘要已超过 15 分钟，授权为 8 席。看板只合计有效摘要，显示至少超出 2 席，并提示核实缺失数据。清单里的停用和未开通空间也会计入。席位用于跟踪服务合同，与 Claude 账号、订阅和实际在线人数分别管理。

自动上报连续 3 分钟未收到会标记中断。授权按北京时间计算，到期当天仍有效，提前 14 天提醒。超额或到期只提醒，当前没有自动扣款、续费或停服。撤销节点会清除其摘要并拒收新报告，客户主机继续运行。

<a id="个人版"></a>

## 个人版 · 一个人在多台设备上工作

- 🧠 **集中在一处**：换一台电脑、打开浏览器或手机，都能接着同一个会话做。
- 🔌 **不需要公网**：电脑主动连出，不开入站端口，不用 VPN 或内网穿透。
- 🤝 **多端共用**：图形客户端、浏览器和手机、终端里的 `cctun`、Codex 等其他 agent，用的是同一批会话。

### 和常见做法有什么不同

个人用的 agent 通常装在代码所在的电脑上，远程和网页端是这台电脑的延伸；要么在云端沙箱里另外克隆一份代码来跑。CC Tunnel 反过来：**agent 常驻在服务器上，你的电脑是它的手。**

| 常见做法 | 麻烦在哪 | 用 CC Tunnel |
| --- | --- | --- |
| 每台电脑各装一份 Claude Code、各登录一次 | 会话和记忆留在各自的电脑上，换一台就接不上；登录凭据散在每台电脑上 | 会话、记忆和账号都在服务端，哪一端都能接着做；电脑上不存 Claude 的凭据 |
| 把项目搬到服务器或云端沙箱里开发 | 工具链要重装；用不到本机的编辑器、模拟器、桌面软件和内网资源 | 项目和工具链留在原地，命令在原地执行；服务器只跑 Claude Code，低配即可 |
| 经 VPN、内网穿透或远程桌面操作内网机器 | 要有公网入口或先组网，端口和密钥都要管；远程桌面延迟高 | 电脑主动连出；一个会话就能按名字操作你所有在线的电脑 |
| 直接用命令行界面 | 多个项目和会话不好管理，过程挤在一屏滚动的文字里 | 按项目分组的会话列表，过程折叠成摘要；想用原版 CLI 时在 `cctun` 里照常用 |

### 适合怎么用

- 🔁 **在几台电脑之间接力**：公司台式机上开的会话，回家在笔记本上、路上在手机上接着做。
- 🗄️ **一站式管理一批内网设备**：NAS、家庭实验室、测试机、树莓派各自运行 `cctun online` 保持在线。一句“看看这几台的磁盘和服务”，Claude 逐台 `ssh device-<名字>` 去查；要改动时先问你，审批卡片写着在哪台机器上执行什么。
- 📱 **离开电脑也能跟进**：长任务在电脑上跑，人在外面用手机看进度、批准、追加指示；被操作的电脑不暴露任何端口。
- 🤖 **和其他 agent 协作**：其他 agent 或脚本用 `cctun -p` 把任务交给 Claude，审批交回调用方；编辑器用 `cctun acp` 接入。反过来，Claude 也能调用你电脑上的 Codex 等命令行 agent。

只有一台电脑、在本机跑 Claude Code 已经很顺手时，直接用本地版更简单，延迟也更低。

<a id="界面预览"></a>

## 🖼️ 个人版界面预览

<table>
  <tr>
    <td width="50%"><img src="docs/images/preview-files.png" alt="文件面板：在同一个面板里切换本机、服务端和其他在线电脑，浏览并预览 build-server 上的脚本"></td>
    <td width="50%"><img src="docs/images/preview-mobile.png" alt="手机浏览器：左边是会话列表与其他设备，右边是一个等待审批的会话"></td>
  </tr>
  <tr>
    <td align="center"><b>📂 文件面板</b><br><sub>本机、服务端和每台在线电脑的文件，一处浏览、多标签查看、互相复制</sub></td>
    <td align="center"><b>📱 浏览器与手机</b><br><sub>可选开启，看进度、批准、追加指示</sub></td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/images/preview-schedule.png" alt="定时任务：每日巡检、周报草稿等任务列表，以及编辑任务的表单"></td>
    <td width="50%"><img src="docs/images/cctun-session.png" alt="终端客户端 cctun：在自己的终端里运行原版 Claude Code，在本机项目里新建并运行一个脚本"></td>
  </tr>
  <tr>
    <td align="center"><b>⏰ 定时任务</b><br><sub>到点向会话发送预设的提示词，也可以让 Claude 帮你设置</sub></td>
    <td align="center"><b>⌨️ 终端客户端 cctun</b><br><sub>原版 Claude Code 的终端界面，与图形客户端共用会话</sub></td>
  </tr>
</table>

## ✨ 个人版功能

| | |
| --- | --- |
| 🖥️ **多台电脑** | 每台电脑的项目和会话集中列出，离线的也在；在另一台在线电脑上新建会话、把会话移过去；一个会话按名字连到你其他在线的电脑；`cctun online` 让没有图形界面的机器保持在线；把电脑上的服务（如开发服务器）转发给服务器上的 Claude 使用；电脑上配置的 MCP 直接给那台电脑上的会话用 |
| 🔁 **后台服务** | Claude 把开发服务器、watch 等长驻进程交给电脑上的客户端持有，断线重连和服务端重启都不中断；侧边面板看日志、停止、重启 |
| 🗂️ **项目与会话** | 项目由服务端登记、各端共用，可改名、移除；新建、搜索、分叉、导出 Markdown；从任意一条自己的消息“编辑重发” |
| 💬 **对话过程** | 流式回复、思考摘要、工具调用的入参与结果；运行中追加消息、随时停止；计划显示为文档，可修改后再执行 |
| 🎛️ **原生控制** | 模型、推理强度、审批模式、上下文占用与主动压缩、Claude Code 常用设置；一键在 `cctun` 里打开当前会话 |
| ⌨️ **终端客户端** | `cctun` 在自己的终端里打开原版 Claude Code，与图形客户端共用会话、上下文和调用统计，终端里开着的会话在任一端都能发消息或接过来；更省 5 小时额度（见[账号须知](docs/account.md)） |
| 🤖 **与其他 agent 协作** | 其他 agent 和脚本经 `cctun -p` 派发、跟进任务并处理审批，编辑器经 `cctun acp` 接入；Claude 也能调用电脑上的命令行 agent |
| 📂 **文件面板** | 浏览本机、服务端和其他在线电脑的文件：多标签查看（行号、语法高亮、查找）、上传下载、在不同位置之间复制粘贴；回复里的文件路径点一下就在这里打开 |
| 📱 **浏览器与手机** | 可选开启：操作在线电脑上的会话，在它们已有的项目里新建会话，或新建在服务端执行的普通会话；手机上可安装为应用；不增加端口或容器 |
| 📊 **账号与用量** | 在客户端里登录、退出服务端的 Claude 账号，查看额度、重置时间和调用统计；提示缓存过期前可自动压缩 |
| ⏰ **定时任务** | 到点由客户端向指定会话或新会话发送预设提示词，也可以直接让 Claude 帮你设置 |
| ⬆️ **升级与备份** | 在客户端里一键升级服务端和 Windows 客户端，不必登录服务器；服务端一条命令备份与还原 |
| 🧩 **省心** | 托盘后台、记住凭据与自动登录、未发送的内容按会话保存 |
| 🌐 **界面语言** | 简体中文与英文，默认跟随系统，可在设置里切换；帮助全文和 `cctun` 同样两种语言 |

## ⚙️ 个人版工作方式

- 服务器和每台电脑之间只有一条 **WSS 加密隧道**，用同一个地址和端口。里面有两类连接：客户端与服务端之间的对话，以及 Claude Code 经 SSH 操作这台电脑的执行通道。
- 电脑**主动连出**，不需要公网 IP 或入站端口。SSH 密钥在客户端每次启动时临时生成，退出即作废，电脑上不装常驻服务。
- 每个会话在它的项目所在的电脑上执行，同时能按名字连到你其他在线的电脑。
- 本项目只是官方 Claude Code 之上的一层胶水：图形客户端经官方 Agent SDK 运行它，`cctun` 直接运行交互式的原版 CLI。不改 CLI 本体，不替换它的工具、审批和上下文管理。

![工作方式：Windows 电脑与 Linux 服务器之间是一条 WSS 加密隧道，里面有两类连接。一类连接桌面客户端与代理服务，传用户消息、Claude 输出和审批请求；另一类是 SSH，连接本机的 OpenSSH 与服务器上的通道转发，传命令、文件和执行结果。Claude Code 的工具调用经通道转发和 SSH 到本机的项目里执行](docs/images/workflow.png)

<p align="center"><sub>连接示意图，以一台 Windows 电脑为例；更多见<a href="docs/architecture.md">架构</a>。</sub></p>

本仓库公开客户端、服务端和构建、部署脚本的全部自有源码，不另设闭源功能。**这不意味着 Claude Code 也被本项目开源**：官方 CLI 与 Agent SDK 由官方渠道安装，仍按 Anthropic 的条款使用；随包的第三方组件各自遵循其许可，见 [NOTICE](NOTICE)。

<a id="快速开始"></a>

## 🚀 个人版快速开始

下列命令从 `main` 安装单用户服务端。硬件建议适用于个人使用。团队管理员请按[企业安装流程](#install-team)部署，并按员工并发量规划容量。

**需要准备：**

- 🐧 **服务器**：一台有公网 IP 或域名的 Linux 服务器，已装 Docker，推荐 Ubuntu；x86_64，arm64 为实验性支持。编译和测试都在你的电脑上跑，**2 核 1 GB 的入门机型就够**。
- 💻 **电脑**：Windows 10 / 11 x64、macOS 13 及以上（Apple 芯片或 Intel）或 Linux x64。macOS、Linux 的图形客户端和 `cctun` 为实验性支持；没有图形界面的 Linux 用 `cctun`。

### 1. 部署服务端

在服务器上执行：

```sh
sudo bash -c "$(curl -fsSL https://raw.githubusercontent.com/ipest-info/cc-tunnel/main/deploy/install-source.sh)"
```

一路回车即可。装完会打印客户端要填的**服务地址、证书指纹、服务凭据**，以及要在防火墙放行的端口（默认 TCP 8787，只有这一个）。服务端用本仓库的源码在服务器上构建，不跟随发布页升级，客户端里也不会提示升级服务端；要升级时在服务器上运行 `sudo cc-tunnel upgrade`。

<details>
<summary>脚本做了什么 · 日常管理命令</summary>

1. 检查 git、Docker、Docker Compose 等依赖。缺少时只告诉你安装命令，不替你安装系统软件。
2. 把本仓库的 `main` 分支克隆到 `/opt/cc-tunnel`；已经克隆过时获取分支的最新提交。那里原先是 `install.sh` 从发布页装的部署时，接管它：配置和数据保留，原来的程序目录改名留作备份。
3. 询问公网地址、证书方式、端口和数据目录（都有默认值），用这份源码在服务器上构建镜像并启动，首次构建要几分钟。
4. 打印客户端要填的三项信息和要放行的端口。脚本不修改防火墙、nginx 或 SSH 配置。

换分支或标签用 `CC_TUNNEL_REF`，换仓库用 `CC_TUNNEL_REPO=所有者/仓库`，换目录用 `CC_TUNNEL_DIR`，写在 `sudo env` 之后。服务器上已有本仓库的检出时，也可以在检出里运行 `sudo bash deploy/install-source.sh`，直接安装那份源码。

日常管理用 `cc-tunnel` 命令，在任何目录下都能运行：

```sh
sudo cc-tunnel status    # 运行状态
sudo cc-tunnel logs      # 查看日志（Ctrl+C 退出）
sudo cc-tunnel upgrade   # 获取分支的最新提交，重新构建并替换容器；数据、账号和配置保留
sudo cc-tunnel help      # 全部命令：更换凭据、备份恢复、证书等
```

</details>

手动安装、三种证书方式、备份恢复见[部署操作手册](deploy/README.md)；已有 nginx 和域名时见[用 nginx 反代](deploy/nginx.md)。

### 2. 安装客户端

两种客户端可以只装一种，也可以都装；都要与服务端是**同一版本**。

| | 适合 | 获取 |
| --- | --- | --- |
| 🖥️ **图形客户端** | 按项目管理各台电脑上的会话，过程折叠成摘要 | [最新发布页](https://github.com/ipest-info/cc-tunnel/releases/latest)开头的表格：Windows `.exe`；macOS Apple 芯片或 Intel 的 `.dmg`、Linux `.deb`（实验性，见 [macOS](docs/macos.md) · [Linux](docs/linux.md)） |
| ⌨️ **终端客户端** | 即 `cctun`：在自己的终端里用原版 Claude Code；也适合没有图形界面的机器 | 图形客户端已自带；只用终端时，单独安装用下面的命令 |

Windows 安装包自带 PowerShell 7、OpenSSH 和 `cctun`，不用另装任何东西；启动后填入上一步的三项信息并连接。

<a id="杀毒软件与-smartscreen"></a>

> [!NOTE]
> Windows 安装包没有代码签名。首次运行出现“Windows 已保护你的电脑”时，点“更多信息 → 仍要运行”；内置组件被隔离、Claude 的命令触发安全软件弹窗、端口转发被拦截时，按[杀毒软件与 SmartScreen](docs/troubleshooting.md#杀毒软件与-smartscreen)核对后只为具体文件放行。macOS 客户端使用临时签名，未经过 Apple 公证。macOS 客户端可在应用内下载、安装更新并重新打开。Linux 用户升级时需下载并安装新版。

单独安装 `cctun`（只为当前用户安装，不需要管理员权限，装好后运行 `cctun login`）：

```powershell
# Windows（PowerShell）
irm https://github.com/ipest-info/cc-tunnel/releases/latest/download/install-cctun.ps1 | iex
```

```sh
# macOS、Linux（实验性）
curl -fsSL https://github.com/ipest-info/cc-tunnel/releases/latest/download/install-cctun.sh | sh
```

脚本安装最新正式版并按 `SHA256SUMS` 校验；服务端不是最新版时，指定与它相同的版本，见[终端客户端](docs/cli.md#安装)。

### 3. 登录 Claude

在客户端“设置 → 账号与额度”登录你的 Claude 账号，添加一个项目文件夹，开始对话。

- **普通登录**：打开官方授权页，把页面给出的代码粘贴回来，与官方 `claude auth login` 相同。
- **Setup token 登录**：由服务端运行官方命令生成，授权后自动保存；已有令牌也可以直接粘贴。令牌只存在服务端，图形客户端与 `cctun` 共用。这种方式通常看不到账号资料和完整额度，见[登录方式差异](docs/native-runtime.md#登录方式)。
- **API key**：粘贴 Claude Console 的 API key，按用量计费，订阅额度不适用。它只存在服务端，可以和上面的订阅登录同时保存，在“当前使用”里切换，不用退出任何一方；切换对之后开始的对话和终端生效。`cctun account` 也能查看、添加、切换和删除。

### 4. 接入更多电脑

- **其他电脑**：装图形客户端或 `cctun`，登录同一个服务端。它们的项目和会话随即出现在每一端的“其他设备”下，会话也能按名字连到它们。没有图形界面的机器运行 `cctun online` 保持在线，开机常驻见[保持在线](docs/cli.md#保持在线)。
- **浏览器与手机**：在桌面客户端“设置 → 浏览器访问”中开启，用服务凭据登录显示的地址，建议开启两步验证。浏览器本身不是执行端：它操作在线电脑上的会话，在它们已有的项目里新建会话，或新建在服务端执行的普通会话。见[浏览器访问](docs/server-web.md)；不用时保持默认关闭。

<a id="安全须知"></a>

## 🔒 安全须知

> [!IMPORTANT]
> **只连接你信任的服务器。团队成员还需信任宿主机管理员。** 连接期间，服务器能以你的用户身份在每台已连接的电脑上执行任意命令。服务器被攻陷，等于这些电脑都被攻陷；接入的电脑越多，影响面越大。

1. 🔑 **服务凭据等同于完全控制权。** 拿到它的人能用你的 Claude 账号，并在你每台已连接的电脑上执行任意命令。用脚本生成的随机凭据，不要改成短口令，不要截图或贴到聊天、issue 里。个人版泄漏后在服务器上运行 `sudo cc-tunnel token` 更换。企业版请管理员立即停用受影响的实例，轮换该实例的服务凭据后再恢复。
2. 🧱 **不是沙箱。** Claude 能访问你的用户在那台电脑上能访问的一切，不只是项目目录，也能连到你其他在线的电脑。审批沿用 Claude Code 自己的机制：服务端告诉自动审批项目在哪，项目内照本地项目的规矩放行，改项目以外的东西要你说过才放行；其他电脑按它对待任何 SSH 主机的规矩判断。这是逐条判断，可能误判，不是隔离。删掉整个盘、主目录这类命令（用 `rm` 删项目目录也算），在服务器上运行时任何审批模式下都先问你；发到你电脑上的，服务端在任何审批模式下都直接拒绝，不能批准，确实要删请你自己在那台电脑上动手。服务器内核支持 Landlock 时，Claude 和插件读不到服务凭据、改不了服务程序，冒充不了你的客户端。
3. 📤 **数据会离开本机。** Claude 读取的文件片段和命令输出经你的服务器发往模型服务；服务器上存着会话记录和 Claude 登录凭据，备份文件同样包含这些秘密。
4. 🔏 **指纹要从可信渠道取得。** 使用自签证书时，证书指纹应来自你自己登录服务器看到的安装汇总，而不是别人转发的消息。

🌐 **企业版端口**　员工通过分配的 HTTPS 端口接入，独立子域名通常使用 TCP 443。仅对获准的来源放行后台 HTTPS 端口 `17890`。员工实例端口和数据库端口保持本机访问。

**个人版端口**　服务器只需放行一个 TCP 端口（默认 8787；用 nginx 时是 443），通往你电脑的 SSH 端口和你开启的端口转发都只在容器内部监听，外部无法访问；电脑一侧不需要放行任何入站端口。可以再用云厂商的安全组只允许自己的出口 IP 访问。细节见[部署与安全边界](docs/deployment.md#端口与协议)。

> 请 AI 助手帮你部署时，也让它先读这一节，并提醒你：只放行一个端口、保管好服务凭据、确认服务器可信。

完整的威胁模型、已有防护和漏洞报告方式见 [SECURITY.md](SECURITY.md)。

<a id="账号须知"></a>

## 👤 账号须知

本项目运行的是你服务器上的官方 Claude Code：官方流程登录，不修改 Claude Code，不经手也不改写它与模型服务之间的请求，不伪造地区、设备或客户端身份。这是对结构的说明，**不是对账号安全的保证**：

- 📍 **核对网络出口**　模型请求从工作空间发出。使用企业代理时，实际出口可能与主机所在地不同。确认使用地点和网络出口符合 [Anthropic 支持的国家和地区](https://www.anthropic.com/supported-countries)要求。
- 📜 **核对使用条款**　订阅登录和 Agent SDK 的使用范围见 Anthropic 的[法律与合规说明](https://code.claude.com/docs/en/legal-and-compliance)。个人版可在「账号与额度」切换到按量计费的 API key。团队请先确认组织授权，再按员工配置访问方式。
- ⏱️ **5 小时额度**：据社区实测（[上游 #136](https://github.com/sun168567/cc-desk-tunnel/issues/136)），经 Agent SDK 运行时计入 5 小时额度的比例约为交互式 CLI 的两倍，每周额度不受影响；额度紧张时在 `cctun` 里做长任务。
- 👤 **每个实例限一人使用**　团队可以共享主机。每人使用自己的工作空间和授权，禁止共享或转售个人账号。

完整说明见[账号须知](docs/account.md)。

<a id="文档"></a>

## 📖 文档

| 文档 | 内容 |
| --- | --- |
| [企业管理后台部署手册](deploy/enterprise/README.md) | 一键安装、工作空间清单、权限、资源、用量、审计与故障排查 |
| [企业工作空间与 RoxyBrowser](docs/enterprise-onboarding.md) | 运行端与浏览器代理、员工授权、连接验证和试点范围 |
| [服务商运维手册](deploy/enterprise/fleet.md) | 客户登记、节点签名、手工导入、定时上报与撤销 |
| 🚀 [完整操作教程](docs/tutorial.md) | 从部署到日常使用：连接客户端、登录账号、多台电脑接力、浏览器与手机、运维、排查与安全须知 |
| 🩺 [常见问题与排查](docs/troubleshooting.md) | 连接失败、用着用着断开、杀毒软件与 SmartScreen |
| 📦 [部署操作手册](deploy/README.md) | 安装、升级、三种 TLS 入口、备份恢复、日常运维 |
| 🛡️ [部署与安全边界](docs/deployment.md) · [安全说明](SECURITY.md) | 端口、证书、凭据、信任边界；威胁模型、已知不足、漏洞报告 |
| 👤 [账号须知](docs/account.md) | 在 Anthropic 看来这是什么、使用地点、条款、额度、使用边界 |
| ⌨️ [终端客户端 cctun](docs/cli.md) | 安装、登录、命令、保持在线、供其他 agent 使用 |
| 🌐 [浏览器访问](docs/server-web.md) | 可选的 Web 工作台、登录、域名与路径、证书和反向代理 |
| 🍎 [macOS 客户端](docs/macos.md) · 🐧 [Linux 客户端](docs/linux.md) | 实验性：安装、与 Windows 的不同、验证情况 |
| 🏗️ [架构](docs/architecture.md) · [原生运行与会话存储](docs/native-runtime.md) | 组成与连接过程；如何驱动官方 CLI、上下文、审批、保留期 |
| 🧭 [路线与现状](docs/roadmap.md) · [变更记录](CHANGELOG.md) | 已完成、待验证、计划；各版本的变化 |

模块说明：[图形客户端](apps/desktop/README.md) · [服务端](apps/server/README.md) · [消息契约](packages/protocol/README.md)。详细手册以中文为主。

本仓库 fork 自 [sun168567/cc-desk-tunnel](https://github.com/sun168567/cc-desk-tunnel)，并合并原项目的更新；文档里标着“上游”的链接指向原项目的议题和合并请求。

<a id="从源码构建"></a>

## 🛠️ 从源码构建

需要 Git、Node.js 24 与 npm；Windows 上使用 PowerShell 7。

```powershell
npm ci
npm run dev               # 本地模拟服务 + 浏览器界面，不需要任何账号
npm test                  # 单元测试；另有 typecheck、test:ui、check
npm run package:windows   # 生成 Windows 安装包，准备步骤见 apps/desktop/README.md
npm run package:macos     # 在 Mac 上生成当前芯片的 DMG，输出到 artifacts/macos/
npm run package:server    # 生成服务端程序包，传到服务器后运行其中的 deploy/install-source.sh
```

<details>
<summary>目录结构</summary>

```text
apps/desktop/       图形客户端：界面（React，浏览器访问共用）、Electron 主进程、连接桥与本机执行组件
apps/cli/           终端客户端 cctun
apps/server/        服务端：会话与项目、Claude Code 适配、设备执行通道、文件、调用统计、版本跟踪
packages/protocol/  两端消息契约（Zod）
deploy/             Docker 部署与运维脚本
scripts/            工程检查、开发启动、打包、发布
docs/               跨模块的架构、部署、开发文档
```

</details>

开发规范见[开发约定](docs/development.md)。

## 🤝 社区

认可 [LINUX DO](https://linux.do/) 社区倡导的真诚、友善、团结与专业，也感谢佬友们关于远程开发和开源工具的讨论。欢迎交流使用体验；反馈问题时请先遮盖账号、服务凭据、服务器地址和项目隐私。安全漏洞请走[私下报告入口](SECURITY.md#报告漏洞)。

## ⭐ Star 趋势

[![Star 趋势图](https://api.star-history.com/svg?repos=ipest-info/cc-tunnel&type=Date)](https://star-history.com/#ipest-info/cc-tunnel&Date)

## 📄 许可

[Apache License 2.0](LICENSE)。随包分发的第三方组件及其许可见 [NOTICE](NOTICE)。
