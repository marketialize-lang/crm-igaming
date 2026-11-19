"use client";
import qrcode from "qrcode-generator";

/** Desenha um QR Code no navegador (SVG em data: URL, permitido pela CSP). Nada sai do painel. */
export function qrDataUrl(text: string, cell = 4): string {
  const qr = qrcode(0, "M");
  qr.addData(text);
  qr.make();
  const svg = qr.createSvgTag({ cellSize: cell, margin: 2, scalable: true });
  return `data:image/svg+xml;base64,${btoa(unescape(encodeURIComponent(svg)))}`;
}

export function QrImage({ text, alt, className }: { text: string; alt: string; className?: string }) {
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={qrDataUrl(text)} alt={alt} className={className} />;
}
