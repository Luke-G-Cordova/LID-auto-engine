import { google } from 'googleapis';

export type AutomationInput = {
  source: 'manual' | 'webhook' | 'schedule';
  payload?: Record<string, unknown>;
};

type EventbritePagination = {
  object_count?: number;
  page_number?: number;
  page_size?: number;
  page_count?: number;
  has_more_items?: boolean;
  continuation?: string;
};

type EventbriteAttendee = {
  id: string;
  created?: string;
  changed?: string;
  ticket_class_id?: string;
  ticket_class_name?: string;
  quantity?: number;
  variant_id?: string;
  profile?: {
    name?: string;
    first_name?: string;
    last_name?: string;
    email?: string;
    addresses?: Record<string, unknown>;
  };
  costs?: {
    base_price?: EventbriteMoney;
    eventbrite_fee?: EventbriteMoney;
    gross?: EventbriteMoney;
    payment_fee?: EventbriteMoney;
    tax?: EventbriteMoney;
  };
  status?: string;
  cancelled?: boolean;
  refunded?: boolean;
  checked_in?: boolean;
  order_id?: string;
  barcode?: string;
  team?: {
    id?: string;
    name?: string;
  };
  affiliate?: string;
  answers?: Array<{
    question?: string;
    answer?: string;
  }>;
};

type EventbriteMoney = {
  currency?: string;
  value?: number;
  major_value?: string;
  display?: string;
};

type EventbriteAttendeesResponse = {
  attendees: EventbriteAttendee[];
  pagination: EventbritePagination;
};

type SheetRow = Array<string | number | boolean>;

const RAW_ATTENDEES_SHEET_NAME = 'raw_attendees';
const SYNC_LOG_SHEET_NAME = 'sync_log';

const RAW_ATTENDEES_HEADERS = [
  'attendee_id',
  'event_id',
  'order_id',
  'created',
  'changed',
  'status',
  'cancelled',
  'refunded',
  'checked_in',
  'ticket_class_id',
  'ticket_class_name',
  'quantity',
  'buyer_name',
  'first_name',
  'last_name',
  'email',
  'base_price',
  'eventbrite_fee',
  'payment_fee',
  'tax',
  'gross',
  'currency',
  'barcode',
  'team_id',
  'team_name',
  'affiliate',
  'answers_json',
  'last_synced_at',
];

function requiredEnv(name: string): string {
  const value = process.env[name];

  if (!value) {
    throw new Error(`Missing required environment variable: ${name}`);
  }

  return value;
}

function moneyToNumber(money?: EventbriteMoney): number {
  if (!money) return 0;

  if (
    typeof money.major_value === 'string' &&
    money.major_value.trim() !== ''
  ) {
    return Number(money.major_value);
  }

  if (typeof money.value === 'number') {
    return money.value / 100;
  }

  return 0;
}

function getCurrency(attendee: EventbriteAttendee): string {
  return (
    attendee.costs?.gross?.currency ||
    attendee.costs?.base_price?.currency ||
    attendee.costs?.eventbrite_fee?.currency ||
    ''
  );
}

function attendeeToRow(
  attendee: EventbriteAttendee,
  eventId: string,
  syncedAt: string,
): SheetRow {
  return [
    attendee.id,
    eventId,
    attendee.order_id || '',
    attendee.created || '',
    attendee.changed || '',
    attendee.status || '',
    Boolean(attendee.cancelled),
    Boolean(attendee.refunded),
    Boolean(attendee.checked_in),
    attendee.ticket_class_id || '',
    attendee.ticket_class_name || '',
    attendee.quantity || 1,
    attendee.profile?.name || '',
    attendee.profile?.first_name || '',
    attendee.profile?.last_name || '',
    attendee.profile?.email || '',
    moneyToNumber(attendee.costs?.base_price),
    moneyToNumber(attendee.costs?.eventbrite_fee),
    moneyToNumber(attendee.costs?.payment_fee),
    moneyToNumber(attendee.costs?.tax),
    moneyToNumber(attendee.costs?.gross),
    getCurrency(attendee),
    attendee.barcode || '',
    attendee.team?.id || '',
    attendee.team?.name || '',
    attendee.affiliate || '',
    attendee.answers ? JSON.stringify(attendee.answers) : '',
    syncedAt,
  ];
}

async function fetchAllAttendees(
  eventId: string,
  token: string,
): Promise<EventbriteAttendee[]> {
  const attendees: EventbriteAttendee[] = [];
  let continuation: string | undefined;

  do {
    const url = new URL(
      `https://www.eventbriteapi.com/v3/events/${eventId}/attendees/`,
    );

    if (continuation) {
      url.searchParams.set('continuation', continuation);
    }

    const response = await fetch(url, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/json',
      },
    });

    if (!response.ok) {
      const errorBody = await response.text();
      throw new Error(
        `Eventbrite attendee fetch failed: ${response.status} ${response.statusText} ${errorBody}`,
      );
    }

    const data = (await response.json()) as EventbriteAttendeesResponse;
    attendees.push(...(data.attendees || []));

    continuation = data.pagination?.has_more_items
      ? data.pagination.continuation
      : undefined;
  } while (continuation);

  return attendees;
}

async function getSheetsClient() {
  const clientEmail = requiredEnv('GOOGLE_SERVICE_ACCOUNT_EMAIL');
  const privateKey = requiredEnv('GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY').replace(
    /\\n/g,
    '\n',
  );

  const auth = new google.auth.JWT({
    email: clientEmail,
    key: privateKey,
    scopes: ['https://www.googleapis.com/auth/spreadsheets'],
  });

  await auth.authorize();

  return google.sheets({ version: 'v4', auth });
}

async function ensureSheetExists(
  spreadsheetId: string,
  sheetName: string,
): Promise<void> {
  const sheets = await getSheetsClient();
  const spreadsheet = await sheets.spreadsheets.get({ spreadsheetId });
  const exists = spreadsheet.data.sheets?.some(
    (sheet) => sheet.properties?.title === sheetName,
  );

  if (exists) return;

  await sheets.spreadsheets.batchUpdate({
    spreadsheetId,
    requestBody: {
      requests: [
        {
          addSheet: {
            properties: {
              title: sheetName,
            },
          },
        },
      ],
    },
  });
}

async function readRawAttendeeRows(spreadsheetId: string): Promise<string[][]> {
  const sheets = await getSheetsClient();
  const response = await sheets.spreadsheets.values.get({
    spreadsheetId,
    range: `${RAW_ATTENDEES_SHEET_NAME}!A:AB`,
  });

  return (response.data.values || []) as string[][];
}

async function upsertRawAttendees(
  spreadsheetId: string,
  rows: SheetRow[],
): Promise<{ inserted: number; updated: number }> {
  await ensureSheetExists(spreadsheetId, RAW_ATTENDEES_SHEET_NAME);

  const sheets = await getSheetsClient();
  const existingRows = await readRawAttendeeRows(spreadsheetId);
  const hasHeaders =
    existingRows.length > 0 &&
    existingRows[0]?.[0] === RAW_ATTENDEES_HEADERS[0];
  const dataRows = hasHeaders ? existingRows.slice(1) : existingRows;
  const attendeeIdToIndex = new Map<string, number>();

  dataRows.forEach((row, index) => {
    const attendeeId = row[0];
    if (attendeeId) {
      attendeeIdToIndex.set(attendeeId, index);
    }
  });

  let inserted = 0;
  let updated = 0;

  for (const row of rows) {
    const attendeeId = String(row[0]);
    const existingIndex = attendeeIdToIndex.get(attendeeId);

    if (existingIndex === undefined) {
      dataRows.push(row.map(String));
      attendeeIdToIndex.set(attendeeId, dataRows.length - 1);
      inserted += 1;
    } else {
      dataRows[existingIndex] = row.map(String);
      updated += 1;
    }
  }

  await sheets.spreadsheets.values.clear({
    spreadsheetId,
    range: `${RAW_ATTENDEES_SHEET_NAME}!A:AB`,
  });

  await sheets.spreadsheets.values.update({
    spreadsheetId,
    range: `${RAW_ATTENDEES_SHEET_NAME}!A1`,
    valueInputOption: 'USER_ENTERED',
    requestBody: {
      values: [RAW_ATTENDEES_HEADERS, ...dataRows],
    },
  });

  return { inserted, updated };
}

async function appendSyncLog(
  spreadsheetId: string,
  values: {
    status: 'success' | 'error';
    startedAt: string;
    finishedAt: string;
    source: string;
    attendeesFetched?: number;
    inserted?: number;
    updated?: number;
    message?: string;
  },
): Promise<void> {
  await ensureSheetExists(spreadsheetId, SYNC_LOG_SHEET_NAME);

  const sheets = await getSheetsClient();
  const existing = await sheets.spreadsheets.values.get({
    spreadsheetId,
    range: `${SYNC_LOG_SHEET_NAME}!A:H`,
  });

  const hasHeaders = (existing.data.values || []).length > 0;

  if (!hasHeaders) {
    await sheets.spreadsheets.values.update({
      spreadsheetId,
      range: `${SYNC_LOG_SHEET_NAME}!A1`,
      valueInputOption: 'USER_ENTERED',
      requestBody: {
        values: [
          [
            'started_at',
            'finished_at',
            'status',
            'source',
            'attendees_fetched',
            'inserted',
            'updated',
            'message',
          ],
        ],
      },
    });
  }

  await sheets.spreadsheets.values.append({
    spreadsheetId,
    range: `${SYNC_LOG_SHEET_NAME}!A:H`,
    valueInputOption: 'USER_ENTERED',
    insertDataOption: 'INSERT_ROWS',
    requestBody: {
      values: [
        [
          values.startedAt,
          values.finishedAt,
          values.status,
          values.source,
          values.attendeesFetched ?? '',
          values.inserted ?? '',
          values.updated ?? '',
          values.message ?? '',
        ],
      ],
    },
  });
}

export async function run(input: AutomationInput) {
  const startedAt = new Date().toISOString();
  const eventbriteToken = requiredEnv('EVENTBRITE_PRIVATE_TOKEN');
  const eventId = requiredEnv('ROCKLIN_BREWFEST_EVENTBRITE_EVENT_ID');
  const spreadsheetId = requiredEnv('ROCKLIN_BREWFEST_GOOGLE_SHEET_ID');

  try {
    console.log(
      `[rocklin-brewfest-eventbrite] Fetching attendees for event ${eventId}`,
    );

    const attendees = await fetchAllAttendees(eventId, eventbriteToken);
    const syncedAt = new Date().toISOString();
    const rows = attendees.map((attendee) =>
      attendeeToRow(attendee, eventId, syncedAt),
    );
    const { inserted, updated } = await upsertRawAttendees(spreadsheetId, rows);

    const finishedAt = new Date().toISOString();

    await appendSyncLog(spreadsheetId, {
      status: 'success',
      startedAt,
      finishedAt,
      source: input.source,
      attendeesFetched: attendees.length,
      inserted,
      updated,
      message: 'Eventbrite attendee sync completed',
    });

    return {
      success: true,
      message: 'Rocklin Brewfest Eventbrite attendee sync completed',
      attendeesFetched: attendees.length,
      inserted,
      updated,
    };
  } catch (error) {
    const finishedAt = new Date().toISOString();
    const message = error instanceof Error ? error.message : String(error);

    try {
      await appendSyncLog(spreadsheetId, {
        status: 'error',
        startedAt,
        finishedAt,
        source: input.source,
        message,
      });
    } catch (logError) {
      console.error(
        '[rocklin-brewfest-eventbrite] Failed to write sync error log',
        logError,
      );
    }

    throw error;
  }
}
