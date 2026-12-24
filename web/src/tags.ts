// The user's own tags and the places marked with them.

import type { Pick, Vec3 } from './api';

/** `text`: show the name beside each marked place. */
export interface Tag { id: string; name: string; color: string; hidden: boolean; text: boolean }
export interface Mark { id: string; tag: string; pick: Pick; /** Where it was marked from */ side?: Vec3; /** Own text instead of the tag's name */ text?: string; area: number | null; exact: boolean }

export const PALETTE = ['#e5484d', '#f2a516', '#f2d93b', '#3fae5a', '#27a5a0', '#3d86e0', '#8a63d2', '#d6569b', '#8a5a3c', '#5d6b78', '#c9d1d8', '#262b30'];

const STORAGE = 'werkblick.tags';
const START: Tag[] = [['Wichtig', 0], ['Prüfen', 1], ['In Ordnung', 3]].map(([name, i], n) => ({ id: `t${n}`, name: name as string, color: PALETTE[i as number], hidden: false, text: true }));

/** Tags outlast the session; marks belong to the opened file. */
export function loadTags(): { tags: Tag[]; tag: string } {
  try {
    const s = JSON.parse(localStorage.getItem(STORAGE) ?? 'null') as { tags: Tag[]; tag: string } | null;
    if (Array.isArray(s?.tags)) {
      const tags = s.tags.filter((t) => typeof t?.id === 'string' && typeof t.name === 'string' && /^#[0-9a-f]{6}$/i.test(t.color));
      return { tags, tag: tags.some((t) => t.id === s.tag) ? s.tag : tags[0]?.id ?? '' };
    }
  } catch { /* unreadable: begin anew */ }
  return { tags: START, tag: START[0].id };
}

export function storeTags(tags: Tag[], tag: string) {
  try {
    localStorage.setItem(STORAGE, JSON.stringify({ tags, tag }));
  } catch { /* private mode: tags last for this session */ }
}
