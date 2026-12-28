import assert from 'node:assert/strict';
import test from 'node:test';
import {
  inferAgentModeFromPrompt,
  inferStepMode,
  resolvePureModeSwitchIntent,
} from '../src/shared/mode-router';
import { decomposeGoalIntoSteps, formatPlanForPrompt } from '../src/shared/planner';
import { validateAction } from '../src/shared/protocol';

test('inferAgentModeFromPrompt switches to Guide for locating, pointing, explaining, and mazes', () => {
  assert.equal(inferAgentModeFromPrompt("Can you point out where 'India' is written in this page?"), 'guide');
  assert.equal(inferAgentModeFromPrompt('Where is 2026 written on this page?'), 'guide');
  assert.equal(inferAgentModeFromPrompt('Can you help me locate this icon?'), 'guide');
  assert.equal(inferAgentModeFromPrompt('What does the microphone button do?'), 'guide');
  assert.equal(inferAgentModeFromPrompt('What does the play button do?'), 'guide');
  assert.equal(inferAgentModeFromPrompt('Show me the solution path for this maze'), 'guide');
});

test('inferAgentModeFromPrompt switches to Drive for actions, navigation, and compound execution', () => {
  assert.equal(inferAgentModeFromPrompt('Open a new tab and go to YouTube'), 'drive');
  assert.equal(inferAgentModeFromPrompt('Open an image of a maze in the active browser tab.'), 'drive');
  assert.equal(inferAgentModeFromPrompt('Search for a maze in the active browser tab.'), 'drive');
  assert.equal(inferAgentModeFromPrompt('Open the currently selected maze picture in a new browser tab'), 'drive');
  assert.equal(inferAgentModeFromPrompt('Open the second image'), 'drive');
  assert.equal(inferAgentModeFromPrompt('Click the Compile and Run button'), 'drive');
  assert.equal(inferAgentModeFromPrompt('Write the Python solution in the code editor'), 'drive');
  assert.equal(inferAgentModeFromPrompt('Generate a photo of Mona Lisa and paste it'), 'drive');
  assert.equal(inferAgentModeFromPrompt('Draw four boxes and arrows on Excalidraw'), 'drive');
  assert.equal(inferAgentModeFromPrompt('Scroll down'), 'drive');
});

test('validateAction accepts native zoom action', () => {
  assert.deepEqual(validateAction({ type: 'zoom', direction: 'in' }), {
    type: 'zoom',
    direction: 'in',
    factor: undefined,
    reason: undefined,
  });
  assert.deepEqual(validateAction({ type: 'zoom', direction: 'reset' }), {
    type: 'zoom',
    direction: 'reset',
    factor: undefined,
    reason: undefined,
  });
});

test('inferAgentModeFromPrompt returns null for neutral short follow-ups', () => {
  assert.equal(inferAgentModeFromPrompt('yes'), null);
  assert.equal(inferAgentModeFromPrompt('okay thanks'), null);
});

test('mixed Drive -> Guide -> Drive workflows start in Drive and tag each step mode', () => {
  const prompt = 'Open Google Docs, open the first untitled document containing a maze, and solve the maze.';
  const steps = decomposeGoalIntoSteps(prompt);
  assert.equal(steps.length, 3);
  assert.equal(inferAgentModeFromPrompt(prompt), 'drive');
  assert.equal(inferStepMode(steps[0]!), 'drive');
  assert.equal(inferStepMode(steps[1]!), 'drive');
  assert.equal(inferStepMode(steps[2]!), 'guide');

  const mixedPrompt = 'Open Google Docs, solve the maze, and then click File';
  const mixedSteps = decomposeGoalIntoSteps(mixedPrompt);
  assert.deepEqual(
    mixedSteps.map((s) => inferStepMode(s)),
    ['drive', 'guide', 'drive']
  );

  const planText = formatPlanForPrompt(
    mixedSteps.map((text) => ({ text, done: false })),
    inferStepMode
  );
  assert.match(planText, /\[CURRENT\] \[DRIVE\] 1\. Open Google Docs/);
  assert.match(planText, /\[PENDING\] \[GUIDE\] 2\. Solve the maze/);
  assert.match(planText, /\[PENDING\] \[DRIVE\] 3\. Click File/);
});

test('diagram/Excalidraw prompts always route to Drive and guide-through prompts split cleanly', () => {
  const mlBoxes =
    "Create a box labeled 'Machine Learning' at the top, draw four arrows pointing downwards from it, and place four boxes at the ends of the arrows labeled 'Supervised', 'Semi-supervised', 'Unsupervised', and 'Reinforcement Learning'.";
  assert.equal(inferAgentModeFromPrompt(mlBoxes), 'drive');
  for (const s of decomposeGoalIntoSteps(mlBoxes)) {
    assert.equal(inferStepMode(s), 'drive', `expected drive for step: ${s}`);
  }

  assert.equal(
    inferAgentModeFromPrompt('Draw a diagram showing the four types of machine learning on Excalidraw'),
    'drive'
  );
  assert.equal(
    inferAgentModeFromPrompt('Draw a flowchart for machine learning and its branches'),
    'drive'
  );

  assert.equal(inferAgentModeFromPrompt('Give me a guide through that'), 'guide');
  assert.equal(inferAgentModeFromPrompt('Show me the guide for this image'), 'guide');

  const openAndGuide = decomposeGoalIntoSteps('Open a maze image and give me a guide through that');
  assert.deepEqual(
    openAndGuide.map((s) => inferStepMode(s)),
    ['drive', 'guide']
  );

  const openImgAndGuide = decomposeGoalIntoSteps(
    'Open the maze image in Google Images and guide me through it'
  );
  assert.deepEqual(
    openImgAndGuide.map((s) => inferStepMode(s)),
    ['drive', 'guide']
  );
});

test('canvas manipulation and "No you do it" switch Guide -> Drive instead of triggering on noun "circle"', () => {
  assert.equal(inferAgentModeFromPrompt('Move the other circle down'), 'drive');
  assert.equal(inferAgentModeFromPrompt('Remove the other circle down'), 'drive');
  assert.equal(inferAgentModeFromPrompt('Delete the extra circle'), 'drive');
  assert.equal(inferAgentModeFromPrompt('No you do it'), 'drive');
  assert.equal(inferAgentModeFromPrompt('You do it for me'), 'drive');
  assert.equal(inferAgentModeFromPrompt('Undo that'), 'drive');
  assert.equal(inferAgentModeFromPrompt('Drag the top circle below End Goal'), 'drive');
  assert.equal(inferAgentModeFromPrompt('Switch to drive mode'), 'drive');
  assert.equal(inferAgentModeFromPrompt('Switch to guide mode'), 'guide');
  assert.equal(inferAgentModeFromPrompt('Switch from drive to guide'), 'guide');
  assert.equal(inferAgentModeFromPrompt('Switch from guide to drive'), 'drive');
  assert.equal(inferAgentModeFromPrompt('Switch yourself to the guide mode'), 'guide');
  assert.equal(inferAgentModeFromPrompt('Switch back to drive'), 'drive');
  assert.equal(inferAgentModeFromPrompt('Change to guide'), 'guide');
  assert.equal(inferAgentModeFromPrompt('Turn on drive mode'), 'drive');
  assert.equal(resolvePureModeSwitchIntent('Switch from drive to guide'), 'guide');
  assert.equal(resolvePureModeSwitchIntent('Switch from guide to drive'), 'drive');
  assert.equal(resolvePureModeSwitchIntent('Hey Vectra, guide mode please'), 'guide');
  assert.equal(resolvePureModeSwitchIntent('Switch to drive and open YouTube'), null);
  assert.equal(inferAgentModeFromPrompt('Circle the play button'), 'guide');
  assert.equal(inferAgentModeFromPrompt("Please circle where 'India' is written"), 'guide');
  assert.equal(inferAgentModeFromPrompt('Can you mark it for me?'), 'guide');
  assert.equal(inferAgentModeFromPrompt('Mark the elimination counter on the stream'), 'guide');
  assert.equal(inferAgentModeFromPrompt('Point at the kill count'), 'guide');
});

test('validateAction accepts find_text and rich Guide popup fields (title/detail)', () => {
  assert.deepEqual(
    validateAction({ type: 'find_text', text: 'India', label: 'India', detail: 'Mentioned here' }),
    {
      type: 'find_text',
      text: 'India',
      label: 'India',
      detail: 'Mentioned here',
      arrows: true,
      maxMatches: undefined,
    }
  );
  assert.deepEqual(
    validateAction({
      type: 'arrow',
      id: 12,
      label: 'Microphone',
      detail: 'Speak your command to Gemini.',
      step: 1,
    }),
    {
      type: 'arrow',
      id: 12,
      x: undefined,
      y: undefined,
      fromSide: undefined,
      label: 'Microphone',
      detail: 'Speak your command to Gemini.',
      step: 1,
    }
  );
});
