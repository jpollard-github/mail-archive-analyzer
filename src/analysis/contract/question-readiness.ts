import type {
  AnalysisBaselineCounts,
  InputInventoryEntry,
  QuestionReadinessAssessment,
} from './model.js';

const compareText = (left: string, right: string): number =>
  left < right ? -1 : left > right ? 1 : 0;
const sortedUnique = (values: string[]): string[] => [...new Set(values)].sort(compareText);

export function isInventoryEntryAvailable(row: InputInventoryEntry | undefined): boolean {
  return row !== undefined
    && row.exists
    && row.regularFile
    && !row.symbolicLink
    && !row.suitabilityReasonCodes.some((code) =>
      code === 'required-input-missing'
      || code === 'required-schema-field-missing'
      || code === 'schema-inventory-failed');
}

type AssessmentOptions = {
  questionId: number;
  title: string;
  status: QuestionReadinessAssessment['status'];
  required: string[];
  optional?: string[];
  deterministic?: boolean;
  authoredText?: boolean;
  thread?: {
    available: boolean;
    canonicality: 'canonical' | 'noncanonical';
    permittedUse: 'canonical-sequence' | 'bounded-secondary';
  };
  folderLabels?: boolean;
  unavailableSubdimensions?: string[];
  reasonCodes?: string[];
  technicalNote: string;
};

export function assessQuestionReadiness(
  inventory: InputInventoryEntry[],
  counts: AnalysisBaselineCounts,
): QuestionReadinessAssessment[] {
  const byId = new Map(inventory.map((row) => [row.contractId, row]));
  const available = (id: string): boolean => isInventoryEntryAvailable(byId.get(id));
  const exactMailbox = available('mailbox-entities') && available('mailbox-summary');
  const folderLabels = available('outlook-directed-messages')
    && available('gmail-directed-messages')
    && available('mailbox-entities');
  const explicitMap = available('explicit-private-person-map')
    && counts.authoritativeManualMapMailboxEntities > 0;
  const fragmentation = available('phase5b-alias-signals');
  const risk = available('mailbox-entities');
  const segmentation = available('outlook-message-content')
    && available('gmail-message-content')
    && available('segmentation-validation');
  const threadAvailable = available('thread-header-evidence')
    && available('thread-header-summary')
    && available('thread-evidence-before-after');

  const make = (options: AssessmentOptions): QuestionReadinessAssessment => {
    const required = sortedUnique(options.required);
    const optional = sortedUnique(options.optional ?? []);
    const availableRequired = required.filter(available);
    const missingRequired = required.filter((id) => !available(id));
    const availableOptional = optional.filter(available);
    const unavailableOptional = optional.filter((id) => !available(id));
    const status = missingRequired.length > 0 ? 'blocked' : options.status;
    const thread = options.thread;
    return {
      questionId: options.questionId,
      title: options.title,
      status,
      requiredContractIds: required,
      optionalEnrichmentContractIds: optional,
      availableRequiredContractIds: availableRequired,
      missingRequiredContractIds: missingRequired,
      availableOptionalContractIds: availableOptional,
      unavailableOptionalContractIds: unavailableOptional,
      unavailableSubdimensions: sortedUnique(options.unavailableSubdimensions ?? []),
      capabilities: {
        deterministicCalculation: options.deterministic ? 'available' : 'unavailable',
        boundedAuthoredText: options.authoredText ? 'available' : 'unavailable',
        threadEvidence: thread === undefined
          ? {
            availability: 'unavailable',
            canonicality: 'not-applicable',
            permittedUse: 'none',
          }
          : {
            availability: thread.available ? 'available' : 'unavailable',
            canonicality: thread.available ? thread.canonicality : 'not-applicable',
            permittedUse: thread.available ? thread.permittedUse : 'none',
          },
        folderOrLabelEvidence: (options.folderLabels ?? folderLabels)
          ? 'available'
          : 'unavailable',
        exactMailboxSourceAlignment: exactMailbox ? 'available' : 'unavailable',
        explicitPersonMap: explicitMap ? 'available' : 'unavailable',
        serviceOrOrganizationRiskEvidence: risk ? 'available' : 'unavailable',
        fragmentationWarning: fragmentation ? 'available' : 'unavailable',
      },
      reasonCodes: sortedUnique([
        ...(options.reasonCodes ?? []),
        ...(missingRequired.length > 0 ? ['required-input-missing-or-unsuitable'] : []),
      ]),
      technicalNote: options.technicalNote,
    };
  };

  return [
    make({
      questionId: 1,
      title: 'Sustained reciprocal mailbox correspondents',
      status: 'ready',
      required: ['mailbox-entities', 'outlook-directed-messages', 'gmail-directed-messages'],
      deterministic: true,
      technicalNote: 'Source-scoped counts and active months support deterministic mailbox-level eligibility and ordering.',
    }),
    make({
      questionId: 2,
      title: 'Fades, cliffs, gaps, and revivals',
      status: 'ready',
      required: [
        'mailbox-entities', 'outlook-directed-messages', 'gmail-directed-messages',
        'outlook-message-index', 'gmail-message-index',
      ],
      deterministic: true,
      technicalNote: 'Preserved calendar parts and coverage support deterministic activity patterns with archive-boundary cautions.',
    }),
    make({
      questionId: 3,
      title: 'Exact Friends-folder observations',
      status: 'ready',
      required: ['mailbox-entities', 'outlook-directed-messages'],
      deterministic: true,
      folderLabels,
      technicalNote: 'Terminal-folder exact matching is supportable at mailbox level and makes no relationship claim.',
    }),
    make({
      questionId: 4,
      title: 'Recurring exact folder and label contexts',
      status: 'ready',
      required: ['mailbox-entities', 'outlook-directed-messages', 'gmail-directed-messages'],
      optional: ['explicit-private-person-map'],
      deterministic: true,
      folderLabels,
      unavailableSubdimensions: explicitMap ? [] : ['explicit-mapped-person-participation'],
      reasonCodes: ['life-chapter-interpretation-prohibited'],
      technicalNote: 'Exact recurring mailbox contexts are ready; person-mapped participation is optional and life-chapter interpretation remains prohibited.',
    }),
    make({
      questionId: 5,
      title: 'Gmail transition from 2016 through 2019',
      status: 'partial',
      required: ['gmail-directed-messages', 'gmail-message-index', 'mailbox-entities'],
      optional: ['explicit-private-person-map'],
      deterministic: true,
      folderLabels,
      unavailableSubdimensions: [
        ...(!explicitMap ? ['explicit-mapped-person-participation'] : []),
        'incoming-and-outgoing-human-risk-filtered-submetrics',
      ],
      reasonCodes: ['generic-contact-risk-provenance-incomplete'],
      technicalNote: 'Mailbox, year, label, and direction metrics are available; risk-filtered human submetrics lack complete deterministic provenance.',
    }),
    make({
      questionId: 6,
      title: 'Bounded authored-text behavioral evidence',
      status: segmentation ? 'partial' : 'blocked',
      required: [
        'outlook-message-content', 'gmail-message-content', 'segmentation-validation',
        'identity-evidence', 'mailbox-entities',
      ],
      authoredText: segmentation,
      unavailableSubdimensions: ['legal-block-and-service-prose-exclusion'],
      reasonCodes: [
        'legal-block-and-service-prose-exclusion-not-fail-closed',
        'bounded-text-analysis-not-started',
      ],
      technicalNote: 'Authored spans exist, but legal blocks and service prose cannot yet be excluded fail-closed.',
    }),
    make({
      questionId: 7,
      title: 'Initiation and follow-up asymmetry',
      status: segmentation && threadAvailable ? 'partial' : 'blocked',
      required: [
        'outlook-message-index', 'gmail-message-index', 'outlook-message-content',
        'gmail-message-content', 'segmentation-validation', 'thread-header-evidence',
        'thread-header-summary', 'thread-evidence-before-after',
      ],
      authoredText: segmentation,
      thread: {
        available: threadAvailable,
        canonicality: 'noncanonical',
        permittedUse: 'bounded-secondary',
      },
      unavailableSubdimensions: [
        'canonical-conversation-sequences',
        'proven-unanswered-sequence-calculation',
        'legal-block-and-service-prose-exclusion',
      ],
      reasonCodes: [
        'thread-evidence-noncanonical',
        'unanswered-sequence-rule-unproven',
        'legal-block-and-service-prose-exclusion-not-fail-closed',
      ],
      technicalNote: 'Thread evidence is available only as bounded noncanonical secondary evidence; canonical sequence calculations are unavailable.',
    }),
    make({
      questionId: 8,
      title: 'Historical reconnection candidates',
      status: 'partial',
      required: ['correspondence-archaeology', 'mailbox-entities', 'phase5b-alias-signals'],
      deterministic: true,
      unavailableSubdimensions: [
        'explicit-no-contact-boundary',
        'complete-required-risk-taxonomy',
      ],
      reasonCodes: [
        'explicit-no-contact-boundary-unavailable',
        'manual-caution-required',
        'risk-taxonomy-incomplete',
      ],
      technicalNote: 'Mailbox inactivity observations exist, but explicit no-contact boundaries and the complete risk taxonomy are unavailable.',
    }),
    make({
      questionId: 9,
      title: 'Archive-internal surprises',
      status: 'partial',
      required: [
        'correspondence-archaeology',
        'correspondent-atlas-preview',
        'phase5b-alias-signals',
      ],
      unavailableSubdimensions: ['deterministic-surprise-selection', 'bounded-evidence-cards'],
      reasonCodes: ['surprise-selection-rule-unspecified', 'evidence-cards-not-created'],
      technicalNote: 'Existing observations can seed a future rule, but no real-row surprise ranking is specified or executed.',
    }),
    make({
      questionId: 10,
      title: 'Questions the archive cannot answer',
      status: 'ready',
      required: [
        'phase5b-mailbox-first-completion',
        'phase5b-reconciliation',
        'phase5b-alias-signals',
      ],
      deterministic: true,
      technicalNote: 'Technical limitations can be reported without inspecting or ranking private correspondents.',
    }),
  ];
}
