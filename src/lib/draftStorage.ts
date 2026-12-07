const PREFIX = 'ald_draft:';

export function saveDraft<T>(username: string | undefined, formKey: string, value: T): void {
  if (!username) return;
  try {
    sessionStorage.setItem(`${PREFIX}${username}:${formKey}`, JSON.stringify(value));
  } catch {
    // ignore quota errors
  }
}

export function loadDraft<T>(username: string | undefined, formKey: string): T | null {
  if (!username) return null;
  try {
    const raw = sessionStorage.getItem(`${PREFIX}${username}:${formKey}`);
    if (!raw) return null;
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

export function clearDraft(username: string | undefined, formKey: string): void {
  if (!username) return;
  try {
    sessionStorage.removeItem(`${PREFIX}${username}:${formKey}`);
  } catch {
    // ignore
  }
}
