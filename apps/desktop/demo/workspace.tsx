import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { RotateCcw, Terminal } from 'lucide-react';
import { WorkspaceSetup } from '../src/WorkspaceSetup.tsx';
import '../src/style.css';
import './workspace.css';

// Vite development entry only. The same component as AccountPanel, with local fixtures for all IO.
function EmployeeDemo() {
  const [api, setApi] = useState(false);
  const [scenario, setScenario] = useState('ok');
  const [version, setVersion] = useState(0);
  const [terminal, setTerminal] = useState(false);
  const [signed, setSigned] = useState(false);
  const [notice, setNotice] = useState('');
  function reset() {
    setVersion((v) => v + 1);
    setNotice('');
    setTerminal(false);
    setSigned(false);
  }
  return (
    <div className="setup-demo">
      <header>
        <div>
          <Terminal size={26} />
          CCTUN <span>员工工作台</span>
          <b>交互演示</b>
        </div>
      </header>
      <main>
        <div className="demo-title">
          <h1>首次设置</h1>
          <button
            className="button secondary"
            onClick={() => {
              reset();
              setScenario('ok');
            }}
          >
            <RotateCcw />
            重新体验
          </button>
        </div>
        <p>所有操作均为模拟。无需提供真实账号、窗口信息或密钥。</p>
        <div className="demo-controls">
          <label>
            员工与授权方式
            <select
              value={api ? 'api' : 'terminal'}
              onChange={(e) => {
                reset();
                setApi(e.target.value === 'api');
              }}
            >
              <option value="terminal">Alice · Claude Code 终端</option>
              <option value="api">Bob · 企业 API</option>
            </select>
          </label>
          <label>
            模拟网络场景
            <select
              value={scenario}
              onChange={(e) => {
                setScenario(e.target.value);
                reset();
              }}
            >
              <option value="ok">端点正常响应</option>
              <option value="auth">代理要求认证</option>
              <option value="certificate">证书验证失败</option>
              <option value="timeout">连接超时</option>
            </select>
          </label>
        </div>
        <WorkspaceSetup
          key={version}
          demo
          connected
          workspace={
            api
              ? { id: 'bob', mode: 'api-key', network: 'direct' }
              : { id: 'alice', mode: 'terminal', network: 'proxy', browserProxy: 'Office A' }
          }
          account={{
            loggedIn: signed,
            authMethod: signed ? 'claude.ai' : 'none',
            organization: '示例团队',
            login: null,
            use: api ? 'api-key' : 'subscription',
          }}
          probe={async () =>
            scenario === 'certificate' || scenario === 'timeout'
              ? { status: 'failed', stage: scenario, checkedAt: Date.now() }
              : {
                  status: 'reachable',
                  http: scenario === 'auth' ? 407 : 200,
                  checkedAt: Date.now(),
                }
          }
          launch={async () =>
            setNotice(
              '模拟打开 RoxyBrowser。请选择本人的窗口，选择 Office A 并测试代理，随后勾选浏览器网络确认。',
            )
          }
          roxy={async (input) => (input.action === 'open' ? 'opened' : 'ok')}
          openTerminal={async () => {
            setTerminal(true);
            setNotice('已模拟打开官方终端并完成本人授权。点击「重新检查」获取模拟登录结果。');
          }}
          check={async () => {
            setSigned(terminal);
            setNotice(
              api
                ? '已模拟确认企业 API 配置。没有发起计费请求。'
                : terminal
                  ? '登录状态已更新。实际使用时请核对组织，再自行验证模型。'
                  : '请先确认浏览器网络，再打开官方终端。',
            );
          }}
        />
        <div className="demo-notice" role="status">
          {notice || '可更换上方的模拟网络场景，再点击「测试出网」查看不同结果。'}
        </div>
      </main>
    </div>
  );
}
if (import.meta.env.DEV) createRoot(document.getElementById('root')!).render(<EmployeeDemo />);
