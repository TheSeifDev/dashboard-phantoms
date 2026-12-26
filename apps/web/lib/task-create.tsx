'use client';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import { cairoInputToInstant } from '../../../packages/domain/src/cairo-input';

export function TaskCreate({ kind, teamId, teams }: { kind: 'admin'|'team'; teamId?: string; teams: Array<{id:string;name:string}> }) {
  const router = useRouter();
  const [team, setTeam] = useState(teamId ?? '');
  const [targets, setTargets] = useState<Array<{id:number;name:string}>>([]);
  const [selected, setSelected] = useState<number[]>([]);
  const [status, setStatus] = useState('');
  const pending = useRef<{body:string;key:string}|null>(null);
  useEffect(() => {
    let active = true;
    setTargets([]); setSelected([]);
    fetch(`/api/work/task-targets?kind=${kind}&team=${team}`).then(async response => {
      if (!response.ok) throw new Error();
      const result = await response.json() as Array<{id:number;name:string}>;
      if (active) setTargets(result);
    }).catch(() => { if (active) setStatus('Could not load assignment targets.'); });
    return () => { active = false; };
  }, [kind, team]);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (status === 'Saving…') return;
    const form = event.currentTarget;
    const data = new FormData(form);
    try {
      const deadline = String(data.get('deadline') ?? '');
      const body = JSON.stringify({ workspace:{kind,teamId:kind === 'team' ? teamId : undefined},
        payload:{action:'create',teamId:team || null,title:data.get('title'),description:data.get('description'),
          points:Number(data.get('points')),memberIds:selected,deadline:deadline ? cairoInputToInstant(deadline) : null} });
      if (pending.current?.body !== body) pending.current = {body,key:crypto.randomUUID()};
      setStatus('Saving…');
      const response = await fetch('/api/work/tasks', {method:'POST',headers:{'Content-Type':'application/json','Idempotency-Key':pending.current.key},body});
      if (!response.ok) throw new Error();
      pending.current = null; form.reset(); setSelected([]); setStatus('Task created.'); router.refresh();
    } catch { setStatus('Could not create task. Check the inputs and retry.'); }
  }
  return <details className="product-editor"><summary>Create task</summary><form onSubmit={event => void submit(event)}>
    {kind === 'admin' && <label>Team<select value={team} onChange={event => setTeam(event.target.value)}>
      <option value="">Global task</option>{teams.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}</select></label>}
    <label>Title<input name="title" required minLength={2} maxLength={200} /></label>
    <label>Description<textarea name="description" maxLength={10000} /></label>
    <label>Points<input name="points" type="number" min="0" max="50" defaultValue="0" required /></label>
    <label>Deadline in Cairo<input name="deadline" type="datetime-local" /></label>
    <label>Assignees<select multiple required value={selected.map(String)} onChange={event =>
      setSelected(Array.from(event.target.selectedOptions, option => Number(option.value)))}>
      {targets.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}</select></label>
    <button type="submit" disabled={status === 'Saving…' || !targets.length}>Create task</button>
    {status && <p role="status">{status}</p>}
  </form></details>;
}
