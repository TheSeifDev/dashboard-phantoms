'use client';
import { useId, useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import type { Command } from './product-commands';
import { adminPermissionKeys, teamPermissionKeys } from './product-commands';

export type FormOptions = { value: string; label: string }[];
export function ProductForm({ commands, kind, teamId, projectId, section, initial = {}, choices = {}, initialByChoice = {} }: {
  commands: Command[]; kind: string; teamId?: string; projectId?: string; section: string;
  initial?: Record<string,string>; choices?: Record<string,FormOptions>; initialByChoice?: Record<string,Record<string,string>>;
}) {
  const router = useRouter();
  const formId = useId();
  const [selected, setSelected] = useState(commands[0]?.id);
  const [values, setValues] = useState<Record<string,string>>(initial);
  const [status, setStatus] = useState<'idle'|'saving'|'success'|'error'>('idle');
  const command = commands.find(c => c.id === selected);
  if (!command) return null;
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!command || status === 'saving') return;
    if (command.id === 'project-accept' && !window.confirm('Accept the displayed project agreement and join this project?')) return;
    if (['project-agreement','project-permissions','project-lead','project-member-status','project-consent'].includes(command.id)
      && !window.confirm('Apply this project agreement or access change?')) return;
    if (command.id === 'member-review' && !window.confirm('Apply this membership decision?')) return;
    if (['announcement-active','announcement-update'].includes(command.id) && !window.confirm('Apply this announcement change?')) return;
    if (command.id === 'reject-deletion' && !window.confirm('Reject this account deletion request?')) return;
    if (command.id === 'team-seat' && !window.confirm('This replaces the current holder and permissions for the selected role. Continue?')) return;
    if (['admin-permissions','admin-capability'].includes(command.id) && !window.confirm('Apply this access change to the selected administrator?')) return;
    setStatus('saving');
    const payload = Object.fromEntries(command.fields.map(f => [f.key, values[f.key] ?? '']));
    try {
      const response = await fetch('/api/product/commands', { method:'POST', headers:{'Content-Type':'application/json'},
        body:JSON.stringify({kind, teamId, projectId, section, command:command.id, values:payload}) });
      if (!response.ok) throw new Error();
      setValues(command.id === 'profile' ? payload : {});
      setStatus('success');
      router.refresh();
    } catch { setStatus('error'); }
  }
  return <details className="product-editor"><summary>{command.label}</summary>
    <form onSubmit={event => void submit(event)}>
      {commands.length > 1 && <label>Action<select value={selected} onChange={event => {
        setSelected(event.target.value); setValues(initial); setStatus('idle');
      }}>{commands.map(c => <option key={c.id} value={c.id}>{c.label}</option>)}</select></label>}
      <div className="product-form-fields">{command.fields.map(field => {
        const options = choices[field.key] ?? field.options?.map(value => ({ value, label:value }));
        const props = { id:`${formId}-${field.key}`, value: values[field.key] ?? '', required: !field.optional,
          onChange: (event: { target: { value: string } }) => {
            const value = event.target.value;
            setValues(old => ['meetingId','milestoneId','resourceId','integrationId','deliverableId','problemId','contestId','sessionId','noteId'].includes(field.key) && !value ? { ...initial }
              : ({...old,...(initialByChoice[`${field.key}:${value}`] ?? initialByChoice[value]),[field.key]:value}));
            setStatus('idle');
          } };
        if (field.type === 'permissions') return <fieldset key={field.key}><legend>{field.label}</legend>
            {(command.id === 'admin-permissions' ? adminPermissionKeys : teamPermissionKeys).map(key => <label className="permission-choice" key={key}><input type="checkbox"
            checked={(values[field.key] ?? '').split(',').includes(key)} onChange={event => {
              const current = (values[field.key] ?? '').split(',').filter(Boolean);
              setValues(old => ({...old,[field.key]:(event.target.checked ? [...current,key] : current.filter(k => k !== key)).join(',')}));
              setStatus('idle');
            }} />{key.replaceAll('_',' ')}</label>)}</fieldset>;
        return <div className="product-field" key={field.key}><label htmlFor={props.id}>{field.label}</label>
          {options ? <select {...props}><option value="">Select</option>{options.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}</select>
            : field.type === 'long' ? <textarea {...props} rows={4} maxLength={10000} />
            : <input {...props} inputMode={field.type === 'decimal' ? 'decimal' : undefined} type={field.type === 'number' ? 'number' : field.type === 'url' || field.type === 'date' || field.type === 'datetime-local' ? field.type : 'text'} maxLength={2048} />}
        </div>;
      })}</div>
      <button type="submit" disabled={status === 'saving'}>{status === 'saving' ? 'Saving…' : command.label}</button>
      {status === 'success' && <p role="status">Saved successfully.</p>}
      {status === 'error' && <p role="alert">Could not save. Check your access and input, then refresh before retrying.</p>}
    </form>
  </details>;
}
