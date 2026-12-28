import assert from 'node:assert/strict';
import test from 'node:test';
import {
  addSiteNoteToMemory,
  applySpellingCorrections,
  createEmptyPersonalMemory,
  formatPersonalMemoryContext,
  parseRememberCommand,
  removeSiteNoteFromMemory,
  removeSpellingRule,
  upsertSpellingRule,
} from '../src/shared/personal-memory';

test('applySpellingCorrections fixes custom names and multi-word STT mistakes', () => {
  let mem = createEmptyPersonalMemory();
  mem = upsertSpellingRule(mem, 'himanshu', 'Himangshu');
  mem = upsertSpellingRule(mem, 'himan shu', 'Himangshu');
  assert.equal(applySpellingCorrections('send email to himanshu', mem), 'send email to Himangshu');
  assert.equal(applySpellingCorrections('Ask Himan shu now', mem), 'Ask Himangshu now');
  assert.equal(applySpellingCorrections('himanshup', mem), 'himanshup');

  mem = removeSpellingRule(mem, 'himanshu');
  assert.equal(applySpellingCorrections('himanshu', mem), 'himanshu');
});

test('formatPersonalMemoryContext injects matching site notes and global spelling rules', () => {
  let mem = createEmptyPersonalMemory();
  mem = upsertSpellingRule(mem, 'himanshu', 'Himangshu');
  mem = addSiteNoteToMemory(mem, 'https://excalidraw.com/', 'Always fit zoom to 100% after drawing');
  mem = addSiteNoteToMemory(mem, '*', 'Prefer concise replies');
  mem = addSiteNoteToMemory(mem, 'mail.google.com', 'Ask before clicking Send');

  const excal = formatPersonalMemoryContext('https://excalidraw.com/#room=1', mem);
  assert.match(excal, /"himanshu" -> "Himangshu"/);
  assert.match(excal, /Always fit zoom to 100% after drawing/);
  assert.match(excal, /Prefer concise replies/);
  assert.doesNotMatch(excal, /Ask before clicking Send/);

  const removedId = mem.siteNotes.find((n) => n.host === 'excalidraw.com')?.id ?? '';
  mem = removeSiteNoteFromMemory(mem, removedId);
  assert.doesNotMatch(formatPersonalMemoryContext('https://excalidraw.com/', mem), /fit zoom/);
});

test('parseRememberCommand parses natural teaching commands cleanly', () => {
  assert.deepEqual(parseRememberCommand('remember my name is Himangshu, not Himanshu'), {
    kind: 'spelling',
    wrong: 'Himanshu',
    right: 'Himangshu',
  });
  assert.deepEqual(parseRememberCommand('spell himanshu as Himangshu'), {
    kind: 'spelling',
    wrong: 'himanshu',
    right: 'Himangshu',
  });
  const globalName = parseRememberCommand('remember my name is spelled Himangshu');
  assert.equal(globalName?.kind, 'site_note');
  if (globalName?.kind === 'site_note') {
    assert.equal(globalName.host, '*');
    assert.match(globalName.note, /Himangshu/);
  }
  assert.deepEqual(
    parseRememberCommand('remember on this site always zoom to 100%', 'https://excalidraw.com/'),
    {
      kind: 'site_note',
      host: 'excalidraw.com',
      note: 'always zoom to 100%',
    }
  );
  assert.deepEqual(parseRememberCommand('remember on excalidraw.com center after drawing'), {
    kind: 'site_note',
    host: 'excalidraw.com',
    note: 'center after drawing',
  });
  assert.equal(parseRememberCommand('open excalidraw and draw a box'), null);
});
