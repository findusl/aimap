export const operations = {
  id: 'operations',
  displayName: 'European Operations and Customer Support Shared Mailbox',
  serverAddress: 'imap.european-operations.customer-support.example.org',
  port: 993,
  security: 'implicitTls',
  useLogin: true,
  username: 'operations',
  status: 'connected',
  hasStoredPassword: true,
  dryRun: true,
};

export const support = {
  ...operations,
  id: 'support',
  displayName: 'IT Service Desk',
  serverAddress: 'imap.service-desk.example.org',
  username: 'support',
  status: 'reconnecting',
  dryRun: false,
};

export const facilities = {
  ...operations,
  id: 'facilities',
  displayName: 'Facilities Requests',
  serverAddress: 'imap.facilities.example.org',
  username: 'facilities',
  status: 'notConnected',
  dryRun: false,
  startFailure: {
    code: 'unreachable',
    message: 'The mail server could not be reached. Check the server address and try again.',
  },
};

export const connections = [operations, support, facilities];

export const crowdedOperations = {
  ...operations,
  status: 'notConnected',
  startFailure: facilities.startFailure,
};

export const crowdedConnections = [
  { ...support, status: 'connected' },
  crowdedOperations,
  { ...facilities, startFailure: undefined },
];

const invoiceFolder = 'European Operations/Accounting and Procurement/Supplier Invoices/November 2026';
const travelFolder = 'Work/Travel receipts';
const updatesFolder = 'Work/Updates';

export const rules = [
  {
    id: 'supplier-invoices',
    rule: {
      title: 'File supplier invoices for European Operations and Customer Support',
      position: 1,
      continueAfterMatch: false,
      match: 'all',
      conditions: [{ kind: 'text', field: 'subject', comparison: 'contains', value: 'invoice' }],
      actions: { moveToFolder: invoiceFolder, markAsRead: true },
    },
  },
  {
    id: 'internal-notices',
    rule: {
      title: 'Mark internal notices as read',
      position: 2,
      continueAfterMatch: true,
      match: 'all',
      conditions: [{ kind: 'text', field: 'senderAddress', comparison: 'endsWith', value: '@people.example.org' }],
      actions: { markAsRead: true },
    },
  },
  {
    id: 'weekly-updates',
    rule: {
      title: 'Archive weekly updates',
      position: 3,
      continueAfterMatch: false,
      match: 'all',
      conditions: [{ kind: 'text', field: 'subject', comparison: 'startsWith', value: 'Weekly operations update' }],
      actions: { moveToFolder: updatesFolder },
    },
  },
];

const siteVisit = {
  subject: 'Updated access list for the North Terminal site visit',
  senderAddress: 'site-coordinator@north-terminal.example.org',
  ruleTitle: 'File North Terminal site visit logistics',
  dryRun: false,
};

export const history = [
  {
    subject: 'November invoice for the European Operations and Customer Support shared mailbox',
    senderAddress: 'billing@european-operations.customer-support.example.org',
    ruleTitle: rules[0].rule.title,
    action: 'move',
    destinationFolder: invoiceFolder,
    outcome: 'wouldPerform',
    dryRun: true,
    determinedAt: Date.UTC(2026, 10, 29, 14, 35),
  },
  {
    ...siteVisit,
    action: 'markAsRead',
    outcome: 'skipped',
    reason: 'An earlier move failed.',
    determinedAt: Date.UTC(2026, 10, 29, 9, 20, 2),
  },
  {
    ...siteVisit,
    action: 'move',
    destinationFolder: 'Projects/North Terminal/Site visits',
    outcome: 'failed',
    reason: 'The mail server refused the move.',
    determinedAt: Date.UTC(2026, 10, 29, 9, 20, 1),
  },
  {
    subject: 'Train receipt for November',
    senderAddress: 'receipts@rail.example.org',
    ruleTitle: 'File travel receipts',
    action: 'move',
    destinationFolder: travelFolder,
    outcome: 'alreadyDone',
    reason: 'A matching message was found in the destination folder, and the inbox copy was marked for deletion during confirmation. Check both folders.',
    dryRun: false,
    determinedAt: Date.UTC(2026, 10, 28, 15),
  },
  {
    subject: 'Office hours in December',
    senderAddress: 'people-operations@people.example.org',
    ruleTitle: rules[1].rule.title,
    action: 'markAsRead',
    outcome: 'alreadyDone',
    dryRun: false,
    determinedAt: Date.UTC(2026, 10, 28, 12),
  },
  {
    subject: 'Weekly operations update',
    senderAddress: 'operations-updates@internal.example.org',
    ruleTitle: rules[2].rule.title,
    action: 'move',
    destinationFolder: updatesFolder,
    outcome: 'performed',
    dryRun: false,
    determinedAt: Date.UTC(2026, 10, 27, 15),
  },
];
