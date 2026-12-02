import { strings } from './generated/strings.ts';

type Language = keyof typeof strings;

/** The SDK's texts in the phone's language, English when there is no translation. */
export function flowStrings(tag?: string): (typeof strings)[Language] {
  const resolved =
    tag ??
    (() => {
      try {
        return Intl.DateTimeFormat().resolvedOptions().locale;
      } catch {
        return 'en';
      }
    })();
  const language = resolved.toLowerCase().split(/[-_]/)[0] as string;
  return language in strings ? strings[language as Language] : strings.en;
}
