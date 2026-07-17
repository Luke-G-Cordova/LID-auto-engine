import { z } from 'zod';

export type AutomationInput = {
  source: 'manual' | 'webhook' | 'schedule';
  payload?: Record<string, unknown>;
};

type Confidence = 'high' | 'medium' | 'low';

type ZoomRecordingFile = {
  id?: string;
  file_type?: string;
  file_extension?: string;
  recording_type?: string;
  download_url?: string;
};

type ZoomRecordingsResponse = {
  uuid?: string;
  id?: number;
  topic?: string;
  start_time?: string;
  recording_files?: ZoomRecordingFile[];
};

type GhlCustomField = {
  id?: string;
  fieldId?: string;
  value?: unknown;
  field_value?: unknown;
};

export type GhlContact = {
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

export type FillableField =
  | {
      key: string;
      label: string;
      kind: 'standard';
      ghlField: string;
    }
  | {
      key: string;
      label: string;
      kind: 'custom';
      customFieldId: string;
    };

export type ProposedFieldUpdate = {
  fieldKey: string;
  value: string;
  confidence: Confidence;
  evidence: string;
};

type SafeFieldUpdatesInput = {
  currentContact: GhlContact;
  fillableFields: FillableField[];
  proposedUpdates: ProposedFieldUpdate[];
};

type SafeFieldUpdates = {
  standardFields: Record<string, string>;
  customFields: Array<{ id: string; field_value: string }>;
  applied: ProposedFieldUpdate[];
  skipped: Array<ProposedFieldUpdate & { reason: string }>;
};

const AiAnalysisSchema = z.object({
  noteTitle: z.string().min(1).max(120),
  noteBody: z.string().min(1),
  fieldUpdates: z.array(
    z.object({
      fieldKey: z.string().min(1),
      value: z.string().min(1),
      confidence: z.enum(['high', 'medium', 'low']),
      evidence: z.string().min(1),
    }),
  ),
});

type AiAnalysis = z.infer<typeof AiAnalysisSchema>;

const DEFAULT_FILLABLE_FIELDS: FillableField[] = [
  { key: 'phone', label: 'Phone', kind: 'standard', ghlField: 'phone' },
  {
    key: 'companyName',
    label: 'Company Name',
    kind: 'standard',
    ghlField: 'companyName',
  },
  { key: 'website', label: 'Website', kind: 'standard', ghlField: 'website' },
  { key: 'address1', label: 'Street Address', kind: 'standard', ghlField: 'address1' },
  { key: 'city', label: 'City', kind: 'standard', ghlField: 'city' },
  { key: 'state', label: 'State', kind: 'standard', ghlField: 'state' },
  { key: 'postalCode', label: 'Postal Code', kind: 'standard', ghlField: 'postalCode' },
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

function getNestedString(
  source: Record<string, unknown>,
  path: string[],
): string | undefined {
  let current: unknown = source;

  for (const segment of path) {
    const object = getObject(current);
    if (!object) return undefined;
    current = object[segment];
  }

  return getNumberOrString(current);
}

function extractFirstEmail(value: unknown): string | undefined {
  if (typeof value === 'string') {
    const match = value.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i);
    return match?.[0]?.toLowerCase();
  }

  if (Array.isArray(value)) {
    for (const item of value) {
      const email = extractFirstEmail(item);
      if (email) return email;
    }

    return undefined;
  }

  const object = getObject(value);
  if (!object) return undefined;

  const directEmail = getString(object.email || object.email_address || object.user_email);
  if (directEmail) return directEmail.toLowerCase();

  for (const nestedValue of Object.values(object)) {
    const email = extractFirstEmail(nestedValue);
    if (email) return email;
  }

  return undefined;
}

function normalizeZoomMeetingId(meetingId: string): string {
  return meetingId.includes('/') ? encodeURIComponent(encodeURIComponent(meetingId)) : encodeURIComponent(meetingId);
}

export function parseZoomTranscriptText(transcript: string): string {
  return transcript
    .replace(/^WEBVTT.*$/gim, '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line !== '')
    .filter((line) => !/^\d+$/.test(line))
    .filter((line) => !line.includes('-->'))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function isBlankCrmValue(value: unknown): boolean {
  if (value === undefined || value === null) return true;
  if (typeof value === 'string') return value.trim() === '';
  if (Array.isArray(value)) return value.length === 0;
  return false;
}

function getCustomFieldValue(contact: GhlContact, customFieldId: string): unknown {
  return contact.customFields?.find(
    (field) => field.id === customFieldId || field.fieldId === customFieldId,
  )?.value ?? contact.customFields?.find(
    (field) => field.id === customFieldId || field.fieldId === customFieldId,
  )?.field_value;
}

function getCurrentFieldValue(contact: GhlContact, field: FillableField): unknown {
  if (field.kind === 'standard') {
    return contact[field.ghlField];
  }

  return getCustomFieldValue(contact, field.customFieldId);
}

export function buildSafeFieldUpdates({
  currentContact,
  fillableFields,
  proposedUpdates,
}: SafeFieldUpdatesInput): SafeFieldUpdates {
  const standardFields: Record<string, string> = {};
  const customFields: Array<{ id: string; field_value: string }> = [];
  const applied: ProposedFieldUpdate[] = [];
  const skipped: Array<ProposedFieldUpdate & { reason: string }> = [];
  const fieldsByKey = new Map(fillableFields.map((field) => [field.key, field]));
  const alreadyApplied = new Set<string>();

  for (const update of proposedUpdates) {
    const field = fieldsByKey.get(update.fieldKey);

    if (!field) {
      skipped.push({ ...update, reason: 'not_allowlisted' });
      continue;
    }

    if (update.confidence !== 'high') {
      skipped.push({ ...update, reason: 'not_high_confidence' });
      continue;
    }

    if (alreadyApplied.has(update.fieldKey)) {
      skipped.push({ ...update, reason: 'duplicate_update' });
      continue;
    }

    const currentValue = getCurrentFieldValue(currentContact, field);

    if (!isBlankCrmValue(currentValue)) {
      skipped.push({ ...update, reason: 'not_blank' });
      continue;
    }

    if (field.kind === 'standard') {
      standardFields[field.ghlField] = update.value;
    } else {
      customFields.push({ id: field.customFieldId, field_value: update.value });
    }

    alreadyApplied.add(update.fieldKey);
    applied.push(update);
  }

  return { standardFields, customFields, applied, skipped };
}

function parseFillableFields(): FillableField[] {
  const raw = process.env.GHL_FILLABLE_FIELDS_JSON;
  if (!raw) return DEFAULT_FILLABLE_FIELDS;

  const schema = z.array(
    z.discriminatedUnion('kind', [
      z.object({
        key: z.string().min(1),
        label: z.string().min(1),
        kind: z.literal('standard'),
        ghlField: z.string().min(1),
      }),
      z.object({
        key: z.string().min(1),
        label: z.string().min(1),
        kind: z.literal('custom'),
        customFieldId: z.string().min(1),
      }),
    ]),
  );

  return schema.parse(JSON.parse(raw));
}

async function requestJson<T>(
  url: string,
  options: RequestInit,
  errorPrefix: string,
): Promise<T> {
  const response = await fetch(url, options);

  if (!response.ok) {
    const body = await response.text();
    throw new Error(`${errorPrefix}: ${response.status} ${response.statusText} ${body}`);
  }

  return (await response.json()) as T;
}

async function getZoomAccessToken(): Promise<string> {
  const accountId = requiredEnv('ZOOM_ACCOUNT_ID');
  const clientId = requiredEnv('ZOOM_CLIENT_ID');
  const clientSecret = requiredEnv('ZOOM_CLIENT_SECRET');
  const credentials = Buffer.from(`${clientId}:${clientSecret}`).toString('base64');
  const url = new URL('https://zoom.us/oauth/token');
  url.searchParams.set('grant_type', 'account_credentials');
  url.searchParams.set('account_id', accountId);

  const response = await requestJson<{ access_token?: string }>(
    url.toString(),
    {
      method: 'POST',
      headers: {
        Authorization: `Basic ${credentials}`,
      },
    },
    'Zoom OAuth token request failed',
  );

  if (!response.access_token) {
    throw new Error('Zoom OAuth token response did not include access_token');
  }

  return response.access_token;
}

async function getZoomRecordings(
  meetingId: string,
  accessToken: string,
): Promise<ZoomRecordingsResponse> {
  const encodedMeetingId = normalizeZoomMeetingId(meetingId);
  return requestJson<ZoomRecordingsResponse>(
    `https://api.zoom.us/v2/meetings/${encodedMeetingId}/recordings`,
    {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        Accept: 'application/json',
      },
    },
    'Zoom recording lookup failed',
  );
}

function getRecordingFilesFromPayload(payload: Record<string, unknown>): ZoomRecordingFile[] {
  const directFiles = payload.recording_files;
  if (Array.isArray(directFiles)) return directFiles as ZoomRecordingFile[];

  const objectFiles = getNestedObject(payload, ['object'])?.recording_files;
  if (Array.isArray(objectFiles)) return objectFiles as ZoomRecordingFile[];

  const payloadObjectFiles = getNestedObject(payload, ['payload', 'object'])?.recording_files;
  if (Array.isArray(payloadObjectFiles)) return payloadObjectFiles as ZoomRecordingFile[];

  return [];
}

function selectTranscriptFile(files: ZoomRecordingFile[]): ZoomRecordingFile | undefined {
  return files.find((file) => {
    const fileType = file.file_type?.toUpperCase();
    const extension = file.file_extension?.toUpperCase();
    const recordingType = file.recording_type?.toLowerCase();

    return (
      fileType === 'TRANSCRIPT' ||
      extension === 'VTT' ||
      recordingType === 'audio_transcript' ||
      recordingType === 'transcript'
    );
  });
}

function getMeetingIdFromPayload(payload: Record<string, unknown>): string | undefined {
  return (
    getPayloadString(payload, ['meetingUuid', 'meetingUUID', 'uuid', 'meetingId', 'id']) ||
    getNestedString(payload, ['object', 'uuid']) ||
    getNestedString(payload, ['object', 'id']) ||
    getNestedString(payload, ['payload', 'object', 'uuid']) ||
    getNestedString(payload, ['payload', 'object', 'id'])
  );
}

async function downloadTextFile(downloadUrl: string, accessToken: string): Promise<string> {
  const response = await fetch(downloadUrl, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      Accept: 'text/vtt,text/plain,*/*',
    },
  });

  if (!response.ok) {
    const body = await response.text();
    throw new Error(
      `Zoom transcript download failed: ${response.status} ${response.statusText} ${body}`,
    );
  }

  return response.text();
}

async function resolveTranscript(payload: Record<string, unknown>): Promise<{
  transcriptText: string;
  zoomMeetingId?: string;
  zoomTopic?: string;
}> {
  const directTranscript = getString(payload.transcriptText || payload.transcript);
  if (directTranscript) {
    return { transcriptText: parseZoomTranscriptText(directTranscript) };
  }

  const accessToken = await getZoomAccessToken();
  let recordingFiles = getRecordingFilesFromPayload(payload);
  let zoomTopic = getNestedString(payload, ['payload', 'object', 'topic']) || getNestedString(payload, ['object', 'topic']);
  const meetingId = getMeetingIdFromPayload(payload);

  if (recordingFiles.length === 0) {
    if (!meetingId) {
      throw new Error(
        'Could not find Zoom recording files or a meeting ID/UUID in the automation payload',
      );
    }

    const recordings = await getZoomRecordings(meetingId, accessToken);
    recordingFiles = recordings.recording_files || [];
    zoomTopic = recordings.topic || zoomTopic;
  }

  const transcriptFile = selectTranscriptFile(recordingFiles);

  if (!transcriptFile?.download_url) {
    throw new Error('No Zoom transcript recording file with a download_url was found');
  }

  const rawTranscript = await downloadTextFile(transcriptFile.download_url, accessToken);
  const result: { transcriptText: string; zoomMeetingId?: string; zoomTopic?: string } = {
    transcriptText: parseZoomTranscriptText(rawTranscript),
  };

  if (meetingId) result.zoomMeetingId = meetingId;
  if (zoomTopic) result.zoomTopic = zoomTopic;

  return result;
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

function normalizeGhlContact(response: unknown): GhlContact | undefined {
  const object = getObject(response);
  if (!object) return undefined;

  const contact = getObject(object.contact);
  if (contact) return contact as GhlContact;

  if (object.id || object.email || object.phone || object.customFields) {
    return object as GhlContact;
  }

  return undefined;
}

async function getGhlContact(contactId: string): Promise<GhlContact> {
  const response = await requestJson<unknown>(
    `${getGhlBaseUrl()}/contacts/${encodeURIComponent(contactId)}`,
    {
      method: 'GET',
      headers: getGhlHeaders(),
    },
    'GHL contact lookup failed',
  );
  const contact = normalizeGhlContact(response);

  if (!contact) {
    throw new Error(`GHL contact lookup did not return a contact for ${contactId}`);
  }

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

  try {
    const response = await requestJson<unknown>(
      `${baseUrl}/contacts/search`,
      {
        method: 'POST',
        headers: getGhlHeaders(),
        body: JSON.stringify({
          locationId,
          page: 1,
          pageLimit: 10,
          filters: [
            {
              field: 'email',
              operator: 'eq',
              value: email,
            },
          ],
        }),
      },
      'GHL contact email search failed',
    );
    const contacts = getContactsFromSearchResponse(response);

    if (contacts.length > 1) {
      throw new Error(`GHL email search returned multiple contacts for ${email}`);
    }

    return contacts[0];
  } catch (error) {
    const fallbackUrl = new URL(`${baseUrl}/contacts/`);
    fallbackUrl.searchParams.set('locationId', locationId);
    fallbackUrl.searchParams.set('query', email);

    const response = await requestJson<unknown>(
      fallbackUrl.toString(),
      {
        method: 'GET',
        headers: getGhlHeaders(),
      },
      `GHL fallback contact search failed after primary search error: ${error instanceof Error ? error.message : String(error)}`,
    );
    const contacts = getContactsFromSearchResponse(response).filter(
      (contact) => getString(contact.email)?.toLowerCase() === email.toLowerCase(),
    );

    if (contacts.length > 1) {
      throw new Error(`GHL fallback email search returned multiple contacts for ${email}`);
    }

    return contacts[0];
  }
}

async function resolveGhlContact(payload: Record<string, unknown>): Promise<GhlContact> {
  const contactId =
    getPayloadString(payload, ['contactId', 'ghlContactId']) ||
    getNestedString(payload, ['contact', 'id']) ||
    getNestedString(payload, ['ghl', 'contactId']);

  if (contactId) return getGhlContact(contactId);

  const email =
    getPayloadString(payload, ['email', 'contactEmail']) ||
    getNestedString(payload, ['contact', 'email']) ||
    extractFirstEmail(payload);

  if (!email) {
    throw new Error(
      'Could not find a GHL contact ID or contact email in the automation payload',
    );
  }

  const contact = await searchGhlContactByEmail(email);

  if (!contact) {
    throw new Error(`No GHL contact found for email ${email}`);
  }

  return contact;
}

function summarizeContactForAi(contact: GhlContact, fillableFields: FillableField[]): Record<string, unknown> {
  const summary: Record<string, unknown> = {
    id: contact.id,
    email: contact.email,
    phone: contact.phone,
    firstName: contact.firstName,
    lastName: contact.lastName,
    name: contact.name,
    companyName: contact.companyName,
    website: contact.website,
    source: contact.source,
    fillableFields: fillableFields.map((field) => ({
      ...field,
      currentValue: getCurrentFieldValue(contact, field),
      isBlank: isBlankCrmValue(getCurrentFieldValue(contact, field)),
    })),
  };

  return summary;
}

function extractJsonObject(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    const match = text.match(/\{[\s\S]*\}/);
    if (!match) throw new Error('AI response did not contain a JSON object');
    return JSON.parse(match[0]);
  }
}

async function analyzeWithAi(args: {
  transcriptText: string;
  currentContact: GhlContact;
  fillableFields: FillableField[];
  zoomMeetingId?: string;
  zoomTopic?: string;
}): Promise<AiAnalysis> {
  const model = optionalEnv('OPENAI_MODEL', 'gpt-4o-mini');
  const systemPrompt = [
    'You extract CRM updates from Zoom meeting transcripts.',
    'Return only valid JSON matching this TypeScript shape:',
    '{ noteTitle: string, noteBody: string, fieldUpdates: Array<{ fieldKey: string, value: string, confidence: "high" | "medium" | "low", evidence: string }> }.',
    'Never invent facts. Use only the transcript and supplied CRM context.',
    'Only propose fieldUpdates for the supplied fillableFields keys.',
    'Only propose updates when the current CRM value is blank.',
    'Do not propose overwriting non-empty CRM fields.',
    'The noteBody should be a concise CRM note with useful details, action items, pain points, decisions, and follow-ups.',
  ].join(' ');

  const userPrompt = JSON.stringify(
    {
      meeting: {
        zoomMeetingId: args.zoomMeetingId,
        zoomTopic: args.zoomTopic,
      },
      currentContact: summarizeContactForAi(args.currentContact, args.fillableFields),
      transcript: args.transcriptText,
    },
    null,
    2,
  );

  const response = await requestJson<{
    choices?: Array<{ message?: { content?: string } }>;
  }>(
    'https://api.openai.com/v1/chat/completions',
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${requiredEnv('OPENAI_API_KEY')}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model,
        temperature: 0.1,
        response_format: { type: 'json_object' },
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPrompt },
        ],
      }),
    },
    'OpenAI analysis request failed',
  );

  const content = response.choices?.[0]?.message?.content;

  if (!content) {
    throw new Error('OpenAI response did not include message content');
  }

  return AiAnalysisSchema.parse(extractJsonObject(content));
}

function buildCrmNote(args: {
  analysis: AiAnalysis;
  safeUpdates: SafeFieldUpdates;
  zoomMeetingId?: string;
  zoomTopic?: string;
}): string {
  const lines = [
    args.analysis.noteBody.trim(),
    '',
    '---',
    `AI meeting follow-up: ${args.analysis.noteTitle}`,
  ];

  if (args.zoomTopic) lines.push(`Zoom topic: ${args.zoomTopic}`);
  if (args.zoomMeetingId) lines.push(`Zoom meeting ID/UUID: ${args.zoomMeetingId}`);

  if (args.safeUpdates.applied.length > 0) {
    lines.push('', 'Fields filled because they were blank:');
    for (const update of args.safeUpdates.applied) {
      lines.push(`- ${update.fieldKey}: ${update.value} (evidence: ${update.evidence})`);
    }
  }

  const noteOnlyUpdates = args.safeUpdates.skipped.filter(
    (update) => update.reason === 'not_high_confidence',
  );

  if (noteOnlyUpdates.length > 0) {
    lines.push('', 'Lower-confidence facts saved in note only:');
    for (const update of noteOnlyUpdates) {
      lines.push(
        `- ${update.fieldKey}: ${update.value} (${update.confidence}; evidence: ${update.evidence})`,
      );
    }
  }

  return lines.join('\n');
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

async function updateGhlContact(
  contactId: string,
  safeUpdates: SafeFieldUpdates,
): Promise<void> {
  const body: Record<string, unknown> = { ...safeUpdates.standardFields };

  if (safeUpdates.customFields.length > 0) {
    body.customFields = safeUpdates.customFields;
  }

  if (Object.keys(body).length === 0) return;

  await requestJson<unknown>(
    `${getGhlBaseUrl()}/contacts/${encodeURIComponent(contactId)}`,
    {
      method: 'PUT',
      headers: getGhlHeaders(),
      body: JSON.stringify(body),
    },
    'GHL contact update failed',
  );
}

export async function run(input: AutomationInput) {
  const payload = input.payload || {};
  const fillableFields = parseFillableFields();
  const startedAt = new Date().toISOString();

  console.log('[zoom-ghl-meeting-followup] Resolving Zoom transcript');
  const transcript = await resolveTranscript(payload);

  if (!transcript.transcriptText) {
    throw new Error('Zoom transcript was empty after parsing');
  }

  console.log('[zoom-ghl-meeting-followup] Resolving GHL contact');
  const contact = await resolveGhlContact(payload);
  const contactId = getString(contact.id);

  if (!contactId) {
    throw new Error('Resolved GHL contact did not include an id');
  }

  console.log(`[zoom-ghl-meeting-followup] Analyzing transcript for contact ${contactId}`);
  const aiInput: {
    transcriptText: string;
    currentContact: GhlContact;
    fillableFields: FillableField[];
    zoomMeetingId?: string;
    zoomTopic?: string;
  } = {
    transcriptText: transcript.transcriptText,
    currentContact: contact,
    fillableFields,
  };

  if (transcript.zoomMeetingId) aiInput.zoomMeetingId = transcript.zoomMeetingId;
  if (transcript.zoomTopic) aiInput.zoomTopic = transcript.zoomTopic;

  const analysis = await analyzeWithAi(aiInput);
  const safeUpdates = buildSafeFieldUpdates({
    currentContact: contact,
    fillableFields,
    proposedUpdates: analysis.fieldUpdates,
  });
  const noteInput: {
    analysis: AiAnalysis;
    safeUpdates: SafeFieldUpdates;
    zoomMeetingId?: string;
    zoomTopic?: string;
  } = {
    analysis,
    safeUpdates,
  };

  if (transcript.zoomMeetingId) noteInput.zoomMeetingId = transcript.zoomMeetingId;
  if (transcript.zoomTopic) noteInput.zoomTopic = transcript.zoomTopic;

  const noteBody = buildCrmNote(noteInput);

  console.log('[zoom-ghl-meeting-followup] Creating GHL note');
  await createGhlNote(contactId, noteBody);

  if (
    Object.keys(safeUpdates.standardFields).length > 0 ||
    safeUpdates.customFields.length > 0
  ) {
    console.log('[zoom-ghl-meeting-followup] Updating blank GHL fields');
    await updateGhlContact(contactId, safeUpdates);
  } else {
    console.log('[zoom-ghl-meeting-followup] No blank high-confidence fields to update');
  }

  return {
    success: true,
    message: 'Zoom meeting follow-up saved to GHL',
    contactId,
    startedAt,
    finishedAt: new Date().toISOString(),
    transcriptCharacters: transcript.transcriptText.length,
    noteCreated: true,
    standardFieldsUpdated: Object.keys(safeUpdates.standardFields),
    customFieldsUpdated: safeUpdates.customFields.map((field) => field.id),
    skippedFieldUpdates: safeUpdates.skipped.map((update) => ({
      fieldKey: update.fieldKey,
      reason: update.reason,
      confidence: update.confidence,
    })),
  };
}
