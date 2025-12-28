import { simpleParser, ParsedMail } from "mailparser";
import getUrls from "get-urls";
import * as cheerio from "cheerio";

type UrlIntent =
  | "user_action"
  | "credential_input"
  | "embedded_resource"
  | "tracker"
  | "unknown";

interface ClassifiedUrl {
  url: string;
  source: "text" | "a_href" | "img_src" | "form_action" | "meta_refresh";
  intent: UrlIntent;
  text?: string;
  isTracker?: boolean;
  method?: string; // HTTP method for forms
  context?: string; // Full context for ML analysis
}

// Normalize URLs for better deduplication
function normalizeUrl(url: string): string {
  try {
    const u = new URL(url);
    u.hash = ""; // remove fragment
    return u.toString().replace(/\/$/, ""); // remove trailing slash
  } catch {
    return url;
  }
}

// Tracker domains to identify tracking URLs
const TRACKER_DOMAINS = [
  "awstrack.me",
  "click.email",
  "track.email",
  "links.email",
  "email.track",
  "mailtrack",
  "tracking",
];

function determineIntentFromContext(params: {
  source: ClassifiedUrl["source"];
  url: string;
  text?: string;
  isTracker: boolean;
}): UrlIntent {
  if (params.isTracker) {
    return "tracker";
  }

  switch (params.source) {
    case "form_action":
      return "credential_input";

    case "img_src":
      return "embedded_resource";

    case "a_href":
      return "user_action";

    case "text":
      return "user_action";

    case "meta_refresh":
      return "user_action"; // Meta refresh typically redirects users

    default:
      return "unknown";
  }
}

// Improved tracker detection with safer path heuristics
function isTrackerUrl(url: string): boolean {
  try {
    const urlObj = new URL(url);

    // Check known tracker domains
    const isDomainTracker = TRACKER_DOMAINS.some((domain) =>
      urlObj.hostname.includes(domain),
    );

    // Check for tracking parameters
    const hasTrackingParams =
      urlObj.searchParams.has("utm_source") ||
      urlObj.searchParams.has("utm_campaign") ||
      urlObj.searchParams.has("utm_medium") ||
      urlObj.searchParams.has("utm_term") ||
      urlObj.searchParams.has("utm_content");

    // Safer path-based detection using regex
    const trackingPathRegex = /\/(track|click|open|pixel)\b/i;
    const hasTrackingPath = trackingPathRegex.test(urlObj.pathname);

    return isDomainTracker || hasTrackingParams || hasTrackingPath;
  } catch {
    return false;
  }
}

// Extract URLs from text content
function extractTextUrls(text: string): ClassifiedUrl[] {
  return [...getUrls(text)].map((url) => {
    const tracker = isTrackerUrl(url);
    return {
      url,
      source: "text",
      isTracker: tracker,
      intent: determineIntentFromContext({
        source: "text",
        url,
        isTracker: tracker,
      }),
    };
  });
}

// Extract URLs from HTML content
function extractHtmlUrls(html: string): ClassifiedUrl[] {
  const $ = cheerio.load(html);
  const classifiedUrls: ClassifiedUrl[] = [];

  // Extract from <a> tags
  $("a[href]").each((_: any, el: any) => {
    const href = $(el).attr("href");
    const text = $(el).text().trim();
    if (!href || !href.startsWith("http")) return;

    const tracker = isTrackerUrl(href);
    const fullContext = $(el).toString(); // Full HTML context for ML analysis

    classifiedUrls.push({
      url: href,
      source: "a_href",
      text: text || undefined,
      isTracker: tracker,
      context: fullContext,
      intent: determineIntentFromContext({
        source: "a_href",
        url: href,
        text,
        isTracker: tracker,
      }),
    });
  });

  // Extract from <img> tags
  $("img[src]").each((_: any, el: any) => {
    const src = $(el).attr("src");
    if (!src || !src.startsWith("http")) return;

    const tracker = isTrackerUrl(src);
    const alt = $(el).attr("alt") || "";
    const fullContext = $(el).toString();

    classifiedUrls.push({
      url: src,
      source: "img_src",
      text: alt || undefined,
      isTracker: tracker,
      context: fullContext,
      intent: determineIntentFromContext({
        source: "img_src",
        url: src,
        isTracker: tracker,
      }),
    });
  });

  // Extract from <form> tags
  $("form[action]").each((_: any, el: any) => {
    const action = $(el).attr("action");
    if (!action || !action.startsWith("http")) return;

    const method = $(el).attr("method")?.toUpperCase() || "GET";
    const tracker = isTrackerUrl(action);
    const fullContext = $(el).toString();

    classifiedUrls.push({
      url: action,
      source: "form_action",
      method,
      isTracker: tracker,
      context: fullContext,
      intent: determineIntentFromContext({
        source: "form_action",
        url: action,
        isTracker: tracker,
      }),
    });
  });

  // Extract from <meta> refresh tags
  $('meta[http-equiv="refresh"]').each((_: any, el: any) => {
    const content = $(el).attr("content");
    if (!content) return;

    // Parse content like "0; url=https://example.com"
    const urlMatch = content.match(/url=([^;]+)/i);
    if (!urlMatch || !urlMatch[1]) return;

    const refreshUrl = urlMatch[1].trim();
    if (!refreshUrl.startsWith("http")) return;

    const tracker = isTrackerUrl(refreshUrl);
    const fullContext = $(el).toString();

    classifiedUrls.push({
      url: refreshUrl,
      source: "meta_refresh",
      isTracker: tracker,
      context: fullContext,
      intent: determineIntentFromContext({
        source: "meta_refresh",
        url: refreshUrl,
        isTracker: tracker,
      }),
    });
  });

  return classifiedUrls;
}

// Remove duplicate URLs while preserving the most informative entry
function deduplicateUrls(urls: ClassifiedUrl[]): ClassifiedUrl[] {
  const urlMap = new Map<string, ClassifiedUrl>();

  urls.forEach((urlObj) => {
    const normalizedUrl = normalizeUrl(urlObj.url);
    const existing = urlMap.get(normalizedUrl);

    if (!existing) {
      urlMap.set(normalizedUrl, urlObj);
    } else {
      // Prefer entries with more information (text, better source, context)
      const sourcePriority = {
        a_href: 4,
        form_action: 3,
        meta_refresh: 2,
        img_src: 1,
        text: 0,
      };
      const existingPriority =
        sourcePriority[existing.source as keyof typeof sourcePriority] || 0;
      const currentPriority =
        sourcePriority[urlObj.source as keyof typeof sourcePriority] || 0;

      // Prefer entries with higher priority, or same priority but more context
      const shouldReplace =
        currentPriority > existingPriority ||
        (currentPriority === existingPriority &&
          ((urlObj.text && !existing.text) ||
            (urlObj.context && !existing.context) ||
            (urlObj.method && !existing.method)));

      if (shouldReplace) {
        urlMap.set(normalizedUrl, urlObj);
      }
    }
  });

  return Array.from(urlMap.values());
}

/**
 * Extract and classify URLs from a parsed email
 */
export function extractAndClassifyUrls(
  parsedEmail: ParsedMail,
): ClassifiedUrl[] {
  try {
    const allUrls: ClassifiedUrl[] = [];

    // Extract URLs from text content
    if (parsedEmail.text) {
      const textUrls = extractTextUrls(parsedEmail.text);
      allUrls.push(...textUrls);
    }

    // Extract URLs from HTML content
    if (parsedEmail.html) {
      const htmlUrls = extractHtmlUrls(parsedEmail.html);
      allUrls.push(...htmlUrls);
    }

    // Remove duplicates and return classified URLs
    return deduplicateUrls(allUrls);
  } catch (error) {
    console.error("Error extracting URLs from email:", error);
    return [];
  }
}

export type { ClassifiedUrl, UrlIntent };
