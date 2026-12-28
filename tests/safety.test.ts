import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createDefaultSettings } from '../src/shared/providers';
import {
  classifyActionRisk,
  isBlankOrNewTabUrl,
  isEmailRecipientField,
  isRestrictedBrowserUrl,
  isSensitiveFieldHint,
  isUrlBlocked,
  isVoiceStopCommand,
  matchVoiceConfirmDecision,
  matchesDomainPattern,
  redactSecrets,
} from '../src/shared/safety';

test('redactSecrets masks API keys, cards, and SSNs', () => {
  const sample = 'key=sk-1234567890abcdefghij card=4111-1111-1111-1111 ssn=123-45-6789';
  const redacted = redactSecrets(sample);
  assert.ok(!redacted.includes('sk-1234567890'));
  assert.ok(!redacted.includes('4111-1111'));
  assert.ok(!redacted.includes('123-45-6789'));
  assert.equal((redacted.match(/\[REDACTED\]/g) ?? []).length, 3);
});

test('isSensitiveFieldHint detects passwords, credit cards, OTPs', () => {
  assert.equal(isSensitiveFieldHint({ type: 'password' }), true);
  assert.equal(isSensitiveFieldHint({ autocomplete: 'cc-number' }), true);
  assert.equal(isSensitiveFieldHint({ placeholder: 'Enter 6-digit OTP code' }), true);
  assert.equal(isSensitiveFieldHint({ type: 'search', placeholder: 'Search docs' }), false);
});

test('matchesDomainPattern and isUrlBlocked enforce wildcard blocklists', () => {
  assert.equal(matchesDomainPattern('www.chase.com', '*.chase.com'), true);
  assert.equal(matchesDomainPattern('chase.com', '*.chase.com'), true);
  assert.equal(matchesDomainPattern('notchase.com', '*.chase.com'), false);
  assert.ok(isUrlBlocked('https://secure.bankofamerica.com/login', ['*.bankofamerica.com']));
  assert.equal(isUrlBlocked('https://github.com/walidboulanouar/freefall', ['*.bankofamerica.com']), null);
});

test('isRestrictedBrowserUrl and isBlankOrNewTabUrl identify chrome internal pages and New Tab screens', () => {
  assert.equal(isRestrictedBrowserUrl('chrome://extensions'), true);
  assert.equal(isRestrictedBrowserUrl('chrome-search://local-ntp/local-ntp.html'), true);
  assert.equal(isRestrictedBrowserUrl('https://chromewebstore.google.com/detail/abc'), true);
  assert.equal(isRestrictedBrowserUrl('https://example.com'), false);
  assert.equal(isBlankOrNewTabUrl(undefined), true);
  assert.equal(isBlankOrNewTabUrl('about:blank'), true);
  assert.equal(isBlankOrNewTabUrl('chrome://newtab/'), true);
  assert.equal(isBlankOrNewTabUrl('chrome://new-tab-page/'), true);
  assert.equal(isBlankOrNewTabUrl('chrome-search://local-ntp/local-ntp.html'), true);
  assert.equal(isBlankOrNewTabUrl('chrome://settings'), false);
  assert.equal(isBlankOrNewTabUrl('https://www.google.com/'), false);
});

test('isEmailRecipientField detects webmail To/Cc/Bcc fields without matching subject or search', () => {
  assert.equal(
    isEmailRecipientField('https://mail.google.com/mail/u/0/#inbox', {
      id: 1,
      tag: 'input',
      role: 'combobox',
      text: '',
      ariaLabel: 'To recipients',
      rect: { x: 0, y: 0, w: 100, h: 24 },
      editable: true,
      sensitive: false,
    }),
    true
  );
  assert.equal(
    isEmailRecipientField('https://mail.google.com/mail/u/0/#inbox', {
      id: 2,
      tag: 'input',
      role: 'textbox',
      text: '',
      ariaLabel: 'Subject',
      rect: { x: 0, y: 0, w: 100, h: 24 },
      editable: true,
      sensitive: false,
    }),
    false
  );
  assert.equal(
    isEmailRecipientField('https://example.com/', {
      id: 3,
      tag: 'input',
      role: 'textbox',
      text: '',
      ariaLabel: 'To recipients',
      rect: { x: 0, y: 0, w: 100, h: 24 },
      editable: true,
      sensitive: false,
    }),
    false
  );
  assert.equal(matchVoiceConfirmDecision('it went well'), 'allow');
  assert.equal(matchVoiceConfirmDecision('looks good'), 'allow');
  assert.equal(matchVoiceConfirmDecision("don't allow"), 'stop');
});

test('classifyActionRisk gates payments, deletes, sends, and password typing', () => {
  const safety = createDefaultSettings().safety;
  const pay = classifyActionRisk(
    { type: 'click', id: 1 },
    safety,
    {
      currentUrl: 'https://shop.example.com',
      targetElement: { id: 1, tag: 'button', text: 'Place Order ($49)', rect: { x: 0, y: 0, w: 10, h: 10 } },
    }
  );
  assert.equal(pay.requiresConfirm, true);
  assert.equal(pay.category, 'payment');

  const del = classifyActionRisk(
    { type: 'click', id: 2 },
    safety,
    {
      currentUrl: 'https://app.example.com',
      targetElement: { id: 2, tag: 'button', text: 'Delete repository', rect: { x: 0, y: 0, w: 10, h: 10 } },
    }
  );
  assert.equal(del.requiresConfirm, true);
  assert.equal(del.category, 'delete');

  const pw = classifyActionRisk(
    { type: 'type', id: 3, text: 'secret' },
    safety,
    {
      currentUrl: 'https://app.example.com',
      targetElement: { id: 3, tag: 'input', text: '', sensitive: true, rect: { x: 0, y: 0, w: 10, h: 10 } },
    }
  );
  assert.equal(pw.requiresConfirm, true);
  assert.equal(pw.category, 'auth_sensitive');

  const safeClick = classifyActionRisk(
    { type: 'click', id: 4 },
    safety,
    {
      currentUrl: 'https://docs.example.com',
      targetElement: { id: 4, tag: 'a', text: 'Getting Started', rect: { x: 0, y: 0, w: 10, h: 10 } },
    }
  );
  assert.equal(safeClick.requiresConfirm, false);

  // Guide annotations are always safe
  const guide = classifyActionRisk({ type: 'highlight', id: 1 }, safety, { currentUrl: 'https://shop.example.com' });
  assert.equal(guide.requiresConfirm, false);

  // WhatsApp / messaging app Enter-to-send must require confirmation, while searching does not
  const waSend = classifyActionRisk(
    { type: 'type', id: 5, text: 'when will you be home', pressEnter: true },
    safety,
    {
      currentUrl: 'https://web.whatsapp.com/',
      targetElement: { id: 5, tag: 'div', text: '', ariaLabel: 'Type a message', rect: { x: 0, y: 0, w: 10, h: 10 } },
    }
  );
  assert.equal(waSend.requiresConfirm, true);
  assert.equal(waSend.category, 'submit_message');

  const waSearch = classifyActionRisk(
    { type: 'type', id: 6, text: 'dodo', pressEnter: true },
    safety,
    {
      currentUrl: 'https://web.whatsapp.com/',
      targetElement: { id: 6, tag: 'div', text: '', ariaLabel: 'Search input textbox', rect: { x: 0, y: 0, w: 10, h: 10 } },
    }
  );
  assert.equal(waSearch.requiresConfirm, false);
});

test('isVoiceStopCommand recognizes spoken hard-stop and done/fine-there phrases', () => {
  assert.equal(isVoiceStopCommand('Stop!'), true);
  assert.equal(isVoiceStopCommand('cancel'), true);
  assert.equal(isVoiceStopCommand('vectra stop'), true);
  assert.equal(isVoiceStopCommand("It's done"), true);
  assert.equal(isVoiceStopCommand('done'), true);
  assert.equal(isVoiceStopCommand("Okay, it's fine there"), true);
  assert.equal(isVoiceStopCommand("That's good right there"), true);
  assert.equal(isVoiceStopCommand('Leave it there'), true);
  assert.equal(isVoiceStopCommand('Perfect, thanks'), true);
  assert.equal(isVoiceStopCommand('Stop dragging'), true);
  assert.equal(isVoiceStopCommand('stop scrolling down the page'), false);
  assert.equal(isVoiceStopCommand('check if the build is done and deploy it'), false);
  assert.equal(isVoiceStopCommand('keep it open'), false);
});

test('matchVoiceConfirmDecision handles Allow / Allow this / Deny / Stop confirmations by voice', () => {
  assert.equal(matchVoiceConfirmDecision('allow'), 'allow');
  assert.equal(matchVoiceConfirmDecision('alow'), 'allow');
  assert.equal(matchVoiceConfirmDecision('hello'), 'allow');
  assert.equal(matchVoiceConfirmDecision('allo'), 'allow');
  assert.equal(matchVoiceConfirmDecision('aloe'), 'allow');
  assert.equal(matchVoiceConfirmDecision('hello once'), 'allow');
  assert.equal(matchVoiceConfirmDecision('Allow this'), 'allow');
  assert.equal(matchVoiceConfirmDecision('Allow once!'), 'allow');
  assert.equal(matchVoiceConfirmDecision('Yes, go ahead'), 'allow');
  assert.equal(matchVoiceConfirmDecision('ok'), 'allow');
  assert.equal(matchVoiceConfirmDecision('okay'), 'allow');
  assert.equal(matchVoiceConfirmDecision('Deny it'), 'deny');
  assert.equal(matchVoiceConfirmDecision("Don't allow"), 'stop');
  assert.equal(matchVoiceConfirmDecision("dont allow"), 'stop');
  assert.equal(matchVoiceConfirmDecision("don't hello"), 'stop');
  assert.equal(matchVoiceConfirmDecision("Don't send"), 'deny');
  assert.equal(matchVoiceConfirmDecision('Skip'), 'deny');
  assert.equal(matchVoiceConfirmDecision('Stop task'), 'stop');
  assert.equal(matchVoiceConfirmDecision('Open YouTube'), null);
  assert.equal(matchVoiceConfirmDecision('okay what time is it'), null);
  assert.equal(matchVoiceConfirmDecision('hello there how are you doing today'), null);
});
