/** Optional browser link only; monitoring queries still use the same-origin gateway. */
export function grafanaUrl(): URL | null {
  const raw = (import.meta.env.VITE_GRAFANA_URL as string | undefined)?.trim();
  if (!raw) return null;
  try {
    const url = new URL(raw);
    return (url.protocol === 'https:' || url.protocol === 'http:') && !url.username && !url.password ? url : null;
  } catch {
    return null;
  }
}
