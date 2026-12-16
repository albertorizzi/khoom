import type { Metadata } from "next";

// The public address of the dApp, which link previews (Open Graph, X cards)
// need to turn `/og-image.png` into an absolute URL. `NEXT_PUBLIC_SITE_URL`
// overrides it for another deployment.
export const SITE_URL = process.env.NEXT_PUBLIC_SITE_URL ?? "https://khoom.wecoode.it";

const OG_IMAGE = {
  url: "/og-image.png",
  width: 1200,
  height: 630,
  alt: "Khoom: team money, shared control. The on-chain back office for teams on Cardano.",
};

// The preview of a shared link. Next merges `openGraph` and `twitter` per key, not
// field by field, so a page that sets its own title builds both from here.
export function sharePreview(title: string, description: string): Metadata {
  return {
    openGraph: {
      type: "website",
      siteName: "Khoom",
      title,
      description,
      images: [OG_IMAGE],
    },
    twitter: {
      card: "summary_large_image",
      title,
      description,
      images: [OG_IMAGE],
    },
  };
}
