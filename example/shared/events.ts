import { createStore } from './store';

/** The last three things the guards reported, newest first. Shown on every screen. */
export const events = createStore<string[]>([]);

export const logEvent = (text: string) => events.set([text, ...events.get()].slice(0, 3));
export const clearEvents = () => events.set([]);
