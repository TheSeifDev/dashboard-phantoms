'use client';

import Link from 'next/link';
import { useLocale } from '../../i18n/useLocale';

type Entry = { title: string; titleAr: string; body: string; bodyAr: string };

const TOPICS: Entry[] = [
  {
    title: 'Find anything with search',
    titleAr: 'ابحث عن أي صفحة',
    body: 'Press Ctrl+K (Cmd+K on Mac) or use the search field in the top bar to jump to any page you are allowed to open.',
    bodyAr: 'اضغط Ctrl+K (أو Cmd+K على ماك) أو استخدم حقل البحث في الشريط العلوي للانتقال إلى أي صفحة مسموح لك بها.',
  },
  {
    title: 'Sidebar sections',
    titleAr: 'أقسام القائمة الجانبية',
    body: 'The sidebar lists every destination you can open, grouped into Operations, Projects, Finance, Communication and Account. Click a section title to collapse or expand it.',
    bodyAr: 'تعرض القائمة الجانبية كل الصفحات المسموح لك بها، مقسّمة إلى العمليات والمشاريع والمالية والتواصل والحساب. اضغط عنوان القسم لطيّه أو فتحه.',
  },
  {
    title: 'Workspaces',
    titleAr: 'مساحات العمل',
    body: 'Use the workspace selector at the top of the sidebar to switch between your admin, team and member areas.',
    bodyAr: 'استخدم محدد مساحة العمل أعلى القائمة الجانبية للتنقل بين مساحات الإدارة والفرق والعضو.',
  },
  {
    title: 'Meetings & attendance',
    titleAr: 'الاجتماعات والحضور',
    body: 'Show your personal QR code on the Meetings page. Organizers scan it or type your academic ID, then confirm before attendance is recorded.',
    bodyAr: 'اعرض رمز QR الخاص بك في صفحة الاجتماعات. يمسحه المنظّم أو يكتب رقمك الأكاديمي، ثم يؤكّد قبل تسجيل الحضور.',
  },
  {
    title: 'Tasks & reviews',
    titleAr: 'المهام والمراجعات',
    body: 'Open Tasks to see assignments, start work, submit for review and follow the review history of each assignment.',
    bodyAr: 'افتح المهام لعرض التكليفات وبدء العمل وإرسالها للمراجعة ومتابعة سجل المراجعة لكل تكليف.',
  },
];

const KEYS: Array<[string, string, string]> = [
  ['Ctrl / Cmd + K', 'Open quick search', 'فتح البحث السريع'],
  ['Esc', 'Close search, menus and the mobile drawer', 'إغلاق البحث والقوائم والقائمة الجانبية'],
  ['Tab / Shift+Tab', 'Move focus between controls', 'التنقل بين العناصر'],
  ['Enter / Space', 'Activate the focused link, button or section', 'تفعيل العنصر المحدد'],
  ['↑ / ↓', 'Move through search results', 'التنقل بين نتائج البحث'],
];

export function HelpCenterView() {
  const { t } = useLocale();
  return (
    <div className="ph-page" data-testid="help-center-page">
      <header className="ph-page-header">
        <span className="ph-page-kicker">{t('مركز المساعدة', 'Help center')}</span>
        <h1 className="ph-page-title">{t('مركز المساعدة', 'Help center')}</h1>
        <p className="ph-page-desc">
          {t(
            'دليل مختصر للتنقل في PHANTOMS واختصارات لوحة المفاتيح.',
            'A short guide to navigating PHANTOMS and its keyboard shortcuts.',
          )}
        </p>
      </header>
      <section className="ph-card" aria-labelledby="help-topics-title">
        <div className="ph-card-head">
          <h2 id="help-topics-title" className="ph-card-title">
            {t('ابدأ من هنا', 'Getting around')}
          </h2>
        </div>
        <ul className="ph-help-list">
          {TOPICS.map((topic) => (
            <li key={topic.title} className="ph-help-item">
              <h3>{t(topic.titleAr, topic.title)}</h3>
              <p>{t(topic.bodyAr, topic.body)}</p>
            </li>
          ))}
        </ul>
      </section>
      <section className="ph-card" aria-labelledby="help-keys-title">
        <div className="ph-card-head">
          <h2 id="help-keys-title" className="ph-card-title">
            {t('اختصارات لوحة المفاتيح', 'Keyboard shortcuts')}
          </h2>
        </div>
        <dl className="ph-help-keys">
          {KEYS.map(([keys, en, ar]) => (
            <div key={keys} className="ph-help-key-row">
              <dt>
                <kbd className="ph-kbd">{keys}</kbd>
              </dt>
              <dd>{t(ar, en)}</dd>
            </div>
          ))}
        </dl>
      </section>
      <p className="ph-help-contact">
        {t(
          'لم تجد إجابتك؟ تواصل مع مالك أو مدير فريق PHANTOMS.',
          'Cannot find an answer? Reach out to the PHANTOMS owner or an admin.',
        )}
      </p>
      <Link href="/account/settings" className="ph-help-link">
        {t('الذهاب إلى الإعدادات', 'Go to settings')}
      </Link>
    </div>
  );
}
