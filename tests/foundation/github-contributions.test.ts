import test from 'node:test';
import assert from 'node:assert/strict';
import { contributionStatistics, normalizeGithubHandle, parseGithubCalendar, parseGithubEvents, parseInsight } from '../../apps/web/lib/github-contributions';

const year = 2026;
const today = '2026-03-05';
const insightValue = {
  timezone:'Africa/Cairo', year, today, history_complete_since:'2026-01-01', total_approvals:2,
  days:[{date:'2026-03-01',count:1,crew:1},{date:'2026-03-02',count:1,crew:1}],
  roster:[{member_id:1,full_name:'One',github_handle:'https://github.com/fixture-one'},
    {member_id:2,full_name:'Two',github_handle:'@fixture-two'}],
};

test('GitHub handles follow Vite validation and reject unsafe account values', () => {
  assert.equal(normalizeGithubHandle('https://github.com/Fixture-One'), 'Fixture-One');
  assert.equal(normalizeGithubHandle('@fixture-two'), 'fixture-two');
  for (const value of ['https://evil.example/fixture','github.com/x@y','a--b','/repo','settings','x'.repeat(40),42])
    assert.equal(normalizeGithubHandle(value), null);
});

test('public event details reject forged actor and unsafe links', () => {
  const valid = {id:'1',type:'PullRequestEvent',created_at:'2026-03-03T12:00:00Z',actor:{login:'fixture-one'},
    repo:{name:'fixture-one/repo'},payload:{pull_request:{title:'Review',html_url:'https://github.com/fixture-one/repo/pull/1'}}};
  assert.equal(parseGithubEvents('fixture-one',[valid])?.[0].url,'https://github.com/fixture-one/repo/pull/1');
  assert.equal(parseGithubEvents('fixture-one',[{...valid,actor:{login:'attacker'}}])?.length,0);
  assert.equal(parseGithubEvents('fixture-one',[{...valid,payload:{pull_request:{title:'Review',html_url:'https://evil.example/pull/1'}}}])?.[0].url,
    'https://github.com/fixture-one/repo');
});

test('contribution RPC projection and public calendar are strictly validated', () => {
  assert.equal(parseInsight(insightValue,year)?.links.length,2);
  assert.equal(parseInsight({...insightValue,total_approvals:3},year),null);
  assert.equal(parseInsight({...insightValue,days:[...insightValue.days,insightValue.days[0]]},year),null);
  assert.equal(parseInsight({...insightValue,timezone:'UTC'},year),null);
  const value = {contributions:[{date:'2026-03-02',count:3},{date:'2026-03-03',count:1}]};
  assert.deepEqual(parseGithubCalendar('fixture-one',year,today,value)?.days,{'2026-03-02':3,'2026-03-03':1});
  assert.equal(parseGithubCalendar('fixture-one',year,today,{contributions:[{date:'2026-03-06',count:1}]}),null);
  assert.equal(parseGithubCalendar('fixture-one',year,today,{contributions:[{date:'2026-03-02',count:501}]}),null);
  assert.equal(parseGithubCalendar('fixture-one',year,today,{contributions:[{date:'2026-03-02',count:1},{date:'2026-03-02',count:1}]}),null);
});

test('merged task and GitHub statistics preserve year, month, scope and streak rules', () => {
  const insight = parseInsight(insightValue,year)!;
  const calendars = [parseGithubCalendar('fixture-one',year,today,{contributions:[{date:'2026-03-02',count:3},{date:'2026-03-03',count:1}]})!,
    parseGithubCalendar('fixture-two',year,today,{contributions:[{date:'2026-03-03',count:2}]})!];
  const all = contributionStatistics(insight,calendars,true);
  assert.deepEqual([all.approvals,all.github,all.total,all.activeDays,all.crewDays,all.longestStreak], [2,6,8,3,1,3]);
  assert.equal(all.monthly[2].total,8);
  assert.equal(all.calendar?.weeks.flat().find(day => day.date === '2026-03-02')?.level,3);
  assert.equal(all.currentStreak,0);
  const paused = contributionStatistics(insight,calendars,false);
  assert.deepEqual([paused.github,paused.total,paused.activeDays],[0,2,2]);
  const scoped = contributionStatistics(insight,calendars,true,1);
  assert.equal(scoped.github,4);
  const memberApprovalHistory = {...insight, selectedMemberId:1, days:[{date:'2026-03-02',count:1}]};
  const memberStats = contributionStatistics(memberApprovalHistory,calendars,true,1);
  assert.deepEqual([memberStats.approvals,memberStats.github,memberStats.total],[1,4,5]);
});
