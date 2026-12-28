// MAIN-world code editor bridge using MV3's existing "scripting" permission.
// Lets VECTRA read the complete untruncated buffer (even lines virtualized off-screen in Monaco)
// and atomically replace code in Monaco (LeetCode), Ace (GeeksforGeeks), CodeMirror 6, and
// CodeMirror 5 without untrusted Ctrl+A/Backspace dropping code inside existing starter code.

export interface EditorReadResult {
  found: boolean;
  kind?: string;
  code?: string;
  language?: string;
}

export interface EditorWriteResult {
  ok: boolean;
  kind?: string;
  length?: number;
  message?: string;
}

export async function readMainWorldCodeEditor(tabId: number): Promise<EditorReadResult> {
  try {
    const results = await chrome.scripting.executeScript({
      target: { tabId },
      world: 'MAIN',
      func: (): EditorReadResult => {
        const w = window as unknown as {
          monaco?: {
            editor?: {
              getEditors?: () => Array<{
                getDomNode?: () => HTMLElement | null;
                hasTextFocus?: () => boolean;
                getModel?: () => {
                  getValue?: () => string;
                  getLanguageId?: () => string;
                } | null;
              }>;
              getModels?: () => Array<{
                getValue?: () => string;
                getLanguageId?: () => string;
              }>;
            };
          };
          ace?: {
            edit?: (el: Element) => { getValue?: () => string; session?: { getMode?: () => { $id?: string } } };
          };
        };

        // 1. Monaco Editor (LeetCode, VS Code Web, HackerRank, etc.)
        const monacoEditors = w.monaco?.editor?.getEditors?.() ?? [];
        if (monacoEditors.length > 0) {
          let best = monacoEditors[0] ?? null;
          let bestScore = -1;
          for (const ed of monacoEditors) {
            const node = ed.getDomNode?.();
            const r = node?.getBoundingClientRect();
            const area = r && r.width > 80 && r.height > 60 ? r.width * r.height : 0;
            const focusBoost = ed.hasTextFocus?.() ? 1_000_000 : 0;
            const score = area + focusBoost;
            if (score > bestScore && ed.getModel?.()) {
              bestScore = score;
              best = ed;
            }
          }
          const model = best?.getModel?.();
          if (model?.getValue) {
            return {
              found: true,
              kind: 'Monaco',
              code: model.getValue(),
              language: model.getLanguageId?.(),
            };
          }
        }
        const monacoModels = w.monaco?.editor?.getModels?.() ?? [];
        if (monacoModels.length > 0 && monacoModels[0]?.getValue) {
          return {
            found: true,
            kind: 'Monaco',
            code: monacoModels[0].getValue(),
            language: monacoModels[0].getLanguageId?.(),
          };
        }

        // 2. CodeMirror 6
        const cm6Els = Array.from(document.querySelectorAll<HTMLElement>('.cm-editor'));
        for (const el of cm6Els) {
          const r = el.getBoundingClientRect();
          if (r.width < 100 || r.height < 60) continue;
          const content = el.querySelector('.cm-content') as unknown as {
            cmView?: { view?: { state?: { doc?: { toString: () => string } } } };
          } | null;
          const view =
            content?.cmView?.view ??
            (el as unknown as { cmView?: { view?: { state?: { doc?: { toString: () => string } } } } })
              .cmView?.view;
          const docStr = view?.state?.doc?.toString();
          if (typeof docStr === 'string') {
            return { found: true, kind: 'CodeMirror 6', code: docStr };
          }
        }

        // 3. Ace Editor
        const aceEls = Array.from(document.querySelectorAll<HTMLElement>('.ace_editor'));
        for (const el of aceEls) {
          const r = el.getBoundingClientRect();
          if (r.width < 100 || r.height < 60) continue;
          const envEd = (el as unknown as { env?: { editor?: { getValue?: () => string; session?: { getMode?: () => { $id?: string } } } } }).env?.editor;
          const ed = envEd ?? w.ace?.edit?.(el);
          if (ed?.getValue) {
            const modeId = ed.session?.getMode?.()?.$id;
            return {
              found: true,
              kind: 'Ace',
              code: ed.getValue(),
              language: modeId ? modeId.split('/').pop() : undefined,
            };
          }
        }

        // 4. CodeMirror 5
        const cm5Els = Array.from(document.querySelectorAll<HTMLElement>('.CodeMirror'));
        for (const el of cm5Els) {
          const cm = (el as unknown as { CodeMirror?: { getValue?: () => string } }).CodeMirror;
          if (cm?.getValue) {
            return { found: true, kind: 'CodeMirror', code: cm.getValue() };
          }
        }

        return { found: false };
      },
    });
    return results[0]?.result ?? { found: false };
  } catch {
    return { found: false };
  }
}

export async function writeMainWorldCodeEditor(
  tabId: number,
  code: string,
  clear: boolean
): Promise<EditorWriteResult> {
  try {
    const results = await chrome.scripting.executeScript({
      target: { tabId },
      world: 'MAIN',
      args: [code, clear],
      func: (text: string, shouldClear: boolean): EditorWriteResult => {
        const w = window as unknown as {
          monaco?: {
            editor?: {
              getEditors?: () => Array<{
                getDomNode?: () => HTMLElement | null;
                hasTextFocus?: () => boolean;
                focus?: () => void;
                executeEdits?: (
                  source: string,
                  edits: Array<{
                    range: unknown;
                    text: string;
                    forceMoveMarkers?: boolean;
                  }>
                ) => boolean;
                getModel?: () => {
                  getValue?: () => string;
                  setValue?: (v: string) => void;
                  getFullModelRange?: () => unknown;
                  pushStackElement?: () => void;
                } | null;
              }>;
              getModels?: () => Array<{
                getValue?: () => string;
                setValue?: (v: string) => void;
                getFullModelRange?: () => unknown;
                pushStackElement?: () => void;
              }>;
            };
          };
          ace?: {
            edit?: (el: Element) => {
              getValue?: () => string;
              setValue?: (v: string, cursorPos?: number) => void;
              focus?: () => void;
            };
          };
        };

        const norm = (s: string) => s.replace(/\r\n/g, '\n');
        const checkSnippet = norm(text)
          .split('\n')
          .map((l) => l.trim())
          .find((l) => l.length > 0 && !l.startsWith('//') && !l.startsWith('#'))
          ?.slice(0, 24) ?? '';

        // 1. Monaco Editor
        const monacoEditors = w.monaco?.editor?.getEditors?.() ?? [];
        if (monacoEditors.length > 0) {
          let best = monacoEditors[0] ?? null;
          let bestScore = -1;
          for (const ed of monacoEditors) {
            const node = ed.getDomNode?.();
            const r = node?.getBoundingClientRect();
            const area = r && r.width > 80 && r.height > 60 ? r.width * r.height : 0;
            const focusBoost = ed.hasTextFocus?.() ? 1_000_000 : 0;
            const score = area + focusBoost;
            if (score > bestScore && ed.getModel?.()) {
              bestScore = score;
              best = ed;
            }
          }
          const model = best?.getModel?.();
          if (best && model?.getValue) {
            const currentVal = model.getValue();
            const nextVal = shouldClear ? text : `${currentVal}${currentVal.endsWith('\n') ? '' : '\n'}${text}`;
            let applied = false;
            try {
              const range = model.getFullModelRange?.();
              if (range && best.executeEdits) {
                best.focus?.();
                model.pushStackElement?.();
                best.executeEdits('vectra', [{ range, text: nextVal, forceMoveMarkers: true }]);
                model.pushStackElement?.();
                applied = true;
              }
            } catch {
              applied = false;
            }
            if (!applied || (checkSnippet && !norm(model.getValue()).includes(checkSnippet))) {
              model.setValue?.(nextVal);
            }
            const verified = norm(model.getValue());
            if (!checkSnippet || verified.includes(checkSnippet)) {
              return {
                ok: true,
                kind: 'Monaco',
                length: nextVal.length,
                message: `Replaced code cleanly in Monaco editor (${nextVal.length} chars)`,
              };
            }
          }
        }
        const models = w.monaco?.editor?.getModels?.() ?? [];
        if (models[0]?.setValue && models[0]?.getValue) {
          const cur = models[0].getValue();
          const nextVal = shouldClear ? text : `${cur}${text}`;
          models[0].setValue(nextVal);
          return {
            ok: true,
            kind: 'Monaco',
            length: nextVal.length,
            message: `Replaced code cleanly in Monaco editor (${nextVal.length} chars)`,
          };
        }

        // 2. CodeMirror 6
        const cm6Els = Array.from(document.querySelectorAll<HTMLElement>('.cm-editor'));
        for (const el of cm6Els) {
          const r = el.getBoundingClientRect();
          if (r.width < 100 || r.height < 60) continue;
          const content = el.querySelector('.cm-content') as unknown as {
            cmView?: {
              view?: {
                state?: { doc?: { length: number; toString: () => string } };
                dispatch?: (tr: unknown) => void;
              };
            };
          } | null;
          const view =
            content?.cmView?.view ??
            (el as unknown as {
              cmView?: {
                view?: {
                  state?: { doc?: { length: number; toString: () => string } };
                  dispatch?: (tr: unknown) => void;
                };
              };
            }).cmView?.view;
          const doc = view?.state?.doc;
          if (doc && view?.dispatch) {
            const from = shouldClear ? 0 : doc.length;
            const to = doc.length;
            view.dispatch({ changes: { from, to, insert: text } });
            return {
              ok: true,
              kind: 'CodeMirror 6',
              length: text.length,
              message: `Replaced code cleanly in CodeMirror 6 editor (${text.length} chars)`,
            };
          }
        }

        // 3. Ace Editor
        const aceEls = Array.from(document.querySelectorAll<HTMLElement>('.ace_editor'));
        for (const el of aceEls) {
          const r = el.getBoundingClientRect();
          if (r.width < 100 || r.height < 60) continue;
          const envEd = (el as unknown as {
            env?: { editor?: { getValue?: () => string; setValue?: (v: string, cursorPos?: number) => void; focus?: () => void } };
          }).env?.editor;
          const ed = envEd ?? w.ace?.edit?.(el);
          if (ed?.setValue && ed?.getValue) {
            const nextVal = shouldClear ? text : `${ed.getValue()}${text}`;
            ed.setValue(nextVal, -1);
            ed.focus?.();
            return {
              ok: true,
              kind: 'Ace',
              length: nextVal.length,
              message: `Replaced code cleanly in Ace editor (${nextVal.length} chars)`,
            };
          }
        }

        // 4. CodeMirror 5
        const cm5Els = Array.from(document.querySelectorAll<HTMLElement>('.CodeMirror'));
        for (const el of cm5Els) {
          const cm = (el as unknown as {
            CodeMirror?: { getValue?: () => string; setValue?: (v: string) => void; focus?: () => void };
          }).CodeMirror;
          if (cm?.setValue && cm?.getValue) {
            const nextVal = shouldClear ? text : `${cm.getValue()}${text}`;
            cm.setValue(nextVal);
            cm.focus?.();
            return {
              ok: true,
              kind: 'CodeMirror',
              length: nextVal.length,
              message: `Replaced code cleanly in CodeMirror editor (${nextVal.length} chars)`,
            };
          }
        }

        return { ok: false };
      },
    });
    return results[0]?.result ?? { ok: false };
  } catch {
    return { ok: false };
  }
}
