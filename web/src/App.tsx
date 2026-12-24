import { useEffect, useRef, useState } from 'react';
import { api, host } from '#backend';
import type { Info } from './api';
import { Inspector } from './components/Inspector';
import { ShowBar } from './components/Stage';
import { Toolbar } from './components/Toolbar';
import { Tree } from './components/Tree';
import { Viewport } from './components/Viewport';
import { TOOLS, type Tool } from './measure';
import * as s from './state';
import type { StandardView } from './viewer/camera';
import { tr } from './i18n';

const VIEW_KEYS: StandardView[] = ['front', 'back', 'left', 'right', 'top', 'bottom', 'iso'];

/** Colour scheme demanded by a surrounding page, and the one set by us. */
let surrounding = document.documentElement.dataset.theme, applied: string | undefined;

export function App() {
  const [info, setInfo] = useState<Info | null>(null);
  const [drag, setDrag] = useState(false);
  const [panel, setPanel] = useState<'tree' | 'inspector' | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const theme = s.useStore((x) => x.settings.theme);
  s.useStore((x) => x.settings.language); // everything is written anew when it changes
  const white = s.useStore((x) => x.settings.white);
  const toasts = s.useStore((x) => x.toasts);
  const offline = s.useStore((x) => x.offline);
  // On small screens the panel lies over the model: out of the way while a place on the part is to be clicked.
  const aiming = s.useStore((x) => (x.tool === 'paint' && x.brush.kind === 'color' ? 'aim color' : !x.staging ? '' : x.tool === 'paint' && x.brush.kind === 'material' ? `aim ${x.brush.material}/${x.brush.texture}` : x.tool !== 'decal' ? '' : x.decals.find((d) => d.id === x.decal)?.pick ? 'placed' : `aim ${x.decal}`));
  useEffect(() => { if (aiming) setPanel(aiming.startsWith('aim') ? null : 'inspector'); }, [aiming]);
  const showing = s.useStore((x) => x.showing), real = s.useStore((x) => x.settings.mode === 'real'), light = s.useStore((x) => x.settings.light), filled = s.useStore((x) => x.docs.length > 0);
  const accept = info ? [...(api.source ? ['wkk'] : []), ...info.formats.flatMap((f) => f.extensions), ...info.companions].map((e) => `.${e}`).join() : undefined;

  useEffect(() => {
    api.info().then(setInfo, (e: Error) => s.toast(e.message, 'error'));
    return host.start({
      follow: (id) => void s.followJob(id),
      offline: (offline) => s.useStore.setState({ offline }),
      canSave: (canSave) => s.useStore.setState({ canSave }),
    });
  }, []);

  useEffect(() => {
    const dark = matchMedia('(prefers-color-scheme: dark)');
    const root = document.documentElement;
    const apply = () => {
      const next = theme === 'system' ? surrounding ?? (dark.matches ? 'dark' : 'light') : theme;
      if (root.dataset.theme !== next) root.dataset.theme = applied = next;
      s.useStore.setState({}); // the toolbar shows the current scheme
    };
    apply();
    // A page around this one may set its scheme here, too.
    const watch = new MutationObserver(() => {
      const now = root.dataset.theme;
      if (now === applied) return;
      surrounding = now;
      applied = undefined;
      apply();
    });
    watch.observe(root, { attributeFilter: ['data-theme'] });
    dark.addEventListener('change', apply);
    return () => { watch.disconnect(); dark.removeEventListener('change', apply); };
  }, [theme]);

  // Our own menu already lies under the mouse when the browser wants to open its one on top.
  useEffect(() => {
    const quiet = (e: MouseEvent) => { if (!(e.target as Element).closest?.('textarea, input:not([type=range], [type=checkbox], [type=color], [type=file])')) e.preventDefault(); };
    addEventListener('contextmenu', quiet);
    return () => removeEventListener('contextmenu', quiet);
  }, []);
  useEffect(() => { document.documentElement.dataset.view = !filled ? 'theme' : white ? 'white' : real ? light : 'theme'; }, [filled, white, real, light]);

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (s.useStore.getState().recording !== null) {
        if (e.key === 'Escape') s.stopVideo();
        return;
      }
      if (s.useStore.getState().showing) {
        if (e.key === 'Escape') s.endShow();
        return;
      }
      const field = (e.target as HTMLElement).closest('input, select, textarea');
      if (e.key === 'o' && (e.ctrlKey || e.metaKey)) {
        e.preventDefault();
        input.current?.click();
        return;
      }
      if (e.key.toLowerCase() === 's' && (e.ctrlKey || e.metaKey) && api.source) {
        e.preventDefault();
        if (s.useStore.getState().docs.length) void s.saveProject();
        return;
      }
      if (e.key === 'z' && (e.ctrlKey || e.metaKey) && !field) {
        e.preventDefault();
        s.undo();
        return;
      }
      if (field || e.ctrlKey || e.metaKey || e.altKey) return;
      const state = s.useStore.getState(), viewer = s.getViewer();
      const tool = (Object.keys(TOOLS) as Exclude<Tool, 'select'>[]).find((t) => TOOLS[t].key === e.key.toUpperCase());
      if (e.key === 'Escape') s.escape();
      else if (!state.docs.length || state.home) return;
      else if (state.lasso.length && (e.key === 'Enter' || e.key === 'Backspace')) e.key === 'Enter' ? void s.closeLasso() : s.undo();
      else if (tool === 'decal') s.setStaging(!state.staging);
      else if ((tool === 'move' || e.key === 'o') && api.place) state.tool === 'move' && state.turning === (e.key === 'o') ? s.setTool('select') : s.setMover(e.key === 'o');
      else if (tool) s.toggleTool(tool);
      else if (e.key === 'Enter' && state.tool === 'sum') s.commitSum();
      else if (e.key === 'Delete' && state.active) s.removeMeasurement(state.active);
      else if (e.key >= '1' && e.key <= '7') viewer?.view(VIEW_KEYS[Number(e.key) - 1]);
      else if (e.key === 'f') viewer?.fit(state.selected);
      else if (e.key === 'h' && state.selected.size) { s.setHidden(state.selected, true); s.select([]); }
      else if (e.key === 'i') s.isolate(state.selected);
      else if (e.key === 'a') s.showAll();
      else if (e.key === 'm') s.setTool('select');
      else if (e.key === 'b') s.showPart();
      else if (e.key === 'r') viewer?.straighten();
      else if (e.key === 'c') s.setSettings({ system: !state.settings.system });
      else if (e.key === 'v') s.saveView();
      else if (e.key === 's') s.setSection({ on: !state.section.on });
      else return;
      e.preventDefault();
    };
    addEventListener('keydown', key);
    return () => removeEventListener('keydown', key);
  }, []);

  const open = () => input.current?.click();
  return (
    <div
      className={`app${showing ? ' showing' : ''}`}
      data-panel={panel ?? 'none'}
      onDragOver={(e) => { e.preventDefault(); if (e.dataTransfer.types.includes('Files')) setDrag(true); }}
      onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as globalThis.Node | null)) setDrag(false); }}
      onDrop={(e) => { e.preventDefault(); setDrag(false); void s.openFiles([...e.dataTransfer.files]); }}
    >
      <input ref={input} type="file" multiple hidden accept={accept} onChange={(e) => { void s.openFiles([...(e.target.files ?? [])]); e.target.value = ''; }} />
      <Toolbar onOpen={open} panel={panel} setPanel={setPanel} version={info?.version ?? ''} />
      <Tree onOpen={open} />
      <Viewport onOpen={open} formats={info?.formats ?? []} />
      <Inspector />
      {showing && <ShowBar />}
      {drag && <div className="drop"><p>{tr('Drop file here', 'Datei hier ablegen')}</p></div>}
      {offline && <div className="offline" role="alert">{tr('Werkblick is no longer running. Please restart the program and reload this page.', 'Werkblick läuft nicht mehr. Bitte das Programm neu starten und diese Seite neu laden.')}</div>}
      <div className="toasts" aria-live="polite">
        {toasts.map((t) => <button key={t.id} className={`toast ${t.kind}`} title={tr('Close message', 'Meldung schließen')} onClick={() => s.dismiss(t.id)}>{t.text}</button>)}
      </div>
    </div>
  );
}
