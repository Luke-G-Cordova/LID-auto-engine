import { resolve4, resolve6, resolveMx } from 'node:dns/promises';

export type AutomationInput = {
  source: 'manual' | 'webhook' | 'schedule';
  payload?: Record<string, unknown>;
};

type GhlCustomField = {
  id?: string;
  fieldId?: string;
  value?: unknown;
  field_value?: unknown;
};

type GhlContact = {
  id?: string;
  email?: unknown;
  phone?: unknown;
  firstName?: unknown;
  lastName?: unknown;
  name?: unknown;
  companyName?: unknown;
  website?: unknown;
  address1?: unknown;
  city?: unknown;
  state?: unknown;
  postalCode?: unknown;
  source?: unknown;
  customFields?: GhlCustomField[];
  [key: string]: unknown;
};

type DomainProfile = {
  email?: string;
  domain?: string;
  localPart?: string;
  emailType: 'business' | 'personal' | 'role' | 'disposable' | 'unknown';
  hasDns: boolean;
  hasMx: boolean;
  dnsErrors: string[];
};

type WebsiteProfile = {
  exists: boolean;
  url?: string;
  status?: number;
  finalUrl?: string;
  title?: string;
  description?: string;
  phones: string[];
  emails: string[];
  socialLinks: Record<string, string[]>;
  pagesChecked: string[];
  error?: string;
};

type EnrichmentResult = {
  contact: {
    id?: string;
    firstName?: string;
    lastName?: string;
    name?: string;
    email?: string;
    phone?: string;
    companyName?: string;
    website?: string;
  };
  domain: DomainProfile;
  website: WebsiteProfile;
  signals: string[];
  redFlags: string[];
  recommendedTags: string[];
  confidenceScore: number;
  leadQuality: 'high' | 'medium' | 'low' | 'manual_review';
  recommendedAction: string;
};

const FREE_EMAIL_DOMAINS = new Set([
  'gmail.com',
  'googlemail.com',
  'yahoo.com',
  'ymail.com',
  'outlook.com',
  'hotmail.com',
  'live.com',
  'msn.com',
  'icloud.com',
  'me.com',
  'mac.com',
  'aol.com',
  'proton.me',
  'protonmail.com',
  'pm.me',
]);

const DISPOSABLE_EMAIL_DOMAINS = new Set([
  '10minutemail.com',
  'guerrillamail.com',
  'mailinator.com',
  'tempmail.com',
  'temp-mail.org',
  'yopmail.com',
  'trashmail.com',
]);

const ROLE_EMAIL_PREFIXES = new Set([
  'admin',
  'billing',
  'contact',
  'hello',
  'help',
  'info',
  'office',
  'sales',
  'support',
  'team',
]);

const SOCIAL_HOSTS: Array<{ key: string; hostIncludes: string[] }> = [
  { key: 'linkedin', hostIncludes: ['linkedin.com'] },
  { key: 'facebook', hostIncludes: ['facebook.com', 'fb.me'] },
  { key: 'instagram', hostIncludes: ['instagram.com'] },
  { key: 'x', hostIncludes: ['twitter.com', 'x.com'] },
  { key: 'youtube', hostIncludes: ['youtube.com', 'youtu.be'] },
  { key: 'tiktok', hostIncludes: ['tiktok.com'] },
  { key: 'pinterest', hostIncludes: ['pinterest.com'] },
  { key: 'github', hostIncludes: ['github.com'] },
  { key: 'yelp', hostIncludes: ['yelp.com'] },
];

function requiredEnv(name: string): string {
  const value = process.env[name];

  if (!value) {
    throw new Error(`Missing required environment variable: ${name}`);
  }

  return value;
}

function optionalEnv(name: string, fallback: string): string {
  return process.env[name] || fallback;
}

function getObject(value: unknown): Record<string, unknown> | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  return value as Record<string, unknown>;
}

function getString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined;
}

function getNumberOrString(value: unknown): string | undefined {
  if (typeof value === 'number') return String(value);
  return getString(value);
}

function getPayloadString(payload: Record<string, unknown>, keys: string[]): string | undefined {
  for (const key of keys) {
    const value = getNumberOrString(payload[key]);
    if (value) return value;
  }

  return undefined;
}

function getNestedObject(
  source: Record<string, unknown>,
  path: string[],
): Record<string, unknown> | undefined {
  let current: unknown = source;

  for (const segment of path) {
    const object = getObject(current);
    if (!object) return undefined;
    current = object[segment];
  }

  return getObject(current);
}

function getNestedString(source: Record<string, unknown>, path: string[]): string | undefined {
  let current: unknown = source;

  for (const segment of path) {
    const object = getObject(current);
    if (!object) return undefined;
    current = object[segment];
  }

  return getNumberOrString(current);
}

function normalizeEmail(value: unknown): string | undefined {
  const raw = getString(value);
  if (!raw) return undefined;
  const match = raw.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i);
  return match?.[0]?.toLowerCase();
}

function setIfString(target: Record<string, unknown>, key: string, value: string | undefined): void {
  if (value) target[key] = value;
}

export function parseContactFromPayload(payload: Record<string, unknown>): GhlContact {
  const contact =
    getObject(payload.contact) ||
    getNestedObject(payload, ['payload', 'contact']) ||
    getNestedObject(payload, ['data', 'contact']);

  if (contact) return contact as GhlContact;

  const parsed: GhlContact = {};
  setIfString(parsed, 'id', getPayloadString(payload, ['contactId', 'ghlContactId', 'id']));
  setIfString(parsed, 'email', getPayloadString(payload, ['email', 'contactEmail']));
  setIfString(parsed, 'phone', getPayloadString(payload, ['phone', 'contactPhone']));
  setIfString(parsed, 'firstName', getPayloadString(payload, ['firstName', 'first_name']));
  setIfString(parsed, 'lastName', getPayloadString(payload, ['lastName', 'last_name']));
  setIfString(parsed, 'name', getPayloadString(payload, ['name', 'fullName', 'full_name']));
  setIfString(parsed, 'companyName', getPayloadString(payload, ['companyName', 'company_name', 'businessName']));
  setIfString(parsed, 'website', getPayloadString(payload, ['website', 'websiteUrl', 'url']));

  return parsed;
}

export function classifyEmail(email: string | undefined): DomainProfile {
  if (!email) {
    return { emailType: 'unknown', hasDns: false, hasMx: false, dnsErrors: [] };
  }

  const [localPart, domain] = email.toLowerCase().split('@');

  if (!localPart || !domain) {
    return { email, emailType: 'unknown', hasDns: false, hasMx: false, dnsErrors: [] };
  }

  let emailType: DomainProfile['emailType'] = 'business';
  if (DISPOSABLE_EMAIL_DOMAINS.has(domain)) emailType = 'disposable';
  else if (FREE_EMAIL_DOMAINS.has(domain)) emailType = 'personal';
  else if (ROLE_EMAIL_PREFIXES.has(localPart)) emailType = 'role';

  return {
    email,
    domain,
    localPart,
    emailType,
    hasDns: false,
    hasMx: false,
    dnsErrors: [],
  };
}

async function profileDomain(email: string | undefined): Promise<DomainProfile> {
  const profile = classifyEmail(email);
  if (!profile.domain) return profile;

  const [mx, ipv4, ipv6] = await Promise.allSettled([
    resolveMx(profile.domain),
    resolve4(profile.domain),
    resolve6(profile.domain),
  ]);

  if (mx.status === 'fulfilled' && mx.value.length > 0) profile.hasMx = true;
  if (ipv4.status === 'fulfilled' || ipv6.status === 'fulfilled') profile.hasDns = true;
  if (profile.hasMx) profile.hasDns = true;

  for (const result of [mx, ipv4, ipv6]) {
    if (result.status === 'rejected') {
      profile.dnsErrors.push(result.reason instanceof Error ? result.reason.message : String(result.reason));
    }
  }

  return profile;
}

function normalizeWebsiteUrl(raw: string): string | undefined {
  const trimmed = raw.trim();
  if (!trimmed) return undefined;

  try {
    const withProtocol = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
    const url = new URL(withProtocol);
    if (!url.hostname.includes('.')) return undefined;
    url.hash = '';
    return url.toString();
  } catch {
    return undefined;
  }
}

function websiteCandidates(contactWebsite: string | undefined, domain: string | undefined): string[] {
  const candidates = new Set<string>();
  if (contactWebsite) {
    const normalized = normalizeWebsiteUrl(contactWebsite);
    if (normalized) candidates.add(normalized);
  }

  if (domain && !FREE_EMAIL_DOMAINS.has(domain) && !DISPOSABLE_EMAIL_DOMAINS.has(domain)) {
    candidates.add(`https://${domain}/`);
    candidates.add(`https://www.${domain}/`);
    candidates.add(`http://${domain}/`);
    candidates.add(`http://www.${domain}/`);
  }

  return [...candidates];
}

async function fetchHtml(url: string): Promise<{ url: string; status: number; html: string; contentType: string }> {
  const response = await fetch(url, {
    method: 'GET',
    redirect: 'follow',
    signal: AbortSignal.timeout(Number(optionalEnv('ENRICHMENT_FETCH_TIMEOUT_MS', '10000'))),
    headers: {
      Accept: 'text/html,application/xhtml+xml,text/plain;q=0.8,*/*;q=0.5',
      'User-Agent': optionalEnv(
        'ENRICHMENT_USER_AGENT',
        'LID-auto-engine contact enrichment bot (+public website verification)',
      ),
    },
  });
  const contentType = response.headers.get('content-type') || '';
  const html = await response.text();

  return {
    url: response.url || url,
    status: response.status,
    html: html.slice(0, Number(optionalEnv('ENRICHMENT_MAX_HTML_CHARS', '300000'))),
    contentType,
  };
}

function decodeHtmlEntities(value: string): string {
  return value
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractTitle(html: string): string | undefined {
  const match = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  return match?.[1] ? decodeHtmlEntities(match[1]) : undefined;
}

function extractMetaDescription(html: string): string | undefined {
  const match =
    html.match(/<meta[^>]+name=["']description["'][^>]+content=["']([^"']+)["'][^>]*>/i) ||
    html.match(/<meta[^>]+content=["']([^"']+)["'][^>]+name=["']description["'][^>]*>/i) ||
    html.match(/<meta[^>]+property=["']og:description["'][^>]+content=["']([^"']+)["'][^>]*>/i);

  return match?.[1] ? decodeHtmlEntities(match[1]) : undefined;
}

function extractHrefs(html: string, baseUrl: string): string[] {
  const urls = new Set<string>();
  const regex = /href\s*=\s*["']([^"'#]+)["']/gi;
  let match: RegExpExecArray | null;

  while ((match = regex.exec(html))) {
    const href = match[1];
    if (!href || href.startsWith('mailto:') || href.startsWith('tel:') || href.startsWith('javascript:')) continue;

    try {
      const url = new URL(href, baseUrl);
      url.hash = '';
      urls.add(url.toString());
    } catch {
      // Ignore malformed hrefs.
    }
  }

  return [...urls];
}

export function extractSocialLinks(html: string, baseUrl = 'https://example.com/'): Record<string, string[]> {
  const links: Record<string, Set<string>> = {};

  for (const href of extractHrefs(html, baseUrl)) {
    let parsed: URL;
    try {
      parsed = new URL(href);
    } catch {
      continue;
    }

    const host = parsed.hostname.replace(/^www\./i, '').toLowerCase();
    const social = SOCIAL_HOSTS.find((item) => item.hostIncludes.some((candidate) => host.endsWith(candidate)));
    if (!social) continue;

    const platformLinks = links[social.key] ?? new Set<string>();
    platformLinks.add(parsed.toString());
    links[social.key] = platformLinks;
  }

  return Object.fromEntries(
    Object.entries(links).map(([key, values]) => [key, [...values].sort()]),
  );
}

function extractPhones(text: string): string[] {
  const matches = text.match(/(?:\+?1[\s.-]?)?\(?\d{3}\)?[\s.-]?\d{3}[\s.-]?\d{4}/g) || [];
  return [...new Set(matches.map((item) => item.replace(/\s+/g, ' ').trim()))].slice(0, 10);
}

function extractEmails(text: string): string[] {
  const matches = text.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi) || [];
  return [...new Set(matches.map((item) => item.toLowerCase()))].slice(0, 10);
}

function mergeSocialLinks(...items: Record<string, string[]>[]): Record<string, string[]> {
  const merged: Record<string, Set<string>> = {};

  for (const item of items) {
    for (const [key, urls] of Object.entries(item)) {
      merged[key] ??= new Set<string>();
      for (const url of urls) merged[key].add(url);
    }
  }

  return Object.fromEntries(Object.entries(merged).map(([key, urls]) => [key, [...urls].sort()]));
}

function selectInternalInfoPages(homeHtml: string, homeUrl: string): string[] {
  const home = new URL(homeUrl);
  const keywords = ['about', 'contact', 'team', 'staff', 'location'];

  return extractHrefs(homeHtml, homeUrl)
    .filter((href) => {
      const url = new URL(href);
      if (url.hostname !== home.hostname) return false;
      const path = `${url.pathname} ${url.search}`.toLowerCase();
      return keywords.some((keyword) => path.includes(keyword));
    })
    .slice(0, Number(optionalEnv('ENRICHMENT_MAX_INTERNAL_PAGES', '3')));
}

async function profileWebsite(contactWebsite: string | undefined, domain: string | undefined): Promise<WebsiteProfile> {
  const candidates = websiteCandidates(contactWebsite, domain);
  const errors: string[] = [];

  for (const candidate of candidates) {
    try {
      const home = await fetchHtml(candidate);
      if (home.status < 200 || home.status >= 400) {
        errors.push(`${candidate}: HTTP ${home.status}`);
        continue;
      }

      const pages = [home];
      for (const url of selectInternalInfoPages(home.html, home.url)) {
        try {
          const page = await fetchHtml(url);
          if (page.status >= 200 && page.status < 400) pages.push(page);
        } catch {
          // Optional internal pages should not fail the website verification.
        }
      }

      const combinedHtml = pages.map((page) => page.html).join('\n');
      const socialLinks = mergeSocialLinks(...pages.map((page) => extractSocialLinks(page.html, page.url)));

      const profile: WebsiteProfile = {
        exists: true,
        url: candidate,
        status: home.status,
        finalUrl: home.url,
        phones: extractPhones(combinedHtml),
        emails: extractEmails(combinedHtml),
        socialLinks,
        pagesChecked: pages.map((page) => page.url),
      };

      const title = extractTitle(home.html);
      const description = extractMetaDescription(home.html);
      if (title) profile.title = title;
      if (description) profile.description = description;

      return profile;
    } catch (error) {
      errors.push(`${candidate}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  return {
    exists: false,
    phones: [],
    emails: [],
    socialLinks: {},
    pagesChecked: [],
    error: errors.join('; ') || 'No website candidates available',
  };
}

function countSocialProfiles(socialLinks: Record<string, string[]>): number {
  return Object.values(socialLinks).reduce((total, links) => total + links.length, 0);
}

export function scoreEnrichment(args: {
  domain: DomainProfile;
  website: WebsiteProfile;
  contactPhone?: string;
}): Pick<EnrichmentResult, 'signals' | 'redFlags' | 'recommendedTags' | 'confidenceScore' | 'leadQuality' | 'recommendedAction'> {
  const signals: string[] = [];
  const redFlags: string[] = [];
  const recommendedTags = new Set<string>();
  let score = 0;

  if (args.domain.email) score += 10;
  if (args.domain.emailType === 'business') {
    score += 20;
    signals.push('Contact uses a business email domain.');
    recommendedTags.add('business_email');
  }
  if (args.domain.emailType === 'role') {
    score += 8;
    signals.push('Email is role-based, useful for business identity but weaker for person identity.');
    recommendedTags.add('role_email');
  }
  if (args.domain.emailType === 'personal') {
    redFlags.push('Email is a free/personal email domain, so business matching is less certain.');
    recommendedTags.add('personal_email');
  }
  if (args.domain.emailType === 'disposable') {
    score -= 30;
    redFlags.push('Email domain is commonly used for disposable inboxes.');
    recommendedTags.add('possible_spam');
  }
  if (args.domain.hasDns) {
    score += 10;
    signals.push('Email domain has DNS records.');
    recommendedTags.add('domain_verified');
  }
  if (args.domain.hasMx) {
    score += 10;
    signals.push('Email domain accepts mail via MX records.');
    recommendedTags.add('mx_verified');
  }
  if (args.website.exists) {
    score += 25;
    signals.push(`Website is reachable${args.website.finalUrl ? ` at ${args.website.finalUrl}` : ''}.`);
    recommendedTags.add('website_found');
  } else if (args.domain.domain && args.domain.emailType === 'business') {
    score -= 20;
    redFlags.push('Business email domain did not resolve to a reachable website.');
    recommendedTags.add('website_not_found');
  }

  const socialCount = countSocialProfiles(args.website.socialLinks);
  if (socialCount > 0) {
    score += Math.min(15, socialCount * 5);
    signals.push(`Found ${socialCount} social/profile link${socialCount === 1 ? '' : 's'} on the website.`);
    recommendedTags.add('socials_found');
  }

  const normalizedContactPhone = args.contactPhone?.replace(/\D/g, '');
  if (normalizedContactPhone && args.website.phones.some((phone) => phone.replace(/\D/g, '').endsWith(normalizedContactPhone.slice(-10)))) {
    score += 15;
    signals.push('Contact phone appears on the verified website.');
    recommendedTags.add('phone_matches_website');
  }

  const confidenceScore = Math.max(0, Math.min(100, score));
  const leadQuality: EnrichmentResult['leadQuality'] =
    redFlags.includes('Email domain is commonly used for disposable inboxes.') || confidenceScore < 30
      ? 'manual_review'
      : confidenceScore >= 75
        ? 'high'
        : confidenceScore >= 50
          ? 'medium'
          : 'low';

  const recommendedAction =
    leadQuality === 'high'
      ? 'Prioritize timely manual follow-up; business identity looks well verified.'
      : leadQuality === 'medium'
        ? 'Proceed with normal follow-up; use notes for context.'
        : leadQuality === 'low'
          ? 'Follow up cautiously; business identity has limited public verification.'
          : 'Review manually before adding to high-touch sequences.';

  recommendedTags.add(`enrichment_${leadQuality}`);

  return {
    signals,
    redFlags,
    recommendedTags: [...recommendedTags].sort(),
    confidenceScore,
    leadQuality,
    recommendedAction,
  };
}

async function enrichContact(contact: GhlContact): Promise<EnrichmentResult> {
  const email = normalizeEmail(contact.email);
  const domain = await profileDomain(email);
  const website = await profileWebsite(getString(contact.website), domain.domain);
  const scoreInput: { domain: DomainProfile; website: WebsiteProfile; contactPhone?: string } = {
    domain,
    website,
  };
  const contactPhone = getNumberOrString(contact.phone);
  if (contactPhone) scoreInput.contactPhone = contactPhone;
  const scoring = scoreEnrichment(scoreInput);

  const contactSummary: EnrichmentResult['contact'] = {};
  setIfString(contactSummary, 'id', getString(contact.id));
  setIfString(contactSummary, 'firstName', getString(contact.firstName));
  setIfString(contactSummary, 'lastName', getString(contact.lastName));
  setIfString(contactSummary, 'name', getString(contact.name));
  setIfString(contactSummary, 'email', email);
  setIfString(contactSummary, 'phone', contactPhone);
  setIfString(contactSummary, 'companyName', getString(contact.companyName));
  setIfString(contactSummary, 'website', getString(contact.website));

  return {
    contact: contactSummary,
    domain,
    website,
    ...scoring,
  };
}

function getGhlBaseUrl(): string {
  return optionalEnv('GHL_API_BASE_URL', 'https://services.leadconnectorhq.com').replace(/\/$/, '');
}

function getGhlHeaders(): Record<string, string> {
  return {
    Authorization: `Bearer ${requiredEnv('GHL_API_KEY')}`,
    Version: optionalEnv('GHL_API_VERSION', '2021-07-28'),
    Accept: 'application/json',
    'Content-Type': 'application/json',
  };
}

async function requestJson<T>(url: string, options: RequestInit, errorPrefix: string): Promise<T> {
  const response = await fetch(url, options);

  if (!response.ok) {
    const body = await response.text();
    throw new Error(`${errorPrefix}: ${response.status} ${response.statusText} ${body}`);
  }

  return (await response.json()) as T;
}

function normalizeGhlContact(response: unknown): GhlContact | undefined {
  const object = getObject(response);
  if (!object) return undefined;

  const contact = getObject(object.contact);
  if (contact) return contact as GhlContact;

  if (object.id || object.email || object.phone || object.customFields) return object as GhlContact;

  return undefined;
}

async function getGhlContact(contactId: string): Promise<GhlContact> {
  const response = await requestJson<unknown>(
    `${getGhlBaseUrl()}/contacts/${encodeURIComponent(contactId)}`,
    { method: 'GET', headers: getGhlHeaders() },
    'GHL contact lookup failed',
  );
  const contact = normalizeGhlContact(response);

  if (!contact) throw new Error(`GHL contact lookup did not return a contact for ${contactId}`);

  return contact;
}

function getContactsFromSearchResponse(response: unknown): GhlContact[] {
  const object = getObject(response);
  if (!object) return [];

  if (Array.isArray(object.contacts)) return object.contacts as GhlContact[];

  const nestedContacts = getObject(object.data)?.contacts;
  if (Array.isArray(nestedContacts)) return nestedContacts as GhlContact[];

  const singleContact = normalizeGhlContact(response);
  return singleContact ? [singleContact] : [];
}

async function searchGhlContactByEmail(email: string): Promise<GhlContact | undefined> {
  const locationId = requiredEnv('GHL_LOCATION_ID');
  const baseUrl = getGhlBaseUrl();

  const response = await requestJson<unknown>(
    `${baseUrl}/contacts/search`,
    {
      method: 'POST',
      headers: getGhlHeaders(),
      body: JSON.stringify({
        locationId,
        page: 1,
        pageLimit: 10,
        filters: [{ field: 'email', operator: 'eq', value: email }],
      }),
    },
    'GHL contact email search failed',
  );
  const contacts = getContactsFromSearchResponse(response);

  if (contacts.length > 1) throw new Error(`GHL email search returned multiple contacts for ${email}`);

  return contacts[0];
}

async function resolveGhlContact(payload: Record<string, unknown>): Promise<GhlContact> {
  const fromPayload = parseContactFromPayload(payload);
  const contactId = getString(fromPayload.id) || getNestedString(payload, ['contact', 'id']);

  if (contactId && process.env.GHL_API_KEY) return getGhlContact(contactId);

  const email = normalizeEmail(fromPayload.email);
  if (email && process.env.GHL_API_KEY && process.env.GHL_LOCATION_ID) {
    const contact = await searchGhlContactByEmail(email);
    if (contact) return contact;
  }

  if (contactId || email || getString(fromPayload.phone)) return fromPayload;

  throw new Error('Could not find contact details in the automation payload');
}

function formatList(values: string[]): string {
  return values.length > 0 ? values.join(', ') : 'None found';
}

function buildEnrichmentNote(result: EnrichmentResult): string {
  const socialLines = Object.entries(result.website.socialLinks).flatMap(([platform, urls]) =>
    urls.map((url) => `- ${platform}: ${url}`),
  );

  return [
    `Contact enrichment summary`,
    '',
    `Lead quality: ${result.leadQuality} (${result.confidenceScore}/100 confidence)`,
    `Recommended action: ${result.recommendedAction}`,
    '',
    `Contact: ${result.contact.name || [result.contact.firstName, result.contact.lastName].filter(Boolean).join(' ') || 'Unknown'}`,
    `Email: ${result.contact.email || 'Unknown'}`,
    `Email type: ${result.domain.emailType}`,
    `Domain: ${result.domain.domain || 'Unknown'}`,
    `Domain DNS: ${result.domain.hasDns ? 'yes' : 'no'}`,
    `Domain MX: ${result.domain.hasMx ? 'yes' : 'no'}`,
    '',
    `Website exists: ${result.website.exists ? 'yes' : 'no'}`,
    `Website URL: ${result.website.finalUrl || result.website.url || 'None verified'}`,
    `Website title: ${result.website.title || 'Unknown'}`,
    `Website description: ${result.website.description || 'Unknown'}`,
    `Website phones found: ${formatList(result.website.phones)}`,
    `Website emails found: ${formatList(result.website.emails)}`,
    '',
    'Social/profile links found:',
    ...(socialLines.length > 0 ? socialLines : ['- None found on verified website pages']),
    '',
    'Positive signals:',
    ...(result.signals.length > 0 ? result.signals.map((signal) => `- ${signal}`) : ['- None']),
    '',
    'Red flags / review notes:',
    ...(result.redFlags.length > 0 ? result.redFlags.map((flag) => `- ${flag}`) : ['- None']),
    '',
    'Pages checked:',
    ...(result.website.pagesChecked.length > 0 ? result.website.pagesChecked.map((url) => `- ${url}`) : ['- None']),
    '',
    `Recommended tags: ${result.recommendedTags.join(', ')}`,
    '',
    '---',
    'Automated public-web enrichment. Treat inferred matches as confidence-scored research, not guaranteed identity data.',
  ].join('\n');
}

async function createGhlNote(contactId: string, body: string): Promise<void> {
  await requestJson<unknown>(
    `${getGhlBaseUrl()}/contacts/${encodeURIComponent(contactId)}/notes`,
    {
      method: 'POST',
      headers: getGhlHeaders(),
      body: JSON.stringify({ body }),
    },
    'GHL contact note creation failed',
  );
}

async function updateGhlContactWebsiteIfBlank(contact: GhlContact, result: EnrichmentResult): Promise<string[]> {
  const contactId = getString(contact.id);
  if (!contactId || !result.website.exists || !result.website.finalUrl || getString(contact.website)) return [];

  await requestJson<unknown>(
    `${getGhlBaseUrl()}/contacts/${encodeURIComponent(contactId)}`,
    {
      method: 'PUT',
      headers: getGhlHeaders(),
      body: JSON.stringify({ website: result.website.finalUrl }),
    },
    'GHL contact website update failed',
  );

  return ['website'];
}

export async function run(input: AutomationInput) {
  const payload = input.payload || {};
  const startedAt = new Date().toISOString();

  console.log('[ghl-contact-enrichment] Resolving contact');
  const contact = await resolveGhlContact(payload);
  const result = await enrichContact(contact);
  const noteBody = buildEnrichmentNote(result);
  const contactId = getString(contact.id) || result.contact.id;
  const shouldWriteToGhl = process.env.GHL_API_KEY && contactId;
  const websiteUpdates =
    shouldWriteToGhl && optionalEnv('GHL_ENRICHMENT_UPDATE_BLANK_WEBSITE', 'true') === 'true'
      ? await updateGhlContactWebsiteIfBlank(contact, result)
      : [];

  if (shouldWriteToGhl) {
    console.log(`[ghl-contact-enrichment] Creating GHL note for contact ${contactId}`);
    await createGhlNote(contactId, noteBody);
  } else {
    console.log('[ghl-contact-enrichment] GHL note skipped because contact id/API key is unavailable');
  }

  return {
    success: true,
    message: shouldWriteToGhl ? 'Contact enrichment saved to GHL' : 'Contact enrichment completed without GHL writeback',
    contactId,
    startedAt,
    finishedAt: new Date().toISOString(),
    noteCreated: Boolean(shouldWriteToGhl),
    standardFieldsUpdated: websiteUpdates,
    enrichment: result,
  };
}
