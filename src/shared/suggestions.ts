import type { AgentMode } from './types';

export interface SuggestionOption {
  label: string;
  action: 'prompt' | 'preset' | 'focus_input' | 'dismiss';
  presetAction?: 'p-vs-np' | 'ml-types' | 'system-arch' | 'solve_maze';
  primary?: boolean;
  mode?: AgentMode;
  prompt?: string;
}

export interface ProactiveSuggestion {
  /** Stable per-app key used to remember session dismissals */
  key: string;
  badge: string;
  question: string;
  options: SuggestionOption[];
}

const SELF_AND_NO: SuggestionOption[] = [
  { label: "I'll write or say it myself", action: 'focus_input' },
  { label: 'No', action: 'dismiss' },
];

/**
 * Zero-latency, zero-token context matcher that offers predefined Drive/Guide
 * next-step options based on the currently open website (e.g. Google Colab,
 * Excalidraw, Google Docs, Gmail, WhatsApp Web, GitHub, coding IDEs, YouTube).
 */
export function getProactiveSuggestion(url?: string | null): ProactiveSuggestion | null {
  if (!url) return null;
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  const host = parsed.hostname.toLowerCase();
  const path = parsed.pathname.toLowerCase();
  const search = parsed.search.toLowerCase();

  if (host === 'colab.research.google.com') {
    return {
      key: 'colab',
      badge: 'Google Colab',
      question: 'Do you want VECTRA to build or help with this notebook?',
      options: [
        {
          label: 'Yes, build it',
          action: 'prompt',
          primary: true,
          mode: 'drive',
          prompt:
            'Inspect this Google Colab notebook and build the solution step-by-step in the active code cell.',
        },
        {
          label: 'Explain / fix errors',
          action: 'prompt',
          mode: 'guide',
          prompt:
            'Inspect this Google Colab notebook, highlight any error or next cell to edit, and explain how to fix it.',
        },
        ...SELF_AND_NO,
      ],
    };
  }

  if (host.includes('excalidraw.com')) {
    return {
      key: 'excalidraw',
      badge: 'Excalidraw',
      question: 'Want VECTRA to drop an editable diagram directly onto this canvas?',
      options: [
        {
          label: 'ML Types flowchart',
          action: 'preset',
          presetAction: 'ml-types',
          primary: true,
        },
        {
          label: 'P vs NP Venn',
          action: 'preset',
          presetAction: 'p-vs-np',
        },
        {
          label: 'VECTRA Architecture',
          action: 'preset',
          presetAction: 'system-arch',
        },
        ...SELF_AND_NO,
      ],
    };
  }

  if (host === 'docs.google.com' && path.startsWith('/document')) {
    const isHome = path === '/document' || path === '/document/' || /^\/document\/u\/\d+\/?$/.test(path);
    return {
      key: isHome ? 'gdocs-home' : 'gdocs-doc',
      badge: 'Google Docs',
      question: isHome
        ? 'Want to open a recent document or start a new one?'
        : 'What should VECTRA do with this document?',
      options: isHome
        ? [
            {
              label: 'Open first recent doc',
              action: 'prompt',
              primary: true,
              mode: 'drive',
              prompt: 'Open the first document under Recent documents.',
            },
            {
              label: 'Create blank doc',
              action: 'prompt',
              mode: 'drive',
              prompt: 'Open https://docs.new to create a new blank document.',
            },
            ...SELF_AND_NO,
          ]
        : [
            {
              label: 'Solve visible maze',
              action: 'preset',
              presetAction: 'solve_maze',
              primary: true,
            },
            {
              label: 'Scroll down',
              action: 'prompt',
              mode: 'drive',
              prompt: 'Scroll down the document.',
            },
            ...SELF_AND_NO,
          ],
    };
  }

  if (host === 'mail.google.com') {
    return {
      key: 'gmail',
      badge: 'Gmail',
      question: 'Want VECTRA to help draft an email or locate details?',
      options: [
        {
          label: 'Compose email',
          action: 'prompt',
          primary: true,
          mode: 'drive',
          prompt: 'Click Compose to start a new email draft and wait for my recipient and message.',
        },
        {
          label: 'Guide visible controls',
          action: 'prompt',
          mode: 'guide',
          prompt: 'Guide me through the main buttons visible on this Gmail screen using highlights.',
        },
        ...SELF_AND_NO,
      ],
    };
  }

  if (host === 'web.whatsapp.com') {
    return {
      key: 'whatsapp',
      badge: 'WhatsApp Web',
      question: 'Want to search a contact or draft a message?',
      options: [
        {
          label: 'Find a chat',
          action: 'prompt',
          primary: true,
          mode: 'drive',
          prompt: 'Focus the Search or start a new chat box and wait for the name I want to search.',
        },
        ...SELF_AND_NO,
      ],
    };
  }

  if (
    host.includes('leetcode.com') ||
    host.includes('geeksforgeeks.org') ||
    host.includes('hackerrank.com') ||
    host.includes('kaggle.com') ||
    host.includes('codepen.io') ||
    host.includes('stackblitz.com')
  ) {
    return {
      key: `ide:${host}`,
      badge: 'Code Workspace',
      question: 'Do you want VECTRA to write the solution in the editor?',
      options: [
        {
          label: 'Yes, write & run',
          action: 'prompt',
          primary: true,
          mode: 'drive',
          prompt:
            'Read the problem on this page, write the complete solution inside the code editor (not the search bar), verify it appears, and run it.',
        },
        {
          label: 'Guide me (hints only)',
          action: 'prompt',
          mode: 'guide',
          prompt:
            'Highlight the code editor and run button on this page and give me a concise hint without writing the answer.',
        },
        ...SELF_AND_NO,
      ],
    };
  }

  if (host === 'github.com') {
    return {
      key: 'github',
      badge: 'GitHub',
      question: 'Want a quick walkthrough or repo summary?',
      options: [
        {
          label: 'Summarize this page',
          action: 'prompt',
          primary: true,
          mode: 'guide',
          prompt: 'Summarize what this GitHub page shows and highlight the most important button or file.',
        },
        ...SELF_AND_NO,
      ],
    };
  }

  if (host.includes('youtube.com') && path === '/watch') {
    return {
      key: 'youtube-watch',
      badge: 'YouTube',
      question: 'Want notes in Google Docs or a quick control guide?',
      options: [
        {
          label: 'Notes -> Google Docs',
          action: 'prompt',
          primary: true,
          mode: 'drive',
          prompt:
            'Take structured notes from what is visible on this YouTube page, save them, open https://docs.new, split screen, and write the notes in the document.',
        },
        {
          label: 'Explain player icons',
          action: 'prompt',
          mode: 'guide',
          prompt: 'Guide me through the main YouTube player controls with crisp arrows and labels.',
        },
        ...SELF_AND_NO,
      ],
    };
  }

  if (host.includes('google.') && path === '/search' && (search.includes('tbm=isch') || search.includes('udm=2'))) {
    return {
      key: 'google-images',
      badge: 'Google Images',
      question: 'Want VECTRA to open a result or solve a visible maze?',
      options: [
        {
          label: 'Solve visible maze',
          action: 'preset',
          presetAction: 'solve_maze',
          primary: true,
        },
        {
          label: 'Open first image',
          action: 'prompt',
          mode: 'drive',
          prompt: 'Click the first image result to open it larger.',
        },
        ...SELF_AND_NO,
      ],
    };
  }

  return null;
}
