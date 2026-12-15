import { PersonIcon } from '@radix-ui/react-icons';

export function Avatar({ name, id = '', className = '' }: { name: string; id?: string; className?: string }) {
  const initial = name.trim().match(/^./u)?.[0].toLocaleUpperCase();
  return <span className={`avatar ${className}`} data-tone={(id.charCodeAt(id.length - 1) || 0) % 5} aria-hidden="true">
    {initial || <PersonIcon />}
  </span>;
}
