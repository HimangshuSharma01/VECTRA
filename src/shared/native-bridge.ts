// Optional client bridge for an external OS companion helper (Chrome Native Messaging).
// Gracefully degrades to { available: false } whenever no companion helper is installed,
// so VECTRA keeps zero mandatory OS permissions or background daemons.

export const NATIVE_HELPER_HOST = 'ai.vectra.companion';

export type NativeHelperRequest =
  | { op: 'ping' }
  | { op: 'os_key'; key: string; modifiers?: string[] }
  | { op: 'clipboard_read' }
  | { op: 'clipboard_write'; text: string }
  | { op: 'open_path'; path: string };

export interface NativeHelperResponse {
  available: boolean;
  ok: boolean;
  message?: string;
  data?: unknown;
}

export async function callNativeCompanion(
  req: NativeHelperRequest
): Promise<NativeHelperResponse> {
  const sendNative = chrome?.runtime?.sendNativeMessage;
  if (typeof sendNative !== 'function') {
    return {
      available: false,
      ok: false,
      message: 'Native messaging API unavailable (optional companion not installed).',
    };
  }
  try {
    const resp = (await sendNative(NATIVE_HELPER_HOST, req)) as {
      ok?: boolean;
      message?: string;
      data?: unknown;
    } | null;
    if (!resp) {
      return { available: false, ok: false, message: 'No response from native companion.' };
    }
    return {
      available: true,
      ok: Boolean(resp.ok),
      message: resp.message,
      data: resp.data,
    };
  } catch {
    return {
      available: false,
      ok: false,
      message: 'Optional VECTRA native companion helper is not installed.',
    };
  }
}
