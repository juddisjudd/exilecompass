export type HotkeyActionId =
  | 'toggleClickThrough'
  | 'toggleHidden'
  | 'refreshStatus'
  | 'toggleSettings'
  | 'toggleCampaignTimer'
  | 'campaignCompleteNext'
  | 'campaignUndoLast'
  | 'toggleActDecoder';

export interface HotkeyAction {
  id: HotkeyActionId;
  description: string;
  defaultCombo: string;
  /** Restricts this action to one game's settings hotkey list (e.g.
   *  Act-Decoder is PoE1-only). Omit for actions relevant to both games. */
  game?: 'poe1' | 'poe2';
}

export const HOTKEY_ACTIONS: HotkeyAction[] = [
  { id: 'toggleClickThrough', description: 'Toggle click-through mode', defaultCombo: 'Ctrl+Shift+C' },
  { id: 'toggleHidden', description: 'Hide/show overlay', defaultCombo: 'Ctrl+Shift+H' },
  { id: 'refreshStatus', description: 'Refresh game detection', defaultCombo: 'Ctrl+Shift+R' },
  { id: 'toggleSettings', description: 'Toggle settings panel', defaultCombo: 'Ctrl+Shift+Comma' },
  { id: 'toggleCampaignTimer', description: 'Start/stop campaign timer', defaultCombo: 'Ctrl+Shift+T' },
  { id: 'campaignCompleteNext', description: 'Complete next campaign objective', defaultCombo: 'Ctrl+Shift+X' },
  { id: 'campaignUndoLast', description: 'Undo last campaign objective', defaultCombo: 'Ctrl+Shift+Z' },
  { id: 'toggleActDecoder', description: 'Toggle Act-Decoder overlay', defaultCombo: 'Ctrl+Shift+D', game: 'poe1' },
];

const STORAGE_KEY = 'EXILECOMPASS_HOTKEYS_V1';

export type HotkeyBindings = Record<HotkeyActionId, string>;

function normalizeKeyToken(token: string): string | null {
  const t = token.trim().toLowerCase();
  if (!t) {
    return null;
  }

  if (t === ',' || t === 'comma') return 'Comma';
  if (t === '.' || t === 'period' || t === 'dot') return 'Period';
  if (t === 'space' || t === 'spacebar') return 'Space';
  if (t === 'esc' || t === 'escape') return 'Escape';
  if (t === 'enter' || t === 'return') return 'Enter';
  if (t === 'tab') return 'Tab';

  const numpad = /^num(?:pad)?(\d|add|subtract|multiply|divide|decimal|enter)$/.exec(t);
  if (numpad) {
    const suffix = numpad[1];
    return `Numpad${suffix.charAt(0).toUpperCase()}${suffix.slice(1)}`;
  }

  if (t.length === 1) {
    return t.toUpperCase();
  }

  if (/^f([1-9]|1[0-2])$/.test(t)) {
    return t.toUpperCase();
  }

  return token.trim();
}

export function normalizeHotkeyCombo(input: string): string | null {
  const raw = input.trim();
  if (!raw) {
    return null;
  }

  const tokens = raw
    .split('+')
    .map((part) => part.trim())
    .filter(Boolean);

  if (tokens.length === 0) {
    return null;
  }

  let ctrl = false;
  let shift = false;
  let alt = false;
  let meta = false;
  let key: string | null = null;

  for (const token of tokens) {
    const lower = token.toLowerCase();

    if (lower === 'ctrl' || lower === 'control') {
      ctrl = true;
      continue;
    }
    if (lower === 'shift') {
      shift = true;
      continue;
    }
    if (lower === 'alt' || lower === 'option') {
      alt = true;
      continue;
    }
    if (lower === 'meta' || lower === 'cmd' || lower === 'command' || lower === 'win') {
      meta = true;
      continue;
    }

    const normalizedKey = normalizeKeyToken(token);
    if (!normalizedKey || key) {
      return null;
    }
    key = normalizedKey;
  }

  if (!key) {
    return null;
  }

  const parts: string[] = [];
  if (ctrl) parts.push('Ctrl');
  if (shift) parts.push('Shift');
  if (alt) parts.push('Alt');
  if (meta) parts.push('Meta');
  parts.push(key);

  return parts.join('+');
}

function getEventKeyToken(event: KeyboardEvent): string {
  const { code, key } = event;

  // `key` reports "4" for both Numpad4 and Digit4 (and "$" for Shift+4), but the OS registers them as different keys.
  if (/^Numpad(\d|Add|Subtract|Multiply|Divide|Decimal|Enter)$/.test(code)) return code;
  const digit = /^Digit(\d)$/.exec(code);
  if (digit) return digit[1];
  if (code === 'Comma' || key === ',') return 'Comma';
  if (code === 'Period' || key === '.') return 'Period';

  if (key === ' ') return 'Space';
  if (key === 'Esc') return 'Escape';
  if (/^[a-z]$/i.test(key)) return key.toUpperCase();
  const letter = /^Key([A-Z])$/.exec(code);
  if (letter) return letter[1];
  if (key.length === 1) return key.toUpperCase();

  return key;
}

// NumpadEnter is here because global-hotkey registers it as VK_RETURN, which is also the main Enter key.
const TYPING_KEY_NAMES = new Set(['Comma', 'Period', 'Space', 'Enter', 'NumpadEnter', 'Tab', 'Backspace']);

// RegisterHotKey consumes its key system-wide, so a plain typing key could no longer be typed in any app.
export function comboBlocksTyping(combo: string): boolean {
  const normalized = normalizeHotkeyCombo(combo);
  if (!normalized) return false;
  const parts = normalized.split('+');
  const key = parts[parts.length - 1];
  const modifiers = parts.slice(0, -1);
  if (modifiers.some((mod) => mod === 'Ctrl' || mod === 'Alt' || mod === 'Meta')) return false;
  return key.length === 1 || TYPING_KEY_NAMES.has(key);
}

/** Builds a normalized combo string from a live keydown event, for the "press
 *  your hotkey" capture UI (as opposed to typing text and normalizing it).
 *  Returns null while only a modifier is held — the capture UI should keep
 *  listening rather than finalize on a bare Ctrl/Shift/Alt/Meta press. */
export function comboFromKeyboardEvent(event: KeyboardEvent): string | null {
  if (event.key === 'Control' || event.key === 'Shift' || event.key === 'Alt' || event.key === 'Meta') {
    return null;
  }

  const parts: string[] = [];
  if (event.ctrlKey) parts.push('Ctrl');
  if (event.shiftKey) parts.push('Shift');
  if (event.altKey) parts.push('Alt');
  if (event.metaKey) parts.push('Meta');
  parts.push(getEventKeyToken(event));

  return parts.join('+');
}

export function hotkeyMatchesEvent(event: KeyboardEvent, combo: string): boolean {
  const normalized = normalizeHotkeyCombo(combo);
  if (!normalized) {
    return false;
  }

  const parts = normalized.split('+');
  const key = parts[parts.length - 1];
  const modifiers = new Set(parts.slice(0, -1));

  const expectedCtrl = modifiers.has('Ctrl');
  const expectedShift = modifiers.has('Shift');
  const expectedAlt = modifiers.has('Alt');
  const expectedMeta = modifiers.has('Meta');

  if (event.ctrlKey !== expectedCtrl) return false;
  if (event.shiftKey !== expectedShift) return false;
  if (event.altKey !== expectedAlt) return false;
  if (event.metaKey !== expectedMeta) return false;

  return getEventKeyToken(event) === key;
}

export function getDefaultHotkeyBindings(): HotkeyBindings {
  return HOTKEY_ACTIONS.reduce((acc, action) => {
    acc[action.id] = action.defaultCombo;
    return acc;
  }, {} as HotkeyBindings);
}

export function loadHotkeyBindings(): HotkeyBindings {
  const defaults = getDefaultHotkeyBindings();

  if (typeof window === 'undefined') {
    return defaults;
  }

  const raw = window.localStorage.getItem(STORAGE_KEY);
  if (!raw) {
    return defaults;
  }

  try {
    const parsed = JSON.parse(raw) as Partial<Record<HotkeyActionId, string>>;
    const merged = { ...defaults };

    for (const action of HOTKEY_ACTIONS) {
      const value = parsed[action.id];
      if (typeof value === 'string') {
        const normalized = normalizeHotkeyCombo(value);
        if (normalized) {
          // Capture used to save a numpad digit as a bare "4", which registered the top-row key instead.
          merged[action.id] = /^\d$/.test(normalized) ? `Numpad${normalized}` : normalized;
        }
      }
    }

    return merged;
  } catch {
    return defaults;
  }
}

export function saveHotkeyBindings(bindings: HotkeyBindings): void {
  if (typeof window === 'undefined') {
    return;
  }

  window.localStorage.setItem(STORAGE_KEY, JSON.stringify(bindings));
}
