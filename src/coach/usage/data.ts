import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/adapters/supabase';

// Off the ['coach'] key: the roster's pulses are about clients, and these figures aren't.
export const USAGE_KEY = ['coach-usage'] as const;

export type Usage = {
  databaseBytes: number;
  storageBytes: number;
  emailsToday: number;
  emailsMonth: number;
  callsToday: number;
  callsMonth: number;
  /** The first day anything was counted, or null if nothing has been. */
  countedSince: string | null;
};

type Row = {
  database_bytes: number;
  storage_bytes: number;
  emails_today: number;
  emails_month: number;
  calls_today: number;
  calls_month: number;
  counted_since: string | null;
};

export class UsageFailed extends Error {
  constructor() {
    super('Usage: couldn’t load the figures');
    this.name = 'UsageFailed';
  }
}

/** The project's figures (usage_summary: a coach at AAL2 only), fresh each time the page opens. */
export function useUsage() {
  return useQuery({
    queryKey: USAGE_KEY,
    staleTime: 0,
    queryFn: async (): Promise<Usage> => {
      const sb = await supabase();
      const { data, error } = await sb.rpc('usage_summary').single<Row>();
      if (error) throw new UsageFailed();
      return {
        databaseBytes: data.database_bytes,
        storageBytes: data.storage_bytes,
        emailsToday: data.emails_today,
        emailsMonth: data.emails_month,
        callsToday: data.calls_today,
        callsMonth: data.calls_month,
        countedSince: data.counted_since,
      };
    },
  });
}

export const DOWNLOADS_KEY = ['coach-downloads'] as const;

/** This month's downloads, estimated from the files the app signed (DECISIONS 2026-12-30). */
export type Downloads = {
  /** Bytes, rounded up to whole MiB. */
  bytes: number;
  files: number;
  /** The first day a download was counted, or null if none has been. */
  countedSince: string | null;
};

/** The estimate (download_summary: a coach at AAL2 only), fresh each time the page opens. */
export function useDownloads() {
  return useQuery({
    queryKey: DOWNLOADS_KEY,
    staleTime: 0,
    retry: 1,
    queryFn: async (): Promise<Downloads> => {
      const sb = await supabase();
      const { data, error } = await sb.rpc('download_summary').single<{
        downloads_month: number | string;
        files_month: number | string;
        counted_since: string | null;
      }>();
      if (error) throw new UsageFailed();
      return {
        bytes: Number(data.downloads_month),
        files: Number(data.files_month),
        countedSince: data.counted_since,
      };
    },
  });
}
