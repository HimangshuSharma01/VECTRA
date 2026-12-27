import assert from 'node:assert/strict';
import test from 'node:test';
import { SensitiveVault } from '../src/shared/sensitive-vault';

test('SensitiveVault encrypts phone, OTP, and email before LLM/UI and burns after single use', async () => {
  const vault = new SensitiveVault();
  const input = 'Enter phone +91 98765 43210, email alice.demo@example.com, and OTP is 482910';
  const protectedRes = await vault.protectText(input);

  // Neither LLM text nor UI display text may contain raw secrets!
  for (const raw of ['98765', '43210', 'alice.demo@example.com', '482910']) {
    assert.equal(protectedRes.llmText.includes(raw), false, `llmText leaked ${raw}`);
    assert.equal(protectedRes.displayText.includes(raw), false, `displayText leaked ${raw}`);
  }
  assert.match(protectedRes.llmText, /\{\{VECTRA_EMAIL_1\}\}/);
  assert.match(protectedRes.llmText, /\{\{VECTRA_OTP_2\}\}/);
  assert.match(protectedRes.llmText, /\{\{VECTRA_PHONE_3\}\}/);
  assert.match(protectedRes.displayText, /\[ENCRYPTED EMAIL/);
  assert.match(protectedRes.displayText, /\[ENCRYPTED OTP\]/);
  assert.match(protectedRes.displayText, /\[ENCRYPTED PHONE/);
  assert.equal(vault.activeCount, 3);

  // Decrypting consumes & burns each token
  const dec1 = await vault.decryptAndConsume('{{VECTRA_OTP_2}}');
  assert.equal(dec1.text, '482910');
  assert.equal(dec1.hadSecrets, true);
  assert.equal(vault.activeCount, 2);

  // Re-reading the same OTP token yields nothing (already burned!)
  const dec1Again = await vault.decryptAndConsume('{{VECTRA_OTP_2}}');
  assert.equal(dec1Again.hadSecrets, false);
  assert.equal(dec1Again.text, '{{VECTRA_OTP_2}}');

  // Phone token decrypts normalized digits and burns
  const decPhone = await vault.decryptAndConsume('{{VECTRA_PHONE_3}}');
  assert.equal(decPhone.text, '+919876543210');
  assert.equal(vault.activeCount, 1);

  // Scrubbing hides any echoed value in action messages
  const scrubbed = vault.scrubMessage(
    'Typed "+919876543210" into Phone number',
    decPhone.rawSecretsForScrub,
    decPhone.consumedLabels[0]
  );
  assert.equal(scrubbed.includes('9876543210'), false);
  assert.match(scrubbed, /\[ENCRYPTED PHONE/);

  vault.wipe();
  assert.equal(vault.activeCount, 0);
});

test('SensitiveVault handles spoken space-separated phone digits and OTP-before-keyword', async () => {
  const vault = new SensitiveVault();
  const res = await vault.protectText('Type 9 8 7 6 5 4 3 2 1 0 and 739104 is my OTP');
  assert.equal(res.llmText.includes('739104'), false);
  assert.equal(res.llmText.includes('9 8 7 6 5 4 3 2 1 0'), false);
  assert.equal(vault.activeCount, 2);
  vault.wipe();
  assert.equal(vault.activeCount, 0);
});

test('SensitiveVault encrypts OTP in "Enter <digits> into the OTP verification input field"', async () => {
  const vault = new SensitiveVault();
  const res = await vault.protectText('Enter 482910 into the OTP verification input field.');
  assert.equal(res.llmText.includes('482910'), false);
  assert.equal(res.displayText.includes('482910'), false);
  assert.match(res.llmText, /\{\{VECTRA_OTP_1\}\}/);
  assert.match(res.displayText, /\[ENCRYPTED OTP\]/);

  const resSpaced = await vault.protectText('Type 12 34 56 for the verification code please');
  assert.equal(resSpaced.llmText.includes('12 34 56'), false);
  assert.match(resSpaced.displayText, /\[ENCRYPTED OTP\]/);

  const dec = await vault.decryptAndConsume('{{VECTRA_OTP_1}}');
  assert.equal(dec.text, '482910');
  vault.wipe();
});

test('SensitiveVault leaves normal text, years, and prices untouched', async () => {
  const vault = new SensitiveVault();
  const text = 'Open YouTube and search for 2026 tutorial under $50';
  const res = await vault.protectText(text);
  assert.equal(res.llmText, text);
  assert.equal(res.displayText, text);
  assert.equal(res.tokens.length, 0);
  assert.equal(vault.activeCount, 0);
});

test('decryptTransient survives a failed retry, burns on ok, and reports unresolved tokens', async () => {
  const vault = new SensitiveVault();
  const protectedRes = await vault.protectText('Email alice.demo@example.com');
  const token = protectedRes.tokens[0]!.token;

  // Plan display hides raw {{VECTRA_EMAIL_1}} placeholder
  assert.equal(
    vault.maskTokensForDisplay(`Write mail to ${token}`),
    'Write mail to [ENCRYPTED EMAIL •••@•••.com]'
  );

  // First attempt fails (e.g. clicked non-editable element) -> ciphertext stays in RAM for retry
  const attempt1 = await vault.decryptTransient(token);
  assert.equal(attempt1.hadSecrets, true);
  assert.equal(attempt1.text, 'alice.demo@example.com');
  assert.deepEqual(attempt1.unresolvedTokens, []);
  assert.equal(vault.activeCount, 1);

  // Second attempt succeeds -> now burn the token
  const attempt2 = await vault.decryptTransient(token);
  assert.equal(attempt2.text, 'alice.demo@example.com');
  vault.burnTokens(attempt2.tokensFound);
  assert.equal(vault.activeCount, 0);

  // Any later attempt with the burned token reports unresolved so agent refuses to type {{VECTRA_...}}
  const afterBurn = await vault.decryptTransient(token);
  assert.equal(afterBurn.hadSecrets, false);
  assert.deepEqual(afterBurn.unresolvedTokens, [token]);
});
