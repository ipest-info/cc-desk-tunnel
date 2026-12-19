import { test, expect } from '@playwright/test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  initNode,
  signReport,
  signHeartbeat,
  openFleet,
} from '../../../deploy/enterprise/fleet-store.mjs';
import { startFleet } from '../../../deploy/enterprise/fleet.mjs';

test('provider can filter simulated nodes by customer and status, including mobile', async ({
  page,
}) => {
  const { server, url } = await startFleet();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  try {
    await page.goto(url);
    const rows = page.getByRole('article');
    await expect(rows).toHaveCount(6);
    await expect(page.getByText('交互演示')).toBeVisible();
    await expect(page.locator('#summary strong')).toHaveText(['3', '6', '2', '4']);
    await page.screenshot({ path: '.local/screenshots/enterprise-fleet.png', fullPage: true });
    const channel = page.getByLabel('上报状态');
    for (const [value, count] of [
      ['online', 2],
      ['lost', 2],
      ['manual', 1],
      ['waiting', 1],
    ]) {
      await channel.selectOption(value);
      await expect(rows).toHaveCount(count);
    }
    await channel.selectOption('');
    await page.getByLabel('选择客户').selectOption('cedar');
    await expect(rows).toHaveCount(2);
    await expect(page.locator('#rows')).not.toContainText('northwind');
    await expect(page.getByText('摘要过期')).toBeVisible();
    await expect(page.getByText('配额超出容量')).toBeVisible();
    await page.getByLabel('节点状态').selectOption('ok');
    await expect(rows).toHaveCount(0);
    await page.getByLabel('节点状态').selectOption('attention');
    await page.getByRole('button', { name: '刷新摘要' }).click();
    await expect(page.getByLabel('选择客户')).toHaveValue('cedar');
    await page.setViewportSize({ width: 390, height: 820 });
    await expect(rows).toHaveCount(2);
    expect(await page.evaluate(() => document.body.scrollWidth <= innerWidth)).toBe(true);
    expect(errors).toEqual([]);
  } finally {
    server.close();
  }
});

test('scoped provider page refreshes imported data and clears the report after revocation', async ({
  page,
}) => {
  const root = mkdtempSync(join(tmpdir(), 'cctun-fleet-view-'));
  const store = openFleet();
  const dir = join(root, 'east');
  store.register('cedar', 'east-01', initNode(dir, 'cedar', 'east-01'));
  store.register('orchid', 'east-01', initNode(join(root, 'other'), 'orchid', 'east-01'));
  const { server, url } = await startFleet(store, 'cedar');
  try {
    await page.goto(url);
    await expect(page.getByText('等待首份摘要')).toBeVisible();
    expect(page.url()).not.toContain('#');
    await expect(page.locator('#tenant option')).toHaveText(['全部客户', 'cedar']);
    const refresh = page.getByRole('button', { name: '刷新摘要' });
    store.ingest(
      signReport(
        dir,
        {
          workspaces: 8,
          sampled: null,
          allocatedCpu: 8,
          cores: 16,
          allocatedMiB: 16384,
          totalMiB: 32768,
        },
        Date.now() - 360000,
      ),
    );
    await refresh.click();
    await expect(page.getByRole('article')).toContainText('采样不可用');
    await expect(page.getByRole('article')).toContainText('CPU 8 / 16 核');
    await expect(page.getByRole('article')).toContainText('仅手工导入');
    const at = Date.now();
    const metrics = {
      workspaces: 8,
      sampled: 8,
      allocatedCpu: 8,
      cores: 16,
      allocatedMiB: 16384,
      totalMiB: 32768,
    };
    await expect(page.getByRole('article')).toContainText('文件采样 · 6 分钟前');
    const lostAt = at - 240000;
    store.receive(signHeartbeat(dir, metrics, lostAt), lostAt);
    await refresh.click();
    await expect(page.getByRole('article')).toContainText('上报中断');
    await expect(page.locator('#summary strong')).toHaveText(['1', '1', '0', '1']);
    store.ingest(signReport(dir, metrics, at - 1000));
    await refresh.click();
    await expect(page.getByRole('article')).toContainText('文件采样 · 刚刚');
    await expect(page.getByRole('article')).toContainText('上报中断');
    store.receive(signHeartbeat(dir, metrics, at));
    await refresh.click();
    await expect(page.getByRole('article')).toContainText('上报正常');
    await expect(page.getByRole('article')).toContainText('采样完整');
    store.revoke('cedar', 'east-01');
    await refresh.click();
    await expect(page.getByRole('article')).toContainText('已撤销');
    await expect(page.getByRole('article')).not.toContainText('CPU');
    await expect(page.getByRole('article')).not.toContainText('上报正常');
    await page.reload();
    await expect(page.getByRole('status')).toContainText('无法读取摘要');
    await expect(page.getByRole('article')).toHaveCount(0);
  } finally {
    server.close();
    rmSync(root, { force: true, recursive: true });
  }
});

test('provider manages customer seats, expiry, registration and revocation with a history', async ({
  page,
}) => {
  const { server, url } = await startFleet();
  const button = (name) => page.getByRole('button', { name, exact: true });
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  try {
    await page.goto(url + 'customers');
    await expect(page.locator('#customer-totals strong')).toHaveText(['3', '1', '1', '1']);
    await page.screenshot({ path: '.local/screenshots/enterprise-customers.png', fullPage: true });
    const cedar = page.locator('#clients article').filter({ hasText: 'cedar' });
    await expect(cedar).toContainText('7 天后到期');
    await expect(cedar).toContainText('至少 10 / 8 席');
    await page.getByLabel('授权筛选').selectOption('over');
    await expect(page.locator('#clients article')).toHaveCount(1);
    await cedar.getByText('编辑授权').click();
    await expect(page.getByLabel('客户代号')).toHaveAttribute('readonly', '');
    await page.getByLabel('授权席位').fill('30');
    await page.getByLabel('授权到期日').fill('2099-01-01');
    await button('保存档案').click();
    await expect(cedar).toContainText('至少 10 / 30 席');
    await expect(page.locator('#customer-totals strong')).toHaveText(['3', '0', '1', '0']);
    await button('新增客户').click();
    await page.getByLabel('客户代号').fill('example-team');
    await page.getByLabel('客户名称').fill('示例团队');
    await page.getByLabel('客户管理员称呼').fill('陈经理');
    await page.getByLabel('授权席位').fill('12');
    await page.getByLabel('授权到期日').fill('2099-12-31');
    await button('保存档案').click();
    const created = page.locator('#clients article').filter({ hasText: '示例团队' });
    await expect(created).toContainText('0 / 12 席');
    await page.getByLabel('搜索客户').fill('示例');
    await expect(page.locator('#clients article')).toHaveCount(1);
    await page.setViewportSize({ width: 390, height: 844 });
    expect(await page.evaluate(() => document.body.scrollWidth <= innerWidth)).toBe(true);
    await created.getByText('登记节点').click();
    await page.getByLabel('节点代号').fill('east-01');
    await button('确认登记').click();
    await expect(page.getByLabel('选择客户')).toHaveValue('example-team');
    await expect(page.locator('#rows article')).toHaveCount(1);
    await button('撤销节点').click();
    await page.getByLabel('节点代号').fill('wrong-node');
    await button('确认撤销').click();
    await expect(page.getByRole('alert')).toContainText('不一致');
    await page.getByLabel('节点代号').fill('east-01');
    await button('确认撤销').click();
    await expect(page.locator('#rows')).toContainText('已撤销');
    await button('变更记录').click();
    await expect(page.locator('#changes article').first()).toContainText('撤销节点');
    await expect(page.locator('#changes article').first()).toContainText('example-team');
    expect(errors).toEqual([]);
  } finally {
    server.close();
  }
});

test('local management rejects outdated forms and registers a verified test node', async ({
  page,
}) => {
  const root = mkdtempSync(join(tmpdir(), 'cctun-fleet-management-'));
  const store = openFleet(join(root, 'operator'));
  const nodeDir = join(root, 'node');
  const key = initNode(nodeDir, 'example', 'east-01');
  const profile = {
    tenant: 'example',
    name: '示例企业',
    contact: '',
    seats: 10,
    expires: '2099-01-01',
  };
  store.saveCustomer({ ...profile, revision: null });
  const { server, url } = await startFleet(store, undefined, true);
  try {
    await page.goto(url);
    await expect(page.getByText('本机管理', { exact: true })).toBeVisible();
    expect(page.url()).toBe(new URL(url).origin + '/customers');
    await page.getByText('编辑授权').click();
    store.saveCustomer({ ...profile, revision: 1, seats: 15 });
    await page.getByLabel('授权席位').fill('25');
    await page.getByText('保存档案').click();
    await expect(page.getByRole('alert')).toContainText('档案已更新');
    await page.getByRole('button', { name: '取消', exact: true }).click();
    await page.getByText('刷新档案').click();
    await expect(page.locator('#clients')).toContainText('0 / 15 席');
    await page.getByRole('button', { name: '登记节点', exact: true }).click();
    await page.getByLabel('节点代号').fill('east-01');
    await page.getByLabel('节点公钥').fill(key);
    await page.getByText('确认登记').click();
    await expect(page.locator('#rows')).toContainText('等待首份摘要');
    store.ingest(
      signReport(nodeDir, {
        workspaces: 4,
        sampled: 3,
        allocatedCpu: 4,
        cores: 8,
        allocatedMiB: 4096,
        totalMiB: 8192,
      }),
    );
    await page.getByRole('button', { name: '客户与授权' }).click();
    await page.getByText('刷新档案').click();
    await expect(page.locator('#clients')).toContainText('4 / 15 席');
    await expect(page.locator('#clients')).not.toContainText('待核实');
  } finally {
    await new Promise((resolve) => server.close(resolve));
    rmSync(root, { force: true, recursive: true });
  }
});
