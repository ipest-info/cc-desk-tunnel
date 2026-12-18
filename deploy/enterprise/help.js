// Keep filenames and the checksum manifest pinned to the same public release.
const version = '0.3.30';
const release = 'https://github.com/ipest-info/cc-desk-tunnel/releases/';
const asset = (name) => `${release}download/v${version}/${name}`;
const roxy = 'https://roxybrowser.com/zh/download';
const downloads = [
  [
    'CCDT 桌面端',
    '图形界面 · Windows、macOS 和 Linux',
    [
      ['Windows x64 · EXE', asset(`CC-Desk-Tunnel-Setup-${version}-x64.exe`)],
      ['macOS Apple 芯片 · DMG', asset(`CC-Desk-Tunnel-${version}-mac-arm64.dmg`)],
      ['macOS Intel · DMG', asset(`CC-Desk-Tunnel-${version}-mac-x64.dmg`)],
      ['Linux x64 · DEB', asset(`CC-Desk-Tunnel-${version}-linux-amd64.deb`)],
    ],
  ],
  [
    'CCDT 命令行 CLI',
    '解压后运行 ccdt login，按提示输入 WSS 地址与连接凭据。',
    [
      ['Windows x64 · ZIP', asset(`ccdt-${version}-windows-x64.zip`)],
      ...['mac', 'linux'].flatMap((os) =>
        ['arm64', 'x64'].map((cpu) => [
          `${os === 'mac' ? 'macOS' : 'Linux'} ${cpu} · tar.gz`,
          asset(`ccdt-${version}-${os}-${cpu}.tar.gz`),
        ]),
      ),
    ],
  ],
  [
    '版本与校验',
    '下载后对照 SHA256SUMS 中的同名文件。校验不一致请勿运行。',
    [
      ['企业发布页', `${release}tag/v${version}`],
      ['SHA256SUMS', asset('SHA256SUMS')],
    ],
  ],
  [
    'RoxyBrowser',
    '浏览器授权工具 · 在官方网站选择适合本机的安装包。企业 API 模式不需要个人登录。',
    [
      ['RoxyBrowser 官方下载', roxy],
      ['创建窗口说明', 'https://roxybrowser.com/docs/zh/quick/Create-Profile.html'],
    ],
  ],
  [
    'CCDT + Roxy 工具包',
    '与当前企业版客户端配套的 RoxyBrowser API 辅助脚本和完整教程。下载后请保留目录结构。',
    [
      ['完整 Roxy 教程', '/client-guides/roxy/README.md'],
      ['Roxy English guide', '/client-guides/roxy/README.en.md'],
      ['第三方许可说明', '/client-guides/roxy/THIRD-PARTY-NOTICE.md'],
      ['macOS 授权脚本', '/client-guides/roxy/macos/roxy-claude-auth.sh'],
      ['Windows 授权脚本', '/client-guides/roxy/windows/roxy-claude-auth.ps1'],
      ['Roxy API 主脚本', '/client-guides/roxy/shared/roxy-api-runner.mjs'],
      ['CLI · Windows x64（内含 roxy/ 工具目录）', asset(`ccdt-${version}-windows-x64.zip`)],
      ['CLI · macOS Apple 芯片（内含 roxy/ 工具目录）', asset(`ccdt-${version}-mac-arm64.tar.gz`)],
      ['CLI · macOS Intel（内含 roxy/ 工具目录）', asset(`ccdt-${version}-mac-x64.tar.gz`)],
      ['CLI · Linux x64（内含 roxy/ 工具目录）', asset(`ccdt-${version}-linux-x64.tar.gz`)],
    ],
  ],
];
const guides = [
  [
    '员工入门',
    '激活后台账号，找到工作空间',
    [
      '在 24 小时内打开管理员私发的一次性邀请链接，核对登录名，设置至少 12 位的后台密码。链接失效请管理员重发，不要转发邀请。',
      '在「我的工作空间」核对编号与授权方式。列表为空时联系管理员分配；未开通、已停用或待应用时，先请管理员处理。',
      '后台密码用来登录管理平台，连接凭据用来连接 CCDT，代理账密只用于网络，Claude 账号用于模型授权。四者不能混用。',
    ],
  ],
  [
    '员工入门',
    '网页版、桌面端和 CLI 如何连接',
    [
      '网页版：点击「打开网页版」，按页面提示输入工作空间连接凭据和已启用的动态码。后台登录不能代替网页版验证。演示模式没有真实入口。',
      '桌面端：在「客户端参数」复制以 wss:// 开头、以 /ws 结尾的完整地址，点击「获取连接凭据」并复制到客户端对应字段。不要把凭据放进网址或聊天记录。',
      '命令行：在终端运行 ccdt login，按提示分别输入相同的地址和凭据。不要把令牌作为命令参数。',
      '连接后核对工作空间编号，按需选择项目和授权设备。能连接 CCDT 不代表 Claude 已登录。企业 API 模式请确认密钥已由管理员预配，跳过个人授权。',
    ],
  ],
  [
    '账号授权',
    'RoxyBrowser 设置代理与 Claude Code 登录',
    [
      '先确认工作空间为「Claude Code 终端」。在「客户端下载 → CCDT + Roxy 工具包」下载完整教程；从 RoxyBrowser 官网安装客户端并登录公司指定的浏览器团队。RoxyBrowser 的登录与 Claude 登录是两套账号。',
      '下载与客户端一起提供的 roxy/ 目录，必须保留 shared/、macos/ 或 windows/ 的相对目录结构。不要只把 wrapper 脚本单独发给员工；脚本需要同目录的 API runner 和 CJK 扩展文件。',
      '在 RoxyBrowser 的 API 页面开启 Local API，并确认只监听 127.0.0.1。脚本默认使用 50000 端口，也可以临时设置 ROXY_API_PORT；不要将 API 端口映射到公网。',
      '在「客户端参数」核对工作空间编号和管理员指定的浏览器代理名称。打开本人专用窗口，或选择「创建窗口 → 单个创建」，使用工作空间编号命名。不要复用别人的窗口、Cookie 或登录状态。',
      '运行 macOS 的 roxy/macos/roxy-claude-auth.sh，或 Windows 的 roxy/windows/roxy-claude-auth.ps1。脚本会调用 Roxy Local API、验证代理出口，并创建或更新同名指纹窗口。',
      '按提示输入带账号密码的 HTTP/HTTPS/SOCKS5 代理。密码含特殊字符时使用 URL 编码；禁止填写直连地址，也不要把代理账密写进脚本、工单或聊天记录。',
      '脚本会打开出口 IP、地域、风险和 Claude 登录检查页。检查失败时不要强制打开窗口；先修复代理、DNS 或本机网络，再重新运行。检测服务只作辅助信息，最终以公司网络策略为准。',
      '在 Roxy 窗口中核对代理、时区、语言、WebRTC 和“代理断开禁止打开”等保护选项。通过检查后再打开 Claude 登录页，使用本人账号完成登录和多因素验证。',
      '连接 CCDT，在企业桌面端打开官方 Claude Code 终端并按提示执行 /login。将授权链接只粘贴到本人 Roxy 窗口；一次性验证码只回填到发起登录的原终端。管理员不能代替员工完成授权。',
      '等待原终端确认，回到客户端核对 Claude 账号与组织，再发起简单测试请求。最后在管理后台执行「测试出网」。Roxy 浏览器和服务器工作空间是两条独立网络路径，都必须验证。',
    ],
    'login-guide',
  ],
  [
    '排查问题',
    '连接失败、证书报错或代理认证失败',
    [
      '网页打不开或 WSS 断开：重新复制带端口的地址，确认浏览器用 HTTPS，客户端用 WSS 与 /ws。请管理员检查 DNS、端口放行、入口状态和 WebSocket 转发。',
      '证书错误：核对证书有效期、完整链与域名。独立子域名不能直接使用只覆盖后台主域名的证书。请勿关闭证书验证。',
      '代理认证失败或 HTTP 407：检查代理账号、密码、协议和端口。仅浏览器失败时复查窗口代理；仅工作空间失败时请管理员检查已应用的配置和节点网络。',
      '连接凭据失效：授权撤销或轮换后旧令牌不可用。重新登录后台，确认权限并获取新凭据。模型请求仍失败时另行核对组织席位、API 权限和额度。',
    ],
  ],
  [
    '管理员',
    '部署后台、证书和 PostgreSQL',
    [
      '将后台域名解析至 Linux 管理机，在企业分支仓库根目录运行 sudo ./install-admin.sh。配置防火墙，只允许可信来源访问后台 HTTPS 端口 17890。',
      '选择 ACME 时确保公网 TCP 80 在验证时可直达且空闲；选择自备证书时填写完整证书链和未加密私钥的绝对路径，并安排续期。',
      '默认由 Docker 启动 PostgreSQL，仅在本机 15432 监听。使用外部数据库时核对地址、端口、库名、账号、密码和 TLS 设置，不向公网开放数据库。',
      '首次安装在管理机私下运行 sudo cat /run/ccdt-admin/admin-url，15 分钟内打开完整链接并创建首位管理员。尚未初始化且链接过期时重启 ccdt-admin 再读取。',
    ],
  ],
  [
    '管理员',
    '接入 SSH 服务器并开通工作空间',
    [
      '部署在管理机可跳过节点接入。远程节点需要 Linux、Docker、Compose v2 和 root 或免交互 sudo。到「服务器管理 → 添加服务器」复制部署公钥，追加到目标用户的 ~/.ssh/authorized_keys。',
      '从可信终端读取目标机 /etc/ssh/ssh_host_ed25519_key.pub，填写主机公钥、服务器编号、地址、用户和 SSH 端口。保存后测试 SSH，再同步镜像。不要上传私钥。',
      '在「工作空间管理 → 新增工作空间」填写唯一编号、服务器、节点端口、CPU、内存和并发。服务器、节点端口和授权方式保存后不可直接更换。',
      '默认复用后台域名和证书，在管理机放行独立的员工 HTTPS 端口。若用独立子域名，另配 DNS、覆盖该子域名的证书和支持 WebSocket 的反向代理。不要公开节点端口。',
      '终端模式由员工本人授权；企业 API 模式首次开通前在目标节点的工作空间根目录 keys/编号 预置单行独立密钥，文件权限 0600。绑定代理后保存，点击「开通 / 重试」，等待服务健康并测试出网。',
    ],
  ],
  [
    '管理员',
    '复用网络代理、查看共享数量与更换账密',
    [
      '新增或编辑时选择「填写 HTTP / HTTPS 代理」，输入含协议和端口的地址、非空账号和密码。可以粘贴带账密的代理 URL 自动拆分。优先选 HTTPS，禁止直连。',
      '也可选择「复用已有工作空间代理」并指定来源。系统复制其已保存地址与凭据，不显示密码；浏览器代理名称单独核对。来源后续换密或删除不会修改其他空间。',
      '保存前看预计数量，列表看已绑定数量。按协议、主机、端口计数，不按账号或出口 IP；包含停用和未开通的空间。待应用时实际运行配置可能不同。共用出口可能共用限额。',
      '变更运行配置前先通知员工。保存后依次「停用 → 应用配置 → 恢复 → 测试出网」。代理商更换密码时，需要逐个更新仍使用旧密码的工作空间。',
    ],
  ],
  [
    '管理员',
    '分配权限、查看用量和回收工作空间',
    [
      '进入「用户管理 → 邀请成员」，选择员工、审计员或管理员。员工可以稍后通过「分配工作空间」获得多个空间，每个空间只授权给一位员工。审计员只读。',
      '在「用量统计」查看 UTC 自然月数据。企业 API 预算达到 80% 或 100% 时提醒，不自动停机。实际费用以供应商账单为准。',
      '撤销分配或停用员工会中断对应任务并轮换连接令牌。交接前检查数据和登录状态，单独回收外部席位、API 密钥及浏览器权限。',
      '删除前先备份并停用，未开通的可直接删除。点击「删除」并输入完整编号，后台移除容器、清单、授权与预算，保留审计记录。节点不可达时先修复 SSH 并同步新版镜像，再重试。',
      '工作目录和预置密钥归档到部署节点工作空间根目录下的 .deleted-编号-随机串，不能在后台直接撤销。归档可能含密钥和历史会话，请按公司保留期限保护和清理。',
    ],
  ],
  [
    '管理员',
    '升级与故障恢复',
    [
      '在维护窗口备份数据库、清单、私有凭据和各节点工作目录。再次运行 sudo ./install-admin.sh 升级后台，使用本地源码时指定 --local。',
      '在「服务器管理」为远程节点重新同步镜像。后台升级不等于运行中的容器已更新，逐个检查工作空间状态和待应用变更。',
      '后台连接异常时在管理机查看 systemctl status ccdt-admin 和 journalctl -u ccdt-admin，核对证书、数据库和端口。结合「审计日志」核对操作结果后再重试。',
    ],
  ],
];
export function renderLibrary({ tab, list, node, match, query, employee }) {
  if (tab === 'downloads') {
    list.append(
      node(
        'p',
        `CCDT v${version} · 以下为上游公开包，并非企业定制版。需要工作空间向导时，请向管理员索取与服务端匹配的企业构建。`,
        'release-note',
      ),
    );
    for (const [title, description, links] of downloads) {
      if (!match(title, description, ...links.map(([label]) => label))) continue;
      const group = node('section', '', 'download-group');
      group.append(node('h2', title), node('p', description));
      const items = node('div', '', 'download-links');
      for (const [label, href] of links) {
        const link = node('a', label);
        Object.assign(link, { href, target: '_blank', rel: 'noopener noreferrer' });
        items.append(link);
      }
      group.append(items);
      list.append(group);
    }
  } else {
    for (const [category, title, steps, id] of guides) {
      if ((employee && category === '管理员') || !match(category, title, ...steps)) continue;
      const guide = node('details', '', 'guide');
      if (id) guide.id = id;
      guide.open = !!query;
      const heading = node('summary', '');
      heading.append(node('span', category), document.createTextNode(title));
      const instructions = node('ol', '');
      for (const step of steps) instructions.append(node('li', step));
      guide.append(heading, instructions);
      list.append(guide);
    }
  }
  if (!list.querySelector('section,details'))
    list.append(node('p', '没有匹配的结果，请更换关键词。', 'empty'));
}
