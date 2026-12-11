const pending = new Set();
const recorded = new Set();
const singaporeDate = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Singapore', year: 'numeric', month: '2-digit', day: '2-digit'
});

export async function trackTraffic(event) {
  const key = `cvm-traffic-${event}-${singaporeDate.format(new Date())}`;
  if (recorded.has(key) || pending.has(key)) return;

  try {
    if (sessionStorage.getItem(key)) return;
  } catch {
    // Storage can be disabled. Keep the in-memory check available.
  }

  pending.add(key);
  try {
    const response = await fetch('/api/traffic', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ event }),
      keepalive: true
    });
    if (!response.ok) return;

    recorded.add(key);
    try {
      sessionStorage.setItem(key, '1');
    } catch {
      // The in-memory record still prevents duplicates on this page.
    }
  } catch {
    // A later call can retry an unsuccessful report.
  } finally {
    pending.delete(key);
  }
}
