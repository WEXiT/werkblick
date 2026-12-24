import { useEffect, useState } from 'react';
import * as s from '../state';

/** The polygon being drawn, with a line to the mouse. */
export function Lasso() {
  const points = s.useStore((x) => x.lasso), [mouse, setMouse] = useState<[number, number] | null>(null);
  useEffect(() => {
    const move = (e: PointerEvent) => setMouse((e.target as Element).matches?.('.stage canvas') ? [e.offsetX, e.offsetY] : null);
    addEventListener('pointermove', move);
    return () => removeEventListener('pointermove', move);
  }, []);
  if (!points.length) return null;
  const all = mouse ? [...points, mouse] : points, path = all.map((p) => p.join()).join(' ');
  return (
    <svg className="lasso" aria-hidden>
      <polygon points={path} />
      <polyline points={path} /><polyline className="dash" points={path} />
      {points.map(([x, y], i) => <circle key={i} cx={x} cy={y} r={i || points.length < 3 ? 3 : 6} />)}
    </svg>
  );
}
