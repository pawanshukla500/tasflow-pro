let realtimeChannelSeq = 0;

/**
 * Generates a unique Supabase Realtime channel name per subscription mount.
 * Prevents `@supabase/supabase-js` v2 from returning an already-subscribed
 * channel when sibling hooks/components mount or re-mount on the same topic
 * (which throws "cannot add `postgres_changes` callbacks ... after `subscribe()`").
 */
export function uniqueRealtimeChannelName(base: string): string {
  realtimeChannelSeq += 1;
  return `${base}-${realtimeChannelSeq}`;
}
