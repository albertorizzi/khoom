import { getImageProps, type ImageProps } from "next/image";
import { cn } from "@/lib/utils";

export type KhoomLogoDirection = "horizontal" | "stacked" | "symbol";
export type KhoomLogoColor =
  | "black"
  | "white"
  | "forest"
  | "evergreen"
  | "mint"
  | "lime"
  | "parchment";
export type KhoomLogoFormat = "svg" | "png";

export type KhoomLogoProps = Pick<
  ImageProps,
  "className" | "style" | "loading" | "fetchPriority" | "sizes" | "id" | "title"
> & {
  direction?: KhoomLogoDirection;
  color?: KhoomLogoColor;
  format?: KhoomLogoFormat;
  width?: number;
  height?: number;
  alt?: string;
};

const dimensions = {
  horizontal: {
    svg: { width: 260, height: 68 },
    png: { width: 1040, height: 272 },
  },
  stacked: {
    svg: { width: 172, height: 195.6 },
    png: { width: 688, height: 782 },
  },
  symbol: {
    svg: { width: 122.2, height: 109.2 },
    png: { width: 512, height: 458 },
  },
} as const;

export function KhoomLogo({
  direction = "horizontal",
  color = "forest",
  format = "svg",
  width,
  height,
  alt = "Khoom",
  className,
  ...imageProps
}: KhoomLogoProps) {
  const intrinsic = dimensions[direction][format];
  const resolvedWidth =
    width ??
    Math.round(
      height === undefined
        ? dimensions[direction].svg.width
        : (height * intrinsic.width) / intrinsic.height,
    );
  const resolvedHeight = height ?? Math.round((resolvedWidth * intrinsic.height) / intrinsic.width);

  const { props } = getImageProps({
    ...imageProps,
    src: `/logos/${direction}/khoom-${direction}-${color}.${format}`,
    alt,
    width: resolvedWidth,
    height: resolvedHeight,
    className: cn("h-auto max-w-full", className),
  });

  return (
    // biome-ignore lint/performance/noImgElement: getImageProps optimizes PNGs without a client component.
    <img {...props} alt={alt} /> // eslint-disable-line @next/next/no-img-element -- getImageProps handles optimization.
  );
}
