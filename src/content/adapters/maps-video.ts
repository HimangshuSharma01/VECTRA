import {
  dispatchFullMouseClick,
  type MinimalElement,
} from '../../shared/recipient-dom';
import type { ActionExecResult } from '../../shared/types';
import { visualGuide } from '../cursor';
import { markAgentAction } from './dom-primitives';

const VIDEO_FS_STYLE_ID = 'vectra-video-fs-style';
let videoFsEscWired = false;

export function getFullscreenVideoHost(): HTMLElement | null {
  const yt = document.querySelector<HTMLElement>('#movie_player, .html5-video-player');
  if (yt) return yt;
  const videos = Array.from(document.querySelectorAll<HTMLVideoElement>('video'))
    .filter((v) => {
      const r = v.getBoundingClientRect();
      return r.width >= 180 && r.height >= 100;
    })
    .sort((a, b) => {
      const ra = a.getBoundingClientRect();
      const rb = b.getBoundingClientRect();
      return rb.width * rb.height - ra.width * ra.height;
    });
  const best = videos[0];
  if (!best) return null;
  return (best.closest('[data-a-target="video-player"], .video-player, .vp-video-wrapper') as HTMLElement | null) ?? best;
}

export function exitVideoViewportFullscreen(): boolean {
  const hadStyle = Boolean(document.getElementById(VIDEO_FS_STYLE_ID));
  document.getElementById(VIDEO_FS_STYLE_ID)?.remove();
  document.querySelectorAll('[data-vectra-video-fs]').forEach((el) => {
    el.removeAttribute('data-vectra-video-fs');
  });
  return hadStyle;
}

export function setVideoViewportFullscreen(mode: 'enter' | 'exit' | 'toggle'): {
  ok: boolean;
  active: boolean;
  message: string;
} {
  const currentlyActive = Boolean(document.getElementById(VIDEO_FS_STYLE_ID));
  const wantEnter = mode === 'enter' ? true : mode === 'exit' ? false : !currentlyActive;
  if (!wantEnter) {
    exitVideoViewportFullscreen();
    return { ok: true, active: false, message: 'Exited video full screen (vectra-fs:off)' };
  }
  const host = getFullscreenVideoHost();
  if (!host) {
    return { ok: false, active: false, message: 'No video player found on this page.' };
  }
  exitVideoViewportFullscreen();
  host.setAttribute('data-vectra-video-fs', '1');
  const style = document.createElement('style');
  style.id = VIDEO_FS_STYLE_ID;
  style.textContent = `
    html, body { overflow: hidden !important; }
    ytd-masthead, #masthead-container, #secondary, #below, tp-yt-app-drawer, #guide { display: none !important; }
    [data-vectra-video-fs="1"] {
      position: fixed !important;
      inset: 0 !important;
      width: 100vw !important;
      height: 100vh !important;
      max-width: none !important;
      max-height: none !important;
      margin: 0 !important;
      padding: 0 !important;
      z-index: 2147483640 !important;
      background: #000000 !important;
    }
    [data-vectra-video-fs="1"] .html5-video-container,
    [data-vectra-video-fs="1"] video,
    video[data-vectra-video-fs="1"] {
      width: 100vw !important;
      height: 100vh !important;
      left: 0 !important;
      top: 0 !important;
      object-fit: contain !important;
    }
  `;
  document.documentElement.appendChild(style);
  if (!videoFsEscWired) {
    videoFsEscWired = true;
    window.addEventListener(
      'keydown',
      (ev) => {
        if (ev.isTrusted && ev.key === 'Escape' && document.getElementById(VIDEO_FS_STYLE_ID)) {
          exitVideoViewportFullscreen();
        }
      },
      true
    );
  }
  return { ok: true, active: true, message: 'Entered video full screen (vectra-fs:on)' };
}

export function isMapPage(): boolean {
  return (
    /(?:^|\.)google\.[a-z.]+\/maps|maps\.google\.|openstreetmap\.org/i.test(location.href) ||
    Boolean(document.querySelector('#widget-zoom-in, .leaflet-control-zoom-in, .mapboxgl-ctrl-zoom-in'))
  );
}

export async function clickMapZoomButton(
  direction: 'in' | 'out' | 'reset' | 'fit' | 'selection' | undefined
): Promise<ActionExecResult | null> {
  if (!isMapPage() || (direction !== 'in' && direction !== 'out' && direction !== undefined)) {
    return null;
  }
  const isOut = direction === 'out';
  const sel = isOut
    ? '#widget-zoom-out, button[aria-label*="Zoom out" i], .leaflet-control-zoom-out, .mapboxgl-ctrl-zoom-out'
    : '#widget-zoom-in, button[aria-label*="Zoom in" i], .leaflet-control-zoom-in, .mapboxgl-ctrl-zoom-in';
  const btn = document.querySelector<HTMLElement>(sel);
  if (!btn) return null;
  const r = btn.getBoundingClientRect();
  if (r.width <= 0 || r.height <= 0) return null;
  await visualGuide.moveTo(r.left + r.width / 2, r.top + r.height / 2, isOut ? 'Zoom out' : 'Zoom in');
  markAgentAction();
  dispatchFullMouseClick(btn as unknown as MinimalElement);
  return {
    ok: true,
    message: `Clicked map ${isOut ? 'Zoom out (-)' : 'Zoom in (+)'} button`,
  };
}
