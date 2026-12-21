import { useEffect, useRef, useState } from 'react';
import type { ApiClient } from '../lib/api';
import type { View } from '../App';

interface Cmd { id: string; label: string; run: () => void }

export function CommandPalette(props: { api: ApiClient; onClose: () => void; onPlan: (p: any) => void; onView: (v: View) => void; onToggleTheme: () => void }) {
  const [q, setQ] = useState('');
  const [plans, setPlans] = useState<any[]>([]);
  const [idx, setIdx] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const prevFocus = useRef<Element | null>(null);

  useEffect(() => {
    prevFocus.current = (input.current?.getRootNode() as ShadowRoot | Document | undefined)?.activeElement ?? null;
    input.current?.focus();
    return () => { (prevFocus.current as HTMLElement | null)?.focus?.(); };
  }, []);
  useEffect(() => {
    if (q.trim().length < 2) { setPlans([]); return; }
    const t = setTimeout(() => props.api.get('/api/plans', { q: q.trim(), limit: 8 }).then((r) => setPlans(r.items)).catch(() => setPlans([])), 200);
    return () => clearTimeout(t);
  }, [q]);

  const base: Cmd[] = [
    { id: 'v-radar', label: 'מעבר לרדאר ולמפה', run: () => props.onView('radar') },
    { id: 'v-digest', label: 'תקציר: מה חדש', run: () => props.onView('digest') },
    { id: 'v-cases', label: 'מעבר לתיקי פעולה', run: () => props.onView('cases') },
    { id: 'v-local', label: 'פרסומי ועדות מקומיות', run: () => props.onView('local') },
    { id: 'v-renewal', label: 'מתחמי התחדשות עירונית מוכרזים', run: () => props.onView('renewal') },
    { id: 'v-sources', label: 'סטטוס מקורות', run: () => props.onView('sources') },
    { id: 'v-settings', label: 'הגדרות ורשימות מעקב', run: () => props.onView('settings') },
    { id: 'theme', label: 'החלפת מצב בהיר / כהה', run: props.onToggleTheme },
  ];
  const cmds: Cmd[] = [
    ...plans.map((p) => ({ id: `p${p.id}`, label: `${p.plan_number} · ${p.name ?? ''} · ${p.municipality ?? ''}`, run: () => props.onPlan(p) })),
    ...base.filter((c) => !q || c.label.includes(q)),
  ];

  return (
    <div className="overlay" onClick={props.onClose}>
      <div className="palette" role="dialog" aria-modal="true" aria-label="פלטת פקודות" onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') { e.preventDefault(); setIdx((i) => Math.min(i + 1, cmds.length - 1)); }
          if (e.key === 'ArrowUp') { e.preventDefault(); setIdx((i) => Math.max(i - 1, 0)); }
          if (e.key === 'Enter') { e.preventDefault(); cmds[idx]?.run(); }
          if (e.key === 'Escape') props.onClose();
          if (e.key === 'Tab') e.preventDefault();
        }}>
        <input ref={input} value={q} onChange={(e) => { setQ(e.target.value); setIdx(0); }} placeholder="חיפוש תוכנית או פקודה…" aria-label="חיפוש תוכנית או פקודה"
          role="combobox" aria-expanded="true" aria-controls="pg-cmds" aria-activedescendant={cmds[idx] ? `cmd-${cmds[idx]!.id}` : undefined} />
        <ul id="pg-cmds" role="listbox">
          {cmds.map((c, i) => (
            <li key={c.id}><button id={`cmd-${c.id}`} role="option" aria-selected={i === idx} tabIndex={-1} onMouseEnter={() => setIdx(i)} onClick={c.run}>{c.label}</button></li>
          ))}
          {!cmds.length && <li className="state">אין תוצאות</li>}
        </ul>
      </div>
    </div>
  );
}
