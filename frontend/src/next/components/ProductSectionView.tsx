'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useMemo, useState } from 'react';
import { ExternalLink, Search, SlidersHorizontal } from 'lucide-react';
import { formatCairoDateTime } from '../../../../packages/domain/src/date-time.ts';
import { useLocale } from '../../i18n/useLocale';
import { safeExternalUrl } from '../lib/safe-url';
import {
  adminPermissionKeys,
  teamPermissionKeys,
  type Command,
  type Field,
} from '../server/product-commands';
import type { ProductPanel } from '../server/product-data';

function badgeTone(meta?: string): 'primary' | 'success' | 'warning' | 'danger' | undefined {
  if (!meta) return undefined;
  const lower = meta.toLowerCase();
  if (/(approved|active|done|solved|completed|accepted|excellent|enabled|connected)/.test(lower)) {
    return 'success';
  }
  if (/(pending|submitted|review|warning|in_progress|planned|scheduled|urgent|high)/.test(lower)) {
    return 'warning';
  }
  if (/(rejected|overdue|suspended|cancelled|blocked|removed|strike)/.test(lower)) {
    return 'danger';
  }
  return 'primary';
}

function formatDate(raw?: string): string {
  if (!raw) return '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw;
  const d = new Date(raw);
  if (!Number.isFinite(d.getTime())) return raw;
  try {
    return formatCairoDateTime(d.toISOString());
  } catch {
    return raw;
  }
}

function CommandForm({
  command,
  kind,
  section,
  teamId,
  projectId,
  initial,
  choices,
  initialByChoice,
}: {
  command: Command;
  kind: 'member' | 'admin' | 'team';
  section: string;
  teamId?: string;
  projectId?: string;
  initial: Record<string, string>;
  choices: Record<string, Array<{ value: string; label: string }>>;
  initialByChoice: Record<string, Record<string, string>>;
}) {
  const router = useRouter();
  const { locale, t } = useLocale();
  const [values, setValues] = useState<Record<string, string>>(() => {
    const start: Record<string, string> = {};
    for (const f of command.fields) {
      start[f.key] = initial[f.key] ?? (f.type === 'select' && f.options?.[0] ? f.options[0] : '');
    }
    return start;
  });
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<{ tone: 'success' | 'danger'; text: string } | null>(null);

  const permKeys = kind === 'admin' && section === 'access' ? adminPermissionKeys : teamPermissionKeys;

  function onFieldChange(field: Field, next: string) {
    setValues((prev) => {
      const updated = { ...prev, [field.key]: next };
      const prefill = initialByChoice[`${field.key}:${next}`] ?? initialByChoice[next];
      if (prefill) {
        for (const [k, v] of Object.entries(prefill)) {
          if (command.fields.some((f) => f.key === k)) updated[k] = v;
        }
      }
      return updated;
    });
  }

  async function onSubmit(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setStatus(null);
    try {
      const response = await fetch('/api/product/commands', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          kind,
          teamId,
          projectId,
          section,
          command: command.id,
          values,
        }),
      });
      const data = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) {
        setStatus({
          tone: 'danger',
          text: data.error || t('تعذر تنفيذ العملية. تحقق من المدخلات.', 'Action failed. Check your inputs.'),
        });
        return;
      }
      setStatus({
        tone: 'success',
        text: t('تم حفظ التغييرات بنجاح.', 'Saved successfully.'),
      });
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={onSubmit} className="ph-card">
      <div className="ph-card-head">
        <h3 className="ph-card-title">{locale === 'ar' && command.labelAr ? command.labelAr : command.label}</h3>
      </div>

      {status && (
        <div className="ph-alert" data-tone={status.tone}>
          {status.text}
        </div>
      )}

      <div style={{ display: 'grid', gap: 12 }}>
        {command.fields.map((field) => {
          const label = locale === 'ar' && field.labelAr ? field.labelAr : field.label;
          const dynamicChoices = choices[field.key];
          if (field.type === 'permissions') {
            const selected = new Set((values[field.key] ?? '').split(',').filter(Boolean));
            return (
              <fieldset
                key={field.key}
                style={{
                  border: '1px solid var(--glass-border)',
                  borderRadius: 12,
                  padding: 12,
                  display: 'flex',
                  flexWrap: 'wrap',
                  gap: 10,
                }}
              >
                <legend style={{ fontSize: 13, fontWeight: 700, padding: '0 6px' }}>{label}</legend>
                {permKeys.map((perm) => (
                  <label
                    key={perm}
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 6,
                      fontSize: 13,
                      padding: '4px 8px',
                      borderRadius: 8,
                      background: 'var(--glass-bg-soft)',
                    }}
                  >
                    <input
                      type="checkbox"
                      checked={selected.has(perm)}
                      onChange={(e) => {
                        const copy = new Set(selected);
                        if (e.target.checked) copy.add(perm);
                        else copy.delete(perm);
                        onFieldChange(field, [...copy].join(','));
                      }}
                    />
                    <span>{perm.replaceAll('_', ' ')}</span>
                  </label>
                ))}
              </fieldset>
            );
          }

          if (dynamicChoices && dynamicChoices.length > 0) {
            return (
              <label key={field.key} className="ph-label">
                <span>
                  {label}
                  {field.optional ? ` (${t('اختياري', 'optional')})` : ''}
                </span>
                <select
                  className="ph-select"
                  value={values[field.key] ?? ''}
                  required={!field.optional}
                  onChange={(e) => onFieldChange(field, e.target.value)}
                >
                  <option value="">{t('اختر…', 'Select…')}</option>
                  {dynamicChoices.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </label>
            );
          }

          if (field.type === 'select' && field.options) {
            return (
              <label key={field.key} className="ph-label">
                <span>{label}</span>
                <select
                  className="ph-select"
                  value={values[field.key] ?? ''}
                  required={!field.optional}
                  onChange={(e) => onFieldChange(field, e.target.value)}
                >
                  {field.options.map((opt) => (
                    <option key={opt} value={opt}>
                      {opt.replaceAll('_', ' ')}
                    </option>
                  ))}
                </select>
              </label>
            );
          }

          if (field.type === 'long') {
            return (
              <label key={field.key} className="ph-label">
                <span>
                  {label}
                  {field.optional ? ` (${t('اختياري', 'optional')})` : ''}
                </span>
                <textarea
                  className="ph-textarea"
                  value={values[field.key] ?? ''}
                  required={!field.optional}
                  onChange={(e) => onFieldChange(field, e.target.value)}
                />
              </label>
            );
          }

          const inputType =
            field.type === 'number'
              ? 'number'
              : field.type === 'url'
                ? 'url'
                : field.type === 'date'
                  ? 'date'
                  : field.type === 'datetime-local'
                    ? 'datetime-local'
                    : 'text';

          return (
            <label key={field.key} className="ph-label">
              <span>
                {label}
                {field.optional ? ` (${t('اختياري', 'optional')})` : ''}
              </span>
              <input
                type={inputType}
                className="ph-input"
                value={values[field.key] ?? ''}
                required={!field.optional}
                onChange={(e) => onFieldChange(field, e.target.value)}
              />
            </label>
          );
        })}
      </div>

      <div>
        <button type="submit" className="ph-btn-primary" disabled={busy}>
          {busy
            ? t('جارٍ الحفظ…', 'Saving…')
            : locale === 'ar' && command.labelAr
              ? command.labelAr
              : command.label}
        </button>
      </div>
    </form>
  );
}

export function ProductSectionView({
  kicker,
  kickerAr,
  title,
  titleAr,
  description,
  descriptionAr,
  kind,
  section,
  teamId,
  projectId,
  panels,
  commands,
  initial,
  choices,
  initialByChoice,
  kpis,
  tabs,
  activeTab,
  detailLinkPrefix,
}: {
  kicker?: string;
  kickerAr?: string;
  title: string;
  titleAr?: string;
  description?: string;
  descriptionAr?: string;
  kind: 'member' | 'admin' | 'team';
  section: string;
  teamId?: string;
  projectId?: string;
  panels: ProductPanel[];
  commands: Command[];
  initial: Record<string, string>;
  choices: Record<string, Array<{ value: string; label: string }>>;
  initialByChoice: Record<string, Record<string, string>>;
  kpis?: Array<{
    label: string;
    labelAr?: string;
    value: string;
    tone?: 'primary' | 'success' | 'warning' | 'danger';
  }>;
  tabs?: Array<{ key: string; label: string; labelAr: string; href: string }>;
  activeTab?: string;
  detailLinkPrefix?: string;
}) {
  const { locale, t } = useLocale();
  const [query, setQuery] = useState('');
  const [selectedCommandId, setSelectedCommandId] = useState<string>(commands[0]?.id ?? '');

  const filteredPanels = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return panels;
    return panels.map((p) => ({
      ...p,
      records: p.records.filter(
        (r) =>
          r.title.toLowerCase().includes(q) ||
          (r.detail ?? '').toLowerCase().includes(q) ||
          (r.meta ?? '').toLowerCase().includes(q),
      ),
    }));
  }, [panels, query]);

  const activeCommand = commands.find((c) => c.id === selectedCommandId) ?? commands[0];

  return (
    <div className="ph-page">
      <section className="ph-page-header">
        <div>
          {(kicker || kickerAr) && (
            <span className="ph-page-kicker">
              {locale === 'ar' && kickerAr ? kickerAr : kicker}
            </span>
          )}
          <h1 className="ph-page-title">{locale === 'ar' && titleAr ? titleAr : title}</h1>
          {(description || descriptionAr) && (
            <p className="ph-page-desc">
              {locale === 'ar' && descriptionAr ? descriptionAr : description}
            </p>
          )}
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 220 }}>
          <div style={{ position: 'relative', flex: 1 }}>
            <Search
              size={15}
              aria-hidden="true"
              style={{
                position: 'absolute',
                insetInlineStart: 12,
                top: '50%',
                transform: 'translateY(-50%)',
                color: 'var(--text-muted)',
              }}
            />
            <input
              type="search"
              className="ph-input"
              style={{ paddingInlineStart: 36 }}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={t('بحث سريع في السجلات…', 'Quick filter records…')}
            />
          </div>
        </div>
      </section>

      {tabs && tabs.length > 0 && (
        <nav className="ph-tabs" aria-label={t('أقسام فرعية', 'Section tabs')}>
          {tabs.map((tab) => (
            <Link
              key={tab.key}
              href={tab.href}
              className="ph-tab"
              data-active={activeTab === tab.key ? 'true' : 'false'}
            >
              {locale === 'ar' ? tab.labelAr : tab.label}
            </Link>
          ))}
        </nav>
      )}

      {kpis && kpis.length > 0 && (
        <section className="ph-kpi-grid" aria-label={t('مؤشرات سريعة', 'Key metrics')}>
          {kpis.slice(0, 6).map((kpi, idx) => (
            <div key={`${kpi.label}-${idx}`} className="ph-kpi-card" data-tone={kpi.tone ?? 'primary'}>
              <span className="ph-kpi-label">
                {locale === 'ar' && kpi.labelAr ? kpi.labelAr : kpi.label}
              </span>
              <strong className="ph-kpi-value">{kpi.value}</strong>
            </div>
          ))}
        </section>
      )}

      <div className={commands.length > 0 ? 'ph-grid-main-aside' : 'ph-page'}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          {filteredPanels.map((p) => (
            <section key={p.id} className="ph-card">
              <div className="ph-card-head">
                <h2 className="ph-card-title">
                  {locale === 'ar' && p.titleAr ? p.titleAr : p.title}
                </h2>
                <span className="ph-badge">{p.records.length}</span>
              </div>

              {p.records.length === 0 ? (
                <p style={{ margin: 0, color: 'var(--text-muted)', fontSize: 13.5 }}>
                  {t('لا توجد سجلات مطابقة حالياً.', 'No matching records right now.')}
                </p>
              ) : (
                <ul className="ph-list">
                  {p.records.map((rec, i) => {
                    const rowHref = rec.linkHref
                      ? rec.linkHref
                      : rec.href && detailLinkPrefix
                        ? `${detailLinkPrefix}/${rec.href}`
                        : null;
                    return (
                      <li key={`${p.id}-${i}`} className="ph-list-row">
                        <div style={{ minWidth: 0, flex: 1 }}>
                          {rowHref ? (
                            <Link
                              href={rowHref}
                              data-testid={rec.linkHref?.includes('?member=') ? 'product-member-tasks-link' : undefined}
                              style={{
                                fontWeight: 700,
                                color: 'var(--primary)',
                                textDecoration: 'none',
                                display: 'block',
                              }}
                            >
                              {rec.title}
                            </Link>
                          ) : (
                            <strong style={{ display: 'block', fontSize: 14.5 }}>
                              {rec.title}
                            </strong>
                          )}
                          {rec.detail && (
                            <p
                              style={{
                                margin: '4px 0 0',
                                fontSize: 13,
                                color: 'var(--text-muted)',
                                whiteSpace: 'pre-line',
                              }}
                            >
                              {rec.detail}
                            </p>
                          )}
                          {rec.date && (
                            <span
                              style={{
                                display: 'inline-block',
                                marginTop: 4,
                                fontSize: 12,
                                color: 'var(--text-muted)',
                              }}
                            >
                              {formatDate(rec.date)}
                            </span>
                          )}
                        </div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                          {rec.meta && (
                            <span className="ph-badge" data-tone={badgeTone(rec.meta)}>
                              {rec.meta.replaceAll('_', ' ')}
                            </span>
                          )}
                          {safeExternalUrl(rec.url) && (
                            <a
                              href={safeExternalUrl(rec.url) ?? undefined}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="ph-btn-secondary"
                              style={{ padding: '6px 10px', fontSize: 12 }}
                            >
                              <ExternalLink size={14} aria-hidden="true" />
                              <span>{t('فتح', 'Open')}</span>
                            </a>
                          )}
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>
          ))}
        </div>

        {commands.length > 0 && activeCommand && (
          <aside style={{ display: 'flex', flexDirection: 'column', gap: 12, position: 'sticky', top: 76 }}>
            {commands.length > 1 && (
              <div className="ph-card" style={{ padding: 14 }}>
                <div className="ph-card-head">
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 13, fontWeight: 700 }}>
                    <SlidersHorizontal size={15} aria-hidden="true" />
                    {t('إجراءات القسم', 'Section actions')}
                  </span>
                </div>
                <div className="ph-tabs">
                  {commands.map((cmd) => (
                    <button
                      key={cmd.id}
                      type="button"
                      className="ph-tab"
                      data-active={cmd.id === activeCommand.id ? 'true' : 'false'}
                      onClick={() => setSelectedCommandId(cmd.id)}
                    >
                      {locale === 'ar' && cmd.labelAr ? cmd.labelAr : cmd.label}
                    </button>
                  ))}
                </div>
              </div>
            )}

            <CommandForm
              key={activeCommand.id}
              command={activeCommand}
              kind={kind}
              section={section}
              teamId={teamId}
              projectId={projectId}
              initial={initial}
              choices={choices}
              initialByChoice={initialByChoice}
            />
          </aside>
        )}
      </div>
    </div>
  );
}
