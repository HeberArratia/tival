/** Google Calendar API v3 — evento (hangoutLink / conferenceId / attendees). */

export type CalendarEventAttendee = {
  email: string;
  responseStatus?: string;
  organizer?: boolean;
  self?: boolean;
};

export type CalendarEventMeet = {
  id: string;
  hangoutLink: string | null;
  conferenceId: string | null;
  summary: string | null;
  location: string | null;
  attendees: CalendarEventAttendee[];
};

type CalendarEventRaw = {
  id?: string;
  hangoutLink?: string;
  summary?: string;
  location?: string;
  attendees?: CalendarEventAttendee[];
  conferenceData?: {
    conferenceId?: string;
    entryPoints?: Array<{ entryPointType?: string; uri?: string }>;
  };
  error?: { message?: string; code?: number };
};

function mapCalendarEvent(data: CalendarEventRaw): CalendarEventMeet {
  const fromEntry =
    data.conferenceData?.entryPoints?.find((e) => e.entryPointType === "video")
      ?.uri ?? null;
  const hangoutLink = data.hangoutLink || fromEntry || null;
  const conferenceId =
    data.conferenceData?.conferenceId ||
    meetCodeFromUrl(hangoutLink) ||
    null;

  return {
    id: data.id!,
    hangoutLink,
    conferenceId,
    summary: data.summary ?? null,
    location: data.location ?? null,
    attendees: (data.attendees ?? []).filter(
      (a): a is CalendarEventAttendee => Boolean(a?.email)
    ),
  };
}

function calendarEventUrl(eventId: string, calendarId?: string) {
  const cal = encodeURIComponent(calendarId || "primary");
  const ev = encodeURIComponent(eventId);
  return `https://www.googleapis.com/calendar/v3/calendars/${cal}/events/${ev}`;
}

export async function fetchCalendarEventMeet(input: {
  accessToken: string;
  eventId: string;
  calendarId?: string;
}): Promise<
  | { ok: true; event: CalendarEventMeet }
  | { ok: false; error: string; status?: number }
> {
  const url = calendarEventUrl(input.eventId, input.calendarId);

  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${input.accessToken}` },
  });

  const data = (await res.json()) as CalendarEventRaw;

  if (!res.ok || !data.id) {
    return {
      ok: false,
      status: res.status,
      error: data.error?.message || `calendar_event_${res.status}`,
    };
  }

  return { ok: true, event: mapCalendarEvent(data) };
}

/**
 * Cancela / borra el evento (y el Meet asociado).
 * sendUpdates=all notifica a los invitados.
 */
export async function deleteCalendarEvent(input: {
  accessToken: string;
  eventId: string;
  calendarId?: string;
}): Promise<{ ok: true } | { ok: false; error: string; status?: number }> {
  const url = `${calendarEventUrl(input.eventId, input.calendarId)}?sendUpdates=all`;
  const res = await fetch(url, {
    method: "DELETE",
    headers: { Authorization: `Bearer ${input.accessToken}` },
  });

  // 204 No Content = ok; 410 Gone / 404 = ya no existe.
  if (res.status === 204 || res.status === 404 || res.status === 410) {
    return { ok: true };
  }

  if (!res.ok) {
    const data = (await res.json().catch(() => ({}))) as CalendarEventRaw;
    return {
      ok: false,
      status: res.status,
      error: data.error?.message || `calendar_delete_${res.status}`,
    };
  }

  return { ok: true };
}

/**
 * Invita / quita attendees del evento. No toca organizer.
 * sendUpdates=all notifica a los invitados.
 */
export async function patchCalendarEventAttendees(input: {
  accessToken: string;
  eventId: string;
  calendarId?: string;
  addEmails?: string[];
  removeEmails?: string[];
}): Promise<
  | { ok: true; event: CalendarEventMeet; added: string[]; removed: string[] }
  | { ok: false; error: string; status?: number }
> {
  const fetched = await fetchCalendarEventMeet(input);
  if (!fetched.ok) return fetched;

  const normalize = (e: string) => e.trim().toLowerCase();
  const removeSet = new Set((input.removeEmails ?? []).map(normalize).filter(Boolean));
  const addList = (input.addEmails ?? [])
    .map(normalize)
    .filter((e) => e && !removeSet.has(e));

  const existing = fetched.event.attendees;
  const kept = existing.filter((a) => !removeSet.has(normalize(a.email)));
  const keptEmails = new Set(kept.map((a) => normalize(a.email)));

  const toAdd = addList.filter((e) => !keptEmails.has(e));
  const removed = existing
    .filter((a) => removeSet.has(normalize(a.email)))
    .map((a) => normalize(a.email));

  if (toAdd.length === 0 && removed.length === 0) {
    return {
      ok: true,
      event: fetched.event,
      added: [],
      removed: [],
    };
  }

  const attendees = [
    ...kept.map((a) => ({ email: a.email })),
    ...toAdd.map((email) => ({ email })),
  ];

  const url = `${calendarEventUrl(input.eventId, input.calendarId)}?sendUpdates=all`;
  const res = await fetch(url, {
    method: "PATCH",
    headers: {
      Authorization: `Bearer ${input.accessToken}`,
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    body: JSON.stringify({ attendees }),
  });

  const data = (await res.json()) as CalendarEventRaw;
  if (!res.ok || !data.id) {
    return {
      ok: false,
      status: res.status,
      error: data.error?.message || `calendar_patch_${res.status}`,
    };
  }

  return {
    ok: true,
    event: mapCalendarEvent(data),
    added: toAdd,
    removed,
  };
}

export function meetCodeFromUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  const m = String(url).match(
    /meet\.google\.com\/([a-z0-9]{3}-[a-z0-9]{4}-[a-z0-9]{3})/i
  );
  return m ? m[1].toLowerCase() : null;
}

export type BusyInterval = { start: Date; end: Date };

type CalendarListEventRaw = {
  id?: string;
  status?: string;
  start?: { dateTime?: string; date?: string };
  end?: { dateTime?: string; date?: string };
  error?: { message?: string; code?: number };
};

/**
 * Busy vía events.list (scope calendar.events; no requiere freebusy).
 * Incluye all-day y eventos timed; ignora cancelled.
 */
export async function listBusyIntervals(input: {
  accessToken: string;
  timeMin: Date;
  timeMax: Date;
  calendarId?: string;
}): Promise<
  | { ok: true; busy: BusyInterval[] }
  | { ok: false; error: string; status?: number }
> {
  const cal = encodeURIComponent(input.calendarId || "primary");
  const busy: BusyInterval[] = [];
  let pageToken: string | undefined;

  do {
    const params = new URLSearchParams({
      timeMin: input.timeMin.toISOString(),
      timeMax: input.timeMax.toISOString(),
      singleEvents: "true",
      orderBy: "startTime",
      maxResults: "250",
      fields: "items(id,status,start,end),nextPageToken",
    });
    if (pageToken) params.set("pageToken", pageToken);

    const res = await fetch(
      `https://www.googleapis.com/calendar/v3/calendars/${cal}/events?${params}`,
      { headers: { Authorization: `Bearer ${input.accessToken}` } }
    );
    const data = (await res.json()) as {
      items?: CalendarListEventRaw[];
      nextPageToken?: string;
      error?: { message?: string; code?: number };
    };

    if (!res.ok) {
      return {
        ok: false,
        status: res.status,
        error: data.error?.message || `calendar_list_${res.status}`,
      };
    }

    for (const item of data.items ?? []) {
      if (item.status === "cancelled") continue;
      const startRaw = item.start?.dateTime || item.start?.date;
      const endRaw = item.end?.dateTime || item.end?.date;
      if (!startRaw || !endRaw) continue;
      const start = new Date(startRaw);
      const end = new Date(endRaw);
      if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) continue;
      if (end <= start) continue;
      busy.push({ start, end });
    }

    pageToken = data.nextPageToken;
  } while (pageToken);

  return { ok: true, busy };
}

export type CreateCalendarEventWithMeetInput = {
  accessToken: string;
  calendarId?: string;
  summary: string;
  description?: string;
  start: Date;
  end: Date;
  timeZone: string;
  attendeeEmails?: string[];
  /** UUID estable para conferenceData.createRequest.requestId */
  conferenceRequestId: string;
};

/**
 * Crea evento + Google Meet (conferenceDataVersion=1).
 */
export async function createCalendarEventWithMeet(
  input: CreateCalendarEventWithMeetInput
): Promise<
  | { ok: true; event: CalendarEventMeet }
  | { ok: false; error: string; status?: number }
> {
  const cal = encodeURIComponent(input.calendarId || "primary");
  const attendees = (input.attendeeEmails ?? [])
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean)
    .map((email) => ({ email }));

  const res = await fetch(
    `https://www.googleapis.com/calendar/v3/calendars/${cal}/events?conferenceDataVersion=1&sendUpdates=all`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${input.accessToken}`,
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify({
        summary: input.summary,
        description: input.description || undefined,
        start: {
          dateTime: input.start.toISOString(),
          timeZone: input.timeZone,
        },
        end: {
          dateTime: input.end.toISOString(),
          timeZone: input.timeZone,
        },
        attendees: attendees.length ? attendees : undefined,
        conferenceData: {
          createRequest: {
            requestId: input.conferenceRequestId,
            conferenceSolutionKey: { type: "hangoutsMeet" },
          },
        },
      }),
    }
  );

  const data = (await res.json()) as CalendarEventRaw;
  if (!res.ok || !data.id) {
    return {
      ok: false,
      status: res.status,
      error: data.error?.message || `calendar_create_${res.status}`,
    };
  }

  return { ok: true, event: mapCalendarEvent(data) };
}
