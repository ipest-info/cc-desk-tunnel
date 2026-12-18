#!/usr/bin/env node
// Standalone: the ZIP and installed clients have no dependency on the admin service.
import { execFileSync } from 'node:child_process';
import { request } from 'node:http';
import { isIP } from 'node:net';
import { createInterface } from 'node:readline/promises';
import { Writable } from 'node:stream';

class GuideError extends Error {}
function check(condition, message) {
  if (!condition) throw new GuideError(message);
}
const validId = (id) => typeof id === 'string' && /^[a-zA-Z0-9_-]{1,100}$/.test(id);
const validPort = (port) => /^\d{1,5}$/.test(port) && +port > 0 && +port <= 65535;
const protocols = ['HTTP', 'HTTPS', 'SOCKS5'];
const validHost = (host) =>
  typeof host === 'string' &&
  host.length <= 253 &&
  host.split('.').every((part) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(part));

export function parseProxy(raw, scheme) {
  const error = '代理格式无效。请填写带协议、端口、账号和密码的代理，特殊字符请按 URL 编码。';
  check(!/\p{Cc}/u.test(raw), error);
  let host, port, user, pass;
  if (/^[a-z0-9]+:\/\//i.test(raw)) {
    const match = /^(https?|socks5h?):\/\/([^:/@?#]+):([^/@?#]+)@([^:/@?#]+):(\d+)\/?$/i.exec(raw);
    check(match, error);
    scheme = match[1].toUpperCase().replace('SOCKS5H', 'SOCKS5');
    try {
      user = decodeURIComponent(match[2]);
      pass = decodeURIComponent(match[3]);
    } catch {
      throw new GuideError(error);
    }
    host = match[4];
    port = match[5];
  } else {
    const parts = raw.split(':');
    [host, port, user] = parts;
    pass = parts.slice(3).join(':');
  }
  check(
    protocols.includes(scheme) &&
      validHost(host) &&
      validPort(port) &&
      [user, pass].every((v) => v?.trim() && v.isWellFormed() && !/\p{Cc}/u.test(v)) &&
      !user.includes(':') &&
      user.length <= 256 &&
      pass.length <= 1024,
    error,
  );
  return {
    proxyMethod: 'custom',
    proxyCategory: scheme,
    host: host.toLowerCase(),
    port: String(+port),
    proxyUserName: user,
    proxyPassword: pass,
  };
}

// Do not inherit a curl config, NO_PROXY or a less secure proxy protocol. Credentials go over stdin.
export function probeProxy(proxy, run = execFileSync) {
  const scheme = proxy.proxyCategory === 'SOCKS5' ? 'socks5h' : proxy.proxyCategory.toLowerCase();
  const auth = `${encodeURIComponent(proxy.proxyUserName)}:${encodeURIComponent(proxy.proxyPassword)}`;
  const input = `proxy = "${scheme}://${auth}@${proxy.host}:${proxy.port}"\n`;
  const exits = ['https://api.ipify.org/', 'https://checkip.amazonaws.com/'].map((url) => {
    try {
      const ip = run(
        process.platform === 'win32' ? 'curl.exe' : 'curl',
        ['-q', '--noproxy', '', '-fsS', '--max-time', '12', '--config', '-', url],
        {
          input,
          encoding: 'utf8',
          stdio: ['pipe', 'pipe', 'ignore'],
          maxBuffer: 1024,
          windowsHide: true,
        },
      ).trim();
      if (isIP(ip)) return ip;
    } catch {
      /* Never log a command failure containing proxy credentials. */
    }
    throw new GuideError(
      '出口检测失败，请核对 curl、代理协议、账密及网络策略，或在 Roxy 中手动测试代理。',
    );
  });
  check(exits[0] === exits[1], '两次检测的出口不一致，未创建窗口。请联系管理员确认代理。');
  return exits[0];
}

// Fixed loopback transport: no redirects, system HTTP proxy, response logging or open-ended waits.
export function localApi(port, token) {
  check(validPort(port) && +port >= 1024, '本机 API 端口应在 1024–65535 之间。');
  check(/^[\x21-\x7e]{1,512}$/.test(token), '请检查 Roxy API 密钥。');
  return async (path, data = {}) => {
    const post = path === '/browser/create' || path === '/browser/open';
    const body = post ? JSON.stringify(data) : undefined;
    const query = new URLSearchParams(post ? {} : data).toString();
    const failure =
      `Roxy ${path} 请求失败，请核对 Local API、端口、密钥与权限。` +
      (post ? '请先检查窗口列表，再决定是否重试。' : '');
    return new Promise((resolve, reject) => {
      const fail = () => reject(new GuideError(failure));
      const req = request(
        {
          hostname: '127.0.0.1',
          port: Number(port),
          agent: false,
          path: query ? `${path}?${query}` : path,
          method: post ? 'POST' : 'GET',
          headers: { token, 'Content-Type': 'application/json' },
        },
        (res) => {
          res.on('error', fail);
          if (res.statusCode !== 200) {
            res.destroy();
            return fail();
          }
          let size = 0;
          const chunks = [];
          res.on('data', (chunk) => {
            if ((size += chunk.length) > 1024 * 1024) {
              res.destroy();
              return fail();
            }
            chunks.push(chunk);
          });
          res.on('end', () => {
            try {
              const reply = JSON.parse(Buffer.concat(chunks).toString());
              if (reply.code !== 0) return fail();
              resolve(reply.data);
            } catch {
              fail();
            }
          });
        },
      );
      const timer = setTimeout(() => req.destroy(new GuideError(failure)), post ? 60000 : 8000);
      req.once('close', () => clearTimeout(timer));
      req.once('error', fail);
      req.end(body);
    });
  };
}

async function selectTeam(api, ask, log) {
  for (let page = 1; ; page++) {
    const data = await api('/browser/workspace', { page_index: page, page_size: 15 });
    const teams = data?.rows;
    check(Array.isArray(teams) && teams.length, '没有可用的 Roxy 团队，请检查团队权限。');
    for (const [index, team] of teams.entries()) {
      const label = String(team.workspaceName || team.name || '')
        .replace(/\p{C}/gu, '')
        .slice(0, 80);
      check(/^[1-9]\d{0,15}$/.test(String(team.id)), '无法识别 Roxy 团队 ID。');
      log(`[${index + 1}] ${label} · ID ${team.id}`);
    }
    const more = data.total != null ? page * 15 < Number(data.total) : teams.length === 15;
    const choice = await ask(`选择公司指定的 Roxy 团队序号${more ? '（n 下一页）' : ''}：`);
    if (choice === 'n' && more) continue;
    check(/^[1-9]\d*$/.test(choice) && teams[+choice - 1], '未选择有效团队。');
    return teams[+choice - 1].id;
  }
}

// Older Local API versions may ignore the name filter. Check every returned page,
// never treating a different employee's profile as a match or as ours to update.
async function checkNameAvailable(api, workspaceId, windowName) {
  const error = '无法核对窗口列表，请先在 Roxy 检查窗口归属，勿重复创建。';
  const seen = new Set();
  for (let page = 1; page <= 100; page++) {
    const data = await api('/browser/list_v3', {
      workspaceId,
      windowName,
      page_index: page,
      page_size: 50,
    });
    check(Array.isArray(data?.rows), error);
    for (const row of data.rows) {
      check(
        typeof row?.windowName === 'string' && validId(row.dirId) && !seen.has(row.dirId),
        error,
      );
      check(
        row.windowName !== windowName,
        '已有匹配窗口，请先在 Roxy 确认归属，使用本人窗口 ID，勿重复创建。',
      );
      seen.add(row.dirId);
    }
    if (data.total == null) {
      if (data.rows.length < 50) return;
    } else {
      const total = Number(data.total);
      check(Number.isSafeInteger(total) && total >= seen.size, error);
      if (seen.size === total) return;
      check(data.rows.length > 0, error);
    }
  }
  throw new GuideError(error);
}

export async function prepareProfile({ api, ask, log = console.log, probe = probeProxy }) {
  await api('/health');
  const workspaceId = await selectTeam(api, ask, log);
  const choice = await ask('1 打开本人已有窗口，2 新建专用窗口（其他输入取消）：');
  let dirId, expected;
  if (choice === '1') {
    dirId = (await ask('本人 Roxy 窗口 ID（dirId，不是序号）：')).trim();
  } else if (choice === '2') {
    const id = (await ask('CCTUN 工作空间编号（见「我的工作空间」）：')).trim();
    check(/^[a-z][a-z0-9-]{0,30}[a-z0-9]$/.test(id), '请核对 CCTUN 工作空间编号。');
    const windowName = `CCTUN-${id}`;
    await checkNameAvailable(api, workspaceId, windowName);
    const raw = await ask('代理 URL 或 主机:端口:账号:密码（隐藏输入）：', true);
    const scheme = /^[a-z0-9]+:\/\//i.test(raw)
      ? undefined
      : (await ask('代理协议 HTTP / HTTPS / SOCKS5（必填）：')).trim().toUpperCase();
    expected = parseProxy(raw, scheme);
    log(
      `团队 ${workspaceId} · 新窗口 CCTUN-${id} · ${expected.proxyCategory} ${expected.host}:${expected.port}`,
    );
    if (expected.proxyCategory === 'HTTP')
      log('注意：HTTP 代理连接不加密，建议向管理员申请 HTTPS。');
    if ((await ask('将通过此代理访问 ipify 和 AWS 检查出口，输入 y 同意：')) !== 'y') return;
    log(`代理出口：${probe(expected)}。请与管理员确认。`);
    if ((await ask('将代理账密保存到此 Roxy 团队的新窗口，输入 y 确认创建：')) !== 'y') return;
    const created = await api('/browser/create', {
      workspaceId,
      windowName,
      os: process.platform === 'darwin' ? 'macOS' : 'Windows',
      proxyInfo: expected,
      fingerInfo: { stopOpenNet: true, syncTab: false, syncCookie: false, syncPassword: false },
      coreType: 'Chrome',
      useLatestCore: 1,
      defaultOpenUrl: ['https://claude.ai/login'],
    });
    dirId = created?.dirId ?? created?.id ?? created;
    check(validId(dirId), '创建结果不明确，请在 Roxy 列表检查新窗口，不要重复创建。');
    log(`已创建窗口，dirId：${dirId}。下次选 1，不要重复创建。`);
  } else return;
  check(validId(dirId), '窗口 ID 无效。');
  const target = { workspaceId, dirId };
  const detail = await api('/browser/detail', target);
  const profile = Array.isArray(detail?.rows) ? detail.rows.find((r) => r.dirId === dirId) : detail;
  const p = profile?.proxyInfo;
  check(
    profile?.dirId === dirId &&
      (profile.workspaceId == null || String(profile.workspaceId) === String(workspaceId)) &&
      ['choose', 'custom'].includes(p?.proxyMethod) &&
      protocols.includes(p.proxyCategory) &&
      validHost(p.host) &&
      validPort(p.port) &&
      [p.proxyUserName, p.proxyPassword].every((v) => typeof v === 'string' && v.trim()) &&
      (!expected ||
        (p.proxyMethod === 'custom' &&
          p.proxyUserName === expected.proxyUserName &&
          p.proxyPassword === expected.proxyPassword &&
          p.host.toLowerCase() === expected.host &&
          +p.port === +expected.port &&
          p.proxyCategory === expected.proxyCategory)),
    '无法核实窗口、团队或认证代理，未自动打开。请在 Roxy 检查本人窗口的代理并手动测试。',
  );
  check(!profile.openStatus, '此窗口已经打开，请先确认当前使用人。');
  log(`团队 ${workspaceId} · 窗口 ${dirId} · ${p.proxyCategory} ${p.host}:${p.port}`);
  if (
    (await ask('请在 Roxy 核对本人窗口、账密及出口，点击「测试代理」。通过后输入 y 打开：')) !== 'y'
  )
    return;
  await api('/browser/open', target);
  log(
    '已打开。请在 CCTUN 的 Claude Code 终端输入 /login，在本人窗口打开本次官方链接。验证码只回填原终端。',
  );
}

async function main() {
  check(process.stdin.isTTY && process.stdout.isTTY, '请在本机交互式终端运行。');
  let muted = false;
  const output = new Writable({
    write(chunk, encoding, done) {
      if (!muted) process.stdout.write(chunk);
      done();
    },
  });
  const rl = createInterface({ input: process.stdin, output, terminal: true, historySize: 0 });
  const ask = async (message, secret = false) => {
    process.stdout.write(message);
    muted = secret;
    try {
      return await rl.question('');
    } finally {
      muted = false;
      if (secret) console.log();
    }
  };
  try {
    const port =
      (await ask('本机 Roxy API 端口 [50000]：')).trim() || process.env.ROXY_API_PORT || '50000';
    check(validPort(port) && +port >= 1024, '本机 API 端口应在 1024–65535 之间。');
    const token =
      (await ask('Roxy API 密钥（隐藏输入）：', true)).trim() || process.env.ROXY_API_KEY || '';
    delete process.env.ROXY_API_KEY;
    await prepareProfile({ api: localApi(port, token), ask });
  } finally {
    rl.close();
  }
}
if (import.meta.main)
  main().catch((error) => {
    console.error(
      error instanceof GuideError
        ? error.message
        : '操作未完成，请检查本机 RoxyBrowser 和网络设置。',
    );
    process.exitCode = 1;
  });
