import { Link } from 'react-router-dom';
import { BarChartIcon, PlayIcon } from '@radix-ui/react-icons';
import { useWorkspace } from '../../lib/workspace';
import { SettingsButton, WorkspaceBackLink } from '../../components/SettingsDialog';
import { PlanInspector } from './PlanInspector';
import { RunConsole } from './RunConsole';
import './admin.css';

export function grafanaUrl(): URL | null {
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
  if (url) return <a href={url.href} target="_blank" rel="noopener noreferrer">Open Grafana dashboard (read-only) ↗</a>;
  return <p className="muted admin-grafana-note">
    {configured
      ? 'VITE_GRAFANA_URL is not a valid http(s) URL. Set it to the read-only dashboard address and restart the dev server.'
      : 'No Grafana link configured. Set VITE_GRAFANA_URL to a read-only dashboard URL in web/.env.local and restart the dev server.'}
  </p>;
}

export function AdminPanel() {
  const { scope, isMock, configuredModes } = useWorkspace();
  // Keying by user remounts both tools, which cancels their client streams and requests and clears
  // results so nothing from one demo identity is shown under another.
  return <main className="admin-page">
    <header className="admin-header">
      <div className="admin-header-main"><WorkspaceBackLink /><div><h1>Benchmark console</h1>
        <p className="muted">Query plans and load runs.</p></div></div>
      <div className="admin-header-actions">
        <Link to="/demo" className="button secondary compact"><PlayIcon />Live load test</Link>
        <Link to="/admin/metrics" className="button secondary compact"><BarChartIcon />Monitoring dashboards</Link>
        <SettingsButton />
      </div>
    </header>
    <RunConsole key={`run:${scope.userId}`} scope={scope} isMock={isMock} />
    <PlanInspector key={`plan:${scope.userId}`} scope={scope} configuredModes={configuredModes} isMock={isMock} />
    <footer className="admin-footer">
      <GrafanaLink />
      <p className="muted">{isMock ? 'Draft-contract mock: ' : ''}Real integration and approvals still pending.</p>
    </footer>
  </main>;
}
