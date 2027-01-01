type GithubAvatarProps = {
  src: string | null | undefined;
  alt: string;
  className?: string;
  size?: number;
};

/** Use the linked GitHub profile image; never replace a person with initials or an icon. */
export function GithubAvatar({ src, alt, className = '', size }: GithubAvatarProps) {
  const classes = `ph-github-avatar ${className}`.trim();
  const style = size ? { width: size, height: size } : undefined;
  if (!src) {
    return <span className={`${classes} ph-github-avatar--empty`} role="img" aria-label={alt} style={style} />;
  }
  return <img className={classes} src={src} alt={alt} loading="lazy" decoding="async" referrerPolicy="no-referrer" style={style} />;
}
