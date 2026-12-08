export function parseNewsTickerMessages(value: string): string[] {
  return value
    .split(/\\r?\\n/)
    .map((message) => message.trim())
    .filter(Boolean)
    .slice(0, 20);
}

export function getNewsTickerDuration(messages: string[], configuredSpeed = 5): number {
  if (messages.length === 0) return 0;

  const numericSpeed = Number(configuredSpeed);
  const speed = Math.min(10, Math.max(1, Number.isFinite(numericSpeed) ? numericSpeed : 5));
  const contentLength = messages.join('  ◆  ').length;
  const estimatedTravelDistance = 1100 + contentLength * 8.2;
  const pixelsPerSecond = 42 + speed * 16;
  const duration = estimatedTravelDistance / pixelsPerSecond;

  return Math.round(Math.min(90, Math.max(10, duration)) * 10) / 10;
}
