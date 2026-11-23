/* Marca CAIYUAN 财源 (lingote de ouro 元宝). Arquivos em public/brand/. */
export function Logo({ size = 32 }: { size?: number }) {
  const src = size > 64 ? "/brand/icon-256.png" : size > 32 ? "/brand/icon-128.png" : "/brand/icon-64.png";
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={src} width={size} height={size} alt="CAIYUAN" className="block select-none" draggable={false} />;
}

/* Lingote 3D sem moldura, para login e telas de boas-vindas. */
export function LogoIngot({ width = 180 }: { width?: number }) {
  // eslint-disable-next-line @next/next/no-img-element
  return <img src="/brand/ingot-560.png" width={width} alt="CAIYUAN 财源" className="block select-none" style={{ height: "auto" }} draggable={false} />;
}
