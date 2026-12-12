const pending = new Set();
const recorded = new Set();
const singaporeDate = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Singapore', year: 'numeric', month: '2-digit', day: '2-digit'
});

export function visitContext(location,referrer) {
  const path=(location.hash.startsWith('#/') ? location.hash.slice(1) : location.pathname).split('?')[0];
  const entry=path==='/'?'Home':({product:'Product',category:'Category',guides:'Guide',search:'Search',cart:'Cart'})[path.split('/')[1]] || 'Other';
  let source='Direct / unknown';
  if(referrer) {
    try {
      const host=new URL(referrer).hostname;
      const sites=['google.com.sg','google.com','bing.com','facebook.com','instagram.com','tiktok.com','shopee.sg','whatsapp.com','youtube.com','cpvaluemart.com'];
      const site=sites.find(name=>host===name||host.endsWith('.'+name));
      source=site==='cpvaluemart.com'?'Internal':site?.split('.')[0] || 'Other';
    } catch {}
  }
  return {entry,source};
}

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
      body: JSON.stringify(event==='visit'?{event,...visitContext(location,document.referrer)}:{event}),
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
