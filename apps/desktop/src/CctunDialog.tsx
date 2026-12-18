import { ExternalLink } from 'lucide-react';
import { useT } from './i18n.ts';
import { CopyButton } from './copy.tsx';
import { project } from './project.tsx';
import { Modal } from './ui.tsx';

const script = `https://github.com/ipest-info/cc-desk-tunnel/releases/latest/download/install-cctun`;

// The one line that installs cctun of `version`, the service's, on this system; see docs/cli.md.
export function installCommand(platform: string, version: string) {
  return platform === 'win32'
    ? `$env:CCTUN_VERSION = '${version}'; irm ${script}.ps1 | iex`
    : `curl -fsSL ${script}.sh | CCTUN_VERSION=${version} sh`;
}

// Opening a session in cctun found it not installed, or `installed` of another release than the service's.
export function CctunDialog({
  installed,
  version,
  close,
}: {
  installed?: string;
  version: string;
  close: () => void;
}) {
  const t = useT();
  const platform = window.desktop?.platform ?? '';
  const command = installCommand(platform, version);
  return (
    <Modal
      title={installed ? t('session:cctun.update') : t('session:cctun.install')}
      onClose={close}
    >
      <div className="dialog-form cctun-dialog">
        <p>
          {installed
            ? t('session:cctun.outdated', { installed, version })
            : t('session:cctun.needed')}
        </p>
        <p className="muted">
          {t(platform === 'win32' ? 'session:cctun.runPowerShell' : 'session:cctun.runTerminal')}
        </p>
        <div className="code-block">
          <pre>
            <code>{command}</code>
          </pre>
          <span className="code-actions">
            <CopyButton text={command} label={t('session:cctun.copy')} />
          </span>
        </div>
        <div className="dialog-actions">
          <button
            type="button"
            className="button secondary"
            onClick={() => void window.desktop?.openExternal(`${project.url}#终端客户端-cctun`)}
          >
            <ExternalLink />
            {t('session:cctun.guide')}
          </button>
          <button type="button" className="button primary" onClick={close}>
            {t('common:gotIt')}
          </button>
        </div>
      </div>
    </Modal>
  );
}
