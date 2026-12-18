import { Link } from 'react-router-dom';
import { BarChartIcon } from '@radix-ui/react-icons';
import { useWorkspace } from '../../lib/workspace';
import { SettingsButton, WorkspaceBackLink } from '../../components/SettingsDialog';
import { PlanInspector } from './PlanInspector';
import { RunConsole } from './RunConsole';
import { admin } from './adminStyles';
import { ui } from '../../lib/styles';

function grafanaUrl(): URL | null {
  const raw = (import.meta.env.VITE_GRAFANA_URL as string | undefined)?.trim();
  if (!raw) return null;
  try {
    const url = new URL(raw);
    return url.protocol === 'https:' || url.protocol === 'http:' ? url : null;
  } catch {
    return null;
  }
}

function GrafanaLink() {
  const configured = Boolean((import.meta.env.VITE_GRAFANA_URL as string | undefined)?.trim());
  const url = grafanaUrl();
  if (url) return <a href={url.href} target="_blank" rel="noopener noreferrer" className={admin.link}>Open Grafana dashboard (read-only) ↗</a>;
  return <p className={admin.grafanaNote}>
    {configured
      ? 'VITE_GRAFANA_URL is not a valid http(s) URL. Set it to the read-only dashboard address and restart the dev server.'
      : 'No Grafana link configured. Set VITE_GRAFANA_URL to a read-only dashboard URL in web/.env.local and restart the dev server.'}
  </p>;
}

export function AdminPanel() {
  const { scope, isMock, configuredModes } = useWorkspace();
  // Keying by user remounts both tools, which cancels their client streams and requests and clears
  // results so nothing from one demo identity is shown under another.
  return <main className={admin.page}>
    <header className={`${admin.header} max-[760px]:flex-col`}>
      <div className={admin.headerMain}><WorkspaceBackLink /><div><h1 className={admin.pageTitle}>Benchmark console</h1>
        <p className={admin.pageSubtitle}>Query plans and load runs.</p></div></div>
      <div className="flex items-center gap-2">
        <Link to="/admin/metrics" className={`${ui.secondaryButton} ${ui.compact}`}><BarChartIcon />Monitoring dashboards</Link>
        <SettingsButton />
      </div>
    </header>
    <RunConsole key={`run:${scope.userId}`} scope={scope} isMock={isMock} />
    <PlanInspector key={`plan:${scope.userId}`} scope={scope} configuredModes={configuredModes} isMock={isMock} />
    <footer className={admin.footer}>
      <GrafanaLink />
      <p className={admin.footerNote}>{isMock ? 'Draft-contract mock: ' : ''}Real integration and approvals still pending.</p>
    </footer>
  </main>;
}
