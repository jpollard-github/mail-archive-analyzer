export type MessageTimestamp = {
  value: string;
  year?: number;
  timezone: 'explicit-offset' | 'unknown';
};

export type MessageMetadataRecord = {
  sourceEntryPath: string;
  folderPath: string;
  sourceMessageNumber: number;
  messageId?: string;
  sentAt?: MessageTimestamp;
  parseStatus: 'complete' | 'partial' | 'failed';
  warnings: string[];
};

export type YearSummary = {
  totalRecords: number;
  recordsWithYear: number;
  recordsWithoutYear: number;
  recordsWithInvalidYear: number;
  earliestYear?: number;
  latestYear?: number;
  invalidYears: Array<{ year: number; messageCount: number }>;
  years: Array<{
    year: number;
    messageCount: number;
    folders: Array<{ path: string; messageCount: number }>;
  }>;
};

