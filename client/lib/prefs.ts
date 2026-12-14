/** Small per-device preferences (localStorage). Never throws: private browsing and full storage just mean "no memory". */
import { useCallback, useState } from 'react';

const read = (key: string): string | null => { try { return window.localStorage.getItem(key); } catch { return null; } };
const write = (key: string, value: string) => { try { window.localStorage.setItem(key, value); } catch { /* not remembered */ } };

/** The sharing choice last saved for one kind of entry; for code that is not a hook (event handlers, initial state). */
export const privacyDefault = (kind: string): boolean => read(`dc:privacy:${kind}`) === '1';
export const rememberPrivacy = (kind: string, isPrivate: boolean) => write(`dc:privacy:${kind}`, isPrivate ? '1' : '0');

/**
 * A sharing default that remembers the last choice for one kind of entry ("journal", "rating:energy", "action").
 * Returns [isPrivate, set]; `set` updates the form and the remembered choice together.
 */
export function usePrivacyDefault(kind: string, fallback = false): [boolean, (v: boolean) => void] {
  const key = `dc:privacy:${kind}`;
  const [value, setValue] = useState(() => { const v = read(key); return v == null ? fallback : v === '1'; });
  const set = useCallback((v: boolean) => { setValue(v); write(key, v ? '1' : '0'); }, [key]);
  return [value, set];
}

/** One remembered choice among a few (a sort order, a view); anything else stored reads as `fallback`. */
export function useRememberedChoice<T extends string>(key: string, options: readonly T[], fallback: T): [T, (v: T) => void] {
  const storeKey = `dc:choice:${key}`;
  const [value, setValue] = useState<T>(() => { const v = read(storeKey); return v != null && (options as readonly string[]).includes(v) ? (v as T) : fallback; });
  const set = useCallback((v: T) => { setValue(v); write(storeKey, v); }, [storeKey]);
  return [value, set];
}
