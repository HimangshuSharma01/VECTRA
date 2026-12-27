// Detects when a sensitive OTP / 2FA / password / credit-card / phone-login field is active
// so Gemini Live Duplex audio streaming can auto-pause before raw mic audio leaves the device.

import type { DomSnapshot } from './types';

export interface SensitiveAudioCheck {
  shouldPauseAudio: boolean;
  reason?: string;
  fieldHint?: string;
}

const STRONG_FIELD_RE =
  /\b(otp|one[- ]time|verification code|security code|2fa|mfa|passcode|password|passwd|cvv|cvc|card number|credit card|pin code|enter pin)\b/i;

const PHONE_LOGIN_RE =
  /\b(phone(?: number)?|mobile(?: number)?|whatsapp number|tel)\b/i;

const LOGIN_PAGE_RE =
  /\b(sign[\s-]?in|log[\s-]?in|verify|verification|authenticate|two[- ]factor|2fa|otp|checkout|payment)\b/i;

export function detectSensitiveFieldForAudio(snapshot: DomSnapshot): SensitiveAudioCheck {
  const pageHint = `${snapshot.title} ${snapshot.url} ${snapshot.pageTextExcerpt.slice(0, 600)}`;
  const isLoginOrVerifyPage = LOGIN_PAGE_RE.test(pageHint);

  for (const el of snapshot.elements) {
    const isInput =
      el.tag === 'input' ||
      el.tag === 'textarea' ||
      el.role === 'textbox' ||
      el.editable;
    if (!isInput) continue;

    const hint = [el.type, el.ariaLabel, el.placeholder, el.name, el.text]
      .filter(Boolean)
      .join(' ');

    if (el.sensitive || el.type === 'password' || STRONG_FIELD_RE.test(hint)) {
      return {
        shouldPauseAudio: true,
        reason: 'Live mic paused for privacy (password / OTP / payment field active)',
        fieldHint: (el.ariaLabel || el.placeholder || el.name || el.type || 'sensitive field').slice(0, 48),
      };
    }

    if ((el.type === 'tel' || PHONE_LOGIN_RE.test(hint)) && isLoginOrVerifyPage) {
      return {
        shouldPauseAudio: true,
        reason: 'Live mic paused for privacy (phone login field active)',
        fieldHint: (el.ariaLabel || el.placeholder || el.name || 'phone field').slice(0, 48),
      };
    }
  }

  return { shouldPauseAudio: false };
}
