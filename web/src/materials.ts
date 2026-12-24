// What parts can be made of: looks for the realistic view and densities for the weight.

import { say, type Text } from './i18n';

/** g/cm³ */
export const DENSITIES: [Text, number][] = [
  [['Steel', 'Stahl'], 7.85], [['Stainless steel 1.4301 (304)', 'Edelstahl 1.4301'], 7.9], [['Cast iron', 'Gusseisen'], 7.2], [['Aluminium', 'Aluminium'], 2.7], [['Copper', 'Kupfer'], 8.96], [['Brass', 'Messing'], 8.5], [['Titanium', 'Titan'], 4.5],
  ['Magnesium', 1.74], [['Zinc', 'Zink'], 7.14], ['ABS', 1.05], ['PLA', 1.24], ['PETG', 1.27], ['PA 6', 1.14], ['PA 6 GF30', 1.36], ['PA 12', 1.01], ['PC', 1.2], ['PC/ABS', 1.13], ['POM', 1.41], ['PP', 0.91], ['PE', 0.95], ['PVC', 1.38], ['PMMA', 1.18], ['PTFE', 2.2], ['PEEK', 1.3], ['TPU', 1.2],
];

/** Surface patterns, computed in the shader */
export const PATTERN = { none: 0, brushed: 1, cast: 2, blasted: 3, wood: 4, carbon: 5, layers: 6, glass: 7, sinter: 8, fibre: 9, coarse: 10, leather: 11, ribs: 12, fine: 13 } as const;

export interface Look {
  id: string; name: Text;
  /** Without one the part keeps its colour. */
  color?: string;
  metal: number; rough: number;
  /** Clear lacquer; below 0: how far light gets into the material, as in milky plastics. On clear ones: how strongly they are tinted. */
  coat: number;
  pattern: keyof typeof PATTERN; group?: Group;
}
export type Group = 'metal' | 'plastic' | 'other';
export const GROUPS: [Group, Text][] = [['metal', ['Metal', 'Metall']], ['plastic', ['Plastic', 'Kunststoff']], ['other', ['Other', 'Andere']]];

/** The first is what everything without a material is shown as. New ones go to the end: the order is the number in the shader (at most 64). */
export const LOOKS: Look[] = [
  { id: 'none', name: ['None', 'Ohne'], metal: 0, rough: 0.42, coat: 0, pattern: 'none' },
  { id: 'steel', name: ['Brushed steel', 'Stahl gebürstet'], color: '#c3c6c9', metal: 1, rough: 0.34, coat: 0, pattern: 'brushed' },
  { id: 'chrome', name: ['Chrome', 'Chrom'], color: '#e8eaec', metal: 1, rough: 0.04, coat: 0, pattern: 'none' },
  { id: 'aluminium', name: ['Matt aluminium', 'Alu matt'], color: '#d3d6d9', metal: 1, rough: 0.46, coat: 0, pattern: 'blasted' },
  { id: 'anodized', name: ['Anodised aluminium', 'Alu eloxiert'], metal: 0.85, rough: 0.36, coat: 0, pattern: 'blasted' },
  { id: 'brass', name: ['Brass', 'Messing'], color: '#dcb765', metal: 1, rough: 0.2, coat: 0, pattern: 'none' },
  { id: 'copper', name: ['Copper', 'Kupfer'], color: '#dd9576', metal: 1, rough: 0.22, coat: 0, pattern: 'none' },
  { id: 'gold', name: 'Gold', color: '#f3cd72', metal: 1, rough: 0.12, coat: 0, pattern: 'none' },
  { id: 'iron', name: ['Cast iron', 'Gusseisen'], color: '#54575a', metal: 0.7, rough: 0.62, coat: 0, pattern: 'cast' },
  { id: 'matte', name: ['Matt plastic', 'Kunststoff matt'], metal: 0, rough: 0.62, coat: 0, pattern: 'blasted' },
  { id: 'gloss', name: ['Glossy plastic', 'Kunststoff glänzend'], metal: 0, rough: 0.14, coat: 0, pattern: 'none' },
  { id: 'paint', name: ['Paint', 'Lack'], metal: 0.3, rough: 0.4, coat: 1, pattern: 'none' },
  { id: 'print', name: ['3D print', '3D-Druck'], metal: 0, rough: 0.45, coat: 0, pattern: 'layers' },
  { id: 'rubber', name: ['Rubber', 'Gummi'], color: '#26282a', metal: 0, rough: 0.85, coat: 0, pattern: 'none' },
  { id: 'glass', name: ['Glass', 'Glas'], color: '#dcebe9', metal: 0, rough: 0.03, coat: 0, pattern: 'glass' },
  { id: 'wood', name: ['Wood', 'Holz'], color: '#c4935c', metal: 0, rough: 0.5, coat: 0, pattern: 'wood' },
  { id: 'carbon', name: 'Carbon', color: '#3a3d40', metal: 0.5, rough: 0.38, coat: 1, pattern: 'carbon' },
  { id: 'pa', name: 'PA (Nylon)', color: '#e6e0cf', metal: 0, rough: 0.46, coat: -0.45, pattern: 'fine', group: 'plastic' },
  { id: 'pagf', name: 'PA GF30', color: '#2b2d2f', metal: 0, rough: 0.64, coat: 0, pattern: 'fibre', group: 'plastic' },
  { id: 'pa12', name: 'PA 12 (SLS)', color: '#d9d7d1', metal: 0, rough: 0.85, coat: -0.15, pattern: 'sinter', group: 'plastic' },
  { id: 'pp', name: 'PP', color: '#dfe5e6', metal: 0, rough: 0.34, coat: -0.75, pattern: 'none', group: 'plastic' },
  { id: 'pe', name: 'PE', color: '#eceee9', metal: 0, rough: 0.5, coat: -0.6, pattern: 'none', group: 'plastic' },
  { id: 'pc', name: ['PC clear', 'PC klar'], color: '#e3edf3', metal: 0, rough: 0.05, coat: 0.08, pattern: 'glass', group: 'plastic' },
  { id: 'clear', name: ['PC / PMMA coloured', 'PC / PMMA farbig'], metal: 0, rough: 0.05, coat: 1, pattern: 'glass', group: 'plastic' },
  { id: 'pcabs', name: 'PC/ABS', color: '#34373a', metal: 0, rough: 0.52, coat: 0, pattern: 'fine', group: 'plastic' },
  { id: 'abs', name: 'ABS', color: '#e9e3d2', metal: 0, rough: 0.27, coat: 0, pattern: 'none', group: 'plastic' },
  { id: 'pom', name: 'POM', color: '#f1f1ee', metal: 0, rough: 0.24, coat: -0.35, pattern: 'none', group: 'plastic' },
  { id: 'pvc', name: 'PVC', color: '#878e94', metal: 0, rough: 0.33, coat: 0, pattern: 'none', group: 'plastic' },
  { id: 'ptfe', name: 'PTFE', color: '#f3f3f0', metal: 0, rough: 0.6, coat: -0.55, pattern: 'none', group: 'plastic' },
  { id: 'peek', name: 'PEEK', color: '#b59d75', metal: 0, rough: 0.42, coat: 0, pattern: 'fine', group: 'plastic' },
  { id: 'tpu', name: 'TPU', color: '#3b3f43', metal: 0, rough: 0.66, coat: -0.2, pattern: 'none', group: 'plastic' },
];
for (const l of LOOKS) l.group ??= ['matte', 'gloss', 'print'].includes(l.id) ? 'plastic' : ['paint', 'rubber', 'glass', 'wood', 'carbon'].includes(l.id) ? 'other' : 'metal';

/** Surface structures that can be put on every material. The first leaves it as it is; the order is the number in the shader (at most 8). */
export const STRUCTURES: { id: string; name: Text; pattern: keyof typeof PATTERN; /** Limits of the roughness */ rough: [number, number] }[] = [
  { id: '', name: ['As material', 'Wie Material'], pattern: 'none', rough: [0, 1] },
  { id: 'polished', name: ['Polished', 'Poliert'], pattern: 'none', rough: [0.04, 0.09] },
  { id: 'fine', name: ['Fine eroded', 'Fein erodiert'], pattern: 'fine', rough: [0.45, 0.7] },
  { id: 'coarse', name: ['Coarse eroded', 'Grob erodiert'], pattern: 'coarse', rough: [0.55, 0.8] },
  { id: 'leather', name: ['Leather grain', 'Leder\u00adnarbe'], pattern: 'leather', rough: [0.4, 0.6] },
  { id: 'brushed', name: ['Brushed', 'Gebürstet'], pattern: 'brushed', rough: [0.3, 0.5] },
  { id: 'ribs', name: ['Ribbed', 'Geriffelt'], pattern: 'ribs', rough: [0.15, 0.6] },
  { id: 'layers', name: ['3D print', '3D-Druck'], pattern: 'layers', rough: [0.35, 0.6] },
];

// A finish is written as `material`, `material/structure` or `material/structure/dyed`; `none/leather` is only a structure.
const NUMBER = new Map(LOOKS.map((l, i) => [l.id, i])), STRUCTURE = new Map(STRUCTURES.map((t, i) => [t.id, i]));
const material = (id: string | undefined) => NUMBER.get(id?.split('/')[0] ?? 'none') ?? 0;
const structure = (id: string | undefined) => STRUCTURE.get(id?.split('/')[1] ?? '') ?? 0;
export const lookNumber = (id: string | undefined) => material(id) + 64 * structure(id);
export const lookOf = (id: string | undefined): Look => LOOKS[material(id)];
/** Colour a material brings along. A colour chosen before is only hidden by it and returns without the material; one chosen afterwards dyes it. */
export const colorOf = (id: string | undefined) => (id?.split('/')[2] === 'dyed' ? undefined : lookOf(id).color);
/** The same finish with the colour of the part instead of its own, if `on`. */
export function dyed(id: string, on: boolean): string {
  const [m, t = ''] = id.split('/');
  if (!lookOf(m).color) return id;
  return on ? `${m}/${t}/dyed` : t ? `${m}/${t}` : m;
}
export const isClear = (look: number) => LOOKS[look % 64].pattern === 'glass';
export const lookName = (id: string | undefined) => {
  const [m, t] = [material(id), structure(id)], names = [...(m || !t ? [say(LOOKS[m].name)] : []), ...(t ? [say(STRUCTURES[t].name).replace('\u00ad', '')] : [])];
  return names.join(', ');
};
/** Applies a structure only and keeps the material */
export const KEEP = '*';
/** What a part gets that had the finish `old` */
export function dressed(old: string | undefined, choice: string | null, texture: string): string | null {
  if (choice === null) return null;
  const base = choice === KEEP ? lookOf(old).id : choice;
  const next = texture ? `${base}/${texture}` : base === 'none' ? null : base;
  return next && choice === KEEP && old?.split('/')[2] === 'dyed' ? dyed(next, true) : next;
}

export type LightId = 'studio' | 'day' | 'dark' | 'warm';
/** Rooms around the part; the order is the number in the shader. */
export const ROOMS = [['none', ['None', 'Ohne']], ['white', ['White', 'Weiß']], ['workshop', ['Workshop', 'Werkstatt']], ['wood', ['Wooden floor', 'Holzboden']], ['dark', ['Dark', 'Dunkel']]] as const;
export type RoomId = (typeof ROOMS)[number][0];
/** Sides a part can stand on */
export const BASES: Text[] = [['Bottom', 'Unterseite'], ['Top', 'Oberseite'], ['Front', 'Vorderseite'], ['Back', 'Rückseite'], ['left side', 'linke Seite'], ['right side', 'rechte Seite']];

export const LIGHTS: [LightId, Text][] = [['studio', ['Photo studio', 'Fotostudio']], ['day', ['Daylight', 'Tageslicht']], ['dark', ['Dark, elegant', 'Dunkel, edel']], ['warm', ['Warm room', 'Warmer Raum']]];
