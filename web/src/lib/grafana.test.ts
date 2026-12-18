import { afterEach, describe, expect, it, vi } from 'vitest';
import { grafanaUrl } from './grafana';

afterEach(() => vi.unstubAllEnvs());

describe('public Grafana links', () => {
  it('preserves a configured HTTP dashboard path, variables and time range', () => {
    const url = 'https://grafana.example.test/d/dbms/host-a?var-mode=2&from=now-15m&to=now';
    vi.stubEnv('VITE_GRAFANA_URL', ` ${url} `);
    expect(grafanaUrl()?.href).toBe(url);
  });

  it('omits absent, malformed and executable destinations', () => {
    for (const url of ['', 'not a URL', 'javascript:alert(1)', 'data:text/html,example', 'file:///tmp/dashboard']) {
      vi.stubEnv('VITE_GRAFANA_URL', url);
      expect(grafanaUrl()).toBeNull();
    }
  });

  it('does not expose embedded Grafana credentials in a link', () => {
    for (const url of ['https://viewer:secret@grafana.example.test/d/dbms', 'https://viewer@grafana.example.test/d/dbms']) {
      vi.stubEnv('VITE_GRAFANA_URL', url);
      expect(grafanaUrl()).toBeNull();
    }
  });
});
