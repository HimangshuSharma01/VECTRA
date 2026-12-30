// Extracts real, grounded media context from the active page (especially YouTube /watch & /playlist)
// so VECTRA answers from verbatim transcripts, descriptions, chapters, playlist lists, and metadata —
// never guessing from a title alone.

function formatSec(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${m}:${String(rem).padStart(2, '0')}`;
}

function extractBalancedJson(source: string, marker: string): Record<string, unknown> | null {
  const idx = source.indexOf(marker);
  if (idx === -1) return null;
  const start = source.indexOf('{', idx + marker.length);
  if (start === -1) return null;
  let depth = 0;
  let inStr = false;
  let escaped = false;
  for (let i = start; i < source.length && i < start + 3_500_000; i++) {
    const ch = source[i]!;
    if (inStr) {
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inStr = false;
      }
      continue;
    }
    if (ch === '"') {
      inStr = true;
    } else if (ch === '{') {
      depth++;
    } else if (ch === '}') {
      depth--;
      if (depth === 0) {
        try {
          return JSON.parse(source.slice(start, i + 1)) as Record<string, unknown>;
        } catch {
          return null;
        }
      }
    }
  }
  return null;
}

async function fetchCaptionTranscript(
  captionTracks: Array<{ baseUrl?: string; languageCode?: string; kind?: string }>,
  maxChars = 8500
): Promise<string> {
  if (!captionTracks.length) return '';
  const preferred =
    captionTracks.find((t) => t.languageCode === 'en' && t.kind !== 'asr') ??
    captionTracks.find((t) => t.languageCode?.startsWith('en')) ??
    captionTracks.find((t) => t.languageCode?.startsWith('hi')) ??
    captionTracks[0];
  if (!preferred?.baseUrl) return '';
  try {
    const sep = preferred.baseUrl.includes('?') ? '&' : '?';
    const url = preferred.baseUrl.includes('fmt=')
      ? preferred.baseUrl
      : `${preferred.baseUrl}${sep}fmt=json3`;
    const res = await fetch(url, { credentials: 'include' });
    if (!res.ok) return '';
    const raw = await res.text();
    if (!raw.trim()) return '';
    const lines: string[] = [];
    if (raw.trim().startsWith('{')) {
      const data = JSON.parse(raw) as {
        events?: Array<{ tStartMs?: number; segs?: Array<{ utf8?: string }> }>;
      };
      for (const ev of data.events ?? []) {
        const text = (ev.segs ?? [])
          .map((s) => s.utf8 ?? '')
          .join('')
          .replace(/\s+/g, ' ')
          .trim();
        if (!text) continue;
        const ts = typeof ev.tStartMs === 'number' ? `[${formatSec(ev.tStartMs / 1000)}] ` : '';
        lines.push(`${ts}${text}`);
      }
    } else {
      const xml = new DOMParser().parseFromString(raw, 'text/xml');
      for (const node of Array.from(xml.querySelectorAll('text'))) {
        const start = Number(node.getAttribute('start') ?? 'NaN');
        const text = (node.textContent ?? '').replace(/\s+/g, ' ').trim();
        if (!text) continue;
        lines.push(`${Number.isFinite(start) ? `[${formatSec(start)}] ` : ''}${text}`);
      }
    }
    const joined = lines.join('\n').trim();
    return joined.length > maxChars ? `${joined.slice(0, maxChars)}\n... (transcript truncated)` : joined;
  } catch {
    return '';
  }
}

async function extractYouTubeContext(): Promise<string> {
  const sections: string[] = [];
  const u = new URL(location.href);
  const videoId = u.searchParams.get('v');
  const isPlaylist = u.pathname.startsWith('/playlist') || Boolean(u.searchParams.get('list'));

  if (videoId) {
    const title =
      document.querySelector('h1.ytd-watch-metadata')?.textContent?.trim() ||
      document.querySelector('meta[name="title"]')?.getAttribute('content')?.trim() ||
      document.title.replace(/\s*-\s*YouTube$/i, '').trim();
    const channel =
      document.querySelector('#owner ytd-channel-name a, ytd-video-owner-renderer #channel-name a')
        ?.textContent?.trim() || '';
    const videoEl = document.querySelector<HTMLVideoElement>('video.html5-main-video, video');
    const playback =
      videoEl && Number.isFinite(videoEl.duration) && videoEl.duration > 0
        ? `Playback position: ${formatSec(videoEl.currentTime)} / ${formatSec(videoEl.duration)}`
        : '';

    sections.push(
      [
        `YOUTUBE VIDEO: ${title}`,
        channel ? `Channel: ${channel}` : '',
        playback,
        `URL: ${location.href}`,
      ]
        .filter(Boolean)
        .join('\n')
    );

    // Try live DOM transcript panel first if the user opened it
    const panelSegs = Array.from(document.querySelectorAll('ytd-transcript-segment-renderer'));
    let transcript = '';
    if (panelSegs.length > 0) {
      transcript = panelSegs
        .map((seg) => {
          const ts = seg.querySelector('.segment-timestamp')?.textContent?.trim() ?? '';
          const txt = seg.querySelector('.segment-text')?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
          return txt ? `[${ts}] ${txt}` : '';
        })
        .filter(Boolean)
        .join('\n')
        .slice(0, 8500);
    }

    // Fetch fresh player JSON for the CURRENT videoId (crucial for YouTube SPA navigation!)
    let playerDesc = '';
    let playerJson: Record<string, unknown> | null = null;
    try {
      const watchRes = await fetch(`https://www.youtube.com/watch?v=${encodeURIComponent(videoId)}`, {
        credentials: 'include',
      });
      if (watchRes.ok) {
        const html = await watchRes.text();
        playerJson = extractBalancedJson(html, 'ytInitialPlayerResponse =');
      }
    } catch {
      // fall back to current DOM scripts
    }
    if (!playerJson) {
      for (const s of Array.from(document.querySelectorAll('script'))) {
        const txt = s.textContent ?? '';
        if (txt.includes('ytInitialPlayerResponse') && txt.includes(videoId)) {
          playerJson = extractBalancedJson(txt, 'ytInitialPlayerResponse =');
          if (playerJson) break;
        }
      }
    }

    if (playerJson) {
      const vd = playerJson.videoDetails as
        | { shortDescription?: string; viewCount?: string; author?: string; lengthSeconds?: string }
        | undefined;
      if (vd?.shortDescription) {
        playerDesc = vd.shortDescription.trim().slice(0, 3000);
      }
      if (!transcript) {
        const captions = playerJson.captions as
          | {
              playerCaptionsTracklistRenderer?: {
                captionTracks?: Array<{ baseUrl?: string; languageCode?: string; kind?: string }>;
              };
            }
          | undefined;
        const tracks = captions?.playerCaptionsTracklistRenderer?.captionTracks ?? [];
        if (tracks.length > 0) {
          transcript = await fetchCaptionTranscript(tracks, 8500);
        }
      }
    }

    const domDesc =
      document.querySelector('#description-inline-expander, #snippet-text, ytd-text-inline-expander')
        ?.textContent?.replace(/\s+/g, ' ').trim().slice(0, 2200) || '';
    const desc = playerDesc || domDesc;
    if (desc) {
      sections.push(`DESCRIPTION:\n${desc}`);
    }

    if (transcript) {
      sections.push(`VERBATIM VIDEO TRANSCRIPT (CAPTIONS):\n${transcript}`);
    } else {
      sections.push(
        'VERBATIM VIDEO TRANSCRIPT: (No captions/subtitles exposed by YouTube for this video right now — ground any visual answer in the attached live screenshot frame and description above.)'
      );
    }

    const comments = Array.from(document.querySelectorAll('ytd-comment-thread-renderer #content-text'))
      .slice(0, 8)
      .map((el) => `- ${el.textContent?.replace(/\s+/g, ' ').trim().slice(0, 220) ?? ''}`)
      .filter((line) => line.length > 2);
    if (comments.length > 0) {
      sections.push(`TOP VISIBLE COMMENTS:\n${comments.join('\n')}`);
    }
  }

function collectPlaylistItemsFromObject(
  node: unknown,
  out: Array<{ title: string; href: string }>,
  seen: Set<string>
): void {
  if (!node || typeof node !== 'object' || out.length >= 300) return;
  if (Array.isArray(node)) {
    for (const item of node) {
      collectPlaylistItemsFromObject(item, out, seen);
      if (out.length >= 300) return;
    }
    return;
  }
  const obj = node as Record<string, unknown>;
  const pvr = (obj.playlistVideoRenderer ?? obj.playlistPanelVideoRenderer) as
    | {
        videoId?: unknown;
        title?: { runs?: Array<{ text?: string }>; simpleText?: string };
      }
    | undefined;
  if (pvr && typeof pvr.videoId === 'string' && pvr.videoId) {
    const title = (
      pvr.title?.simpleText ||
      (Array.isArray(pvr.title?.runs) ? pvr.title.runs.map((r) => r.text ?? '').join('') : '')
    )
      .replace(/\s+/g, ' ')
      .trim();
    const href = `https://www.youtube.com/watch?v=${encodeURIComponent(pvr.videoId)}`;
    if (title && !seen.has(pvr.videoId)) {
      seen.add(pvr.videoId);
      out.push({ title, href });
    }
  }
  for (const val of Object.values(obj)) {
    if (val && typeof val === 'object') {
      collectPlaylistItemsFromObject(val, out, seen);
      if (out.length >= 300) return;
    }
  }
}

  // Playlist videos (works both on /playlist, courses, and watch sidebar playlists)
  if (isPlaylist) {
    const listId = u.searchParams.get('list') ?? '';
    const plHeader = document.querySelector(
      'ytd-playlist-header-renderer, yt-page-header-renderer, yt-content-metadata-view-model'
    );
    const plHeaderText = (plHeader?.textContent ?? '').replace(/\s+/g, ' ').trim();
    const declaredCountMatch = plHeaderText.match(/\b(\d{1,4})\s+videos?\b/i);
    const declaredCount = declaredCountMatch?.[1] ? Number(declaredCountMatch[1]) : 0;
    const plTitle =
      document.querySelector(
        'ytd-playlist-header-renderer #title, yt-dynamic-sizing-formatted-string#container, h1.style-scope.ytd-playlist-header-renderer, h1#title, yt-page-header-view-model h1'
      )?.textContent?.replace(/\s+/g, ' ').trim() ||
      document.title.replace(/\s*-\s*YouTube$/i, '').trim();
    const plDesc =
      document.querySelector(
        'ytd-playlist-header-renderer #description, #description-inline-expander'
      )?.textContent?.replace(/\s+/g, ' ').trim().slice(0, 1200) || '';

    const domItems: Array<{ title: string; href: string }> = [];
    const seenIds = new Set<string>();
    for (const a of Array.from(
      document.querySelectorAll<HTMLAnchorElement>(
        'ytd-playlist-video-renderer a#video-title, ytd-playlist-panel-video-renderer a#wc-endpoint, a.yt-lockup-metadata-view-model__title, a.yt-lockup-metadata-view-model-wiz__title, ytd-rich-item-renderer a#video-title-link'
      )
    )) {
      const title = (a.getAttribute('title') || a.textContent || '').replace(/\s+/g, ' ').trim();
      const href = a.href ? (a.href.split('&index=')[0] ?? '') : '';
      if (!title || !href) continue;
      let vid = href;
      try {
        vid = new URL(href).searchParams.get('v') ?? href;
      } catch {
        vid = href;
      }
      if (!seenIds.has(vid)) {
        seenIds.add(vid);
        domItems.push({ title, href });
      }
      if (domItems.length >= 300) break;
    }

    // Fetch fresh playlist ytInitialData whenever DOM rows are missing or lazy-loaded below declared count
    // (YouTube typically hydrates only the first ~100 rows in a 131-video course/playlist!).
    const needsFullFetch = Boolean(
      listId && (domItems.length < 20 || (declaredCount > 0 && domItems.length < declaredCount))
    );
    if (needsFullFetch) {
      let initData: Record<string, unknown> | null = null;
      // Prefer fresh fetch when inline ytInitialData might be stale from an earlier SPA route
      try {
        const plRes = await fetch(
          `https://www.youtube.com/playlist?list=${encodeURIComponent(listId)}`,
          { credentials: 'include' }
        );
        if (plRes.ok) {
          const html = await plRes.text();
          initData = extractBalancedJson(html, 'ytInitialData =');
        }
      } catch {
        // fallback to inline script below
      }
      if (!initData) {
        for (const s of Array.from(document.querySelectorAll('script'))) {
          const txt = s.textContent ?? '';
          if (txt.includes('ytInitialData') && txt.includes('playlistVideoRenderer') && txt.includes(listId)) {
            initData = extractBalancedJson(txt, 'ytInitialData =');
            if (initData) break;
          }
        }
      }
      if (initData) {
        collectPlaylistItemsFromObject(initData, domItems, seenIds);
      }
    }

    if (plTitle || plDesc || domItems.length > 0) {
      const countLabel =
        declaredCount > domItems.length
          ? `${domItems.length}/${declaredCount}`
          : `${domItems.length}`;
      const header = [
        plTitle ? `YOUTUBE PLAYLIST: ${plTitle}` : '',
        plDesc ? `PLAYLIST DESCRIPTION:\n${plDesc}` : '',
        domItems.length > 0
          ? `PLAYLIST VIDEOS (${countLabel}):\n${domItems
              .map((it, idx) => `${idx + 1}. [${it.title}](${it.href})`)
              .join('\n')}`
          : '',
      ]
        .filter(Boolean)
        .join('\n\n');
      sections.push(header);
    }
  }

  return sections.join('\n\n');
}

export async function extractRichMediaContext(): Promise<string> {
  const host = location.hostname.toLowerCase();
  if (host.includes('youtube.com')) {
    return await extractYouTubeContext();
  }
  return '';
}
