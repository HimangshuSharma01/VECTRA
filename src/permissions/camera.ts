const grantBtn = document.getElementById('grantBtn') as HTMLButtonElement;
const grantBothBtn = document.getElementById('grantBothBtn') as HTMLButtonElement;
const statusEl = document.getElementById('status') as HTMLDivElement;

async function checkInitialState(): Promise<void> {
  try {
    const camPerm = await navigator.permissions?.query({ name: 'camera' as PermissionName });
    if (camPerm?.state === 'granted') {
      statusEl.className = 'status ok';
      statusEl.textContent = 'Camera is already enabled. You can close this tab and tap Action or Camera in VECTRA.';
      grantBtn.textContent = 'Camera Granted';
      grantBtn.disabled = true;
    } else if (camPerm?.state === 'denied') {
      statusEl.className = 'status err';
      statusEl.textContent =
        'Camera is blocked in Chrome site settings. Click the settings icon beside the address bar, set Camera to Allow, then reload this tab.';
    }
  } catch {
    // permissions API optional in some contexts
  }
}

async function requestMedia(constraints: MediaStreamConstraints, label: string): Promise<void> {
  statusEl.className = 'status';
  statusEl.textContent = `Requesting ${label.toLowerCase()} permission...`;
  try {
    const stream = await navigator.mediaDevices.getUserMedia(constraints);
    for (const track of stream.getTracks()) track.stop();
    statusEl.className = 'status ok';
    statusEl.textContent = `${label} enabled. You can close this tab and click Action or Camera in VECTRA.`;
    if (constraints.video) {
      grantBtn.textContent = 'Granted';
      grantBtn.disabled = true;
    }
    if (constraints.audio && constraints.video) {
      grantBothBtn.textContent = 'Both Granted';
      grantBothBtn.disabled = true;
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    statusEl.className = 'status err';
    if (/denied|notallowed|dismissed/i.test(msg)) {
      statusEl.textContent =
        `Permission denied (${msg}). Check Chrome's address-bar site icon (or macOS System Settings -> Privacy & Security -> Camera) and click Allow.`;
    } else {
      statusEl.textContent = `Could not access ${label.toLowerCase()}: ${msg}`;
    }
  }
}

grantBtn.addEventListener('click', () => {
  void requestMedia({ video: true }, 'Camera');
});

grantBothBtn.addEventListener('click', () => {
  void requestMedia({ video: true, audio: true }, 'Camera + Microphone');
});

void checkInitialState();

export {};
