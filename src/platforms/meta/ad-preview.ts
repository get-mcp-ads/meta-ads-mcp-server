/**
 * meta-ads-mcp-server: an open-source MCP server for the Facebook (Meta) Ads API.
 * Copyright 2026 GetMCPAds. https://www.getmcpads.com
 * SPDX-License-Identifier: Apache-2.0
 */
export const AD_PREVIEW_FORMATS = [
  "MOBILE_FEED_STANDARD",
  "DESKTOP_FEED_STANDARD",
  "INSTAGRAM_STANDARD",
  "INSTAGRAM_STORY",
  "INSTAGRAM_REELS",
  "FACEBOOK_STORY_MOBILE",
  "FACEBOOK_REELS_MOBILE",
  "RIGHT_COLUMN_STANDARD",
  "MESSENGER_MOBILE_INBOX_MEDIA",
  "THREADS_STREAM",
] as const;

export type AdPreviewFormat = (typeof AD_PREVIEW_FORMATS)[number];

export const DEFAULT_AD_PREVIEW_FORMATS: AdPreviewFormat[] = ["MOBILE_FEED_STANDARD", "INSTAGRAM_STANDARD", "INSTAGRAM_STORY"];

export const AD_PREVIEW_LABELS: Record<AdPreviewFormat, string> = {
  MOBILE_FEED_STANDARD: "Facebook Feed",
  DESKTOP_FEED_STANDARD: "Facebook Feed (desktop)",
  INSTAGRAM_STANDARD: "Instagram Feed",
  INSTAGRAM_STORY: "Instagram Stories",
  INSTAGRAM_REELS: "Instagram Reels",
  FACEBOOK_STORY_MOBILE: "Facebook Stories",
  FACEBOOK_REELS_MOBILE: "Facebook Reels",
  RIGHT_COLUMN_STANDARD: "Facebook right column",
  MESSENGER_MOBILE_INBOX_MEDIA: "Messenger inbox",
  THREADS_STREAM: "Threads",
};

/** Hosts Meta serves signed preview pages from. This server never fetches them; it only returns the URL. */
export const AD_PREVIEW_FRAME_HOSTS = ["www.facebook.com", "business.facebook.com"];

export interface AdPreviewFrame {
  url: string;
  width?: number;
  height?: number;
}

const decodeEntities = (value: string) =>
  value.replace(/&amp;/g, "&").replace(/&quot;/g, "\"").replace(/&#039;|&#39;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">");

function attribute(tag: string, name: string): string | undefined {
  const match = tag.match(new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, "i"));
  return match ? decodeEntities(match[1] ?? match[2] ?? "") : undefined;
}

function size(value: string | undefined): number | undefined {
  const parsed = value ? Number.parseInt(value, 10) : NaN;
  return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined;
}

export function adPreviewFrame(body: unknown): AdPreviewFrame | null {
  if (typeof body !== "string") return null;
  const tag = body.match(/<iframe\b[^>]*>/i)?.[0];
  if (!tag) return null;
  const src = attribute(tag, "src");
  if (!src) return null;
  let url: URL;
  try {
    url = new URL(src);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" || url.port !== "" || !AD_PREVIEW_FRAME_HOSTS.includes(url.hostname)) return null;
  return { url: url.toString(), width: size(attribute(tag, "width")), height: size(attribute(tag, "height")) };
}
