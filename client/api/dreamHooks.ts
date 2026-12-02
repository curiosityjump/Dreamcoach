/** Dream Journal writes that did not exist before: adding and removing a dream. */
import type { Dream, DreamInput } from '@shared/types';
import { del, post } from './client';
import { useDreamerMutation, type DreamerRef } from './hooks';

/** Answers `null` when the dreamer saved an Only-me dream while private entries are hidden. */
export const useCreateDream = (id: DreamerRef) => useDreamerMutation<DreamInput, Dream | null>(id, (input) => post(`/dreamers/${id}/dreams`, input));
export const useDeleteDream = (id: DreamerRef) => useDreamerMutation<number, { ok: true }>(id, (dreamId) => del(`/dreamers/${id}/dreams/${dreamId}`));
