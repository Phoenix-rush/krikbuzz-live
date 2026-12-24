async function show() {
  const data = await (await caches.open('kb-score-v1')).match('/saved-score');
  if (!data) return;
  const card = await data.json();
  for (const key of ['teams', 'game', 'rate', 'bat', 'score'])
    document.getElementById(key).textContent = card[key];
  document.getElementById('saved').textContent =
    'Last delivery ' + new Date(card.time).toLocaleString() + ' · #' + card.seq;
  for (const item of card.trail) {
    const token = document.createElement('span');
    token.textContent = item;
    document.getElementById('trail').append(token);
  }
}
show().catch(() => {
  document.getElementById('saved').textContent = 'No saved score is available.';
});
// Browser connectivity can recover before the upstream server is reachable.
let pending = false;
async function recover() {
  if (pending || document.hidden) return;
  pending = true;
  try {
    const response = await fetch('/api/ready', {
      cache: 'no-store',
      signal: AbortSignal.timeout(3500),
    });
    if (response.ok && (await response.json()).status === 'ok') {
      location.replace('/');
      return;
    }
  } catch {
    // Keep showing the last saved score until the actual origin is reachable.
  }
  pending = false;
}
window.addEventListener('online', recover);
document.addEventListener('visibilitychange', recover);
window.setInterval(recover, 5000);
