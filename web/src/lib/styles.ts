/** Literal Tailwind utilities, shared without CSS component classes or application theme variables. */
export const colors = {
  canvas: 'bg-[#27282d] light:bg-[#f3f3f4] night:bg-[#10131b] onyx:bg-[#000000]',
  rail: 'bg-[#27282d] light:bg-[#f3f3f4] night:bg-[#10131b] onyx:bg-[#000000]',
  sidebar: 'bg-[#27282d] light:bg-[#f3f3f4] night:bg-[#10131b] onyx:bg-[#000000]',
  surface: 'bg-[#313338] light:bg-[#fbfbfb] night:bg-[#171b25] onyx:bg-[#0c0c0f]',
  profile: 'bg-[#37393f] light:bg-[#fbfbfb] night:bg-[#1c202c] onyx:bg-[#141417]',
  composer: 'bg-[#3a3c43] light:bg-[#ffffff] night:bg-[#232836] onyx:bg-[#1b1b20]',
  menu: 'bg-[#35373d] light:bg-[#ffffff] night:bg-[#1b1f2b] onyx:bg-[#111115]',
  selected: 'bg-[#404249] light:bg-[#dddde0] night:bg-[#30374a] onyx:bg-[#2c2c33]',
  hover: 'not-disabled:hover:bg-[#393b41] light:not-disabled:hover:bg-[#e8e8eb] night:not-disabled:hover:bg-[#272c3a] onyx:not-disabled:hover:bg-[#202025]',
  hoverSurface: 'hover:bg-[#393b41] light:hover:bg-[#e8e8eb] night:hover:bg-[#272c3a] onyx:hover:bg-[#202025]',
  ink: 'text-[#f2f3f5] light:text-[#202127] night:text-[#eff1fa] onyx:text-[#f4f4f7]',
  text: 'text-[#dbdee3] light:text-[#313338] night:text-[#d7dce9] onyx:text-[#dedee4]',
  muted: 'text-[#adb0ba] light:text-[#62646d] night:text-[#a0a9bf] onyx:text-[#a1a1ac]',
  border: 'border-[#3f4148] light:border-[#e2e2e5] night:border-[#272d3d] onyx:border-[#1f1f25]',
  accentText: 'text-[#a4adff] light:text-[#4752c4] night:text-[#abb4ff] onyx:text-[#a9b1ff]',
  accentSoft: 'bg-[#303453] light:bg-[#e6e8ff] night:bg-[#293253] onyx:bg-[#252841]',
  success: 'text-[#64cf94] light:text-[#227849]',
  successSoft: 'bg-[#1b382c] light:bg-[#e2f3e9] night:bg-[#19362e] onyx:bg-[#122b20]',
  danger: 'text-[#ff8993] light:text-[#b42336]',
  dangerSoft: 'bg-[#3d252c] light:bg-[#fcecef] night:bg-[#39232e] onyx:bg-[#301a20]',
  warning: 'text-[#e8bc70] light:text-[#845b12]',
  warningSoft: 'bg-[#3b3225] light:bg-[#fbf1dc] night:bg-[#383025] onyx:bg-[#302719]',
  overlay: 'bg-black/64 light:bg-black/44',
} as const;

export const mono = "font-['IBM_Plex_Mono',monospace]";
export const transition = 'transition-[background-color,border-color,color,opacity] duration-200 motion-reduce:duration-0 no-motion:duration-0';
const buttonBase = `inline-flex items-center justify-center gap-2 rounded-lg border border-transparent px-4 py-2 min-h-9 text-sm font-medium leading-[1.4] whitespace-nowrap [&_svg]:size-5 [&_svg]:shrink-0 ${transition}`;
export const ui = {
  button: `${buttonBase} bg-[#5865f2] text-white not-disabled:hover:bg-[#4752c4]`,
  secondaryButton: `${buttonBase} ${colors.selected} ${colors.ink} ${colors.hover} not-disabled:hover:border-[#adb0ba] light:not-disabled:hover:border-[#62646d] night:not-disabled:hover:border-[#a0a9bf] onyx:not-disabled:hover:border-[#a1a1ac]`,
  quietButton: `${buttonBase} bg-transparent ${colors.muted} ${colors.hover}`,
  dangerButton: `${buttonBase} ${colors.dangerSoft} ${colors.danger}`,
  compact: 'min-h-7! px-2! py-1! text-xs!',
  iconButton: `inline-grid size-8 shrink-0 place-items-center rounded-lg border-0 p-[5px] [&_svg]:size-5 [&_svg]:shrink-0 ${colors.muted} ${colors.hover} ${transition}
    not-disabled:hover:text-[#f2f3f5] light:not-disabled:hover:text-[#202127] night:not-disabled:hover:text-[#eff1fa] onyx:not-disabled:hover:text-[#f4f4f7]
    aria-expanded:bg-[#404249] light:aria-expanded:bg-[#dddde0] night:aria-expanded:bg-[#30374a] onyx:aria-expanded:bg-[#2c2c33]
    aria-pressed:bg-[#404249] light:aria-pressed:bg-[#dddde0] night:aria-pressed:bg-[#30374a] onyx:aria-pressed:bg-[#2c2c33]
    aria-expanded:text-[#f2f3f5] light:aria-expanded:text-[#202127] night:aria-expanded:text-[#eff1fa] onyx:aria-expanded:text-[#f4f4f7]
    aria-pressed:text-[#f2f3f5] light:aria-pressed:text-[#202127] night:aria-pressed:text-[#eff1fa] onyx:aria-pressed:text-[#f4f4f7]`,
  field: `flex flex-col gap-2 text-xs font-semibold ${colors.text}`,
  control: `w-full min-h-[38px] rounded-lg border px-3 py-2.5 text-sm font-normal ${colors.border} ${colors.composer} ${colors.ink}`,
  panel: `rounded-lg border ${colors.surface} ${colors.border}`,
  fieldError: `mt-1.5 mb-3 text-[13px] ${colors.danger}`,
  empty: `px-5 py-8 text-center ${colors.muted}`,
  bootstrap: 'mx-auto max-w-[760px] px-6 py-12',
} as const;

/** Apply to the document body so Radix portals share typography and keyboard-focus defaults. */
export const documentUtilities = `m-0 min-h-full min-w-80 font-['Noto_Sans_Variable',sans-serif] text-sm antialiased [font-synthesis:none] [text-rendering:optimizeLegibility] ${colors.surface} ${colors.text}
  [&_button]:cursor-pointer [&_button:disabled]:cursor-not-allowed [&_button:disabled]:opacity-45
  [&_:is(button,input,textarea,select)]:rounded-lg [&_:is(button,input,textarea,select)]:font-[inherit]
  [&_:is(button,a,input,select,textarea)]:[-webkit-tap-highlight-color:transparent]
  [&_:is(button,a,input,select,textarea)]:transition-[background-color,border-color,color,opacity] [&_:is(button,a,input,select,textarea)]:duration-200
  motion-reduce:[&_*]:!duration-0 motion-reduce:[&_*]:!animate-none motion-reduce:[&_*]:!scroll-auto
  no-motion:[&_*]:!duration-0 no-motion:[&_*]:!animate-none no-motion:[&_*]:!scroll-auto
  motion-reduce:[&_*::before]:duration-0! motion-reduce:[&_*::after]:duration-0! motion-reduce:[&_*::before]:animate-none! motion-reduce:[&_*::after]:animate-none!
  no-motion:[&_*::before]:duration-0! no-motion:[&_*::after]:duration-0! no-motion:[&_*::before]:animate-none! no-motion:[&_*::after]:animate-none!
  [&_:is(button,a,input,select,textarea,[tabindex]):focus-visible]:outline-2 [&_:is(button,a,input,select,textarea,[tabindex]):focus-visible]:outline-offset-3
  [&_:is(button,a,input,select,textarea,[tabindex]):focus-visible]:outline-[#a4adff] light:[&_:is(button,a,input,select,textarea,[tabindex]):focus-visible]:outline-[#4752c4] night:[&_:is(button,a,input,select,textarea,[tabindex]):focus-visible]:outline-[#abb4ff] onyx:[&_:is(button,a,input,select,textarea,[tabindex]):focus-visible]:outline-[#a9b1ff]
  [&_:is(input,textarea)::placeholder]:text-[#adb0ba] light:[&_:is(input,textarea)::placeholder]:text-[#62646d] night:[&_:is(input,textarea)::placeholder]:text-[#a0a9bf] onyx:[&_:is(input,textarea)::placeholder]:text-[#a1a1ac]
  [&_:is(code,pre)]:font-['IBM_Plex_Mono',monospace] [&_*]:[scrollbar-width:thin]`;
