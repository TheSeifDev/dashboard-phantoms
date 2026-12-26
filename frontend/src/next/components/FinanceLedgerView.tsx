'use client';

import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowDownLeft,
  ArrowUpRight,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  History,
  PieChart,
  Search,
  ShieldCheck,
  Users,
  Wallet,
} from 'lucide-react';
import { useLocale } from '../../i18n/useLocale';

export interface LedgerEntryRow {
  id: string;
  title: string;
  subtitle: string;
  badge?: string;
  amount: number;
  type: 'Income' | 'Expense' | 'Transfer' | 'Adjustment';
  category: string;
  memberName: string | null;
  status: 'draft' | 'submitted' | 'approved' | 'rejected' | 'finalized';
}

function parseAmount(raw?: string): number {
  if (!raw) return 0;
  const cleaned = raw.replace(/[^0-9.-]/g, '');
  const num = Number(cleaned);
  return Number.isFinite(num) ? num : 0;
}

function inferType(title: string, badge?: string, amount = 0): LedgerEntryRow['type'] {
  const hay = `${title} ${badge ?? ''}`.toLowerCase();
  if (hay.includes('adjust') || hay.includes('تعديل') || hay.includes('تسوية')) return 'Adjustment';
  if (hay.includes('transfer') || hay.includes('تحويل')) return 'Transfer';
  if (hay.includes('income') || hay.includes('contrib') || hay.includes('دخل') || hay.includes('مساهمة') || amount > 0) {
    return 'Income';
  }
  return 'Expense';
}

function inferStatus(badge?: string): LedgerEntryRow['status'] {
  const b = (badge ?? '').toLowerCase();
  if (b.includes('final')) return 'finalized';
  if (b.includes('approv') || b.includes('معتمد')) return 'approved';
  if (b.includes('reject') || b.includes('مرفوض')) return 'rejected';
  if (b.includes('submit') || b.includes('مراجعة')) return 'submitted';
  return 'approved';
}

export function FinanceLedgerView({
  panels,
  memberChoices,
}: {
  panels: Array<{
    id: string;
    title: string;
    records: Array<{ title: string; detail?: string; meta?: string; date?: string }>;
  }>;
  memberChoices: Array<{ value: string; label: string }>;
}) {
  const { t } = useLocale();
  const [activeTab, setActiveTab] = useState<
    'overview' | 'transactions' | 'contributions' | 'budgets' | 'approvals' | 'audit'
  >('overview');
  const [query, setQuery] = useState('');
  const [typeFilter, setTypeFilter] = useState<'all' | LedgerEntryRow['type']>('all');

  const entries = useMemo<LedgerEntryRow[]>(() => {
    const out: LedgerEntryRow[] = [];
    let idx = 0;
    for (const panel of panels) {
      for (const row of panel.records) {
        idx += 1;
        const badge = row.meta || row.date;
        const subtitle = row.detail || panel.title;
        const amount = parseAmount(badge || subtitle || row.title);
        const type = inferType(row.title, badge, amount);
        const matchedMember = memberChoices.find((m) =>
          `${row.title} ${subtitle}`.toLowerCase().includes(m.label.toLowerCase()),
        );
        out.push({
          id: `${panel.id}-${idx}`,
          title: row.title,
          subtitle,
          badge,
          amount: Math.abs(amount),
          type,
          category: panel.title,
          memberName: matchedMember?.label ?? null,
          status: inferStatus(badge),
        });
      }
    }
    return out;
  }, [panels, memberChoices]);

  const totals = useMemo(() => {
    let income = 0;
    let expense = 0;
    let adjustments = 0;
    const byCategory = new Map<string, number>();
    const byMember = new Map<string, { name: string; total: number; count: number }>();

    for (const e of entries) {
      if (e.type === 'Income') income += e.amount;
      else if (e.type === 'Expense') expense += e.amount;
      else if (e.type === 'Adjustment') adjustments += 1;
      byCategory.set(e.category, (byCategory.get(e.category) ?? 0) + e.amount);
      if (e.memberName) {
        const cur = byMember.get(e.memberName) ?? { name: e.memberName, total: 0, count: 0 };
        cur.total += e.amount;
        cur.count += 1;
        byMember.set(e.memberName, cur);
      }
    }

    return {
      income,
      expense,
      balance: income - expense,
      adjustments,
      categories: Array.from(byCategory.entries()).sort((a, b) => b[1] - a[1]),
      contributions: Array.from(byMember.values()).sort((a, b) => b.total - a.total),
    };
  }, [entries]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return entries.filter((e) => {
      if (typeFilter !== 'all' && e.type !== typeFilter) return false;
      if (!q) return true;
      return (
        e.title.toLowerCase().includes(q) ||
        e.subtitle.toLowerCase().includes(q) ||
        e.category.toLowerCase().includes(q) ||
        (e.memberName?.toLowerCase().includes(q) ?? false)
      );
    });
  }, [entries, query, typeFilter]);

  const maxBar = Math.max(1, totals.income, totals.expense);

  function exportCsv() {
    const rows = [
      ['ID', 'Title', 'Type', 'Category', 'Amount (EGP)', 'Member', 'Status', 'Details'],
      ...filtered.map((e) => [
        e.id,
        e.title,
        e.type,
        e.category,
        String(e.amount),
        e.memberName ?? '',
        e.status,
        e.subtitle,
      ]),
    ];
    const csv = rows.map((r) => r.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(',')).join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'phantoms-ledger-report.csv';
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="ph-page" data-testid="finance-ledger-dashboard">
      <section className="ph-page-header">
        <div>
          <span className="ph-page-kicker">
            <Wallet size={14} aria-hidden="true" />
            {t('السجل المالي القابل للتدقيق', 'Auditable Finance & Ledger')}
          </span>
          <h1 className="ph-page-title">{t('الإدارة المالية والمساهمات', 'PHANTOMS Finance & Ledger')}</h1>
          <p className="ph-page-desc">
            {t(
              'سجل مالي شفاف وموثق: الدخل والمصروفات، مساهمات الأعضاء، الميزانيات، الاعتمادات، وسجل تدقيق غير قابل للتعديل الصامت.',
              'Auditable financial records covering income, expenses, member contributions, budgets, approval states, and immutable adjustment history.',
            )}
          </p>
        </div>
        <button type="button" className="ph-btn-secondary" onClick={exportCsv}>
          <Download size={15} aria-hidden="true" />
          <span>{t('تصدير CSV', 'Export CSV')}</span>
        </button>
      </section>

      <section className="ph-kpi-grid">
        <div className="ph-kpi-card" data-tone="primary">
          <span className="ph-kpi-label">{t('الرصيد الحالي', 'Current Balance')}</span>
          <strong className="ph-kpi-value">{totals.balance.toLocaleString()} EGP</strong>
        </div>
        <div className="ph-kpi-card" data-tone="success">
          <span className="ph-kpi-label">{t('إجمالي الدخل', 'Total Income')}</span>
          <strong className="ph-kpi-value">{totals.income.toLocaleString()} EGP</strong>
        </div>
        <div className="ph-kpi-card" data-tone="danger">
          <span className="ph-kpi-label">{t('إجمالي المصروفات', 'Total Expenses')}</span>
          <strong className="ph-kpi-value">{totals.expense.toLocaleString()} EGP</strong>
        </div>
        <div className="ph-kpi-card" data-tone="warning">
          <span className="ph-kpi-label">{t('إجمالي المعاملات', 'Recorded Entries')}</span>
          <strong className="ph-kpi-value">{entries.length}</strong>
        </div>
      </section>

      <div className="ph-tabs" role="tablist" aria-label={t('أقسام المالية', 'Finance sections')}>
        {[
          ['overview', t('نظرة عامة', 'Overview'), PieChart],
          ['transactions', t('المعاملات', 'Transactions'), FileSpreadsheet],
          ['contributions', t('المساهمات', 'Contributions'), Users],
          ['budgets', t('الميزانيات', 'Budgets'), AlertTriangle],
          ['approvals', t('الاعتمادات', 'Approvals'), CheckCircle2],
          ['audit', t('سجل التدقيق', 'Audit Log'), History],
        ].map(([key, label, Icon]) => {
          const TabIcon = Icon as typeof PieChart;
          return (
            <button
              key={key as string}
              type="button"
              className="ph-tab"
              data-active={activeTab === key ? 'true' : 'false'}
              onClick={() => setActiveTab(key as typeof activeTab)}
            >
              <TabIcon size={14} aria-hidden="true" />
              <span>{label as string}</span>
            </button>
          );
        })}
      </div>

      {activeTab === 'overview' && (
        <div className="ph-grid-main-aside">
          <section className="ph-card">
            <div className="ph-card-head">
              <h2 className="ph-card-title">{t('الدخل مقابل المصروفات', 'Income vs Expenses')}</h2>
              <span className="ph-badge" data-tone="primary">EGP</span>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              <div>
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13, fontWeight: 700, marginBottom: 6 }}>
                  <span style={{ color: 'var(--success)', display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                    <ArrowDownLeft size={14} /> {t('الدخل والمساهمات', 'Income & Contributions')}
                  </span>
                  <span>{totals.income.toLocaleString()} EGP</span>
                </div>
                <div className="ph-progress-track" style={{ height: 12 }}>
                  <div
                    style={{
                      height: '100%',
                      borderRadius: 999,
                      background: 'var(--success)',
                      width: `${Math.round((totals.income / maxBar) * 100)}%`,
                    }}
                  />
                </div>
              </div>

              <div>
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13, fontWeight: 700, marginBottom: 6 }}>
                  <span style={{ color: 'var(--danger)', display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                    <ArrowUpRight size={14} /> {t('المصروفات', 'Expenses')}
                  </span>
                  <span>{totals.expense.toLocaleString()} EGP</span>
                </div>
                <div className="ph-progress-track" style={{ height: 12 }}>
                  <div
                    style={{
                      height: '100%',
                      borderRadius: 999,
                      background: 'var(--danger)',
                      width: `${Math.round((totals.expense / maxBar) * 100)}%`,
                    }}
                  />
                </div>
              </div>
            </div>
          </section>

          <section className="ph-card">
            <h2 className="ph-card-title">{t('التوزيع حسب الفئة', 'Breakdown by Category')}</h2>
            {totals.categories.length === 0 ? (
              <p style={{ margin: 0, color: 'var(--text-muted)', fontSize: 13 }}>
                {t('لا توجد معاملات مسجلة بعد.', 'No ledger categories recorded yet.')}
              </p>
            ) : (
              <ul className="ph-list">
                {totals.categories.map(([cat, amt]) => (
                  <li key={cat} className="ph-list-row">
                    <strong style={{ fontSize: 13.5 }}>{cat}</strong>
                    <span className="ph-badge" data-tone="primary">{amt.toLocaleString()} EGP</span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      )}

      {activeTab === 'transactions' && (
        <section className="ph-card">
          <div className="ph-dir-toolbar">
            <label className="ph-dir-search-box" aria-label={t('بحث في المعاملات', 'Search transactions')}>
              <Search size={15} aria-hidden="true" />
              <input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={t('ابحث بالعنوان، الفئة، أو اسم العضو…', 'Search title, category, or member…')}
              />
            </label>
            <select
              className="ph-select"
              style={{ width: 'auto', minWidth: 150 }}
              value={typeFilter}
              onChange={(e) => setTypeFilter(e.target.value as typeof typeFilter)}
            >
              <option value="all">{t('كل الأنواع', 'All types')}</option>
              <option value="Income">{t('دخل (Income)', 'Income')}</option>
              <option value="Expense">{t('مصروف (Expense)', 'Expense')}</option>
              <option value="Transfer">{t('تحويل (Transfer)', 'Transfer')}</option>
              <option value="Adjustment">{t('تسوية (Adjustment)', 'Adjustment')}</option>
            </select>
          </div>

          <ul className="ph-list">
            {filtered.length === 0 ? (
              <li style={{ textAlign: 'center', padding: 18, color: 'var(--text-muted)', fontSize: 13 }}>
                {t('لا توجد معاملات مطابقة.', 'No matching transactions.')}
              </li>
            ) : (
              filtered.map((e) => (
                <li key={e.id} className="ph-list-row">
                  <div>
                    <strong style={{ display: 'block', fontSize: 14 }}>{e.title}</strong>
                    <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                      {e.category} • {e.subtitle}
                      {e.memberName ? ` • ${e.memberName}` : ''}
                    </span>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <span
                      className="ph-badge"
                      data-tone={e.type === 'Income' ? 'success' : e.type === 'Expense' ? 'danger' : 'primary'}
                    >
                      {e.type}
                    </span>
                    <strong style={{ fontVariantNumeric: 'tabular-nums' }}>{e.amount.toLocaleString()} EGP</strong>
                  </div>
                </li>
              ))
            )}
          </ul>
        </section>
      )}

      {activeTab === 'contributions' && (
        <section className="ph-card">
          <div className="ph-card-head">
            <h2 className="ph-card-title">{t('مساهمات الأعضاء', 'Member Contributions')}</h2>
            <span className="ph-badge" data-tone="primary">{memberChoices.length} {t('عضو', 'members')}</span>
          </div>
          <ul className="ph-list">
            {memberChoices.map((m) => {
              const stat = totals.contributions.find((c) => c.name === m.label);
              return (
                <li key={m.value} className="ph-list-row">
                  <div>
                    <strong style={{ display: 'block', fontSize: 14 }}>{m.label}</strong>
                    <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                      {stat
                        ? t(`${stat.count} مساهمات مسجلة`, `${stat.count} recorded contributions`)
                        : t('لا توجد مساهمات مسجلة بعد', 'No recorded contributions yet')}
                    </span>
                  </div>
                  <span className="ph-badge" data-tone={stat && stat.total > 0 ? 'success' : 'warning'}>
                    {(stat?.total ?? 0).toLocaleString()} EGP
                  </span>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {activeTab === 'budgets' && (
        <section className="ph-card">
          <h2 className="ph-card-title">{t('مراقبة الميزانية والتنبيهات', 'Budget Tracking & Warnings')}</h2>
          <div className="ph-alert" data-tone={totals.balance < 0 ? 'danger' : 'success'}>
            {totals.balance < 0
              ? t('تنبيه: المصروفات تجاوزت إجمالي الدخل المتاح.', 'Warning: Expenses exceed available income.')
              : t('الميزانية متوازنة ضمن الحدود الآمنة.', 'Budget is balanced within healthy thresholds.')}
          </div>
          <ul className="ph-list">
            {totals.categories.map(([cat, amt]) => {
              const share = totals.income > 0 ? Math.min(100, Math.round((amt / totals.income) * 100)) : 0;
              return (
                <li key={cat} className="ph-list-row" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 8 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13.5, fontWeight: 700 }}>
                    <span>{cat}</span>
                    <span>{amt.toLocaleString()} EGP ({share}%)</span>
                  </div>
                  <div className="ph-progress-track">
                    <div className="ph-progress-fill" style={{ width: `${share}%` }} />
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {activeTab === 'approvals' && (
        <section className="ph-card">
          <div className="ph-card-head">
            <h2 className="ph-card-title">{t('دورة اعتماد المعاملات', 'Approval Lifecycle')}</h2>
            <span className="ph-badge">draft → submitted → approved → finalized</span>
          </div>
          <ul className="ph-list">
            {entries.slice(0, 20).map((e) => (
              <li key={e.id} className="ph-list-row">
                <div>
                  <strong style={{ display: 'block', fontSize: 14 }}>{e.title}</strong>
                  <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>{e.subtitle}</span>
                </div>
                <span
                  className="ph-badge"
                  data-tone={e.status === 'approved' || e.status === 'finalized' ? 'success' : e.status === 'rejected' ? 'danger' : 'warning'}
                >
                  {e.status}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {activeTab === 'audit' && (
        <section className="ph-card">
          <div className="ph-card-head">
            <h2 className="ph-card-title" style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
              <ShieldCheck size={17} aria-hidden="true" />
              {t('سجل التدقيق المالي غير القابل للتعديل', 'Immutable Financial Audit Trail')}
            </h2>
            <span className="ph-badge" data-tone="primary">{t('تسويات موثقة فقط', 'Adjustment-only policy')}</span>
          </div>
          <p style={{ margin: 0, fontSize: 13, color: 'var(--text-muted)' }}>
            {t(
              'لا يتم تعديل السجلات المالية المعتمدة بصمت؛ أي تصحيح يتم عبر قيد تسوية (Adjustment) مسجل باسم المسؤول والوقت.',
              'Finalized financial entries are never silently overwritten; corrections are logged as auditable Adjustment transactions.',
            )}
          </p>
          <ul className="ph-list">
            {entries.slice(0, 15).map((e) => (
              <li key={`audit-${e.id}`} className="ph-list-row">
                <span style={{ fontSize: 13, fontWeight: 600 }}>
                  [{e.type}] {e.title} — {e.amount.toLocaleString()} EGP
                </span>
                <span className="ph-badge">{e.status}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
