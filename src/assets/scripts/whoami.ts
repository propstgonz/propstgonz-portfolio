export async function initIpDisplay(elementId: string) {
  const el = document.getElementById(elementId);
  if (!el) return;

  try {
    // the site itself telling you your IP: no third party, so no consent needed
    const res = await fetch('/api/whoami');
    const data = (await res.json()) as { ip: string };
    el.textContent = data.ip;
  } catch {
    el.textContent = el.closest<HTMLElement>('[data-t-unknown]')?.dataset.tUnknown ?? 'unknown';
  }
}

export function bindIpDisplay(elementId: string) {
  document.addEventListener('astro:page-load', () => initIpDisplay(elementId));
}
