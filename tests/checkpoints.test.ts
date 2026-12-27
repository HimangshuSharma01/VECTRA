import assert from 'node:assert/strict';
import test from 'node:test';
import { CheckpointManager, isUndoCommand } from '../src/shared/checkpoints';

test('isUndoCommand matches natural undo/rollback requests', () => {
  assert.equal(isUndoCommand('undo'), true);
  assert.equal(isUndoCommand('Undo what you just did'), true);
  assert.equal(isUndoCommand('Please rollback that'), true);
  assert.equal(isUndoCommand('Open YouTube and search music'), false);
});

test('CheckpointManager pushes and pops LIFO checkpoints cleanly', () => {
  const mgr = new CheckpointManager(2);
  mgr.push({ tabId: 1, kind: 'navigation', label: 'A', previousUrl: 'https://a.com', previousNotes: '' });
  mgr.push({ tabId: 1, kind: 'notes', label: 'B', previousUrl: 'https://b.com', previousNotes: 'n1' });
  mgr.push({ tabId: 1, kind: 'canvas', label: 'C', previousUrl: 'https://c.com', previousNotes: 'n2' });
  assert.equal(mgr.size, 2);
  assert.equal(mgr.pop()?.label, 'C');
  assert.equal(mgr.pop()?.label, 'B');
  assert.equal(mgr.pop(), undefined);
});
