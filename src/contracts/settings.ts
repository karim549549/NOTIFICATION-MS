export const PRIORITY_MIN = 0;
export const PRIORITY_MAX = 1000;
export const PRIORITY_DEFAULT = 500;

export function assertPriority(priority: number): void {
  if (
    !Number.isInteger(priority) ||
    priority < PRIORITY_MIN ||
    priority > PRIORITY_MAX
  ) {
    throw new RangeError(`Priority out of range: ${priority}`);
  }
}
