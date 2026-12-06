/**
 * The last events, kept on the phone when the app goes to the background and given back at the
 * next start (T-53): a person who is switched away, killed by the system and comes back reports
 * what led up to the problem, not an empty timeline. Events are already redacted when they are
 * recorded, and the file lives in the app's private storage, like the outbox. It is deleted when
 * the session is cleared or the SDK is turned off.
 */

import { MAX_EVENTS, RecordedEvent, type EventBuffer } from './events.ts';
import type { Clock, TextStore } from './ports.ts';

export const SAVED_EVENTS_FILE = 'loop/events.json';
/** Older than this the events are no longer "what just happened": they are dropped. */
export const SAVED_EVENTS_MAX_AGE_MS = 6 * 60 * 60_000;

/** Writes the buffer, or deletes the file when it is empty. Never throws. */
export async function saveEvents(
  storage: TextStore,
  buffer: EventBuffer,
  clock: Clock
): Promise<void> {
  try {
    const events = buffer.snapshot().slice(-MAX_EVENTS);
    if (events.length === 0) return await storage.remove(SAVED_EVENTS_FILE);
    await storage.write(
      SAVED_EVENTS_FILE,
      JSON.stringify({ v: 1, savedAt: clock(), events: events.map((e) => e.toSaved()) })
    );
  } catch {
    // The events stay in memory; a disk that refuses is not the app's problem.
  }
}

/** The saved events that are still recent, oldest first; empty when there are none. Never throws. */
export async function restoreEvents(storage: TextStore, clock: Clock): Promise<RecordedEvent[]> {
  try {
    const text = await storage.read(SAVED_EVENTS_FILE);
    if (text === null) return [];
    const json = JSON.parse(text) as { v?: unknown; savedAt?: unknown; events?: unknown } | null;
    if (typeof json !== 'object' || json === null || json.v !== 1) return [];
    if (
      typeof json.savedAt !== 'number' ||
      !Number.isFinite(json.savedAt) ||
      !Array.isArray(json.events)
    ) {
      return [];
    }
    // A clock moved by hours either way counts as old too.
    if (Math.abs(clock() - json.savedAt) > SAVED_EVENTS_MAX_AGE_MS) return [];
    return json.events
      .map((entry) => RecordedEvent.fromSaved(entry))
      .filter((event): event is RecordedEvent => event !== null)
      .slice(-MAX_EVENTS);
  } catch {
    return [];
  }
}

/** Deletes the file. Never throws. */
export async function clearSavedEvents(storage: TextStore): Promise<void> {
  try {
    await storage.remove(SAVED_EVENTS_FILE);
  } catch {
    // Nothing saved.
  }
}
