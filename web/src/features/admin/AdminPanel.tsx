import { useWorkspace } from '../../lib/workspace';
import { SettingsButton } from '../../components/SettingsDialog';
import { AdminLayout } from './AdminLayout';
import { PlanInspector } from './PlanInspector';
import { RunConsole } from './RunConsole';
import { admin } from './adminStyles';

export function AdminPanel() {
  const { scope, isMock, configuredModes } = useWorkspace();
  // Keying by user remounts both tools, which cancels their client streams and requests and clears
  // results so nothing from one demo identity is shown under another.
  return <AdminLayout title="Benchmark console" synthetic={isMock} footer={<SettingsButton />}>
    <div className={admin.page}>
      <RunConsole key={`run:${scope.userId}`} scope={scope} isMock={isMock} />
      <PlanInspector key={`plan:${scope.userId}`} scope={scope} configuredModes={configuredModes} isMock={isMock} />
    </div>
  </AdminLayout>;
}
