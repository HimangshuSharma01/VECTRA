import assert from 'node:assert/strict';
import test from 'node:test';
import {
  exportSkillTemplate,
  formatActiveSkillsContext,
  matchSkillsForPrompt,
  parseSkillFile,
  removeSkillFromList,
  toggleSkillInList,
  upsertSkillInList,
} from '../src/shared/skills';

test('parseSkillFile reads Claude/Antigravity SKILL.md frontmatter and body cleanly', () => {
  const md = `---
name: Syllabus Matcher
description: Compare YouTube playlist with course syllabus
triggers: syllabus, coverage, playlist
hosts: youtube.com
mode: chat
---

Output a Markdown coverage table with clickable links.`;

  const skill = parseSkillFile(md, 'SKILL.md');
  assert.ok(skill);
  assert.equal(skill.name, 'syllabus-matcher');
  assert.equal(skill.mode, 'chat');
  assert.deepEqual(skill.triggers, ['syllabus', 'coverage', 'playlist']);
  assert.deepEqual(skill.hosts, ['youtube.com']);
  assert.match(skill.instructions, /Markdown coverage table/);
});

test('matchSkillsForPrompt matches @mention, trigger keywords, and host-scoped skills', () => {
  const tpl = exportSkillTemplate();
  const s1 = parseSkillFile(tpl, 'SKILL.md')!;
  const s2 = parseSkillFile(
    `---\nname: excali-helper\ndescription: Always fit canvas\nhosts: excalidraw.com\n---\nFit zoom after drawing.`,
    'excali.md'
  )!;
  let list = upsertSkillInList([], s1);
  list = upsertSkillInList(list, s2);

  assert.equal(
    matchSkillsForPrompt('check syllabus coverage', 'https://www.youtube.com/playlist?list=1', list)[0]?.name,
    'syllabus-coverage'
  );
  assert.equal(
    matchSkillsForPrompt('draw a box', 'https://excalidraw.com/', list)[0]?.name,
    'excali-helper'
  );
  assert.equal(
    matchSkillsForPrompt('@syllabus-coverage analyze this', 'https://example.com/', list)[0]?.name,
    'syllabus-coverage'
  );

  const disabled = toggleSkillInList(list, s1.id, false);
  assert.equal(matchSkillsForPrompt('@syllabus-coverage', 'https://example.com/', disabled).length, 0);
  assert.equal(removeSkillFromList(list, s1.id).length, 1);
  assert.match(formatActiveSkillsContext([s1]), /ACTIVE USER SKILLS/);
});
