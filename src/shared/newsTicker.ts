export function parseNewsTickerMessages(value: string): string[] {
  return value
     .split(/\r?\n/)
    .map((message) => message.trim())
    .filter(Boolean)
    .slice(0, 20);
}

export function getNewsTickerRepeatCount(messages: string[]): number {
  if (messages.length === 0) return 0;
  const estimatedQueueWidth = messages.join('  ◆  ').length * 8.2 + messages.length * 52;
  return Math.max(1, Math.min(20, Math.ceil(1100 / Math.max(estimatedQueueWidth, 1))));
}

export function getNewsTickerDuration(messages: string[], configuredSpeed = 5): number {
  if (messages.length === 0) return 0;

  const numericSpeed = Number(configuredSpeed);
  const speed = Math.min(10, Math.max(1, Number.isFinite(numericSpeed) ? numericSpeed : 5));
  const estimatedQueueWidth = messages.join('  ◆  ').length * 8.2 + messages.length * 52;
  const repeatCount = getNewsTickerRepeatCount(messages);
  const loopWidth = estimatedQueueWidth * repeatCount;
  const pixelsPerSecond = 42 + speed * 16;
  const duration = loopWidth / pixelsPerSecond;

  return Math.round(Math.min(90, Math.max(6, duration)) * 10) / 10;
}
