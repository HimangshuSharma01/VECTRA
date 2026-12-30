import { formatHostOsLabel, type HostOs } from '../../shared/keyboard';
import { inferStepMode } from '../../shared/mode-router';
import { formatPersonalMemoryContext, type PersonalMemory } from '../../shared/personal-memory';
import { formatPlanForPrompt } from '../../shared/planner';
import { buildSystemPrompt } from '../../shared/protocol';
import { isCameraReadTask } from '../../shared/quiet-mode';
import { formatActiveSkillsContext, matchSkillsForPrompt, type VectraSkill } from '../../shared/skills';
import type { AgentMode, LlmMessage, MediaAttachment, PlanStep, VectraSettings } from '../../shared/types';
import { buildUniversalEditingPlaybook, classifyWebArchetype } from '../../shared/universal-web';

export interface BuildAgentMessagesParams {
  mode: AgentMode;
  settings: VectraSettings;
  userGoal: string;
  snapshotText: string;
  screenshotDataUrl?: string;
  stepObservations: string[];
  step: number;
  compact: boolean;
  hostOs: HostOs;
  activeUrl: string;
  conversationHistory: Array<{ role: 'user' | 'assistant'; text: string }>;
  savedNotes: string;
  userAttachments: MediaAttachment[];
  lastAttachment: MediaAttachment | null;
  planSteps: PlanStep[];
  personalMemory: PersonalMemory;
  skills: VectraSkill[];
  latestCameraFrameUrl: string | null;
  actionCameraActive?: boolean;
  controlModeEnabled?: boolean;
}

export function buildAgentMessages(opts: BuildAgentMessagesParams): LlmMessage[] {
  const messages: LlmMessage[] = [
    {
      role: 'system',
      text: opts.compact
        ? buildSystemPrompt(
            opts.mode,
            opts.settings.customSystemPrompt,
            true,
            formatHostOsLabel(opts.hostOs)
          )
        : `${buildSystemPrompt(
            opts.mode,
            opts.settings.customSystemPrompt,
            false,
            formatHostOsLabel(opts.hostOs)
          )}\n\n${buildUniversalEditingPlaybook(
            classifyWebArchetype(opts.activeUrl, {
              hasCanvas: /\bcanvas\b/i.test(opts.snapshotText),
              hasCodeEditor: /role=code_editor/i.test(opts.snapshotText),
              hasRichText: /contenteditable|editable/i.test(opts.snapshotText),
              hasGrid: /role=gridcell/i.test(opts.snapshotText),
              hasVideo: /\bvideo\b/i.test(opts.snapshotText),
              hasTable: /role=row\b/i.test(opts.snapshotText),
            }),
            opts.hostOs === 'mac'
              ? 'mac'
              : opts.hostOs === 'linux'
                ? 'linux'
                : opts.hostOs === 'cros'
                  ? 'chromeos'
                  : 'windows'
          )}`,
    },
  ];

  // Only carry prior conversation turns for short follow-ups (avoids stale goals polluting new site commands on 3B models)
  const isShortFollowUp =
    opts.userGoal.trim().split(/\s+/).length <= 3 ||
    /^(yes|no|continue|next|again|try again|more|scroll|back|retry)\b/i.test(opts.userGoal.trim());
  if (isShortFollowUp) {
    const prior = opts.conversationHistory.slice(opts.compact ? -3 : -7, -1);
    for (const h of prior) {
      messages.push({ role: h.role, text: h.text });
    }
  }

  const obsBlock =
    opts.stepObservations.length > 0
      ? `\n\nCOMPLETED SO FAR:\n${opts.stepObservations.slice(opts.compact ? -5 : -18).join('\n')}`
      : '';

  const notesBlock = opts.savedNotes
    ? `\n\nSAVED NOTES IN MEMORY (${opts.savedNotes.length} chars):\n${opts.savedNotes.slice(0, 1600)}`
    : '';

  const queuedAtts =
    opts.userAttachments.length > 0
      ? opts.userAttachments
      : opts.lastAttachment &&
          /\b(attached|uploaded|that\s+(?:photo|image|pic|picture|pdf|file|video|clip)|paste\s+it|send\s+it|attach\s+it)\b/i.test(
            opts.userGoal
          )
        ? [opts.lastAttachment]
        : [];
  const attachBlock =
    queuedAtts.length > 0
      ? `\n\nQUEUED USER ATTACHMENTS (${queuedAtts.length}):\n${queuedAtts
          .map((a, idx) => `  ${idx + 1}. ${a.kind} "${a.name}" (${a.mimeType})`)
          .join('\n')}\n-> Emit {"type":"attach_file","reason":"attach user file"} to upload/attach/drop these directly into Gmail compose, WhatsApp, Excalidraw, Docs, or any <input type="file">! Do NOT click Send until attach_file succeeds.`
      : '';

  const planBlock =
    opts.planSteps.length > 0
      ? `\n\n${formatPlanForPrompt(opts.planSteps, (s) => inferStepMode(s, opts.activeUrl))}`
      : '';

  const memContext = formatPersonalMemoryContext(opts.activeUrl, opts.personalMemory);
  const memBlock = memContext ? `\n\n${memContext}` : '';
  const activeSkills = matchSkillsForPrompt(opts.userGoal, opts.activeUrl, opts.skills);
  const skillContext = formatActiveSkillsContext(activeSkills);
  const skillBlock = skillContext ? `\n\n${skillContext}` : '';

  // Do NOT attach the live webcam frame during Gesture Control mode or workflow self-healing
  // (otherwise an "Open palm" gesture used to trigger a workflow hijacks the task into "count 5 fingers"!).
  const includeCamFrame = Boolean(
    opts.latestCameraFrameUrl &&
      (isCameraReadTask(opts.userGoal) ||
        (opts.actionCameraActive &&
          !opts.controlModeEnabled &&
          !opts.userGoal.startsWith('Continue workflow "')))
  );
  const camBlock = includeCamFrame
    ? `\n\nLIVE WEBCAM CAMERA FRAME ATTACHED (Image #2 — user's real MacBook camera right now):\nInspect Image #2 carefully whenever the user asks about fingers, gestures, numbers, objects, or text shown to the camera. Read the exact count/value from Image #2 and complete the task directly on the page (e.g. on Excalidraw emit {"type":"type","text":"<exact answer>"} without a toolbar button id!).`
    : '';

  const userText = opts.compact
    ? `GOAL: ${opts.userGoal}\nTURN: ${opts.step}${planBlock}${skillBlock}${memBlock}${camBlock}${attachBlock}${obsBlock}${notesBlock}\n\n${opts.snapshotText}\n\nReply with JSON action line(s) only:`
    : `USER REQUEST: ${opts.userGoal}
TURN: ${opts.step}${planBlock}${skillBlock}${memBlock}${camBlock}${attachBlock}${obsBlock}${notesBlock}

CURRENT PAGE STATE:
${opts.snapshotText}

Respond with strict NDJSON action line(s).`;

  messages.push({
    role: 'user',
    text: userText,
    imageDataUrl: opts.screenshotDataUrl,
    ...(includeCamFrame && opts.latestCameraFrameUrl
      ? { extraMediaDataUrls: [opts.latestCameraFrameUrl] }
      : {}),
  });

  return messages;
}
