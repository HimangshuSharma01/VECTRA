// One-command Undo / Checkpoint rollback manager.
// Records lightweight, PII-free checkpoints before mutating Drive runs (URL, saved notes backup,
// reversible field values excluding passwords/OTPs/cards) so "undo what you just did" rolls back cleanly.

export type CheckpointKind = 'navigation' | 'canvas' | 'notes' | 'action_batch';

export interface UndoCheckpoint {
  id: string;
  tabId: number | null;
  kind: CheckpointKind;
  label: string;
  previousUrl: string;
  previousNotes: string;
  createdAt: number;
  reversibleField?: {
    id?: number;
    label?: string;
    previousValue: string;
  };
}

const UNDO_RE =
  /^\s*(?:please\s+|can you\s+)?(?:undo|roll\s*back|revert|take back)(?:\s+(?:that|it|last|the last|what you(?: just)? did|last action|last step|my last))?\s*[.!?]*\s*$/i;

export function isUndoCommand(text: string): boolean {
  return UNDO_RE.test(text);
}

export class CheckpointManager {
  private stack: UndoCheckpoint[] = [];
  private maxSize: number;

  constructor(maxSize = 20) {
    this.maxSize = maxSize;
  }

  push(entry: Omit<UndoCheckpoint, 'id' | 'createdAt'>): UndoCheckpoint {
    const cp: UndoCheckpoint = {
      ...entry,
      id: `cp-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      createdAt: Date.now(),
    };
    this.stack.push(cp);
    if (this.stack.length > this.maxSize) {
      this.stack.shift();
    }
    return cp;
  }

  pop(): UndoCheckpoint | undefined {
    return this.stack.pop();
  }

  peek(): UndoCheckpoint | undefined {
    return this.stack[this.stack.length - 1];
  }

  get size(): number {
    return this.stack.length;
  }

  clear(): void {
    this.stack = [];
  }
}
