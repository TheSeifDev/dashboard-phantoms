/** Accept only absolute HTTP(S) URLs without embedded credentials. */
export function safeHttpUrl(value: string): string | null {
  if (value.length > 2048 || !/^https?:\/\//i.test(value) || /[\s\u0000-\u001f\u007f\\]/.test(value)) return null;
  try {
    const url = new URL(value);
    if (!['http:', 'https:'].includes(url.protocol) || !url.hostname || url.username || url.password) return null;
    return url.href;
  } catch { return null; }
}
