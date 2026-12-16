import { test, expect } from '@playwright/test';
import { readFileSync, copyFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createTeam } from '../../../deploy/enterprise/team.mjs';
import { startAdmin } from '../../../deploy/enterprise/admin.mjs';
import { plan, preview } from '../../../deploy/enterprise/workspaces.mjs';

test('administrator can filter the local list and target one employee', async ({ page }) => {
  const rows = plan(JSON.parse(readFileSync('deploy/enterprise/workspaces.example.json', 'utf8')));
  const calls = [];
  const { server, url } = await startAdmin(preview(rows), async (id, op) => {
    calls.push([id, op]);
    return [{ status: 'disabled' }];
  });
  try {
    await page.goto(url);
    await expect(page.getByRole('article')).toHaveCount(2);
    expect(page.url()).not.toContain('#');
    await page.getByRole('searchbox').fill('alice');
    await expect(page.getByRole('article').filter({ visible: true })).toHaveCount(1);
    page.on('dialog', (dialog) => dialog.accept());
    await page.getByRole('button', { name: '停用' }).click();
    await expect(page.getByRole('article').getByText('已停用')).toBeVisible();
    expect(calls).toEqual([['alice', 'stop']]);
    await page.setViewportSize({ width: 390, height: 800 });
    expect(await page.evaluate(() => document.body.scrollWidth <= innerWidth)).toBe(true);
  } finally {
    server.close();
  }
});

test('demo edits, applies and restores a single employee, including shared network changes', async ({
  page,
}) => {
  const team = createTeam({ file: 'deploy/enterprise/workspaces.example.json', demo: true });
  const { server, url } = await startAdmin(team.list().rows, team.execute, team);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('dialog', (d) => d.accept());
  const click = (name, parent = page) => parent.getByRole('button', { name }).click();
  const card = (id) => page.getByRole('article').filter({ hasText: id });
  const person = card('carol');
  const form = page.getByRole('dialog');
  const save = async () => {
    await click('保存清单', form);
    await expect(form).toBeHidden();
    await expect(page.locator('#message')).toContainText('清单已保存');
  };
  try {
    await page.goto(url);
    await expect(page.locator('.healthy')).toHaveCount(2);
    await expect(page.getByText('交互演示')).toBeVisible();
    await page.screenshot({ path: '.local/screenshots/enterprise-admin.png' });
    await click('交付指引', card('alice'));
    const instructions = form.getByLabel('员工连接与授权步骤');
    await expect(instructions).toHaveValue(/wss:\/\/alice.ai.example.com\/ws/);
    await expect(instructions).toHaveValue(/Office A/);
    await expect(instructions).not.toHaveValue(/proxy.example.com|PROXY_TOKEN/);
    await click('关闭', form);
    await click('交付指引', card('bob'));
    await expect(instructions).toHaveValue(/企业 API/);
    await expect(instructions).not.toHaveValue(/RoxyBrowser|alice|Office A/);
    await click('关闭', form);
    await click('新增员工');
    await expect(form.getByLabel('本机端口')).toHaveValue('18003');
    await form.getByLabel('员工编号').fill('carol');
    await form.getByLabel('网络模板').selectOption('office');
    await save();
    await expect(person).toContainText('未开通');
    await click('开通', person);
    await expect(person).toContainText('服务健康');
    await click('编辑', person);
    await expect(form.getByLabel('授权方式')).toBeDisabled();
    await form.getByLabel('CPU 核数').fill('2.5');
    await save();
    await page.getByLabel('筛选状态').selectOption('changed');
    await expect(page.getByRole('article')).toHaveCount(1);
    await expect(person).toContainText('2.5 核');
    await expect(person.getByText('交付指引')).toHaveCount(0);
    await click('停用', person);
    await expect(person.getByRole('button', { name: '恢复' })).toHaveCount(0);
    await click('应用配置', person);
    await expect(page.getByRole('article')).toHaveCount(0);
    await page.getByLabel('筛选状态').selectOption('disabled');
    await click('恢复', person);
    await expect(page.getByRole('article')).toHaveCount(0);
    await click('网络代理管理');
    await click('管理', card('office'));
    await expect(form).toContainText('影响 2 名员工');
    await expect(form.getByLabel('运行端连接')).toHaveValue('keep');
    await expect(form.locator('[name=proxy]')).toHaveValue('');
    await form.getByLabel('RoxyBrowser').fill('Office B');
    await save();
    await page.setViewportSize({ width: 390, height: 800 });
    await click('新增代理');
    await form.getByLabel('模板编号').fill('remote');
    await form.getByLabel('运行端连接').selectOption('proxy');
    await form.locator('[name=proxy]').fill('https://gateway.example.com:8443');
    expect(await form.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
    await save();
    await expect(card('remote')).toContainText('企业代理');
    await click('审计日志');
    await expect(card('carol').filter({ hasText: '恢复' })).toHaveCount(1);
    await page.reload();
    await expect(page.locator('.healthy')).toHaveCount(3);
    await expect(page.locator('.pending')).toHaveCount(2);
    await expect(person).toContainText('Office B');
    expect(await page.evaluate(() => document.body.scrollWidth <= innerWidth)).toBe(true);
    expect(errors).toEqual([]);
  } finally {
    server.close();
  }
});

test('a missing local link gives recovery instructions', async ({ page }) => {
  const { server, url } = await startAdmin([]);
  try {
    await page.goto(new URL(url).origin);
    await expect(page.locator('#message')).toContainText('重新打开完整管理链接');
    await expect(page.locator('#refresh')).toBeEnabled();
  } finally {
    server.close();
  }
});

test('console invitations, personal workspace, read-only auditor and session revocation', async ({
  page,
  browser,
}) => {
  const team = createTeam({ file: 'deploy/enterprise/workspaces.example.json', demo: true });
  const { server, url } = await startAdmin(team.list().rows, team.execute, team);
  const colleague = await browser.newPage({ viewport: { width: 390, height: 800 } });
  page.setDefaultTimeout(9000);
  colleague.setDefaultTimeout(9000);
  const password = 'example-test-password';
  const errors = [];
  for (const p of [page, colleague]) p.on('pageerror', (error) => errors.push(error.message));
  page.on('dialog', (d) => d.accept());
  const button = (p, name) => p.getByRole('button', { name, exact: true });
  async function invite(name, role) {
    await button(page, '邀请成员').click();
    await page.locator('#account-name').fill(name);
    await page.locator('#role').selectOption(role);
    if (role === 'employee') await page.locator('#workspace').selectOption('alice');
    await button(page, '生成邀请').click();
    const dialog = page.getByRole('dialog', { name: '一次性邀请' });
    const link = await dialog.getByLabel('激活链接').inputValue();
    await button(dialog, '关闭').click();
    await colleague.goto(link);
    await expect(colleague.getByRole('textbox', { name: '登录名' })).toHaveValue(name);
    await colleague.getByLabel('后台密码').fill(password);
    await button(colleague, '激活账号').click();
    await expect(colleague.locator('#who')).toContainText(name);
    await expect(colleague.locator('.healthy').first()).toBeVisible();
    expect(colleague.url()).not.toContain('#');
    expect(await colleague.evaluate(() => document.body.scrollWidth <= innerWidth)).toBe(true);
  }
  try {
    await page.goto(url);
    await button(page, '账号权限').click();
    await invite('alice-user', 'employee');
    await expect(colleague.getByRole('article')).toHaveCount(1);
    await expect(colleague.locator('#capacity')).toContainText('126 次请求');
    await expect(colleague.locator('#capacity')).not.toContainText(/主机|84.65/);
    await expect(colleague.locator('main')).not.toContainText(/bob|本机端口/);
    await expect(colleague.getByRole('navigation')).toHaveCount(0);
    await expect(button(colleague, '停用')).toHaveCount(0);
    await button(colleague, '交付指引').click();
    await expect(colleague.locator('#instructions')).toHaveValue(/alice.ai.example.com/);
    await button(colleague, '关闭').click();
    await colleague.screenshot({ path: '.local/screenshots/enterprise-personal.png' });
    const row = page.getByRole('article').filter({ hasText: 'alice-user' });
    await button(row, '停用账号').click();
    await expect(row).toContainText('已停用');
    // The open page must clear itself even when the employee never clicks refresh.
    await expect(colleague.locator('#login-error')).toContainText('会话已失效', { timeout: 25000 });
    await button(row, '恢复账号').click();
    await expect(row).toContainText('已激活');
    await colleague.getByRole('textbox', { name: '登录名' }).fill('alice-user');
    await colleague.getByLabel('后台密码').fill(password);
    await button(colleague, '登录').click();
    await expect(colleague.locator('main h1')).toHaveText('我的工作空间');
    await button(colleague, '退出登录').click();
    await expect(colleague.locator('#signin')).toBeVisible();
    await invite('reviewer', 'auditor');
    await expect(colleague.getByRole('article')).toHaveCount(2);
    for (const name of ['编辑', '账号权限', '新增员工', '停用', '测试出网'])
      await expect(button(colleague, name)).toHaveCount(0);
    await button(colleague, '用量统计').click();
    await expect(colleague.locator('#capacity')).toContainText('$84.65');
    await expect(button(colleague, '调整预算')).toHaveCount(0);
    await button(colleague, '网络代理管理').click();
    await expect(button(colleague, '管理')).toHaveCount(0);
    await button(colleague, '审计日志').click();
    await expect(colleague.locator('#rows')).toContainText('停用账号');
    await expect(colleague.locator('#rows')).toContainText('demo-admin');
    await button(page, '刷新清单').click();
    await expect(row).toContainText('已激活');
    await page.screenshot({ path: '.local/screenshots/enterprise-access.png' });
    expect(errors).toEqual([]);
  } finally {
    await colleague.close();
    server.close();
  }
});

test('first administrator sets a password once and signs in after a reload', async ({ page }) => {
  const root = mkdtempSync(join(tmpdir(), 'ccdt-admin-ui-'));
  const file = join(root, 'team.json');
  copyFileSync('deploy/enterprise/workspaces.example.json', file);
  const team = createTeam({ file, root, run: async () => [{ status: 'healthy' }] });
  const { server, url } = await startAdmin(team.list().rows, team.execute, team);
  const submit = async (label) => {
    await page.getByRole('textbox', { name: '登录名' }).fill('manager');
    await page.getByLabel('后台密码').fill('example-test-password');
    await page.getByRole('button', { name: label, exact: true }).click();
    await expect(page.locator('.healthy')).toHaveCount(2);
    await expect(page.locator('#who')).toHaveText('manager · 管理员');
    expect(await page.evaluate(() => [sessionStorage.length, localStorage.length])).toEqual([0, 0]);
  };
  try {
    await page.goto(url);
    await submit('初始化管理员');
    expect(page.url()).not.toContain('#');
    await page.reload();
    await submit('登录');
    await page.getByRole('button', { name: '审计日志' }).click();
    await expect(page.locator('#rows')).toContainText('初始化管理员');
  } finally {
    await new Promise((resolve) => server.close(resolve));
    rmSync(root, { recursive: true, force: true });
  }
});

test('monthly budget alerts, filters, audit and mobile capacity dashboard', async ({ page }) => {
  const team = createTeam({ file: 'deploy/enterprise/workspaces.example.json', demo: true });
  const { server, url } = await startAdmin(team.list().rows, team.execute, team);
  const button = (name) => page.getByRole('button', { name, exact: true });
  page.on('dialog', (dialog) => dialog.accept());
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  try {
    await page.goto(url);
    await expect(page.locator('.healthy')).toHaveCount(2);
    await button('用量统计').click();
    const capacity = page.getByRole('region', { name: '资源与费用概览' });
    await expect(capacity).toContainText('5 人');
    await expect(capacity).toContainText('$84.65');
    await expect(page.locator('#rows')).toContainText('接近预算');
    await page.screenshot({ path: '.local/screenshots/enterprise-usage.png' });
    await page.getByLabel('用量筛选').selectOption('alert');
    await expect(page.getByRole('article')).toHaveCount(1);
    await button('调整预算').click();
    await page.getByLabel('每月预算（美元）').fill('80');
    await button('保存预算').click();
    await expect(page.locator('#rows')).toContainText('已达预算');
    await page.setViewportSize({ width: 390, height: 820 });
    expect(await page.evaluate(() => document.body.scrollWidth <= innerWidth)).toBe(true);
    await button('调整预算').click();
    await button('取消预算').click();
    await expect(page.getByRole('article')).toHaveCount(0);
    await page.getByLabel('用量筛选').selectOption('all');
    await expect(button('设置预算')).toHaveCount(1);
    await button('审计日志').click();
    await expect(page.locator('#rows')).toContainText('取消月度预算');
    await button('员工管理').click();
    await expect(page.locator('.healthy')).toHaveCount(2);
    expect(errors).toEqual([]);
  } finally {
    server.close();
  }
});

test('network console checks applied routes, assigns employees and retires unused routes', async ({
  page,
}) => {
  const team = createTeam({ file: 'deploy/enterprise/workspaces.example.json', demo: true });
  const { server, url } = await startAdmin(team.list().rows, team.execute, team);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('dialog', (d) => d.accept());
  const row = (id) => page.locator('.proxy-row').filter({ hasText: id });
  const click = (name, scope = page) => scope.getByRole('button', { name, exact: true }).click();
  try {
    await page.goto(url.replace('/#', '/networks#'));
    await expect(page.locator('h1').last()).toHaveText('网络代理管理');
    await expect(page.locator('#refresh')).toBeEnabled();
    await expect(row('office')).toContainText('HTTPS');
    await click('检查连接', row('office'));
    await expect(row('office')).toContainText('HTTP 200');
    await page.screenshot({ path: '.local/screenshots/enterprise-network.png', fullPage: true });
    await click('停用', row('office'));
    await expect(page.locator('#message')).toContainText('先将');
    await click('批量分配', row('office'));
    await page.getByRole('checkbox', { name: /bob/ }).check();
    await click('确认分配');
    await expect(row('office')).toContainText('2 名员工');
    await click('停用', row('direct'));
    await expect(row('direct')).toContainText('已停用');
    await click('启用', row('direct'));
    await expect(row('direct')).toContainText('待检查');
    await click('工作空间');
    await expect(page.locator('#rows')).toContainText('待应用');
    await click('浏览器环境');
    await expect(page.locator('#rows')).toContainText('Office A');
    await click('模型授权');
    await expect(page.locator('#rows')).toContainText('企业 API');
    await click('审计日志');
    await expect(page.locator('#rows')).toContainText('bob → office');
    await page.setViewportSize({ width: 390, height: 850 });
    await click('网络代理管理');
    expect(await page.evaluate(() => document.body.scrollWidth <= innerWidth)).toBe(true);
    expect(errors).toEqual([]);
  } finally {
    server.close();
  }
});
