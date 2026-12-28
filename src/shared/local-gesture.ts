// Pure on-device MediaPipe Tasks Vision gesture mapping + stability debouncer.
// Zero network calls, <50ms inference, zero RPM pressure on Gemini Live.

import type { GestureKind } from './gesture-control';

export interface HandLandmark {
  x: number;
  y: number;
  z?: number;
}

const MEDIAPIPE_CATEGORY_MAP: Record<string, GestureKind> = {
  Thumb_Up: 'thumbs_up',
  Thumb_Down: 'thumbs_down',
  Victory: 'victory',
  Open_Palm: 'open_palm',
  Closed_Fist: 'fist',
  Pointing_Up: 'pointing_up',
};

function dist2d(a: HandLandmark, b: HandLandmark): number {
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  return Math.hypot(dx, dy);
}

/**
 * Detects an "OK" sign directly from MediaPipe's 21 hand landmarks:
 * thumb tip (#4) pinched close to index tip (#8) relative to palm size,
 * while middle (#12), ring (#16), and pinky (#20) tips stay extended above their PIP joints.
 */
export function isOkSignFromLandmarks(landmarks?: HandLandmark[] | null): boolean {
  if (!landmarks || landmarks.length < 21) return false;
  const wrist = landmarks[0]!;
  const middleMcp = landmarks[9]!;
  const palmSize = dist2d(wrist, middleMcp);
  if (palmSize < 0.04) return false;

  const pinchRatio = dist2d(landmarks[4]!, landmarks[8]!) / palmSize;
  if (pinchRatio > 0.42) return false;

  const middleExt = dist2d(landmarks[12]!, wrist) > dist2d(landmarks[10]!, wrist) * 1.08;
  const ringExt = dist2d(landmarks[16]!, wrist) > dist2d(landmarks[14]!, wrist) * 1.05;
  const pinkyExt = dist2d(landmarks[20]!, wrist) > dist2d(landmarks[18]!, wrist) * 1.05;
  return middleExt && ringExt && pinkyExt;
}

export function mapMediaPipeGestureToKind(
  categoryName: string | null | undefined,
  score: number,
  landmarks?: HandLandmark[] | null,
  minConfidence = 0.62
): { gesture: GestureKind; confidence: number } | null {
  if (isOkSignFromLandmarks(landmarks)) {
    return { gesture: 'ok_sign', confidence: Math.max(0.8, score || 0.8) };
  }
  if (!categoryName || score < minConfidence) return null;
  const mapped = MEDIAPIPE_CATEGORY_MAP[categoryName];
  if (!mapped) return null;
  return { gesture: mapped, confidence: Math.max(0, Math.min(1, score)) };
}

/**
 * Requires N consecutive frames showing the same gesture within windowMs before emitting,
 * and enforces cooldownMs before the same gesture can re-trigger (prevents accidental double-fires).
 */
export class GestureStabilityDebouncer {
  private lastSeen: GestureKind | null = null;
  private streak = 0;
  private lastSeenAt = 0;
  private lastTriggeredGesture: GestureKind | null = null;
  private lastTriggeredAt = 0;

  constructor(
    private requiredFrames = 2,
    private maxGapMs = 850,
    private cooldownMs = 2800
  ) {}

  push(gesture: GestureKind | null, now = Date.now()): GestureKind | null {
    if (!gesture) {
      if (now - this.lastSeenAt > this.maxGapMs) {
        this.lastSeen = null;
        this.streak = 0;
      }
      return null;
    }
    if (this.lastSeen === gesture && now - this.lastSeenAt <= this.maxGapMs) {
      this.streak += 1;
    } else {
      this.lastSeen = gesture;
      this.streak = 1;
    }
    this.lastSeenAt = now;

    if (this.streak < this.requiredFrames) return null;
    if (
      this.lastTriggeredGesture === gesture &&
      now - this.lastTriggeredAt < this.cooldownMs
    ) {
      return null;
    }
    this.lastTriggeredGesture = gesture;
    this.lastTriggeredAt = now;
    this.streak = 0;
    return gesture;
  }

  reset(): void {
    this.lastSeen = null;
    this.streak = 0;
    this.lastSeenAt = 0;
    this.lastTriggeredGesture = null;
    this.lastTriggeredAt = 0;
  }
}
