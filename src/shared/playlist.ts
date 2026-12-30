// Pure helpers for YouTube playlist URL detection, full-list indexing, ML/CS acronym expansion,
// and finding videos anywhere in a playlist (above/below viewport or beyond lazy-loaded DOM rows).

export interface PlaylistIndexItem {
  index: number;
  title: string;
  href: string;
}

const ACRONYM_ALIASES: Record<string, string[]> = {
  mse: ['mean squared error', 'mean square error', 'squared error', 'cost function', 'loss function'],
  mae: ['mean absolute error', 'absolute error'],
  rmse: ['root mean squared error', 'root mean square error'],
  r2: ['r squared', 'r-squared', 'coefficient of determination'],
  knn: ['k nearest neighbor', 'k-nearest neighbor', 'k nearest neighbours', 'knn'],
  svm: ['support vector machine', 'support vector'],
  pca: ['principal component analysis'],
  cnn: ['convolutional neural network', 'convnet'],
  rnn: ['recurrent neural network'],
  lstm: ['long short term memory', 'long short-term memory'],
  ann: ['artificial neural network'],
  nlp: ['natural language processing'],
  gd: ['gradient descent'],
  sgd: ['stochastic gradient descent'],
  eda: ['exploratory data analysis'],
  roc: ['roc curve', 'auc'],
  auc: ['area under curve', 'roc'],
  lr: ['linear regression', 'logistic regression'],
};

const STOP_WORDS = new Set([
  'the', 'and', 'for', 'with', 'that', 'this', 'from', 'into', 'have', 'does', 'exist',
  'exists', 'there', 'here', 'playlist', 'video', 'videos', 'course', 'show', 'find',
  'search', 'look', 'check', 'whether', 'please', 'can', 'you', 'could', 'scroll',
  'down', 'up', 'everywhere', 'list', 'open', 'click', 'play', 'titled', 'called',
  'named', 'where', 'what', 'about', 'all', 'not', 'are', 'was', 'were', 'then',
  'tell', 'give', 'result', 'results', 'explained', 'hindi', 'english', 'tutorial',
  'part', 'one', 'two', 'using', 'how', 'make', 'get',
]);

export function isYouTubePlaylistUrl(url?: string): boolean {
  if (!url) return false;
  try {
    const u = new URL(url);
    if (!/(?:^|\.)youtube\.com$/i.test(u.hostname)) return false;
    return u.pathname.startsWith('/playlist') || Boolean(u.searchParams.get('list'));
  } catch {
    return false;
  }
}

export function parseDeclaredPlaylistCount(headerText: string): number | null {
  const m = headerText.match(/\b(\d{1,4})\s+videos?\b/i);
  if (!m?.[1]) return null;
  const n = Number(m[1]);
  return Number.isFinite(n) && n > 0 ? n : null;
}

export function parsePlaylistMarkdownLines(richMediaText: string): PlaylistIndexItem[] {
  const items: PlaylistIndexItem[] = [];
  const lineRe = /^(\d{1,4})\.\s+\[([^\]]+)\]\((https:\/\/www\.youtube\.com\/watch\?[^)\s]+)\)/gm;
  let m: RegExpExecArray | null;
  while ((m = lineRe.exec(richMediaText)) !== null) {
    const idx = Number(m[1]);
    const title = (m[2] ?? '').trim();
    const href = (m[3] ?? '').trim();
    if (Number.isFinite(idx) && title && href) {
      items.push({ index: idx, title, href });
    }
  }
  return items;
}

export function extractGoalQueryTerms(goal: string): {
  exactPhrases: string[];
  tokens: string[];
  expandedPhrases: string[];
} {
  const exactPhrases: string[] = [];
  const quotedRe = /['"]([^'"]{2,80})['"]/g;
  let qm: RegExpExecArray | null;
  while ((qm = quotedRe.exec(goal)) !== null) {
    const p = (qm[1] ?? '').trim().toLowerCase();
    if (p) exactPhrases.push(p);
  }

  const rawTokens = goal
    .toLowerCase()
    .replace(/[^a-z0-9+\s-]/g, ' ')
    .split(/\s+/)
    .map((t) => t.trim())
    .filter((t) => t.length >= 2 && !STOP_WORDS.has(t));

  const tokens = Array.from(new Set(rawTokens));
  const expanded = new Set<string>();
  for (const tok of tokens) {
    const aliases = ACRONYM_ALIASES[tok];
    if (aliases) {
      for (const a of aliases) expanded.add(a);
    }
  }
  return {
    exactPhrases,
    tokens,
    expandedPhrases: Array.from(expanded),
  };
}

export function findPlaylistMatches(
  items: PlaylistIndexItem[],
  goal: string,
  maxResults = 10
): Array<PlaylistIndexItem & { score: number; matchedBy: string }> {
  if (!items.length || !goal.trim()) return [];
  const { exactPhrases, tokens, expandedPhrases } = extractGoalQueryTerms(goal);
  if (!exactPhrases.length && !tokens.length && !expandedPhrases.length) return [];

  const scored: Array<PlaylistIndexItem & { score: number; matchedBy: string }> = [];
  for (const item of items) {
    const tLow = item.title.toLowerCase();
    let score = 0;
    const reasons: string[] = [];

    for (const phrase of exactPhrases) {
      if (tLow.includes(phrase)) {
        score += 120;
        reasons.push(`"${phrase}"`);
      } else {
        const pWords = phrase.split(/\s+/).filter((w) => w.length >= 3 && !STOP_WORDS.has(w));
        const hits = pWords.filter((w) => tLow.includes(w));
        if (hits.length > 0 && hits.length === pWords.length) {
          score += 80;
          reasons.push(hits.join(' '));
        } else if (hits.length >= 2) {
          score += hits.length * 18;
          reasons.push(hits.join('+'));
        }
      }
    }

    for (const tok of tokens) {
      const re = tok.length <= 4 ? new RegExp(`\\b${tok.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i') : null;
      const hit = re ? re.test(tLow) : tLow.includes(tok);
      if (hit) {
        score += tok.length <= 4 ? 42 : 28;
        reasons.push(tok.toUpperCase());
      }
    }

    for (const alias of expandedPhrases) {
      if (tLow.includes(alias)) {
        score += 55;
        reasons.push(alias);
      }
    }

    if (score >= 28) {
      scored.push({
        ...item,
        score,
        matchedBy: Array.from(new Set(reasons)).slice(0, 3).join(', '),
      });
    }
  }

  return scored.sort((a, b) => b.score - a.score || a.index - b.index).slice(0, maxResults);
}

/**
 * Formats a compact, grounded playlist search supplement for Drive/Guide execution loops so
 * VECTRA sees matching videos anywhere in the full playlist (even off-screen or >100 items)
 * instead of blind-scrolling and falsely claiming a video is missing.
 */
export function buildPlaylistPromptSupplement(richMediaText: string, goal: string): string {
  if (!richMediaText.trim()) return '';
  const items = parsePlaylistMarkdownLines(richMediaText);
  if (!items.length) return '';

  const totalMatch = richMediaText.match(/PLAYLIST VIDEOS\s*\((\d+)(?:\s*\/\s*(\d+))?\)/i);
  const loadedCount = Number(totalMatch?.[1] ?? items.length);
  const declaredCount = Number(totalMatch?.[2] ?? loadedCount);
  const matches = findPlaylistMatches(items, goal, 8);

  const lines: string[] = [
    `FULL YOUTUBE PLAYLIST INDEX (${loadedCount}${declaredCount > loadedCount ? `/${declaredCount}` : ''} videos loaded — covers off-screen rows above & below viewport):`,
  ];
  if (matches.length > 0) {
    lines.push('TOP MATCHES FOR CURRENT GOAL:');
    for (const m of matches) {
      lines.push(`  #${m.index}. ${m.title} (${m.href}) [matched: ${m.matchedBy}]`);
    }
    lines.push(
      'TIP: If the desired video is listed above, click/find_text it or navigate directly to its URL instead of blind scrolling.'
    );
  } else {
    lines.push(
      `EXACT/ACRONYM MATCHES: None found in the ${loadedCount} loaded playlist title(s). Check the compact title list below before concluding it is missing.`
    );
  }

  const maxTitles = matches.length > 0 ? 40 : 140;
  lines.push(
    `ALL LOADED TITLES (${Math.min(items.length, maxTitles)}/${items.length}):`,
    ...items.slice(0, maxTitles).map((it) => `${it.index}. ${it.title.slice(0, 95)}`)
  );
  return lines.join('\n').slice(0, 6500);
}
