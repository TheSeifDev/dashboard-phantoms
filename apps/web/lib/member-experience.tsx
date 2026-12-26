'use client';
import { useState, type FormEvent } from 'react';
import { EMPTY_MEMBER_PROFILE, MEMBER_PROFILE_KEYS, MEMBER_PROFILE_FIELD_LABELS, validateMemberProfile,
  type MemberProfileInput } from '../../../frontend/src/features/members/profile-fields';

export function MemberExperience() {
  const [profile,setProfile] = useState<MemberProfileInput>({...EMPTY_MEMBER_PROFILE});
  const [feedback,setFeedback] = useState('');
  function validate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const result = validateMemberProfile(profile);
    setFeedback(result.ok ? 'Preview validation passed. No account was changed.' : result.message);
  }
  return <main className="product-page"><header className="product-heading"><div>
    <p className="product-eyebrow">Admin workspace</p><h1>Member experience preview</h1></div>
    <a href="/admin/members">Member directory</a></header>
    <section className="product-editor"><p>Try the member profile validation locally. This preview does not change any account.</p>
      <form onSubmit={validate}>{MEMBER_PROFILE_KEYS.map(key => <label key={key}>{MEMBER_PROFILE_FIELD_LABELS[key][1]}
        <input value={profile[key]} maxLength={2048} onChange={event => {
          setProfile(old => ({...old,[key]:event.target.value})); setFeedback('');
        }} /></label>)}
        <button type="submit">Validate preview</button>
        <button type="button" onClick={() => {setProfile({...EMPTY_MEMBER_PROFILE});setFeedback('');}}>Clear preview</button>
        {feedback && <p role="status">{feedback}</p>}
      </form>
    </section>
  </main>;
}
