import { useEffect, useState, type ReactNode } from 'react';
import { host } from '#backend';
import { say, tr, type Language } from '../i18n';

export const REPOSITORY = 'https://github.com/WEXiT/werkblick';

/** The word mark; its colours follow the colour scheme. */
export const Logo = () => (
  <svg className="logo" viewBox="10 10 618 84" role="img" aria-label="WERKBLICK">
    <g transform="translate(10 10)" fillRule="evenodd">
      <path d="M0 0H15L25 61L37 15H51L63 61L73 0H88L72 84H57L44 39L31 84H16Z M96 0h57v14h-42v20h34v14h-34v22h42v14h-57Z M163 0h47l14 14v23l-13 13h-11l28 34h-19l-26-33h-5v33h-15Z M178 14v23h26l5-5v-13l-5-5Z M237 0h15v32l30-32h20l-37 40l38 44h-20l-31-36v36h-15Z" />
      <path className="second" d="M315 0h47l13 13v19l-8 8l12 12v18l-14 14h-50Z M330 14v20h26l4-4v-11l-5-5Z M330 48v22h29l5-5v-11l-6-6Z M389 0h15v70h39v14h-54Z M453 0h15v84h-15Z M493 0h37l13 13v12h-15v-6l-5-5h-24l-5 5v46l5 5h24l5-5v-6h15v12l-13 13h-37l-14-14v-56Z M552 0h15v32l30-32h20l-37 40l38 44h-20l-31-36v36h-15Z" />
    </g>
  </svg>
);

/** Windows has no flags among its characters. */
export function Flag({ of }: { of: Language }) {
  return of === 'de'
    ? <svg className="flag" viewBox="0 0 60 36" aria-hidden><path fill="#000" d="M0 0h60v12H0z" /><path fill="#d00" d="M0 12h60v12H0z" /><path fill="#ffce00" d="M0 24h60v12H0z" /></svg>
    : <svg className="flag" viewBox="0 0 60 36" aria-hidden>
        <path fill="#012169" d="M0 0h60v36H0z" />
        <path stroke="#fff" strokeWidth="7" d="M0 0l60 36M60 0L0 36" /><path stroke="#c8102e" strokeWidth="3" d="M0 0l60 36M60 0L0 36" />
        <path stroke="#fff" strokeWidth="12" d="M30 0v36M0 18h60" /><path stroke="#c8102e" strokeWidth="7" d="M30 0v36M0 18h60" />
      </svg>;
}

const Out = ({ to, children }: { to: string; children: ReactNode }) => <a href={to} target="_blank" rel="noopener noreferrer">{children}</a>;

interface Licences { list: { name: string; version: string; license: string; url: string; texts: number[] }[]; texts: string[] }
let licences: Promise<Licences> | undefined;
const load = () => (licences ??= fetch('licenses.json').then((r) => (r.ok ? r.json() : Promise.reject(new Error(r.statusText)))).catch((e) => { licences = undefined; throw e; }));

/** Everything the program contains; a click shows the licence text. */
function Libraries() {
  const [all, setAll] = useState<Licences>(), [open, setOpen] = useState(''), [failed, setFailed] = useState(false);
  useEffect(() => {
    let gone = false;
    load().then((l) => { if (!gone) setAll(l); }, () => { if (!gone) setFailed(true); });
    return () => { gone = true; };
  }, []);
  if (failed) return <p>{tr('The list could not be loaded.', 'Die Liste konnte nicht geladen werden.')}</p>;
  return (
    <>
      <h2>{tr('Libraries it contains', 'Enthaltene Bibliotheken')}{all && ` (${all.list.length})`}</h2>
      <p>{tr('A click shows the licence.', 'Ein Klick zeigt die Lizenz.')}</p>
      <ul className="libraries">
        {all?.list.map((p) => {
          const id = `${p.name} ${p.version}`, on = open === id;
          return (
            <li key={id}>
              <button aria-expanded={on} onClick={() => setOpen(on ? '' : id)}><span>{p.name} <small>{p.version}</small></span><small>{p.license}</small></button>
              {on && <div>{p.url && <Out to={p.url}>{p.url.replace(/^https:\/\/(www\.)?/, '')}</Out>}<pre tabIndex={0}>{p.texts.map((t) => all.texts[t]).join('\n\n')}</pre></div>}
            </li>
          );
        })}
      </ul>
    </>
  );
}

/** Who made it, and the licences of everything in it */
export function About({ version }: { version: string }) {
  return (
    <div className="help about">
      <Logo />
      <p>{tr('Version', 'Version')} {version}<br /><b>DENNIS REUTHER</b></p>
      <dl>
        <dt>{tr('Website', 'Webseite')}</dt><dd><Out to="https://241193.de/">241193.de</Out></dd>
        <dt>LinkedIn</dt><dd><Out to="https://www.linkedin.com/in/dennis-reuther-48a3ba24a/">Dennis Reuther</Out></dd>
        <dt>{tr('Contact', 'Kontakt')}</dt><dd><a href="mailto:info@241193.de">info@241193.de</a></dd>
        <dt>GitHub</dt><dd><Out to={REPOSITORY}>WEXiT/werkblick</Out></dd>
      </dl>
      <h2>{tr('Licences', 'Lizenzen')}</h2>
      <p>{tr('Licence of Werkblick:', 'Lizenz von Werkblick:')} <Out to={`${REPOSITORY}/blob/main/LICENSE`}>MIT</Out>.</p>
      <p>{tr('The browser version contains Open CASCADE Technology 8 (LGPL-2.1 with exception), statically linked into a WebAssembly module of its own. With the scripts in', 'Die Browser-Version enthält Open CASCADE Technology 8 (LGPL-2.1 mit Ausnahme), statisch gebunden in ein eigenes WebAssembly-Modul. Mit den Skripten in')} <Out to={`${REPOSITORY}/tree/main/scripts`}>scripts</Out> {tr('it can be rebuilt with a modified version of the library.', 'lässt es sich mit einer geänderten Fassung der Bibliothek neu bauen.')}</p>
      <p>{tr('All licence texts come with this version as', 'Alle Lizenztexte liegen der Version als')} <Out to="licenses.txt">licenses.txt</Out>{tr('.', ' bei.')}</p>
      <Libraries />
      <h2>{tr('Privacy', 'Datenschutz')}</h2>
      <p>{say(host.privacy)}</p>
    </div>
  );
}
