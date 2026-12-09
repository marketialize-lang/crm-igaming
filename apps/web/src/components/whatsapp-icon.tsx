type WhatsAppIconProps = { size?: number; className?: string };

/** Marca do WhatsApp para identificar visualmente links e canais desse serviço. */
export function WhatsAppIcon({ size = 16, className }: WhatsAppIconProps) {
  return (
    <svg
      aria-hidden="true"
      focusable="false"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      className={className}
    >
      <path
        fill="#25D366"
        d="M12.04 2a9.92 9.92 0 0 0-8.45 15.12L2 22l5.02-1.56A9.96 9.96 0 1 0 12.04 2Z"
      />
      <path
        fill="#fff"
        d="M17.85 14.36c-.32-.16-1.87-.92-2.16-1.02-.29-.11-.5-.16-.71.16-.21.32-.82 1.02-1 1.23-.18.21-.37.24-.69.08-.32-.16-1.36-.5-2.6-1.59-.96-.85-1.61-1.9-1.8-2.22-.19-.32-.02-.49.14-.65.14-.14.32-.37.48-.55.16-.18.21-.32.32-.53.11-.21.05-.4-.03-.56-.08-.16-.72-1.73-.98-2.37-.25-.62-.51-.53-.7-.54l-.6-.01c-.21 0-.55.08-.84.4-.29.32-1.1 1.08-1.1 2.63s1.13 3.05 1.29 3.26c.16.21 2.22 3.39 5.38 4.75.75.32 1.34.52 1.8.66.76.24 1.45.2 2 .12.61-.09 1.87-.77 2.13-1.51.27-.75.27-1.39.19-1.52-.08-.14-.29-.22-.61-.38Z"
      />
    </svg>
  );
}
