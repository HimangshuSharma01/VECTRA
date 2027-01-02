import {
  extractHostFromUrl,
  loadWorkflowMacros,
  saveWorkflowMacros,
  type MacroStep,
  type WorkflowMacro,
} from '../shared/macros';
import type { AgentAction } from '../shared/types';

type EditableActionType =
  | 'navigate'
  | 'new_tab'
  | 'click'
  | 'double_click'
  | 'type'
  | 'press'
  | 'scroll'
  | 'zoom'
  | 'wait'
  | 'attach_file'
  | 'clear_canvas';

const ACTION_OPTIONS: Array<{ value: EditableActionType; label: string }> = [
  { value: 'navigate', label: 'Open URL (navigate)' },
  { value: 'new_tab', label: 'Open New Tab' },
  { value: 'click', label: 'Click Element' },
  { value: 'double_click', label: 'Double-Click' },
  { value: 'type', label: 'Type Text' },
  { value: 'press', label: 'Press Key' },
  { value: 'scroll', label: 'Scroll Page' },
  { value: 'zoom', label: 'Zoom View' },
  { value: 'wait', label: 'Wait (ms)' },
  { value: 'attach_file', label: 'Attach Queued File' },
  { value: 'clear_canvas', label: 'Clear Excalidraw Canvas' },
];

const wfList = document.getElementById('wfList') as HTMLDivElement;
const searchInput = document.getElementById('searchInput') as HTMLInputElement;
const statusPill = document.getElementById('statusPill') as HTMLSpanElement;
const emptyState = document.getElementById('emptyState') as HTMLDivElement;
const editor = document.getElementById('editor') as HTMLElement;
const wfNameInput = document.getElementById('wfNameInput') as HTMLInputElement;
const wfStartUrlInput = document.getElementById('wfStartUrlInput') as HTMLInputElement;
const wfEmailsInput = document.getElementById('wfEmailsInput') as HTMLInputElement;
const wfGoalInput = document.getElementById('wfGoalInput') as HTMLInputElement;
const metaStats = document.getElementById('metaStats') as HTMLDivElement;
const flowTrack = document.getElementById('flowTrack') as HTMLDivElement;

const newWfBtn = document.getElementById('newWfBtn') as HTMLButtonElement;
const openSettingsBtn = document.getElementById('openSettingsBtn') as HTMLButtonElement;
const importBtn = document.getElementById('importBtn') as HTMLButtonElement;
const importFile = document.getElementById('importFile') as HTMLInputElement;
const exportAllBtn = document.getElementById('exportAllBtn') as HTMLButtonElement;
const dupWfBtn = document.getElementById('dupWfBtn') as HTMLButtonElement;
const exportOneBtn = document.getElementById('exportOneBtn') as HTMLButtonElement;
const delWfBtn = document.getElementById('delWfBtn') as HTMLButtonElement;
const runWfBtn = document.getElementById('runWfBtn') as HTMLButtonElement;
const saveWfBtn = document.getElementById('saveWfBtn') as HTMLButtonElement;
const addStepEndBtn = document.getElementById('addStepEndBtn') as HTMLButtonElement;

let macros: WorkflowMacro[] = [];
let selectedId: string | null = null;
let draft: WorkflowMacro | null = null;
let dirty = false;

function setStatus(text: string, isDirty = false): void {
  statusPill.textContent = text;
  statusPill.classList.toggle('dirty', isDirty);
}

function markDirty(): void {
  dirty = true;
  setStatus('Unsaved changes', true);
}

function defaultActionFor(type: EditableActionType): AgentAction {
  switch (type) {
    case 'navigate':
      return { type: 'navigate', url: 'https://mail.google.com/mail/u/0/#inbox' };
    case 'new_tab':
      return { type: 'new_tab', url: 'https://www.google.com' };
    case 'click':
      return { type: 'click', label: 'Compose' };
    case 'double_click':
      return { type: 'double_click', label: '' };
    case 'type':
      return { type: 'type', label: 'To recipients', text: '', pressEnter: false };
    case 'press':
      return { type: 'press', key: 'Enter' };
    case 'scroll':
      return { type: 'scroll', direction: 'down' };
    case 'zoom':
      return { type: 'zoom', direction: 'fit' };
    case 'wait':
      return { type: 'wait', ms: 800 };
    case 'attach_file':
      return { type: 'attach_file' };
    case 'clear_canvas':
      return { type: 'clear_canvas' };
  }
}

function defaultLabelFor(action: AgentAction): string {
  switch (action.type) {
    case 'navigate':
      return `Open ${action.url || 'URL'}`;
    case 'new_tab':
      return `New tab: ${action.url || 'blank'}`;
    case 'click':
      return `Click "${action.label || 'element'}"`;
    case 'double_click':
      return `Double-click "${action.label || 'element'}"`;
    case 'type':
      return `Type into "${action.label || 'field'}"`;
    case 'press':
      return `Press ${action.key}`;
    case 'scroll':
      return `Scroll ${action.direction}`;
    case 'zoom':
      return `Zoom ${action.direction ?? 'fit'}`;
    case 'wait':
      return `Wait ${action.ms ?? 800}ms`;
    case 'attach_file':
      return 'Attach queued file';
    case 'clear_canvas':
      return 'Clear canvas';
    default:
      return action.type;
  }
}

async function persistAndNotify(msg = 'Saved'): Promise<void> {
  await saveWorkflowMacros(macros);
  void chrome.runtime.sendMessage({ type: 'VECTRA_MACROS_UPDATED' }).catch(() => {});
  dirty = false;
  setStatus(msg, false);
}

function selectMacro(id: string | null): void {
  selectedId = id;
  const found = id ? macros.find((m) => m.id === id) : undefined;
  draft = found ? structuredClone(found) : null;
  dirty = false;
  setStatus('Synced', false);
  renderList();
  renderEditor();
}

function renderList(): void {
  const q = searchInput.value.trim().toLowerCase();
  const filtered = q
    ? macros.filter(
        (m) =>
          m.name.toLowerCase().includes(q) ||
          (m.hostPattern || '').toLowerCase().includes(q) ||
          (m.originalGoal || '').toLowerCase().includes(q)
      )
    : macros;

  wfList.innerHTML = '';
  if (filtered.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'wf-item-meta';
    empty.style.padding = '12px';
    empty.textContent = macros.length === 0 ? 'No saved workflows yet.' : 'No matching workflows.';
    wfList.appendChild(empty);
    return;
  }

  for (const m of filtered) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `wf-item${m.id === selectedId ? ' active' : ''}`;
    const name = document.createElement('div');
    name.className = 'wf-item-name';
    name.textContent = m.name;
    const meta = document.createElement('div');
    meta.className = 'wf-item-meta';
    meta.textContent = `${m.steps.length} step(s) · ${m.hostPattern || '*'} · ${m.runCount || 0} run(s)`;
    btn.append(name, meta);
    btn.onclick = () => selectMacro(m.id);
    wfList.appendChild(btn);
  }
}

function createArrowConnector(insertIndex: number): HTMLDivElement {
  const wrap = document.createElement('div');
  wrap.className = 'arrow-connector';
  wrap.innerHTML = `
    <svg class="arrow-svg" width="24" height="34" viewBox="0 0 24 34" fill="none" aria-hidden="true">
      <line x1="12" y1="0" x2="12" y2="27" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>
      <path d="M6 22L12 29L18 22" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
    </svg>
  `;
  const ins = document.createElement('button');
  ins.type = 'button';
  ins.className = 'insert-btn';
  ins.textContent = '+ Insert step';
  ins.onclick = () => {
    if (!draft) return;
    const action = defaultActionFor('click');
    draft.steps.splice(insertIndex, 0, {
      action,
      label: defaultLabelFor(action),
      recordedUrl: draft.startUrl,
    });
    markDirty();
    renderFlow();
  };
  wrap.appendChild(ins);
  return wrap;
}

function makeField(label: string, input: HTMLElement, span2 = false): HTMLLabelElement {
  const wrap = document.createElement('label');
  wrap.className = `field${span2 ? ' span-2' : ''}`;
  const span = document.createElement('span');
  span.textContent = label;
  wrap.append(span, input);
  return wrap;
}

function renderStepFields(container: HTMLDivElement, step: MacroStep): void {
  const a = step.action;
  if (a.type === 'navigate' || a.type === 'new_tab') {
    const inp = document.createElement('input');
    inp.type = 'url';
    inp.placeholder = 'https://...';
    inp.value = a.url ?? '';
    inp.oninput = () => {
      a.url = inp.value;
      markDirty();
    };
    container.appendChild(makeField('Target URL', inp, true));
    return;
  }
  if (a.type === 'click' || a.type === 'double_click' || a.type === 'hover') {
    const lblInp = document.createElement('input');
    lblInp.type = 'text';
    lblInp.placeholder = 'Exact visible button/link label (e.g. Compose, Send)';
    lblInp.value = a.label ?? '';
    lblInp.oninput = () => {
      a.label = lblInp.value;
      markDirty();
    };
    container.appendChild(makeField('Element Label', lblInp, true));
    return;
  }
  if (a.type === 'type') {
    const lblInp = document.createElement('input');
    lblInp.type = 'text';
    lblInp.placeholder = 'Field label (e.g. To recipients, Subject, Message Body)';
    lblInp.value = a.label ?? '';
    lblInp.oninput = () => {
      a.label = lblInp.value;
      markDirty();
    };
    const txtInp = document.createElement('input');
    txtInp.type = 'text';
    txtInp.placeholder = 'Text to enter';
    txtInp.value = a.text ?? '';
    txtInp.oninput = () => {
      a.text = txtInp.value;
      markDirty();
    };
    const enterWrap = document.createElement('label');
    enterWrap.className = 'check-inline span-2';
    const enterChk = document.createElement('input');
    enterChk.type = 'checkbox';
    enterChk.checked = Boolean(a.pressEnter);
    enterChk.onchange = () => {
      a.pressEnter = enterChk.checked;
      markDirty();
    };
    const enterTxt = document.createElement('span');
    enterTxt.textContent = 'Press Enter after typing';
    enterWrap.append(enterChk, enterTxt);
    container.append(makeField('Target Field Label', lblInp), makeField('Text Value', txtInp), enterWrap);
    return;
  }
  if (a.type === 'press') {
    const keyInp = document.createElement('input');
    keyInp.type = 'text';
    keyInp.placeholder = 'Enter, Escape, f, Tab...';
    keyInp.value = a.key ?? 'Enter';
    keyInp.oninput = () => {
      a.key = keyInp.value;
      markDirty();
    };
    container.appendChild(makeField('Key / Shortcut', keyInp, true));
    return;
  }
  if (a.type === 'scroll') {
    const sel = document.createElement('select');
    for (const d of ['down', 'up', 'top', 'bottom'] as const) {
      const opt = document.createElement('option');
      opt.value = d;
      opt.textContent = d;
      opt.selected = a.direction === d;
      sel.appendChild(opt);
    }
    sel.onchange = () => {
      a.direction = sel.value as typeof a.direction;
      markDirty();
    };
    container.appendChild(makeField('Direction', sel, true));
    return;
  }
  if (a.type === 'zoom') {
    const sel = document.createElement('select');
    for (const d of ['in', 'out', 'fit', 'reset', 'selection'] as const) {
      const opt = document.createElement('option');
      opt.value = d;
      opt.textContent = d;
      opt.selected = (a.direction ?? 'fit') === d;
      sel.appendChild(opt);
    }
    sel.onchange = () => {
      a.direction = sel.value as typeof a.direction;
      markDirty();
    };
    container.appendChild(makeField('Zoom Action', sel, true));
    return;
  }
  if (a.type === 'wait') {
    const msInp = document.createElement('input');
    msInp.type = 'number';
    msInp.min = '100';
    msInp.max = '10000';
    msInp.step = '100';
    msInp.value = String(a.ms ?? 800);
    msInp.oninput = () => {
      a.ms = Math.max(100, Math.min(10_000, Number(msInp.value) || 800));
      markDirty();
    };
    container.appendChild(makeField('Delay (ms)', msInp, true));
    return;
  }
  const note = document.createElement('div');
  note.className = 'wf-item-meta span-2';
  note.textContent = `Action "${a.type}" runs automatically with no extra fields required.`;
  container.appendChild(note);
}

function renderFlow(): void {
  flowTrack.innerHTML = '';
  if (!draft) return;

  const startPill = document.createElement('div');
  startPill.className = 'flow-endpoint start';
  startPill.textContent = `Start · ${draft.hostPattern || '*'}`;
  flowTrack.appendChild(startPill);

  const currentDraft = draft;
  currentDraft.steps.forEach((step, idx) => {
    flowTrack.appendChild(createArrowConnector(idx));

    const node = document.createElement('div');
    node.className = 'step-node';

    const head = document.createElement('div');
    head.className = 'step-head';

    const left = document.createElement('div');
    left.className = 'step-left';

    const num = document.createElement('span');
    num.className = 'step-num';
    num.textContent = String(idx + 1);

    const typeSel = document.createElement('select');
    typeSel.className = 'step-type';
    const known = ACTION_OPTIONS.some((o) => o.value === step.action.type);
    if (!known) {
      const customOpt = document.createElement('option');
      customOpt.value = step.action.type;
      customOpt.textContent = step.action.type;
      customOpt.selected = true;
      typeSel.appendChild(customOpt);
    }
    for (const optDef of ACTION_OPTIONS) {
      const opt = document.createElement('option');
      opt.value = optDef.value;
      opt.textContent = optDef.label;
      opt.selected = step.action.type === optDef.value;
      typeSel.appendChild(opt);
    }
    typeSel.onchange = () => {
      if (!draft) return;
      const nextAct = defaultActionFor(typeSel.value as EditableActionType);
      step.action = nextAct;
      step.label = defaultLabelFor(nextAct);
      markDirty();
      renderFlow();
    };

    const labelInp = document.createElement('input');
    labelInp.type = 'text';
    labelInp.className = 'step-label-input';
    labelInp.placeholder = 'Step title';
    labelInp.value = step.label;
    labelInp.oninput = () => {
      step.label = labelInp.value;
      markDirty();
    };

    left.append(num, typeSel, labelInp);

    const controls = document.createElement('div');
    controls.className = 'step-controls';

    const upBtn = document.createElement('button');
    upBtn.type = 'button';
    upBtn.className = 'icon-mini';
    upBtn.textContent = 'Up';
    upBtn.disabled = idx === 0;
    upBtn.onclick = () => {
      if (!draft || idx === 0) return;
      const [moved] = draft.steps.splice(idx, 1);
      draft.steps.splice(idx - 1, 0, moved!);
      markDirty();
      renderFlow();
    };

    const downBtn = document.createElement('button');
    downBtn.type = 'button';
    downBtn.className = 'icon-mini';
    downBtn.textContent = 'Down';
    downBtn.disabled = idx === currentDraft.steps.length - 1;
    downBtn.onclick = () => {
      if (!draft || idx >= draft.steps.length - 1) return;
      const [moved] = draft.steps.splice(idx, 1);
      draft.steps.splice(idx + 1, 0, moved!);
      markDirty();
      renderFlow();
    };

    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'icon-mini del';
    delBtn.textContent = 'Remove';
    delBtn.onclick = () => {
      if (!draft) return;
      draft.steps.splice(idx, 1);
      markDirty();
      renderFlow();
    };

    controls.append(upBtn, downBtn, delBtn);
    head.append(left, controls);

    const fields = document.createElement('div');
    fields.className = 'step-fields';
    renderStepFields(fields, step);

    node.append(head, fields);
    flowTrack.appendChild(node);
  });

  flowTrack.appendChild(createArrowConnector(draft.steps.length));

  const endPill = document.createElement('div');
  endPill.className = 'flow-endpoint end';
  endPill.textContent = `Done · ${draft.steps.length} step(s)`;
  flowTrack.appendChild(endPill);
}

function renderEditor(): void {
  if (!draft) {
    emptyState.classList.remove('hidden');
    editor.classList.add('hidden');
    return;
  }
  emptyState.classList.add('hidden');
  editor.classList.remove('hidden');
  wfNameInput.value = draft.name;
  wfStartUrlInput.value = draft.startUrl ?? '';
  wfEmailsInput.value = (draft.savedEmails ?? []).join(', ');
  wfGoalInput.value = draft.originalGoal ?? '';
  metaStats.textContent = `${draft.steps.length} step(s) · ${draft.runCount || 0} run(s) · ~${(draft.estimatedTokensSaved || 0).toLocaleString()} tokens saved`;
  renderFlow();
}

function downloadJson(data: unknown, filename: string): void {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

wfNameInput.oninput = () => {
  if (!draft) return;
  draft.name = wfNameInput.value;
  markDirty();
};
wfStartUrlInput.oninput = () => {
  if (!draft) return;
  draft.startUrl = wfStartUrlInput.value.trim() || undefined;
  draft.hostPattern = extractHostFromUrl(draft.startUrl ?? '') || '*';
  markDirty();
};
wfEmailsInput.oninput = () => {
  if (!draft) return;
  const list = wfEmailsInput.value
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  draft.savedEmails = list.length ? list : undefined;
  markDirty();
};
wfGoalInput.oninput = () => {
  if (!draft) return;
  draft.originalGoal = wfGoalInput.value.trim() || undefined;
  markDirty();
};
searchInput.oninput = () => renderList();

addStepEndBtn.onclick = () => {
  if (!draft) return;
  const action = defaultActionFor('click');
  draft.steps.push({ action, label: defaultLabelFor(action), recordedUrl: draft.startUrl });
  markDirty();
  renderFlow();
};

async function saveCurrentDraft(): Promise<void> {
  if (!draft) return;
  const cleanName = draft.name.trim().slice(0, 64) || 'Saved workflow';
  draft.name = cleanName;
  draft.hostPattern = extractHostFromUrl(draft.startUrl ?? '') || draft.hostPattern || '*';
  const idx = macros.findIndex((m) => m.id === draft!.id);
  if (idx >= 0) macros[idx] = structuredClone(draft);
  else macros.unshift(structuredClone(draft));
  await persistAndNotify('Saved');
  renderList();
  renderEditor();
}

saveWfBtn.onclick = () => {
  void saveCurrentDraft();
};

runWfBtn.onclick = async () => {
  if (!draft) return;
  if (dirty) await saveCurrentDraft();
  await chrome.runtime.sendMessage({ type: 'VECTRA_RUN_MACRO', id: draft.id });
  setStatus('Running workflow...', false);
};

dupWfBtn.onclick = async () => {
  if (!draft) return;
  const copy: WorkflowMacro = {
    ...structuredClone(draft),
    id: `macro-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    name: `${draft.name} (Copy)`.slice(0, 64),
    createdAt: Date.now(),
    runCount: 0,
    estimatedTokensSaved: 0,
  };
  macros.unshift(copy);
  await persistAndNotify('Duplicated');
  selectMacro(copy.id);
};

delWfBtn.onclick = async () => {
  if (!draft) return;
  macros = macros.filter((m) => m.id !== draft!.id);
  await persistAndNotify('Deleted');
  selectMacro(macros[0]?.id ?? null);
};

exportOneBtn.onclick = () => {
  if (!draft) return;
  downloadJson([draft], `vectra-workflow-${draft.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 32) || 'export'}.json`);
};

exportAllBtn.onclick = () => {
  downloadJson(macros, 'vectra-workflows-all.json');
};

importBtn.onclick = () => importFile.click();
importFile.onchange = async () => {
  const file = importFile.files?.[0];
  importFile.value = '';
  if (!file) return;
  try {
    const parsed = JSON.parse(await file.text()) as unknown;
    const arr = Array.isArray(parsed) ? parsed : [parsed];
    let added = 0;
    for (const item of arr) {
      if (item && typeof item === 'object' && 'steps' in item && Array.isArray((item as WorkflowMacro).steps)) {
        const m = item as WorkflowMacro;
        macros.unshift({
          ...m,
          id: `macro-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
          name: (m.name || 'Imported workflow').slice(0, 64),
          hostPattern: m.hostPattern || extractHostFromUrl(m.startUrl ?? '') || '*',
          createdAt: Date.now(),
        });
        added++;
      }
    }
    macros = macros.slice(0, 40);
    await persistAndNotify(`Imported ${added} workflow(s)`);
    selectMacro(macros[0]?.id ?? null);
  } catch {
    setStatus('Invalid JSON file', true);
  }
};

newWfBtn.onclick = async () => {
  const created: WorkflowMacro = {
    id: `macro-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    name: 'New Workflow',
    hostPattern: 'mail.google.com',
    startUrl: 'https://mail.google.com/mail/u/0/#inbox',
    createdAt: Date.now(),
    runCount: 0,
    estimatedTokensSaved: 0,
    steps: [
      {
        action: { type: 'navigate', url: 'https://mail.google.com/mail/u/0/#inbox' },
        label: 'Open Gmail',
        recordedUrl: 'https://mail.google.com/mail/u/0/#inbox',
      },
      {
        action: { type: 'click', label: 'Compose' },
        label: 'Click "Compose"',
        recordedUrl: 'https://mail.google.com/mail/u/0/#inbox',
      },
    ],
  };
  macros.unshift(created);
  await persistAndNotify('Created');
  selectMacro(created.id);
};

openSettingsBtn.onclick = () => {
  void chrome.runtime.openOptionsPage();
};

async function init(): Promise<void> {
  macros = await loadWorkflowMacros();
  const params = new URLSearchParams(location.search);
  const targetId = params.get('id');
  if (targetId && macros.some((m) => m.id === targetId)) {
    selectMacro(targetId);
  } else {
    selectMacro(macros[0]?.id ?? null);
  }
}

void init();
