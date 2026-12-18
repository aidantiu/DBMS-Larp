import { ExternalLinkIcon } from '@radix-ui/react-icons';
import { useWorkspace } from '../../lib/workspace';
import { grafanaUrl } from '../../lib/grafana';
import { MODE_LABELS, type Mode } from '../../lib/models';
import { SettingsButton } from '../../components/SettingsDialog';
import { AdminLayout, adminUi } from './AdminLayout';
import { PlanInspector } from './PlanInspector';
import { RunConsole } from './RunConsole';
import { admin } from './adminStyles';

export function AdminPanel() {
  const { scope, isMock, configuredModes, setMode } = useWorkspace();
  const grafana = grafanaUrl();
  // Keying by user remounts both tools, which cancels their client streams and requests and clears
  // results so nothing from one demo identity is shown under another.
  return <AdminLayout title="Benchmark console" synthetic={isMock} footer={<SettingsButton />} actions={<>
    <label className="min-w-0">
      <span className="sr-only">Request mode</span>
      <select className={`${adminUi.control} w-[230px] max-w-full`} value={scope.mode} onChange={event => setMode(event.target.value as Mode)}>
        {configuredModes.map(mode => <option key={mode} value={mode}>{MODE_LABELS[mode]}</option>)}
      </select>
    </label>
    {grafana && <a className={admin.secondary} href={grafana.href} target="_blank" rel="noreferrer">Open Grafana<ExternalLinkIcon aria-hidden="true" /></a>}
  </>}>
    <div className={admin.page}>
      <RunConsole key={`run:${scope.userId}`} scope={scope} isMock={isMock} />
      <PlanInspector key={`plan:${scope.userId}`} scope={scope} configuredModes={configuredModes} isMock={isMock} />
    </div>
  </AdminLayout>;
}
