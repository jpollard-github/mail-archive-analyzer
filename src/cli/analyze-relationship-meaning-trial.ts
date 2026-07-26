import { relative } from 'node:path';
import { analyzeRelationshipMeaningTrial } from '../analysis/relationship-meaning-trial.js';
import { writeRelationshipMeaningTrialReports } from '../reporting/relationship-meaning-trial-report.js';

function valuesFor(name: string): string[] {
  const values: string[] = [];
  for (let index = 2; index < process.argv.length; index += 1) {
    if (process.argv[index] === name) {
      const value = process.argv[index + 1];
      if (!value || value.startsWith('--')) throw new Error(`${name} requires a value.`);
      values.push(value);
      index += 1;
    }
  }
  return values;
}

function valueFor(name: string): string {
  const values = valuesFor(name);
  if (values.length !== 1) throw new Error(`${name} must be supplied exactly once.`);
  return values[0] as string;
}

const relationshipAAddresses = valuesFor('--relationship-a-address');
const relationshipBAddresses = valuesFor('--relationship-b-address');
if (relationshipAAddresses.length === 0 || relationshipBAddresses.length === 0) {
  throw new Error(
    'Usage: questions relationship-meaning-trial '
    + '--context-json-sha256 <sha256> --context-summary-sha256 <sha256> '
    + '--relationship-a-address <exact-address> '
    + '--relationship-b-address <exact-address> [--relationship-b-address <exact-address> ...]',
  );
}

const result = await analyzeRelationshipMeaningTrial({
  expectedContextJsonSha256: valueFor('--context-json-sha256'),
  expectedContextSummarySha256: valueFor('--context-summary-sha256'),
  relationshipAAddresses,
  relationshipBAddresses,
});
const report = await writeRelationshipMeaningTrialReports(result);
console.log(JSON.stringify({
  outputDirectory: relative(process.cwd(), report.outputDirectory),
  firstFile: relative(process.cwd(), `${report.outputDirectory}/overview.html`),
  relationshipCounts: [
    {
      qualifyingAuthoredMessages: result.relationshipA.counts.qualifyingAuthoredMessages,
      sent: result.relationshipA.counts.sent,
      received: result.relationshipA.counts.received,
    },
    {
      qualifyingAuthoredMessages: result.relationshipB.counts.qualifyingAuthoredMessages,
      sent: result.relationshipB.counts.sent,
      received: result.relationshipB.counts.received,
    },
  ],
  wordCounts: report.wordCounts,
  packetPath: relative(process.cwd(), report.packetPath),
  packetSizeBytes: report.packetSizeBytes,
  packetEntryCount: report.packetEntryCount,
  sourceArchivesRead: false,
  contactsPayloadsRead: false,
  calendarPayloadsRead: false,
  financialRecordsRead: false,
  attachmentMetadataRead: false,
  attachmentBinariesRead: false,
  externalServicesUsed: false,
}));
