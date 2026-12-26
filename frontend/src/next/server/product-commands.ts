import { cairoInputToInstant } from '../../../../packages/domain/src/cairo-input.ts';
import { safeHttpUrl } from '../../../../packages/domain/src/safe-url.ts';

export type Field = {
  key: string;
  label: string;
  labelAr?: string;
  type?:
    | 'text'
    | 'long'
    | 'number'
    | 'decimal'
    | 'url'
    | 'datetime-local'
    | 'date'
    | 'select'
    | 'permissions';
  options?: string[];
  optional?: boolean;
};

export const teamPermissionKeys = [
  'dashboard',
  'members',
  'tasks',
  'ranking',
  'notes',
  'announcements',
  'whatsapp',
  'ai_assistant',
];

export const adminPermissionKeys = [...teamPermissionKeys, 'web_projects'];

export type Command = {
  id: string;
  label: string;
  labelAr?: string;
  fields: Field[];
};

const text = (key: string, label: string, labelAr?: string): Field => ({ key, label, labelAr });
const long = (key: string, label: string, labelAr?: string): Field => ({
  key,
  label,
  labelAr,
  type: 'long',
});
const number = (key: string, label: string, labelAr?: string): Field => ({
  key,
  label,
  labelAr,
  type: 'number',
});
const select = (key: string, label: string, options: string[], labelAr?: string): Field => ({
  key,
  label,
  labelAr,
  type: 'select',
  options,
});

const profile: Field[] = [
  text('fullName', 'Full name', 'الاسم الكامل'),
  text('phone', 'Phone', 'رقم الهاتف'),
  text('academicNumber', 'Academic number', 'الرقم الأكاديمي'),
  text('academicGroup', 'Academic group', 'المجموعة الأكاديمية'),
  select('specialization', 'Specialization', ['software', 'hardware', 'ai'], 'التخصص'),
  text('residence', 'Residence', 'محل الإقامة'),
  long('workConditions', 'Work and study conditions', 'ظروف العمل والدراسة'),
  long('bio', 'Bio', 'نبذة شخصية'),
  select(
    'device',
    'Device',
    [
      'لابتوب',
      'كمبيوتر مكتبي (PC)',
      'بدون جهاز',
      'هاتف محمول',
      'لابتوب، هاتف محمول',
      'لابتوب، جهاز لوحي، هاتف محمول',
    ],
    'الجهاز',
  ),
  select('gender', 'Gender', ['ذكر', 'أنثى'], 'النوع'),
  { key: 'linkedinUrl', label: 'LinkedIn URL', labelAr: 'رابط لينكدإن', type: 'url' },
  { key: 'portfolioUrl', label: 'Portfolio URL', labelAr: 'رابط الأعمال / GitHub', type: 'url' },
];

const definitions: Record<string, Command[]> = {
  'member/settings': [{ id: 'profile', label: 'Save profile', labelAr: 'حفظ الملف الشخصي', fields: profile }],
  'member/projects': [
    {
      id: 'idea',
      label: 'Submit project idea',
      labelAr: 'اقتراح فكرة مشروع',
      fields: [text('title', 'Title', 'العنوان'), long('short_description', 'Summary', 'ملخص الفكرة')],
    },
    {
      id: 'project-accept',
      label: 'Accept project agreement',
      labelAr: 'قبول اتفاقية المشروع',
      fields: [
        text('invitation', 'Invitation', 'الدعوة'),
        number('version', 'Agreement version', 'نسخة الاتفاقية'),
      ],
    },
  ],
  'team/notes': [
    {
      id: 'note',
      label: 'Add team note',
      labelAr: 'إضافة ملاحظة للفريق',
      fields: [
        long('text', 'Note', 'الملاحظة'),
        { ...number('member', 'Member', 'العضو'), optional: true },
      ],
    },
  ],
  'team/members': [
    {
      id: 'member-review',
      label: 'Review membership',
      labelAr: 'مراجعة طلب انضمام',
      fields: [
        number('member', 'Pending member', 'العضو المعلق'),
        select('decision', 'Decision', ['approve'], 'القرار'),
      ],
    },
    {
      id: 'custom-field-create',
      label: 'Create team field',
      labelAr: 'إنشاء حقل مخصص للفريق',
      fields: [
        text('label', 'Field label', 'اسم الحقل'),
        select(
          'fieldType',
          'Field type',
          ['short_text', 'long_text', 'number', 'date', 'yes_no', 'select'],
          'نوع الحقل',
        ),
        { ...text('options', 'Select options, comma-separated', 'الخيارات مفصولة بفاصلة'), optional: true },
      ],
    },
    {
      id: 'custom-field-value',
      label: 'Save member field',
      labelAr: 'حفظ قيمة حقل لعضو',
      fields: [
        number('customMember', 'Member', 'العضو'),
        number('customField', 'Field', 'الحقل'),
        text('value', 'Value', 'القيمة'),
      ],
    },
  ],
  'team/plan': [
    {
      id: 'team-plan',
      label: 'Save team plan',
      labelAr: 'حفظ خطة الفريق',
      fields: [long('plan', 'Team plan', 'خطة الفريق')],
    },
    {
      id: 'team-goal',
      label: 'Save performance goal',
      labelAr: 'حفظ هدف أداء',
      fields: [
        { ...number('goal', 'Existing goal', 'هدف قائم (اختياري)'), optional: true },
        text('title', 'Goal title', 'عنوان الهدف'),
        text('metric', 'Metric', 'المقياس'),
        number('target', 'Target value', 'القيمة المستهدفة'),
        number('current', 'Current value', 'القيمة الحالية'),
        { key: 'due', label: 'Due date', labelAr: 'تاريخ الاستحقاق', type: 'date', optional: true },
        select('status', 'Status', ['active', 'done', 'paused'], 'الحالة'),
      ],
    },
  ],
  'team/performance': [
    {
      id: 'evaluation',
      label: 'Add evaluation',
      labelAr: 'إضافة تقييم',
      fields: [
        number('member', 'Member', 'العضو'),
        text('title', 'Title', 'العنوان'),
        select(
          'grade',
          'Grade',
          ['excellent', 'very_good', 'good', 'needs_improvement', 'warning'],
          'التقدير',
        ),
        number('points', 'Points', 'النقاط'),
        long('feedback', 'Feedback', 'الملاحظات والتغذية الراجعة'),
      ],
    },
  ],
  'admin/performance': [
    {
      id: 'admin-evaluation',
      label: 'Create evaluation',
      labelAr: 'إنشاء تقييم',
      fields: [
        number('member', 'Member', 'العضو'),
        text('title', 'Title', 'العنوان'),
        select(
          'grade',
          'Grade',
          ['excellent', 'very_good', 'good', 'needs_improvement', 'warning'],
          'التقدير',
        ),
        number('points', 'Points', 'النقاط'),
        long('feedback', 'Feedback', 'الملاحظات والتغذية الراجعة'),
      ],
    },
    {
      id: 'rating',
      label: 'Add performance bonus / rating',
      labelAr: 'إضافة نقاط / تقييم أداء',
      fields: [
        number('member', 'Member', 'العضو'),
        number('points', 'Points', 'النقاط'),
        long('reason', 'Reason', 'السبب'),
      ],
    },
    {
      id: 'strike',
      label: 'Issue warning',
      labelAr: 'تسجيل إنذار',
      fields: [
        number('member', 'Member', 'العضو'),
        text('title', 'Title', 'العنوان'),
        long('feedback', 'Feedback', 'التفاصيل'),
      ],
    },
  ],
  'admin/meetings': [
    {
      id: 'meeting',
      label: 'Save meeting',
      labelAr: 'حفظ اجتماع',
      fields: [
        { ...number('meetingId', 'Existing meeting', 'اجتماع قائم (للتعديل)'), optional: true },
        text('title', 'Title', 'العنوان'),
        long('description', 'Description', 'الوصف'),
        select('mode', 'Mode', ['online', 'offline'], 'النمط'),
        { key: 'starts_at', label: 'Start time in Cairo', labelAr: 'وقت البداية (القاهرة)', type: 'datetime-local' },
        number('duration_minutes', 'Duration in minutes', 'المدة بالدقائق'),
        { key: 'online_url', label: 'Meeting URL', labelAr: 'رابط الاجتماع', type: 'url', optional: true },
        { key: 'location', label: 'Location', labelAr: 'الموقع', optional: true },
        select('audienceType', 'Audience', ['all', 'leaders', 'teams', 'members'], 'الجمهور'),
        { ...text('audienceTargets', 'Team slugs or member IDs', 'أكواد الفرق أو أرقام الأعضاء'), optional: true },
        select('status', 'Status', ['scheduled', 'cancelled'], 'الحالة'),
      ],
    },
    {
      id: 'attendance',
      label: 'Record attendance',
      labelAr: 'تسجيل حضور',
      fields: [
        number('meeting', 'Meeting', 'الاجتماع'),
        text('code', 'Academic number or scanned code', 'الرقم الأكاديمي أو كود الحضور'),
      ],
    },
  ],
  'admin/announcements': [
    {
      id: 'publish',
      label: 'Publish announcement',
      labelAr: 'نشر إعلان',
      fields: [
        text('title', 'Title', 'العنوان'),
        long('content', 'Content', 'المحتوى'),
        select('priority', 'Priority', ['low', 'normal', 'high', 'urgent'], 'الأولوية'),
        {
          ...text('recipients', 'Recipient member IDs (empty for all)', 'أرقام المستلمين (فارغ للجميع)'),
          optional: true,
        },
      ],
    },
    {
      id: 'announcement-update',
      label: 'Update announcement',
      labelAr: 'تعديل إعلان',
      fields: [
        number('announcementId', 'Announcement', 'الإعلان'),
        text('title', 'Title', 'العنوان'),
        long('content', 'Content', 'المحتوى'),
        select('priority', 'Priority', ['low', 'normal', 'high', 'urgent'], 'الأولوية'),
        select('active', 'Visibility', ['active', 'inactive'], 'الحالة'),
      ],
    },
  ],
  'admin/members': [
    {
      id: 'reject-deletion',
      label: 'Reject account deletion request',
      labelAr: 'رفض طلب حذف حساب',
      fields: [
        text('request', 'Pending request', 'الطلب المعلق'),
        { ...long('note', 'Decision note', 'ملاحظة القرار'), optional: true },
      ],
    },
  ],
  'admin/teams': [
    {
      id: 'team-create',
      label: 'Create team',
      labelAr: 'إنشاء فريق جديد',
      fields: [text('name', 'Team name', 'اسم الفريق'), text('slug', 'Team slug', 'المعرّف (slug)')],
    },
  ],
  'admin/access': [
    {
      id: 'admin-permissions',
      label: 'Update admin permissions',
      labelAr: 'تحديث صلاحيات الأدمن',
      fields: [
        text('user', 'Admin account', 'حساب الأدمن'),
        { key: 'permissions', label: 'Section permissions', labelAr: 'صلاحيات الأقسام', type: 'permissions' },
      ],
    },
    {
      id: 'admin-capability',
      label: 'Update permanent capability',
      labelAr: 'تحديث الصلاحيات الدائمة',
      fields: [
        text('user', 'Admin account', 'حساب الأدمن'),
        select(
          'capability',
          'Capability',
          ['full_owner', 'admin_accounts', 'admin_password_reset', 'strikes', 'app_usage'],
          'الصلاحية',
        ),
        select('granted', 'Granted', ['yes', 'no'], 'ممنوحة'),
      ],
    },
  ],
  'admin/team-detail': [
    {
      id: 'team-update',
      label: 'Update team details',
      labelAr: 'تحديث بيانات الفريق',
      fields: [text('name', 'Team name', 'اسم الفريق'), text('slug', 'Team slug', 'المعرّف')],
    },
    {
      id: 'team-profile',
      label: 'Update team profile',
      labelAr: 'تحديث ملف الفريق',
      fields: [
        { ...text('tagline', 'Tagline', 'الوصف المختصر'), optional: true },
        select('accent', 'Accent', ['primary', 'violet', 'cyan', 'amber'], 'لون الفريق'),
        { ...text('focus', 'Focus areas, comma-separated', 'مجالات التركيز'), optional: true },
      ],
    },
    {
      id: 'member-add',
      label: 'Add team member',
      labelAr: 'إضافة عضو للفريق',
      fields: [number('member', 'Member', 'العضو')],
    },
    {
      id: 'member-review',
      label: 'Review membership',
      labelAr: 'مراجعة عضوية',
      fields: [
        number('member', 'Membership', 'العضو'),
        select('decision', 'Decision', ['approve', 'suspend', 'remove'], 'القرار'),
      ],
    },
    {
      id: 'team-seat',
      label: 'Set leadership seat',
      labelAr: 'تعيين قيادة الفريق (Head / Monitor)',
      fields: [
        select('role', 'Role', ['head', 'monitor'], 'الدور'),
        text('user', 'Account', 'الحساب'),
        { key: 'permissions', label: 'Permissions', labelAr: 'الصلاحيات', type: 'permissions' },
      ],
    },
  ],
  'admin/references': [
    {
      id: 'reference',
      label: 'Add reference',
      labelAr: 'إضافة مرجع',
      fields: [
        text('title', 'Title', 'العنوان'),
        { key: 'url', label: 'URL', labelAr: 'الرابط', type: 'url' },
        { ...long('description', 'Description', 'الوصف'), optional: true },
        select(
          'category',
          'Category',
          ['framework', 'library', 'docs', 'tool', 'design', 'course', 'repo', 'other'],
          'التصنيف',
        ),
        { ...text('team_slug', 'Team slug (empty for all)', 'كود الفريق (فارغ للجميع)'), optional: true },
      ],
    },
    {
      id: 'reference-edit',
      label: 'Edit reference',
      labelAr: 'تعديل مرجع',
      fields: [
        number('referenceId', 'Reference', 'المرجع'),
        text('title', 'Title', 'العنوان'),
        { key: 'url', label: 'URL', labelAr: 'الرابط', type: 'url' },
        { ...long('description', 'Description', 'الوصف'), optional: true },
        select(
          'category',
          'Category',
          ['framework', 'library', 'docs', 'tool', 'design', 'course', 'repo', 'other'],
          'التصنيف',
        ),
        { ...text('team_slug', 'Team slug (empty for all)', 'كود الفريق'), optional: true },
      ],
    },
  ],
  'team/announcements': [
    {
      id: 'announcement',
      label: 'Publish announcement',
      labelAr: 'نشر إعلان للفريق',
      fields: [
        text('title', 'Title', 'العنوان'),
        long('content', 'Content', 'المحتوى'),
        select('priority', 'Priority', ['low', 'normal', 'high', 'urgent'], 'الأولوية'),
        { ...text('recipients', 'Team member IDs (empty for all)', 'أرقام الأعضاء'), optional: true },
      ],
    },
    {
      id: 'announcement-active',
      label: 'Change announcement visibility',
      labelAr: 'تغيير ظهور الإعلان',
      fields: [
        number('announcementId', 'Announcement', 'الإعلان'),
        select('active', 'Visibility', ['active', 'inactive'], 'الحالة'),
      ],
    },
  ],
  'member/ledger': [
    {
      id: 'payment',
      label: 'Declare payment',
      labelAr: 'تسجيل دفعة مالية',
      fields: [
        { key: 'amount', label: 'Amount', labelAr: 'المبلغ', type: 'decimal' },
        text('receiver_user_id', 'Receiver', 'المستلم'),
        { key: 'note', label: 'Note', labelAr: 'ملاحظة', type: 'long', optional: true },
        { key: 'occurred_on', label: 'Payment date', labelAr: 'تاريخ الدفع', type: 'date' },
      ],
    },
  ],
  'admin/ledger': [
    {
      id: 'expense',
      label: 'Record expense',
      labelAr: 'تسجيل مصروف',
      fields: [
        text('title', 'Title', 'البند'),
        { key: 'amount', label: 'Amount', labelAr: 'المبلغ', type: 'decimal' },
        { key: 'occurred_on', label: 'Date', labelAr: 'التاريخ', type: 'date' },
        { key: 'note', label: 'Note', labelAr: 'ملاحظة', type: 'long', optional: true },
      ],
    },
    {
      id: 'expense-edit',
      label: 'Edit expense',
      labelAr: 'تعديل مصروف',
      fields: [
        number('expenseId', 'Expense', 'المصروف'),
        text('title', 'Title', 'البند'),
        { key: 'amount', label: 'Amount', labelAr: 'المبلغ', type: 'decimal' },
        { key: 'occurred_on', label: 'Date', labelAr: 'التاريخ', type: 'date' },
        { key: 'note', label: 'Note', labelAr: 'ملاحظة', type: 'long', optional: true },
        select(
          'category',
          'Category',
          ['equipment', 'software', 'subscription', 'transport', 'food', 'printing', 'event', 'marketing', 'other'],
          'التصنيف',
        ),
      ],
    },
    {
      id: 'due',
      label: 'Add member due',
      labelAr: 'إضافة مستحق على عضو',
      fields: [
        number('member', 'Member', 'العضو'),
        text('label', 'Label', 'الوصف'),
        { key: 'amount', label: 'Amount', labelAr: 'المبلغ', type: 'decimal' },
        { key: 'due_on', label: 'Due date', labelAr: 'تاريخ الاستحقاق', type: 'date' },
      ],
    },
    {
      id: 'due-edit',
      label: 'Edit member due',
      labelAr: 'تعديل مستحق',
      fields: [
        number('dueId', 'Due', 'المستحق'),
        number('member', 'Member', 'العضو'),
        text('label', 'Label', 'الوصف'),
        { key: 'amount', label: 'Amount', labelAr: 'المبلغ', type: 'decimal' },
        { key: 'due_on', label: 'Due date', labelAr: 'تاريخ الاستحقاق', type: 'date', optional: true },
      ],
    },
    {
      id: 'payment-decision',
      label: 'Review payment',
      labelAr: 'مراجعة دفعة',
      fields: [
        number('payment', 'Pending payment', 'الدفعة المعلقة'),
        select('decision', 'Decision', ['approve', 'reject'], 'القرار'),
        { ...long('note', 'Decision note', 'ملاحظة'), optional: true },
      ],
    },
  ],
  'team/ledger': [
    {
      id: 'payment-decision',
      label: 'Review payment',
      labelAr: 'مراجعة دفعة',
      fields: [
        number('payment', 'Pending payment', 'الدفعة المعلقة'),
        select('decision', 'Decision', ['approve', 'reject'], 'القرار'),
        { ...long('note', 'Decision note', 'ملاحظة'), optional: true },
      ],
    },
  ],
  'member/icpc': [
    {
      id: 'icpc-note',
      label: 'Save knowledge note',
      labelAr: 'حفظ ملاحظة معرفية',
      fields: [
        { ...number('noteId', 'Existing note', 'ملاحظة قائمة'), optional: true },
        text('title', 'Title', 'العنوان'),
        long('content_md', 'Content', 'المحتوى'),
      ],
    },
    {
      id: 'icpc-link',
      label: 'Link platform account',
      labelAr: 'ربط حساب منصة',
      fields: [text('platform', 'Platform', 'المنصة'), text('handle', 'Handle', 'اسم المستخدم')],
    },
    {
      id: 'icpc-rating',
      label: 'Record platform rating',
      labelAr: 'تسجيل تقييم منصة',
      fields: [
        text('platform', 'Platform', 'المنصة'),
        number('rating', 'Rating', 'التقييم'),
        text('contest_name', 'Contest name', 'اسم المسابقة'),
        { key: 'rated_at', label: 'Rating date', labelAr: 'التاريخ', type: 'date' },
      ],
    },
    {
      id: 'icpc-result',
      label: 'Record contest result',
      labelAr: 'تسجيل نتيجة مسابقة',
      fields: [
        number('contest', 'Contest', 'المسابقة'),
        number('solved', 'Solved', 'المسائل المحلولة'),
        number('penalty', 'Penalty', 'العقوبة'),
        { ...number('rank', 'Rank', 'الترتيب'), optional: true },
        { ...number('rating_delta', 'Rating change', 'تغير التقييم'), optional: true },
      ],
    },
    { id: 'icpc-join', label: 'Join contest', labelAr: 'انضمام لمسابقة', fields: [number('id', 'Contest', 'المسابقة')] },
    {
      id: 'icpc-progress',
      label: 'Update problem progress',
      labelAr: 'تحديث حالة مسألة',
      fields: [
        number('id', 'Assignment', 'المسألة'),
        select('status', 'Status', ['todo', 'solving', 'solved', 'upsolving', 'revisit'], 'الحالة'),
      ],
    },
    {
      id: 'icpc-topic',
      label: 'Update training topic',
      labelAr: 'تحديث موضوع تدريبي',
      fields: [
        number('id', 'Topic', 'الموضوع'),
        select('status', 'Status', ['todo', 'learning', 'done'], 'الحالة'),
      ],
    },
  ],
  'admin/icpc': [
    {
      id: 'icpc-problem',
      label: 'Save problem',
      labelAr: 'حفظ مسألة',
      fields: [
        { ...number('problemId', 'Existing problem', 'مسألة قائمة'), optional: true },
        text('title', 'Title', 'العنوان'),
        { key: 'url', label: 'Problem URL', labelAr: 'رابط المسألة', type: 'url', optional: true },
        text('platform', 'Platform', 'المنصة'),
        select('difficulty', 'Difficulty', ['easy', 'medium', 'hard'], 'الصعوبة'),
        { ...long('description', 'Description', 'الوصف'), optional: true },
        { ...text('externalId', 'External ID', 'المعرّف الخارجي'), optional: true },
        { key: 'editorialUrl', label: 'Editorial URL', labelAr: 'رابط الشرح', type: 'url', optional: true },
        { ...text('topics', 'Topics, comma-separated', 'الموضوعات'), optional: true },
      ],
    },
    {
      id: 'icpc-contest',
      label: 'Save contest',
      labelAr: 'حفظ مسابقة',
      fields: [
        { ...number('contestId', 'Existing contest', 'مسابقة قائمة'), optional: true },
        text('name', 'Name', 'الاسم'),
        { key: 'starts_at', label: 'Start in Cairo', labelAr: 'وقت البداية (القاهرة)', type: 'datetime-local' },
        number('duration_minutes', 'Duration in minutes', 'المدة بالدقائق'),
        { ...long('description', 'Description', 'الوصف'), optional: true },
      ],
    },
    {
      id: 'icpc-assign',
      label: 'Assign problem',
      labelAr: 'تكليف مسألة لعضو',
      fields: [
        number('problem', 'Problem', 'المسألة'),
        text('user', 'Member account', 'حساب العضو'),
        { key: 'due', label: 'Due date', labelAr: 'الموعد النهائي', type: 'date', optional: true },
      ],
    },
    {
      id: 'icpc-session',
      label: 'Save training session',
      labelAr: 'حفظ جلسة تدريب',
      fields: [
        { ...number('sessionId', 'Existing session', 'جلسة قائمة'), optional: true },
        text('title', 'Title', 'العنوان'),
        select('kind', 'Session type', ['training', 'mock', 'upsolving', 'sharing', 'deadline'], 'النوع'),
        { key: 'starts_at', label: 'Start in Cairo', labelAr: 'وقت البداية (القاهرة)', type: 'datetime-local' },
        number('duration_minutes', 'Duration in minutes', 'المدة بالدقائق'),
        { key: 'url', label: 'Session URL', labelAr: 'رابط الجلسة', type: 'url', optional: true },
        { ...text('location', 'Location', 'المكان'), optional: true },
        { ...text('topic', 'Topic', 'الموضوع'), optional: true },
      ],
    },
    {
      id: 'icpc-note',
      label: 'Save knowledge note',
      labelAr: 'حفظ ملاحظة معرفية',
      fields: [
        { ...number('noteId', 'Existing note', 'ملاحظة قائمة'), optional: true },
        text('title', 'Title', 'العنوان'),
        long('content_md', 'Content', 'المحتوى'),
      ],
    },
    {
      id: 'icpc-admin-result',
      label: 'Record member contest result',
      labelAr: 'تسجيل نتيجة عضو',
      fields: [
        number('contest', 'Contest', 'المسابقة'),
        text('user', 'Member account', 'حساب العضو'),
        number('solved', 'Solved', 'المسائل المحلولة'),
        number('penalty', 'Penalty', 'العقوبة'),
        { ...number('rank', 'Rank', 'الترتيب'), optional: true },
        { ...number('rating_delta', 'Rating change', 'تغير التقييم'), optional: true },
      ],
    },
  ],
  'admin/web-projects': [
    {
      id: 'project',
      label: 'Create project',
      labelAr: 'إنشاء مشروع ويب',
      fields: [
        text('name', 'Name', 'اسم المشروع'),
        text('slug', 'Slug', 'المعرّف'),
        number('owner', 'Owner member', 'مالك المشروع'),
        { ...number('lead', 'Lead member', 'قائد المشروع'), optional: true },
      ],
    },
    {
      id: 'idea-review',
      label: 'Review project idea',
      labelAr: 'مراجعة فكرة مشروع',
      fields: [
        text('idea', 'Idea', 'الفكرة'),
        select('decision', 'Decision', ['under_review', 'approved', 'rejected'], 'القرار'),
        { ...long('notes', 'Review notes', 'ملاحظات المراجعة'), optional: true },
      ],
    },
  ],
  'member/project-detail': [
    {
      id: 'project-report',
      label: 'Submit weekly report',
      labelAr: 'إرسال تقرير أسبوعي',
      fields: [
        { key: 'period_start', label: 'Period start', labelAr: 'بداية الفترة', type: 'date' },
        { key: 'period_end', label: 'Period end', labelAr: 'نهاية الفترة', type: 'date' },
        long('completed', 'Completed this week', 'ما تم إنجازه هذا الأسبوع'),
        long('working', 'Working on', 'العمل الجاري'),
        long('next', 'Next week plan', 'خطة الأسبوع القادم'),
        select('complete', 'Deliverables complete', ['yes', 'no'], 'هل التسليمات مكتملة'),
        { ...long('blockers', 'Blockers', 'المعوقات'), optional: true },
        select('support', 'Support needed', ['yes', 'no'], 'هل تحتاج دعماً'),
      ],
    },
    {
      id: 'project-task',
      label: 'Update project task',
      labelAr: 'تحديث مهمة بالمشروع',
      fields: [
        text('task', 'Task', 'المهمة'),
        select(
          'status',
          'Status',
          ['backlog', 'todo', 'in_progress', 'in_review', 'blocked', 'done', 'cancelled'],
          'الحالة',
        ),
        { ...long('comment', 'Comment', 'تعليق'), optional: true },
      ],
    },
    {
      id: 'project-consent',
      label: 'Record project consent',
      labelAr: 'تسجيل موافقة المشروع',
      fields: [
        select('consent', 'Consent type', ['phantoms_brand_assets', 'public_showcase'], 'نوع الموافقة'),
        select('granted', 'Consent', ['yes', 'no'], 'موافقة'),
      ],
    },
    {
      id: 'project-deliverable',
      label: 'Submit deliverable',
      labelAr: 'تسليم مخرج مشروع',
      fields: [
        { ...text('deliverableId', 'Existing deliverable', 'مخرج قائم'), optional: true },
        text('title', 'Title', 'العنوان'),
        { ...long('description', 'Description', 'الوصف'), optional: true },
        { key: 'evidence', label: 'Evidence URL', labelAr: 'رابط الإثبات', type: 'url', optional: true },
        { key: 'due', label: 'Due date', labelAr: 'تاريخ الاستحقاق', type: 'date', optional: true },
      ],
    },
  ],
  'admin/project-detail': [
    {
      id: 'project-status',
      label: 'Update project status',
      labelAr: 'تحديث حالة المشروع',
      fields: [
        select(
          'status',
          'Status',
          ['proposed', 'reviewing', 'approved', 'planning', 'active', 'on_hold', 'completed', 'archived', 'rejected'],
          'الحالة',
        ),
      ],
    },
    {
      id: 'project-task-create',
      label: 'Create project task',
      labelAr: 'إنشاء مهمة بالمشروع',
      fields: [
        text('title', 'Title', 'العنوان'),
        { ...long('description', 'Description', 'الوصف'), optional: true },
        select('priority', 'Priority', ['low', 'normal', 'high', 'urgent'], 'الأولوية'),
        number('reporter', 'Reporter', 'المنشئ'),
        { key: 'due', label: 'Due date', labelAr: 'تاريخ الاستحقاق', type: 'date', optional: true },
      ],
    },
    {
      id: 'project-task-assign',
      label: 'Assign project task',
      labelAr: 'تكليف مهمة لعضو',
      fields: [text('task', 'Task', 'المهمة'), number('assignee', 'Assignee', 'المكلف')],
    },
    {
      id: 'project-task',
      label: 'Update project task',
      labelAr: 'تحديث حالة مهمة',
      fields: [
        text('task', 'Task', 'المهمة'),
        select(
          'status',
          'Status',
          ['backlog', 'todo', 'in_progress', 'in_review', 'blocked', 'done', 'cancelled'],
          'الحالة',
        ),
        { ...long('comment', 'Comment', 'تعليق'), optional: true },
      ],
    },
    {
      id: 'project-member',
      label: 'Invite project member',
      labelAr: 'إضافة عضو للمشروع',
      fields: [
        number('member', 'Member', 'العضو'),
        select('role', 'Role', ['contributor', 'viewer'], 'الدور'),
        { ...long('responsibility', 'Responsibility', 'المسؤولية'), optional: true },
      ],
    },
    {
      id: 'project-member-status',
      label: 'Update project membership',
      labelAr: 'تحديث عضوية بالمشروع',
      fields: [
        number('rosterMember', 'Project member', 'العضو'),
        select('status', 'Status', ['suspended', 'removed'], 'الحالة'),
      ],
    },
    {
      id: 'project-lead',
      label: 'Set project lead',
      labelAr: 'تعيين قائد المشروع',
      fields: [number('rosterMember', 'Project member', 'العضو')],
    },
    {
      id: 'project-agreement',
      label: 'Amend project agreement',
      labelAr: 'تحديث اتفاقية المشروع',
      fields: [
        select(
          'ownership',
          'Ownership model',
          ['undetermined', 'creator_owned', 'joint', 'licensed_to_phantoms', 'licensed_from_phantoms', 'other'],
          'نموذج الملكية',
        ),
        { ...long('ownershipNotes', 'Ownership notes', 'ملاحظات الملكية'), optional: true },
        text('license', 'License name', 'الترخيص'),
        { ...long('attribution', 'Attribution notes', 'ملاحظات الإسناد'), optional: true },
      ],
    },
    {
      id: 'project-permissions',
      label: 'Update project permissions',
      labelAr: 'تحديث صلاحيات العرض والعلامة',
      fields: [
        select('brand', 'Brand assets', ['yes', 'no'], 'استخدام هوية PHANTOMS'),
        select('showcase', 'Public showcase', ['yes', 'no'], 'العرض العام'),
      ],
    },
    {
      id: 'project-report-review',
      label: 'Review weekly report',
      labelAr: 'مراجعة تقرير أسبوعي',
      fields: [
        text('report', 'Report', 'التقرير'),
        select('status', 'Decision', ['reviewed', 'needs_clarification'], 'القرار'),
        { ...long('notes', 'Review notes', 'ملاحظات'), optional: true },
        select('escalate', 'Escalate blocker', ['no', 'yes'], 'تصعيد معوق'),
      ],
    },
    {
      id: 'project-milestone',
      label: 'Save milestone',
      labelAr: 'حفظ معلم (Milestone)',
      fields: [
        { ...text('milestoneId', 'Existing milestone', 'معلم قائم'), optional: true },
        text('title', 'Title', 'العنوان'),
        { ...long('description', 'Description', 'الوصف'), optional: true },
        { ...text('phase', 'Phase', 'المرحلة'), optional: true },
        select('status', 'Status', ['planned', 'in_progress', 'blocked', 'completed', 'cancelled'], 'الحالة'),
        { key: 'start', label: 'Start date', labelAr: 'تاريخ البداية', type: 'date', optional: true },
        { key: 'due', label: 'Due date', labelAr: 'تاريخ الاستحقاق', type: 'date', optional: true },
      ],
    },
    {
      id: 'project-dependency',
      label: 'Add milestone dependency',
      labelAr: 'ربط اعتمادية معلم',
      fields: [
        text('milestoneId', 'Milestone', 'المعلم'),
        text('dependsOn', 'Depends on milestone', 'يعتمد على'),
      ],
    },
    {
      id: 'project-resource',
      label: 'Save project resource',
      labelAr: 'حفظ مورد مشروع',
      fields: [
        { ...text('resourceId', 'Existing resource', 'مورد قائم'), optional: true },
        text('title', 'Title', 'العنوان'),
        { ...long('description', 'Description', 'الوصف'), optional: true },
        { key: 'url', label: 'Resource URL', labelAr: 'الرابط', type: 'url' },
        select(
          'category',
          'Category',
          [
            'brand_logo',
            'brand_guidelines',
            'design_system',
            'ui_components',
            'documents_templates',
            'approved_fonts',
            'illustrations_media',
            'technical_standards',
            'development_resources',
            'other',
          ],
          'التصنيف',
        ),
      ],
    },
    {
      id: 'project-integration',
      label: 'Save integration link',
      labelAr: 'حفظ رابط تكامل',
      fields: [
        { ...text('integrationId', 'Existing integration', 'رابط قائم'), optional: true },
        text('label', 'Label', 'الاسم'),
        { key: 'url', label: 'Link URL', labelAr: 'الرابط', type: 'url' },
        select(
          'integrationType',
          'Integration type',
          [
            'repository',
            'github',
            'figma',
            'design',
            'product',
            'live_demo',
            'documentation',
            'ledger',
            'sentinel',
            'forge',
            'nexus',
            'pulse',
            'other',
          ],
          'النوع',
        ),
      ],
    },
    {
      id: 'project-deliverable-review',
      label: 'Review deliverable',
      labelAr: 'مراجعة مخرج مشروع',
      fields: [
        text('deliverable', 'Deliverable', 'المخرج'),
        select('status', 'Decision', ['accepted', 'revision_requested', 'rejected'], 'القرار'),
        { ...long('notes', 'Review notes', 'ملاحظات المراجعة'), optional: true },
      ],
    },
  ],
};

export function productCommands(kind: string, section: string): Command[] {
  return definitions[`${kind}/${section}`] ?? [];
}

export function parseCommand(
  command: Command,
  input: unknown,
): Record<string, string | number | null> {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new TypeError('INVALID_INPUT');
  }
  const data = input as Record<string, unknown>;
  if (Object.keys(data).some((key) => !command.fields.some((field) => field.key === key))) {
    throw new TypeError('INVALID_INPUT');
  }
  const result: Record<string, string | number | null> = {};
  for (const field of command.fields) {
    const raw = data[field.key];
    if (raw == null && field.optional) {
      result[field.key] = null;
      continue;
    }
    if (typeof raw !== 'string' || raw.length > (field.type === 'long' ? 10000 : 2048)) {
      throw new TypeError('INVALID_INPUT');
    }
    const value = raw.trim();
    if (!value) {
      if (field.type === 'permissions') {
        result[field.key] = '';
        continue;
      }
      if (!field.optional) throw new TypeError('INVALID_INPUT');
      result[field.key] = null;
    } else if (field.type === 'number') {
      if (!/^-?\d+$/.test(value) || !Number.isSafeInteger(Number(value))) {
        throw new TypeError('INVALID_INPUT');
      }
      result[field.key] = Number(value);
    } else if (field.type === 'decimal') {
      if (!/^\d{1,8}(\.\d{1,2})?$/.test(value) || Number(value) <= 0) {
        throw new TypeError('INVALID_INPUT');
      }
      result[field.key] = value;
    } else if (field.type === 'url') {
      const url = safeHttpUrl(value);
      if (!url) throw new TypeError('INVALID_INPUT');
      result[field.key] = url;
    } else if (field.type === 'datetime-local') {
      result[field.key] = cairoInputToInstant(value);
    } else {
      if (field.options && !field.options.includes(value)) throw new TypeError('INVALID_INPUT');
      if (field.type === 'date' && !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
        throw new TypeError('INVALID_INPUT');
      }
      result[field.key] = value;
    }
  }
  return result;
}
