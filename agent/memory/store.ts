export interface StoredCheck {
  timestamp: string;
  status: "healthy" | "warning" | "critical";
  summary: Record<string, unknown>;
}

const MAX_HISTORY = 100;
const history: StoredCheck[] = [];

export function pushCheck(check: StoredCheck): void {
  history.push(check);
  if (history.length > MAX_HISTORY) {
    history.shift();
  }
}

export function getRecent(count: number = 10): StoredCheck[] {
  return history.slice(-count);
}

export function getLastStatus(): StoredCheck | undefined {
  return history[history.length - 1];
}
