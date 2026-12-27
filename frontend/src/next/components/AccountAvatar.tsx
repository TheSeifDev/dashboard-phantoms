'use client';

import Image from 'next/image';
import { useEffect, useMemo, useState } from 'react';

function initialsFromName(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length >= 2) return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  return name.slice(0, 2).toUpperCase() || 'PH';
}

export function AccountAvatar({
  fullName,
  profileAvatarUrl,
  githubAvatarUrl,
  size = 32,
  testId = 'account-avatar',
}: {
  fullName: string;
  profileAvatarUrl: string | null;
  githubAvatarUrl: string | null;
  size?: number;
  testId?: string;
}) {
  const candidates = useMemo(
    () => [
      profileAvatarUrl ? { source: 'profile', url: profileAvatarUrl } : null,
      githubAvatarUrl ? { source: 'github', url: githubAvatarUrl } : null,
    ].filter((candidate): candidate is { source: 'profile' | 'github'; url: string } => candidate !== null),
    [profileAvatarUrl, githubAvatarUrl],
  );
  const [failedUrls, setFailedUrls] = useState<string[]>([]);

  useEffect(() => setFailedUrls([]), [profileAvatarUrl, githubAvatarUrl]);

  const current = candidates.find((candidate) => !failedUrls.includes(candidate.url));
  const avatarSize = Math.max(24, Math.round(size));

  return (
    <span
      className="ph-avatar-btn"
      data-testid={testId}
      data-avatar-source={current?.source ?? 'initials'}
      aria-hidden="true"
      style={{
        width: avatarSize,
        height: avatarSize,
        minWidth: avatarSize,
        position: 'relative',
        overflow: 'hidden',
        fontSize: avatarSize >= 48 ? 22 : 11,
      }}
    >
      {current ? (
        <Image
          key={current.url}
          src={current.url}
          alt=""
          fill
          sizes={`${avatarSize}px`}
          referrerPolicy="no-referrer"
          style={{ objectFit: 'cover', borderRadius: 'inherit' }}
          onError={() => setFailedUrls((urls) => (urls.includes(current.url) ? urls : [...urls, current.url]))}
        />
      ) : (
        <span className="ph-avatar-initials">{initialsFromName(fullName)}</span>
      )}
    </span>
  );
}
