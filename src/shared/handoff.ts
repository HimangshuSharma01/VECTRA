import type { DomSnapshot } from './types';

export type HumanHandoffKind = 'captcha' | 'two_factor';

export interface HumanHandoffSignal {
  kind: HumanHandoffKind;
  reason: string;
  targetId?: number;
}

const CAPTCHA_ELEMENT_RE =
  /\b(recaptcha|hcaptcha|turnstile|i'?m not a robot|verify you are human|human verification|security challenge)\b/i;

const CAPTCHA_PAGE_RE =
  /\b(verify you are human|i'?m not a robot|complete the captcha|checking your browser before accessing|just a moment\.\.\.)\b/i;

const TWO_FACTOR_RE =
  /\b(two[- ]factor|2[- ]step verification|enter the (?:6[- ]digit |verification |security |one[- ]time )?code|authenticator app|check your phone)\b/i;

/**
 * Safely detects anti-bot CAPTCHA gates and 2FA/OTP walls so VECTRA pauses and hands
 * control cleanly back to the human user (NEVER attempting to solve or bypass challenges).
 */
export function detectHumanHandoff(snapshot: DomSnapshot): HumanHandoffSignal | null {
  const titleAndUrl = `${snapshot.title} ${snapshot.url}`.toLowerCase();

  // Check interactive elements first (high precision, avoids false positives from blog articles mentioning "captcha")
  for (const el of snapshot.elements) {
    const meta = `${el.ariaLabel ?? ''} ${el.text} ${el.placeholder ?? ''} ${el.name ?? ''}`;
    if (CAPTCHA_ELEMENT_RE.test(meta)) {
      return {
        kind: 'captcha',
        reason:
          'Human verification (CAPTCHA) detected. Complete it manually in the browser, then click Continue.',
        targetId: el.id,
      };
    }
  }

  // Only trigger text-level CAPTCHA pause when the page itself is a short interstitial challenge page
  const excerpt = snapshot.pageTextExcerpt.trim();
  if (excerpt.length < 480 && (CAPTCHA_PAGE_RE.test(excerpt) || CAPTCHA_PAGE_RE.test(titleAndUrl))) {
    return {
      kind: 'captcha',
      reason:
        'Human verification (CAPTCHA) gate detected. Please complete it directly in the tab, then click Continue.',
    };
  }

  // Check explicit 2FA/OTP input fields (high precision)
  const otpInput = snapshot.elements.find((el) => {
    if (el.tag !== 'input') return false;
    const hint = `${el.ariaLabel ?? ''} ${el.placeholder ?? ''} ${el.name ?? ''}`.toLowerCase();
    return /\b(otp|totp|2fa|verification.?code|one.?time|security.?code)\b/.test(hint);
  });
  if (otpInput && TWO_FACTOR_RE.test(`${excerpt} ${snapshot.title}`)) {
    return {
      kind: 'two_factor',
      reason:
        'Two-factor / OTP verification detected. Enter your code manually (VECTRA keeps it masked), then click Continue.',
      targetId: otpInput.id,
    };
  }

  return null;
}
