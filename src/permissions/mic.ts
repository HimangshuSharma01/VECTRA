const grantBtn = document.getElementById('grantBtn') as HTMLButtonElement;
const statusEl = document.getElementById('status') as HTMLDivElement;

grantBtn.addEventListener('click', async () => {
  statusEl.className = 'status';
  statusEl.textContent = 'Requesting microphone permission...';
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    for (const track of stream.getTracks()) track.stop();
    statusEl.className = 'status ok';
    statusEl.textContent = 'Microphone enabled. You can close this tab and use voice in VECTRA.';
    grantBtn.textContent = 'Granted';
    grantBtn.disabled = true;
  } catch (err) {
    statusEl.className = 'status err';
    statusEl.textContent = `Permission denied: ${err instanceof Error ? err.message : String(err)}`;
  }
});

export {};
