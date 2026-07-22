export type MailAddress = { name?: string; address?: string };

export type MailRecord = {
  id: string;
  folderPath: string;
  subject?: string;
  from?: MailAddress;
  to: MailAddress[];
  cc: MailAddress[];
  bcc: MailAddress[];
  sentAt?: string;
  receivedAt?: string;
  hasAttachments: boolean;
  attachmentNames: string[];
  conversationId?: string;
};

