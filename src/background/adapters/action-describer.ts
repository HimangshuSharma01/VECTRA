import type { AgentAction, DomElementInfo } from '../../shared/types';

export function describeAgentAction(
  action: AgentAction,
  el?: DomElementInfo,
  queuedAttachmentName?: string
): string {
  const actionLabel = 'label' in action && typeof action.label === 'string' ? action.label : '';
  const label = el?.text || el?.ariaLabel || el?.placeholder || actionLabel || '';
  const short = label
    ? `"${label.slice(0, 42)}"`
    : 'id' in action && action.id !== undefined
      ? `#${action.id}`
      : '';
  switch (action.type) {
    case 'click':
      return `Clicking ${short || 'element'}...`;
    case 'double_click':
      return `Double-clicking ${short || 'element'}...`;
    case 'type':
      return `Typing into ${short || 'field'}...`;
    case 'select':
      return `Selecting "${action.value}" in ${short}...`;
    case 'hover':
      return `Hovering over ${short}...`;
    case 'scroll':
      return `Scrolling ${action.direction}...`;
    case 'zoom':
      return `Zooming ${action.direction ?? `${Math.round((action.factor ?? 1) * 100)}%`}...`;
    case 'press':
      return `Pressing ${action.key}...`;
    case 'highlight':
      return `Highlighting ${action.label || short}...`;
    case 'arrow':
      return `Pointing to ${action.label || short}...`;
    case 'annotate':
      return `Annotating: ${(action.title || action.text).slice(0, 48)}`;
    case 'find_text':
      return `Locating "${action.text.slice(0, 36)}" on page...`;
    case 'draw_path':
      return `Drawing directional path${action.label ? `: ${action.label}` : ''}...`;
    case 'solve_maze':
      return 'Solving maze accurately...';
    case 'clear_annotations':
      return 'Clearing visual guides...';
    case 'clear_canvas':
      return 'Clearing Excalidraw canvas...';
    case 'split_screen':
      return 'Splitting tabs side-by-side...';
    case 'write_notes':
      return 'Inserting notes into document...';
    case 'save_notes':
      return 'Saving notes...';
    case 'drag':
      return `Drawing ${action.tool ?? 'stroke'} on canvas...`;
    case 'draw_stroke':
      return `Drawing ${action.tool ?? 'pen'} stroke...`;
    case 'draw_shapes':
      return `Drawing ${action.shapes.length} shape(s) on canvas...`;
    case 'generate_image':
      return 'Generating image...';
    case 'draw_diagram':
      return `Drawing diagram${action.title ? `: ${action.title.slice(0, 36)}` : ''}...`;
    case 'copy_image':
      return 'Copying image from page...';
    case 'paste_image':
      return 'Pasting image onto page...';
    case 'resize_image':
      return `Resizing image${action.direction ? ` (${action.direction})` : ''}...`;
    case 'attach_file':
      return `Attaching ${queuedAttachmentName || action.name || 'file'}...`;
    default:
      return action.type;
  }
}
