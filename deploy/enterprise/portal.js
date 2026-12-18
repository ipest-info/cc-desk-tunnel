export function portal({ node, button, detail, request, locked, draw, message, get }) {
  const $ = (selector) => document.querySelector(selector);
  const client = $('#client-dialog'),
    modal = $('#server-dialog');
  const copy = async (input, b) => {
    try {
      await navigator.clipboard.writeText(input.value);
      b.textContent = '已复制';
    } catch {
      input.select();
      b.textContent = '请手动复制';
    }
  };
  $('#client-close').onclick = () => client.close();
  client.onclose = () => $('#client-fields').replaceChildren();
  function links(actions, row) {
    const web = `https://${row.host}/`;
    const demo = get().demo;
    const open = button(
      '打开网页版',
      () => window.open(web, '_blank', 'noopener,noreferrer'),
      'primary',
    );
    if (demo) {
      open.disabled = true;
      open.title = '演示环境没有真实网关';
    }
    actions.append(
      open,
      button('客户端参数', () => {
        const fields = $('#client-fields');
        fields.replaceChildren();
        $('#client-title').textContent = row.id + ' · 客户端参数';
        $('#secret-note').textContent = demo
          ? '演示参数不能用于真实连接。'
          : '连接凭据等同于工作空间访问权限，请勿转发。';
        function field(label, value, secret = false) {
          const line = node('div', '', 'client-param');
          const text = node('label', label);
          const input = node('input', '');
          input.readOnly = true;
          input.value = value;
          input.type = secret ? 'password' : 'text';
          text.append(input);
          line.append(
            text,
            button('复制', (e) => copy(input, e.currentTarget)),
          );
          fields.append(line);
        }
        field('桌面端 / CLI', `wss://${row.host}/ws`);
        field('浏览器', web);
        if (row.browserProxy) field('RoxyBrowser 代理名称', row.browserProxy);
        if (row.mode === 'terminal') {
          const helper = node('a', '下载 RoxyBrowser 登录助手与教程 · ZIP');
          helper.href = '/client-guides/roxy.zip';
          helper.download = '';
          fields.append(helper);
        }
        const reveal = button('获取连接凭据', async () => {
          reveal.disabled = true;
          try {
            const { token } = await request('/credentials/' + row.id);
            if (!reveal.isConnected) return;
            reveal.remove();
            field('连接凭据', token, true);
          } catch (error) {
            reveal.disabled = false;
            $('#secret-note').textContent = error.message;
          }
        });
        fields.append(reveal);
        client.showModal();
      }),
    );
  }
  async function manage(body) {
    const result = await request('/servers', body);
    Object.assign(get(), { servers: result.servers, events: result.events });
    draw();
    return result;
  }
  function add() {
    return locked(async () => {
      $('#server-form').reset();
      $('#server-error').textContent = '';
      $('#copy-key').textContent = '复制部署公钥';
      $('#public-key').value = (await manage({ kind: 'publicKey' })).publicKey;
      modal.showModal();
    });
  }
  $('#copy-key').onclick = (e) => copy($('#public-key'), e.currentTarget);
  $('#server-close').onclick = () => modal.close();
  $('#server-form').onsubmit = (e) => {
    e.preventDefault();
    const server = Object.fromEntries(new FormData(e.currentTarget));
    server.port = Number(server.port);
    server.hostKey = server.hostKey.trim().split(/\s+/).slice(0, 2).join(' ');
    void locked(async () => {
      await manage({ kind: 'register', server });
      modal.close();
      message('已保存，请先测试 SSH，再同步镜像。');
    });
  };
  function servers(list, match) {
    const data = get();
    for (const item of [{ id: 'local', host: '本机' }, ...data.servers]) {
      const { id, user, host, port } = item;
      if (!match(id, user, host)) continue;
      const count = data.rows.filter((row) => (row.server || 'local') === id).length;
      const block = node('article', '', 'server-row');
      block.append(
        detail(id, user ? 'SSH · 公钥认证' : '管理节点'),
        detail(user ? `${user}@${host}:${port}` : host, `${count} 个工作空间`),
      );
      const actions = node('div', '', 'buttons');
      if (user)
        for (const [kind, label, result] of [
          ['test', '测试 SSH', '连接正常，Docker 与 Compose 可用'],
          ['prepare', '同步镜像', '已同步镜像与管理程序'],
          ['remove', '移除', '已移除服务器'],
        ]) {
          const b = button(
            label,
            () => {
              if (
                kind !== 'test' &&
                !confirm(
                  kind === 'prepare'
                    ? `向 ${id} 传输企业镜像并安装管理程序？不会重启运行中的工作空间。`
                    : `移除 ${id} 的管理记录？请另行撤销远端部署公钥。`,
                )
              )
                return;
              void locked(async () => {
                message(`${id} · 正在${label}…`);
                await manage({ kind, id });
                message(`${data.demo ? '模拟 · ' : ''}${id} · ${result}`);
              });
            },
            kind === 'remove' ? 'danger' : '',
          );
          if (kind === 'remove' && count) b.disabled = true;
          actions.append(b);
        }
      block.append(actions);
      list.append(block);
    }
  }
  return { add, servers, links };
}
