// On-demand sub-frame / cross-origin iframe bridge using MV3's existing "scripting" permission.
// Avoids injecting heavy content scripts into every ad/tracker iframe on load ("all_frames": false),
// while unlocking embedded pickers/widgets (e.g. Gmail Select contacts, embedded IDEs) when needed.

export interface SubFrameElement {
  frameId: number;
  url: string;
  title: string;
  controls: Array<{
    tag: string;
    role?: string;
    label: string;
    index: number;
  }>;
}

export async function inspectSubFrames(tabId: number): Promise<SubFrameElement[]> {
  try {
    const results = await chrome.scripting.executeScript({
      target: { tabId, allFrames: true },
      func: () => {
        // Skip the top window — top frame already has full DOM snapshot
        if (window === window.top) return null;
        const els = Array.from(
          document.querySelectorAll('button, a[href], input, [role="button"], [role="option"], [role="checkbox"]')
        );
        const controls: Array<{ tag: string; role?: string; label: string; index: number }> = [];
        for (let i = 0; i < els.length && controls.length < 30; i++) {
          const el = els[i]!;
          const r = el.getBoundingClientRect();
          if (r.width < 8 || r.height < 8 || r.bottom <= 0 || r.top >= window.innerHeight) continue;
          const label = (
            el.getAttribute('aria-label') ||
            el.getAttribute('title') ||
            el.getAttribute('placeholder') ||
            (el as HTMLElement).innerText ||
            ''
          )
            .replace(/\s+/g, ' ')
            .trim()
            .slice(0, 60);
          if (!label) continue;
          controls.push({
            tag: el.tagName.toLowerCase(),
            role: el.getAttribute('role') ?? undefined,
            label,
            index: i,
          });
        }
        return {
          url: location.href,
          title: document.title,
          controls,
        };
      },
    });

    const out: SubFrameElement[] = [];
    for (const r of results) {
      if (r.frameId === 0 || !r.result || r.result.controls.length === 0) continue;
      out.push({
        frameId: r.frameId,
        url: r.result.url,
        title: r.result.title,
        controls: r.result.controls,
      });
    }
    return out;
  } catch {
    return [];
  }
}

export async function clickSubFrameByLabel(
  tabId: number,
  frameId: number,
  labelQuery: string
): Promise<{ ok: boolean; message: string }> {
  try {
    const res = await chrome.scripting.executeScript({
      target: { tabId, frameIds: [frameId] },
      args: [labelQuery],
      func: (query: string) => {
        const lowerQ = query.toLowerCase().trim();
        const els = Array.from(
          document.querySelectorAll<HTMLElement>('button, a[href], input, [role="button"], [role="option"], [role="checkbox"]')
        );
        const match = els.find((el) => {
          const hay = [
            el.getAttribute('aria-label'),
            el.getAttribute('title'),
            el.innerText,
          ]
            .filter(Boolean)
            .join(' ')
            .toLowerCase();
          return hay.includes(lowerQ);
        });
        if (!match) return { ok: false, message: `Control "${query}" not found in sub-frame` };
        match.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true }));
        match.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
        match.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, cancelable: true }));
        match.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true }));
        match.click();
        return { ok: true, message: `Clicked "${query}" inside embedded frame` };
      },
    });
    return res[0]?.result ?? { ok: false, message: 'Sub-frame did not respond' };
  } catch (err) {
    return { ok: false, message: err instanceof Error ? err.message : String(err) };
  }
}
