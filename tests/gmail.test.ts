import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildGmailComposeUrl,
  isGmailSendIntent,
  isGmailUrl,
  parseGmailComposeIntent,
} from '../src/shared/gmail';

test('isGmailUrl detects mail.google.com only', () => {
  assert.equal(isGmailUrl('https://mail.google.com/mail/u/0/#inbox'), true);
  assert.equal(isGmailUrl('https://example.com/mail.google.com'), false);
});

test('parseGmailComposeIntent parses explicit subject/body and saying prompts', () => {
  const full = parseGmailComposeIntent(
    'compose an email to test@example.com with subject Status Update and body Completed the work.'
  );
  assert.deepEqual(full, {
    to: 'test@example.com',
    subject: 'Status Update',
    body: 'Completed the work.',
    shouldSend: false,
  });

  const sendSay = parseGmailComposeIntent(
    'send an email to bob@example.com saying I will join in 5 minutes'
  );
  assert.deepEqual(sendSay, {
    to: 'bob@example.com',
    body: 'I will join in 5 minutes',
    shouldSend: true,
  });

  const about = parseGmailComposeIntent('write a mail to team@example.com about Sprint Demo: Starts at 4pm');
  assert.equal(about?.to, 'team@example.com');
  assert.equal(about?.subject, 'Sprint Demo');
  assert.equal(about?.body, 'Starts at 4pm');
  assert.equal(about?.shouldSend, false);

  // Contact name without explicit email falls through to LLM / workflow path
  assert.equal(parseGmailComposeIntent('send an email to my manager saying done'), null);
  assert.equal(parseGmailComposeIntent('search emails from bob@example.com'), null);
});

test('isGmailSendIntent and buildGmailComposeUrl handle send & cross-site compose URLs', () => {
  assert.equal(isGmailSendIntent('click send'), true);
  assert.equal(isGmailSendIntent('send it'), true);
  assert.equal(isGmailSendIntent('send the email'), true);
  assert.equal(isGmailSendIntent('compose an email to a@b.com'), false);

  const url = buildGmailComposeUrl({ to: 'a@b.com', subject: 'Hi', body: 'Hello world' });
  assert.equal(url, 'https://mail.google.com/mail/?view=cm&fs=1&to=a%40b.com&su=Hi&body=Hello+world');
});
