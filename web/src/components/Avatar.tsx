import { PersonIcon } from '@radix-ui/react-icons';

const SIZES = { '2xs': 'size-6 text-[10.56px]', xs: 'size-7 text-[12.32px]', sm: 'size-8 text-[14.08px]', md: 'size-9 text-[15.84px]', lg: 'size-10 text-[17.6px]', xl: 'size-16 text-[28.16px]' } as const;
const TONES = ['bg-[#5865f2]', 'bg-[#32786b]', 'bg-[#76569a]', 'bg-[#91613b]', 'bg-[#4d6b92]'] as const;

export function Avatar({ name, id = '', className = '', size = 'md' }: { name: string; id?: string; className?: string; size?: keyof typeof SIZES }) {
  const initial = name.trim().match(/^./u)?.[0].toLocaleUpperCase();
  const tone = (id.charCodeAt(id.length - 1) || 0) % 5;
  return <span className={`inline-grid shrink-0 place-items-center rounded-full text-white font-semibold leading-none select-none [&_svg]:size-3/5 ${SIZES[size]} ${TONES[tone]} ${className}`} data-tone={tone} aria-hidden="true">
    {initial || <PersonIcon />}
  </span>;
}
