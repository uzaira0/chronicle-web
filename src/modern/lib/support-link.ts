// Contact Support (upstream's ContactSupportButton, dropped in the April 2026 rewrite). A deployment can point it at
// its own help desk with `supportUrl` in runtime-config.js; otherwise it opens Chronicle's public issue tracker.
export const DEFAULT_SUPPORT_URL = 'https://github.com/uzaira0/methodic/issues';

/** The deployment's support address when it is an https or mailto URL, else Chronicle's issue tracker. */
export function supportUrl(config: unknown = Reflect.get(window, '__CHRONICLE_RUNTIME_CONFIG__')): string {
  const value = config && typeof config === 'object' ? (config as { supportUrl?: unknown }).supportUrl : undefined;
  if (typeof value !== 'string') return DEFAULT_SUPPORT_URL;
  try {
    const parsed = new URL(value.trim());
    return parsed.protocol === 'https:' || parsed.protocol === 'mailto:' ? parsed.href : DEFAULT_SUPPORT_URL;
  } catch {
    return DEFAULT_SUPPORT_URL;
  }
}
