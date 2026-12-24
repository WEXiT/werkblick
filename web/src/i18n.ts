// English and German side by side: every text is written in both languages where it is used.

export type Language = 'en' | 'de';
let language: Language = 'en';

export const setLanguage = (l: Language) => {
  language = l;
  if (typeof document !== 'undefined') document.documentElement.lang = l;
};
/** How numbers and dates are written */
export const locale = () => (language === 'de' ? 'de-DE' : 'en-GB');

/** One of two texts, in the language chosen now */
export const tr = (en: string, de: string) => (language === 'de' ? de : en);

/** A text kept for later, in both languages; a plain string is the same in both, such as a name given by the user. */
export type Text = string | readonly [en: string, de: string];
export const say = (t: Text) => (typeof t === 'string' ? t : t[language === 'de' ? 1 : 0]);
export const blend = (...parts: Text[]): Text => [0, 1].map((i) => parts.map((p) => (typeof p === 'string' ? p : p[i])).join('')) as [string, string];
/** Whether these are the same text, even if one of them was kept in a single language */
export const alike = (a: Text, b: Text) => [a].flat().some((x) => [b].flat().includes(x));
