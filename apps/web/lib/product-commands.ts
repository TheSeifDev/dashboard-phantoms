import { cairoInputToInstant } from '../../../packages/domain/src/cairo-input.ts';
import { safeHttpUrl } from '../../../packages/domain/src/safe-url.ts';

export type Field = { key: string; label: string; type?: 'text' | 'long' | 'number' | 'decimal' | 'url' | 'datetime-local' | 'date' | 'select' | 'permissions'; options?: string[]; optional?: boolean };
export const teamPermissionKeys = ['dashboard','members','tasks','ranking','notes','announcements','whatsapp','ai_assistant'];
export const adminPermissionKeys = [...teamPermissionKeys,'web_projects'];
export type Command = { id: string; label: string; fields: Field[] };
const text = (key: string, label: string): Field => ({ key, label });
const long = (key: string, label: string): Field => ({ key, label, type: 'long' });
const number = (key: string, label: string): Field => ({ key, label, type: 'number' });
const select = (key: string, label: string, options: string[]): Field => ({ key, label, type: 'select', options });
const profile: Field[] = [text('fullName','Full name'), text('phone','Phone'), text('academicNumber','Academic number'),
  text('academicGroup','Academic group'), select('specialization','Specialization',['software','hardware','ai']),
  text('residence','Residence'), long('workConditions','Work and study conditions'), long('bio','Bio'),
  select('device','Device',['لابتوب','كمبيوتر مكتبي (PC)','بدون جهاز','هاتف محمول','لابتوب، هاتف محمول','لابتوب، جهاز لوحي، هاتف محمول']),
  select('gender','Gender',['ذكر','أنثى']), { key:'linkedinUrl',label:'LinkedIn URL',type:'url' }, { key:'portfolioUrl',label:'Portfolio URL',type:'url' }];
const definitions: Record<string, Command[]> = {
  'member/settings': [{ id:'profile',label:'Save profile',fields:profile }],
  'member/projects': [{ id:'idea',label:'Submit project idea',fields:[text('title','Title'),long('short_description','Summary')] },
    {id:'project-accept',label:'Accept project agreement',fields:[text('invitation','Invitation'),number('version','Agreement version')]}],
  'team/notes': [{ id:'note',label:'Add team note',fields:[long('text','Note'),{...number('member','Member ID'),optional:true}] }],
  'team/members': [{id:'member-review',label:'Review membership',fields:[number('member','Pending member'),
    select('decision','Decision',['approve'])]},
    {id:'custom-field-create',label:'Create team field',fields:[text('label','Field label'),
      select('fieldType','Field type',['short_text','long_text','number','date','yes_no','select']),
      {...text('options','Select options, comma-separated'),optional:true}]},
    {id:'custom-field-value',label:'Save member field',fields:[number('customMember','Member'),number('customField','Field'),
      text('value','Value')]}],
  'team/plan': [{id:'team-plan',label:'Save team plan',fields:[long('plan','Team plan')]},
    {id:'team-goal',label:'Save performance goal',fields:[{...number('goal','Existing goal'),optional:true},text('title','Goal title'),
      text('metric','Metric'),number('target','Target value'),number('current','Current value'),
      {key:'due',label:'Due date',type:'date',optional:true},select('status','Status',['active','done','paused'])]}],
  'team/performance': [{ id:'evaluation',label:'Add evaluation',fields:[number('member','Member ID'),text('title','Title'),
    select('grade','Grade',['excellent','very_good','good','needs_improvement','warning']),number('points','Points'),long('feedback','Feedback')] }],
  'admin/performance': [{id:'admin-evaluation',label:'Create evaluation',fields:[number('member','Member ID'),text('title','Title'),
    select('grade','Grade',['excellent','very_good','good','needs_improvement','warning']),number('points','Points'),long('feedback','Feedback')]},
    { id:'rating',label:'Add rating',fields:[number('member','Member ID'),number('points','Points'),long('reason','Reason')] },
    { id:'strike',label:'Issue warning',fields:[number('member','Member ID'),text('title','Title'),long('feedback','Feedback')] }],
  'admin/meetings': [{ id:'meeting',label:'Save meeting',fields:[
    {...number('meetingId','Existing meeting'),optional:true},text('title','Title'),long('description','Description'),
    select('mode','Mode',['online','offline']),{key:'starts_at',label:'Start time in Cairo',type:'datetime-local'},number('duration_minutes','Duration in minutes'),
    {key:'online_url',label:'Meeting URL',type:'url',optional:true},{key:'location',label:'Location',optional:true},
    select('audienceType','Audience',['all','leaders','teams','members']),
    {...text('audienceTargets','Team slugs or member IDs, comma-separated'),optional:true},
    select('status','Status',['scheduled','cancelled'])] },
    {id:'attendance',label:'Record attendance',fields:[number('meeting','Meeting'),text('code','Academic number or scanned code')]}],
  'admin/announcements': [{id:'publish',label:'Publish announcement',fields:[text('title','Title'),long('content','Content'),
    select('priority','Priority',['low','normal','high','urgent']),
    {...text('recipients','Recipient member IDs, comma-separated (empty for all)'),optional:true}]},
    {id:'announcement-update',label:'Update announcement',fields:[number('announcementId','Announcement ID'),
      text('title','Title'),long('content','Content'),select('priority','Priority',['low','normal','high','urgent']),
      select('active','Visibility',['active','inactive'])]}],
  'admin/members': [{id:'reject-deletion',label:'Reject account deletion request',fields:[text('request','Pending request'),
    {...long('note','Decision note'),optional:true}]}],
  'admin/teams': [{id:'team-create',label:'Create team',fields:[text('name','Team name'),text('slug','Team slug')]}],
  'admin/access': [{id:'admin-permissions',label:'Update admin permissions',fields:[text('user','Admin account'),
    {key:'permissions',label:'Section permissions',type:'permissions'}]},
    {id:'admin-capability',label:'Update permanent capability',fields:[text('user','Admin account'),
      select('capability','Capability',['full_owner','admin_accounts','admin_password_reset','strikes','app_usage']),
      select('granted','Granted',['yes','no'])]}],
  'admin/team-detail': [{id:'team-update',label:'Update team details',fields:[text('name','Team name'),text('slug','Team slug')]},
    {id:'team-profile',label:'Update team profile',fields:[{...text('tagline','Tagline'),optional:true},
      select('accent','Accent',['primary','violet','cyan','amber']),{...text('focus','Focus areas, comma-separated'),optional:true}]},
    {id:'member-add',label:'Add team member',fields:[number('member','Member')]},
    {id:'member-review',label:'Review membership',fields:[number('member','Membership'),select('decision','Decision',['approve','suspend','remove'])]},
    {id:'team-seat',label:'Set leadership seat',fields:[select('role','Role',['head','monitor']),text('user','Account'),
      {key:'permissions',label:'Permissions',type:'permissions'}]}],
  'admin/references': [{ id:'reference',label:'Add reference',fields:[text('title','Title'),{key:'url',label:'URL',type:'url'},
    {...long('description','Description'),optional:true},select('category','Category',['framework','library','docs','tool','design','course','repo','other']),
    {...text('team_slug','Team slug (empty for all)'),optional:true}] },
    {id:'reference-edit',label:'Edit reference',fields:[number('referenceId','Reference'),text('title','Title'),
      {key:'url',label:'URL',type:'url'},{...long('description','Description'),optional:true},
      select('category','Category',['framework','library','docs','tool','design','course','repo','other']),
      {...text('team_slug','Team slug (empty for all)'),optional:true}]}],
  'team/announcements': [{ id:'announcement',label:'Publish announcement',fields:[text('title','Title'),long('content','Content'),
    select('priority','Priority',['low','normal','high','urgent']),
    {...text('recipients','Team member IDs, comma-separated (empty for all)'),optional:true}] },
    {id:'announcement-active',label:'Change announcement visibility',fields:[number('announcementId','Announcement ID'),
      select('active','Visibility',['active','inactive'])]}],
  'member/ledger': [{ id:'payment',label:'Declare payment',fields:[{key:'amount',label:'Amount',type:'decimal'},text('receiver_user_id','Receiver'),
    {key:'note',label:'Note',type:'long',optional:true},{key:'occurred_on',label:'Payment date',type:'date'}] }],
  'admin/ledger': [{id:'expense',label:'Record expense',fields:[text('title','Title'),{key:'amount',label:'Amount',type:'decimal'},
    {key:'occurred_on',label:'Date',type:'date'},{key:'note',label:'Note',type:'long',optional:true}]},
    {id:'expense-edit',label:'Edit expense',fields:[number('expenseId','Expense'),text('title','Title'),
      {key:'amount',label:'Amount',type:'decimal'},{key:'occurred_on',label:'Date',type:'date'},
      {key:'note',label:'Note',type:'long',optional:true},select('category','Category',
        ['equipment','software','subscription','transport','food','printing','event','marketing','other'])]},
    {id:'due',label:'Add member due',fields:[number('member','Member ID'),text('label','Label'),{key:'amount',label:'Amount',type:'decimal'},
      {key:'due_on',label:'Due date',type:'date'}]},
    {id:'due-edit',label:'Edit member due',fields:[number('dueId','Due'),number('member','Member ID'),text('label','Label'),
      {key:'amount',label:'Amount',type:'decimal'},{key:'due_on',label:'Due date',type:'date',optional:true}]},
    {id:'payment-decision',label:'Review payment',fields:[number('payment','Pending payment'),select('decision','Decision',['approve','reject']),
      {...long('note','Decision note'),optional:true}]}],
  'team/ledger': [{id:'payment-decision',label:'Review payment',fields:[number('payment','Pending payment'),
    select('decision','Decision',['approve','reject']),{...long('note','Decision note'),optional:true}]}],
  'member/icpc': [{ id:'icpc-note',label:'Save knowledge note',fields:[{...number('noteId','Existing note'),optional:true},text('title','Title'),long('content_md','Content')] },
    {id:'icpc-link',label:'Link platform account',fields:[text('platform','Platform'),text('handle','Handle')]},
    {id:'icpc-rating',label:'Record platform rating',fields:[text('platform','Platform'),number('rating','Rating'),
      text('contest_name','Contest name'),{key:'rated_at',label:'Rating date',type:'date'}]},
    {id:'icpc-result',label:'Record contest result',fields:[number('contest','Contest'),number('solved','Solved'),
      number('penalty','Penalty'),{...number('rank','Rank'),optional:true},{...number('rating_delta','Rating change'),optional:true}]},
    { id:'icpc-join',label:'Join contest',fields:[number('id','Contest ID')] },
    { id:'icpc-progress',label:'Update problem progress',fields:[number('id','Assignment ID'),select('status','Status',['todo','solving','solved','upsolving','revisit'])] },
    { id:'icpc-topic',label:'Update training topic',fields:[number('id','Topic'),select('status','Status',['todo','learning','done'])] }],
  'admin/icpc': [{id:'icpc-problem',label:'Save problem',fields:[{...number('problemId','Existing problem'),optional:true},text('title','Title'),{key:'url',label:'Problem URL',type:'url',optional:true},
    text('platform','Platform'),select('difficulty','Difficulty',['easy','medium','hard']),{...long('description','Description'),optional:true},
    {...text('externalId','External ID'),optional:true},{key:'editorialUrl',label:'Editorial URL',type:'url',optional:true},
    {...text('topics','Topics, comma-separated'),optional:true}]},
    {id:'icpc-contest',label:'Save contest',fields:[{...number('contestId','Existing contest'),optional:true},text('name','Name'),{key:'starts_at',label:'Start in Cairo',type:'datetime-local'},
      number('duration_minutes','Duration in minutes'),{...long('description','Description'),optional:true}]},
    {id:'icpc-assign',label:'Assign problem',fields:[number('problem','Problem'),text('user','Member account'),
      {key:'due',label:'Due date',type:'date',optional:true}]},
    {id:'icpc-session',label:'Save training session',fields:[{...number('sessionId','Existing session'),optional:true},text('title','Title'),select('kind','Session type',['training','mock','upsolving','sharing','deadline']),
      {key:'starts_at',label:'Start in Cairo',type:'datetime-local'},number('duration_minutes','Duration in minutes'),
      {key:'url',label:'Session URL',type:'url',optional:true},{...text('location','Location'),optional:true},
      {...text('topic','Topic'),optional:true}]},
    {id:'icpc-note',label:'Save knowledge note',fields:[{...number('noteId','Existing note'),optional:true},text('title','Title'),long('content_md','Content')]},
    {id:'icpc-admin-result',label:'Record member contest result',fields:[number('contest','Contest'),text('user','Member account'),
      number('solved','Solved'),number('penalty','Penalty'),{...number('rank','Rank'),optional:true},
      {...number('rating_delta','Rating change'),optional:true}]}],
  'admin/web-projects': [{ id:'project',label:'Create project',fields:[text('name','Name'),text('slug','Slug'),
    number('owner','Owner member ID'),{...number('lead','Lead member ID'),optional:true}] },
    {id:'idea-review',label:'Review project idea',fields:[text('idea','Idea'),select('decision','Decision',['under_review','approved','rejected']),
      {...long('notes','Review notes'),optional:true}]}],
  'member/project-detail': [{id:'project-report',label:'Submit weekly report',fields:[
    {key:'period_start',label:'Period start',type:'date'},{key:'period_end',label:'Period end',type:'date'},
    long('completed','Completed this week'),long('working','Working on'),long('next','Next week plan'),
    select('complete','Deliverables complete',['yes','no']),{...long('blockers','Blockers'),optional:true},select('support','Support needed',['yes','no'])] },
    {id:'project-task',label:'Update project task',fields:[text('task','Task'),select('status','Status',['backlog','todo','in_progress','in_review','blocked','done','cancelled']),
      {...long('comment','Comment'),optional:true}]},
    {id:'project-consent',label:'Record project consent',fields:[select('consent','Consent type',['phantoms_brand_assets','public_showcase']),
      select('granted','Consent',['yes','no'])]},
    {id:'project-deliverable',label:'Submit deliverable',fields:[{...text('deliverableId','Existing deliverable'),optional:true},
      text('title','Title'),{...long('description','Description'),optional:true},{key:'evidence',label:'Evidence URL',type:'url',optional:true},
      {key:'due',label:'Due date',type:'date',optional:true}]}],
  'admin/project-detail': [{id:'project-status',label:'Update project status',fields:[select('status','Status',['proposed','reviewing','approved','planning','active','on_hold','completed','archived','rejected'])]},
    {id:'project-task-create',label:'Create project task',fields:[text('title','Title'),{...long('description','Description'),optional:true},
      select('priority','Priority',['low','normal','high','urgent']),number('reporter','Reporter'),
      {key:'due',label:'Due date',type:'date',optional:true}]},
    {id:'project-task-assign',label:'Assign project task',fields:[text('task','Task'),number('assignee','Assignee')]},
    {id:'project-task',label:'Update project task',fields:[text('task','Task'),select('status','Status',['backlog','todo','in_progress','in_review','blocked','done','cancelled']),
      {...long('comment','Comment'),optional:true}]},
    {id:'project-member',label:'Invite project member',fields:[number('member','Member'),select('role','Role',['contributor','viewer']),
      {...long('responsibility','Responsibility'),optional:true}]},
    {id:'project-member-status',label:'Update project membership',fields:[number('rosterMember','Project member'),
      select('status','Status',['suspended','removed'])]},
    {id:'project-lead',label:'Set project lead',fields:[number('rosterMember','Project member')]},
    {id:'project-agreement',label:'Amend project agreement',fields:[
      select('ownership','Ownership model',['undetermined','creator_owned','joint','licensed_to_phantoms','licensed_from_phantoms','other']),
      {...long('ownershipNotes','Ownership notes'),optional:true},text('license','License name'),
      {...long('attribution','Attribution notes'),optional:true}]},
    {id:'project-permissions',label:'Update project permissions',fields:[select('brand','Brand assets',['yes','no']),
      select('showcase','Public showcase',['yes','no'])]},
    {id:'project-report-review',label:'Review weekly report',fields:[text('report','Report'),
      select('status','Decision',['reviewed','needs_clarification']),{...long('notes','Review notes'),optional:true},
      select('escalate','Escalate blocker',['no','yes'])]},
    {id:'project-milestone',label:'Save milestone',fields:[{...text('milestoneId','Existing milestone'),optional:true},
      text('title','Title'),{...long('description','Description'),optional:true},{...text('phase','Phase'),optional:true},
      select('status','Status',['planned','in_progress','blocked','completed','cancelled']),
      {key:'start',label:'Start date',type:'date',optional:true},{key:'due',label:'Due date',type:'date',optional:true}]},
    {id:'project-dependency',label:'Add milestone dependency',fields:[text('milestoneId','Milestone'),
      text('dependsOn','Depends on milestone')]},
    {id:'project-resource',label:'Save project resource',fields:[{...text('resourceId','Existing resource'),optional:true},
      text('title','Title'),{...long('description','Description'),optional:true},{key:'url',label:'Resource URL',type:'url'},
      select('category','Category',['brand_logo','brand_guidelines','design_system','ui_components','documents_templates',
        'approved_fonts','illustrations_media','technical_standards','development_resources','other'])]},
    {id:'project-integration',label:'Save integration link',fields:[{...text('integrationId','Existing integration'),optional:true},
      text('label','Label'),{key:'url',label:'Link URL',type:'url'},select('integrationType','Integration type',
        ['repository','github','figma','design','product','live_demo','documentation','ledger','sentinel','forge','nexus','pulse','other'])]},
    {id:'project-deliverable-review',label:'Review deliverable',fields:[text('deliverable','Deliverable'),
      select('status','Decision',['accepted','revision_requested','rejected']),{...long('notes','Review notes'),optional:true}]}],
};
export function productCommands(kind: string, section: string): Command[] {
  return definitions[`${kind}/${section}`] ?? [];
}
export function parseCommand(command: Command, input: unknown): Record<string,string | number | null> {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new TypeError('INVALID_INPUT');
  const data = input as Record<string, unknown>;
  if (Object.keys(data).some(key => !command.fields.some(field => field.key === key))) throw new TypeError('INVALID_INPUT');
  const result: Record<string,string | number | null> = {};
  for (const field of command.fields) {
    const raw = data[field.key];
    if (raw == null && field.optional) { result[field.key] = null; continue; }
    if (typeof raw !== 'string' || raw.length > (field.type === 'long' ? 10000 : 2048)) throw new TypeError('INVALID_INPUT');
    const value = raw.trim();
    if (!value) {
      if (field.type === 'permissions') { result[field.key] = ''; continue; }
      if (!field.optional) throw new TypeError('INVALID_INPUT');
      result[field.key] = null;
    } else if (field.type === 'number') {
      if (!/^-?\d+$/.test(value) || !Number.isSafeInteger(Number(value))) throw new TypeError('INVALID_INPUT');
      result[field.key] = Number(value);
    } else if (field.type === 'decimal') {
      if (!/^\d{1,8}(\.\d{1,2})?$/.test(value) || Number(value) <= 0) throw new TypeError('INVALID_INPUT');
      result[field.key] = value;
    } else if (field.type === 'url') {
      const url = safeHttpUrl(value);
      if (!url) throw new TypeError('INVALID_INPUT');
      result[field.key] = url;
    } else if (field.type === 'datetime-local') result[field.key] = cairoInputToInstant(value);
    else {
      if (field.options && !field.options.includes(value)) throw new TypeError('INVALID_INPUT');
      if (field.type === 'date' && !/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new TypeError('INVALID_INPUT');
      result[field.key] = value;
    }
  }
  return result;
}
