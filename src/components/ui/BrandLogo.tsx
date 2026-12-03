import type { ImgHTMLAttributes } from "react";

export type BrandLogoVariant = "textual" | "mark";

export interface BrandLogoProps
  extends Omit<ImgHTMLAttributes<HTMLImageElement>, "src" | "width" | "height"> {
  variant?: BrandLogoVariant;
  height?: number;
}

const LOGO_ASSETS: Record<
  BrandLogoVariant,
  { src: string; width: number; height: number; defaultAlt: string }
> = {
  textual: {
    src: "/brand/logos/TextualLogo.svg",
    width: 775,
    height: 221,
    defaultAlt: "HACKIN official logo",
  },
  mark: {
    src: "/brand/logos/MainLogo.svg",
    width: 236,
    height: 333,
    defaultAlt: "HACKIN H emblem",
  },
};

/**
 * Renders the unmodified official HACK-IN brand logos on dark surfaces.
 * Never alters aspect ratio, colors, or proportions.
 */
export function BrandLogo({
  variant = "textual",
  height = 36,
  alt,
  className = "",
  style,
  ...rest
}: BrandLogoProps) {
  const asset = LOGO_ASSETS[variant];
  const computedWidth = Math.round((height * asset.width) / asset.height);

  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={asset.src}
      alt={alt ?? asset.defaultAlt}
      width={computedWidth}
      height={height}
      className={`block shrink-0 select-none ${className}`}
      style={{ height: `${height}px`, width: "auto", ...style }}
      {...rest}
    />
  );
}
