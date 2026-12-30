import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildPlaylistPromptSupplement,
  findPlaylistMatches,
  isYouTubePlaylistUrl,
  parseDeclaredPlaylistCount,
  parsePlaylistMarkdownLines,
} from '../src/shared/playlist';

const SAMPLE_PLAYLIST = `YOUTUBE PLAYLIST: Machine Learning

PLAYLIST VIDEOS (131):
1. [Introduction to Machine Learning](https://www.youtube.com/watch?v=aaa1)
25. [Linear Regression And Logistic Regression Explained in Hindi](https://www.youtube.com/watch?v=bbb2)
42. [Mean Squared Error (MSE) and MAE Explained in Hindi](https://www.youtube.com/watch?v=ccc3)
88. [Bias-Variance Trade-Off Explained in Hindi](https://www.youtube.com/watch?v=ddd4)
129. [Visualization of Data Using Matplotlib](https://www.youtube.com/watch?v=eee5)`;

test('isYouTubePlaylistUrl and parseDeclaredPlaylistCount detect playlists and counts', () => {
  assert.equal(isYouTubePlaylistUrl('https://www.youtube.com/playlist?list=PL123'), true);
  assert.equal(isYouTubePlaylistUrl('https://www.youtube.com/watch?v=abc&list=PL123'), true);
  assert.equal(isYouTubePlaylistUrl('https://www.youtube.com/watch?v=abc'), false);
  assert.equal(isYouTubePlaylistUrl('https://google.com/search?q=playlist'), false);
  assert.equal(parseDeclaredPlaylistCount('5 Minutes Engineering · Course 131 videos Last updated'), 131);
  assert.equal(parseDeclaredPlaylistCount('No videos count here'), null);
});

test('findPlaylistMatches finds MSE / Mean Squared Error and Linear Regression anywhere in 131-video list', () => {
  const items = parsePlaylistMarkdownLines(SAMPLE_PLAYLIST);
  assert.equal(items.length, 5);

  const mseMatches = findPlaylistMatches(items, 'find MSE in this playlist and check if it exists');
  assert.ok(mseMatches.length >= 1);
  assert.equal(mseMatches[0]!.index, 42);
  assert.ok(mseMatches[0]!.title.includes('MSE'));

  const lrMatches = findPlaylistMatches(
    items,
    "Click on the video titled 'Linear Regression And Logistic Regression'"
  );
  assert.ok(lrMatches.length >= 1);
  assert.equal(lrMatches[0]!.index, 25);

  // Acronym expansion finds "Mean Squared Error" even if title does not contain literal "MSE"
  const expandedOnly = findPlaylistMatches(
    [{ index: 11, title: 'Mean Squared Error Explained Simply', href: 'https://www.youtube.com/watch?v=xyz' }],
    'does MSE exist in this playlist?'
  );
  assert.equal(expandedOnly.length, 1);
  assert.equal(expandedOnly[0]!.index, 11);

  const supp = buildPlaylistPromptSupplement(SAMPLE_PLAYLIST, 'check if MSE exists');
  assert.ok(supp.includes('TOP MATCHES FOR CURRENT GOAL'));
  assert.ok(supp.includes('#42. Mean Squared Error (MSE) and MAE Explained in Hindi'));
});
