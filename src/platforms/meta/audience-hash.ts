/**
 * meta-ads-mcp-server: an open-source MCP server for the Facebook (Meta) Ads API.
 * Copyright 2026 GetMCPAds. https://www.getmcpads.com
 * SPDX-License-Identifier: Apache-2.0
 */
import { z } from "zod";

/**
 * Customer-list members are hashed before they leave the server, with Meta's
 * documented normalization before SHA-256. Raw values are never returned or logged.
 */
export const contactMember = z
  .object({
    email: z.string().trim().min(3).max(320).optional().describe("Email address of a person who gave consent; hashed with SHA-256 by the server before upload."),
    phone: z.string().trim().min(6).max(32).optional().describe("Phone number in international format with its country code, e.g. +15555550123; hashed by the server before upload."),
  })
  .strict()
  .refine((m) => m.email !== undefined || m.phone !== undefined, "Each member needs an email or a phone.");
export type ContactMember = z.infer<typeof contactMember>;

export async function sha256Hex(value: string): Promise<string> {
  const bytes = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value)));
  return Array.from(bytes, (n) => n.toString(16).padStart(2, "0")).join("");
}

/** Trimmed and lowercased. */
export function normalizeEmail(raw: string): string {
  const email = raw.trim().toLowerCase();
  const at = email.lastIndexOf("@");
  if (at < 1 || at === email.length - 1 || /\s/.test(email) || !email.slice(at + 1).includes("."))
    throw new Error("An email is not a valid address. Nothing was uploaded.");
  return email;
}

/** E.164 (+ and 8 to 15 digits). A local number without its country code is refused: it cannot match. */
export function e164(raw: string): string {
  const compact = raw.trim().replace(/[\s().-]/g, "").replace(/^00/, "+");
  if (!/^\+[1-9]\d{7,14}$/.test(compact))
    throw new Error("A phone number is not in international format with its country code (for example +15555550123). Nothing was uploaded.");
  return compact;
}
