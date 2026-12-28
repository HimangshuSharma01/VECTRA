import assert from 'node:assert/strict';
import test from 'node:test';
import { createWorkflowMacro, renameWorkflowMacroInList } from '../src/shared/macros';
import {
  isCameraReadTask,
  isEnterQuietModeCommand,
  matchResumeFromQuietPhrase,
  normalizeTranslateLang,
  parseActionModeCommand,
  parseLiveTranslateCommand,
  parseTranslationRequest,
} from '../src/shared/quiet-mode';

test('isEnterQuietModeCommand detects quiet-mode requests without false positives', () => {
  assert.equal(isEnterQuietModeCommand("Don't talk until I say Hey Vectra"), true);
  assert.equal(isEnterQuietModeCommand("don't speak until I say Hi Vectra"), true);
  assert.equal(isEnterQuietModeCommand('stay quiet until I call you'), true);
  assert.equal(isEnterQuietModeCommand('keep quiet for a moment'), true);
  assert.equal(isEnterQuietModeCommand('could you please continue your task while I do something'), true);
  assert.equal(
    isEnterQuietModeCommand('continue your task while I talk to someone until I say Hey Vectra'),
    true
  );
  assert.equal(isEnterQuietModeCommand('turn on quiet mode'), true);
  assert.equal(isEnterQuietModeCommand('enable quiet mode'), true);
  assert.equal(isEnterQuietModeCommand('quiet mode'), true);
  assert.equal(isEnterQuietModeCommand('mute yourself'), true);
  assert.equal(isEnterQuietModeCommand('turn off quiet mode'), false);
  assert.equal(isEnterQuietModeCommand('open YouTube and play music'), false);
  assert.equal(isEnterQuietModeCommand('continue the task and click submit'), false);
});

test('matchResumeFromQuietPhrase matches Hey Vectra, Hi Vectra, bare Vectra, and turn off quiet mode', () => {
  assert.deepEqual(matchResumeFromQuietPhrase('Hey Vectra'), { resumed: true, command: '' });
  assert.deepEqual(matchResumeFromQuietPhrase('Hi Vectra'), { resumed: true, command: '' });
  assert.deepEqual(matchResumeFromQuietPhrase('Vectra'), { resumed: true, command: '' });
  assert.deepEqual(matchResumeFromQuietPhrase('turn off quiet mode'), { resumed: true, command: '' });
  assert.deepEqual(matchResumeFromQuietPhrase('Hey Vectra, open YouTube'), {
    resumed: true,
    command: 'open YouTube',
  });
  // Never falsely wake on the phrase that enters quiet mode!
  assert.deepEqual(matchResumeFromQuietPhrase("Don't talk until I say Hey Vectra"), {
    resumed: false,
    command: '',
  });
  assert.deepEqual(
    matchResumeFromQuietPhrase('continue your task while I talk until I say Hey Vectra'),
    { resumed: false, command: '' }
  );
  assert.deepEqual(matchResumeFromQuietPhrase('talking to my friend on the phone'), {
    resumed: false,
    command: '',
  });
});

test('parseTranslationRequest handles spoken and typed translation phrases', () => {
  assert.deepEqual(parseTranslationRequest('translate ni hao'), {
    targetLang: 'English',
    sourceText: 'ni hao',
  });
  assert.deepEqual(parseTranslationRequest('Translate ni hao to English'), {
    targetLang: 'English',
    sourceText: 'ni hao',
  });
  assert.deepEqual(parseTranslationRequest('translate to Hindi: good morning'), {
    targetLang: 'Hindi',
    sourceText: 'good morning',
  });
  assert.deepEqual(parseTranslationRequest('What does ni hao mean in English?'), {
    targetLang: 'English',
    sourceText: 'ni hao',
  });
  assert.equal(parseTranslationRequest('open YouTube'), null);
  assert.equal(parseTranslationRequest('translate to Hindi'), null);
});

test('parseActionModeCommand matches open/close Action Live and optional language without false positives', () => {
  assert.deepEqual(parseActionModeCommand('open action mode'), { command: 'open' });
  assert.deepEqual(parseActionModeCommand('Open up action mode please'), { command: 'open' });
  assert.deepEqual(parseActionModeCommand('turn on action live'), { command: 'open' });
  assert.deepEqual(parseActionModeCommand('open camera'), { command: 'open' });
  assert.deepEqual(parseActionModeCommand('open lens'), { command: 'open' });
  assert.deepEqual(parseActionModeCommand('open action mode and translate to Hindi'), {
    command: 'open',
    translateLang: 'Hindi',
  });
  assert.deepEqual(parseActionModeCommand('close action mode'), { command: 'close' });
  assert.deepEqual(parseActionModeCommand('turn off camera'), { command: 'close' });
  assert.equal(parseActionModeCommand('open GitHub Actions'), null);
  assert.equal(parseActionModeCommand('open camera settings'), null);
  assert.equal(parseActionModeCommand('open lenskart'), null);
});

test('isCameraReadTask detects compound camera/finger-counting prompts without false positives', () => {
  assert.equal(
    isCameraReadTask("open the action camera and get the number I'm showing through my fingers and write it down in a text box"),
    true
  );
  assert.equal(isCameraReadTask('how many fingers am I holding up'), true);
  assert.equal(isCameraReadTask('read what I am showing on the camera'), true);
  assert.equal(isCameraReadTask('open Excalidraw and write two in a text box'), false);
});

test('parseLiveTranslateCommand and normalizeTranslateLang handle live caption toggles', () => {
  assert.equal(parseLiveTranslateCommand('translate to Hindi'), 'Hindi');
  assert.equal(parseLiveTranslateCommand('turn on live translation to Spanish'), 'Spanish');
  assert.equal(parseLiveTranslateCommand('set captions to Japanese'), 'Japanese');
  assert.equal(parseLiveTranslateCommand('turn on mandarin translation'), 'Chinese');
  assert.equal(parseLiveTranslateCommand('turn off translation'), 'off');
  assert.equal(parseLiveTranslateCommand('translate off'), 'off');
  assert.equal(parseLiveTranslateCommand('translate ni hao to English'), null);
  assert.equal(parseLiveTranslateCommand('translate to Hindi: good morning'), null);
  assert.equal(normalizeTranslateLang('mandarin'), 'Chinese');
  assert.equal(normalizeTranslateLang('OFF'), 'off');
});

test('renameWorkflowMacroInList renames safely and ignores empty names', () => {
  const m = createWorkflowMacro({
    name: 'Old name',
    startUrl: 'https://example.com',
    steps: [{ action: { type: 'scroll', direction: 'down' }, label: 'Scroll down' }],
  });
  assert.ok(m);
  const renamed = renameWorkflowMacroInList([m], m.id, '  Daily Check  ');
  assert.equal(renamed[0]?.name, 'Daily Check');
  const unchanged = renameWorkflowMacroInList(renamed, m.id, '   ');
  assert.equal(unchanged[0]?.name, 'Daily Check');
});
