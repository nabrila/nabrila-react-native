import type { strings } from '../generated/strings.ts';

/** The texts of one language: the same keys in all of them, any text. */
export type FlowStrings = Record<keyof (typeof strings)['en'], string>;
