import assert from 'node:assert/strict';
import test from 'node:test';
import { isAttachmentDropTask, isMutatingOrNavAction, validateAction } from '../src/shared/protocol';

test('isAttachmentDropTask distinguishes sending/attaching/pasting from pure inspection', () => {
  assert.equal(isAttachmentDropTask('Send the email with the attached image'), true);
  assert.equal(isAttachmentDropTask('upload this PDF to the form'), true);
  assert.equal(isAttachmentDropTask('paste this onto Excalidraw'), true);
  assert.equal(isAttachmentDropTask('send this photo on WhatsApp'), true);
  assert.equal(isAttachmentDropTask('drop the video into Slack'), true);
  assert.equal(isAttachmentDropTask('add it to my email draft'), true);

  assert.equal(
    isAttachmentDropTask('Identify what is in this photo (brand, model, details) like Google Lens.'),
    false
  );
  assert.equal(isAttachmentDropTask('summarize this PDF'), false);
  assert.equal(isAttachmentDropTask('what is written in this image?'), false);
  assert.equal(isAttachmentDropTask('translate this screenshot to Hindi'), false);
});

test('validateAction accepts attach_file and treats it as mutating', () => {
  const act = validateAction({ type: 'attach_file', name: 'photo.jpg', reason: 'attach to email' });
  assert.deepEqual(act, {
    type: 'attach_file',
    name: 'photo.jpg',
    reason: 'attach to email',
  });
  assert.equal(isMutatingOrNavAction(act!), true);
});
