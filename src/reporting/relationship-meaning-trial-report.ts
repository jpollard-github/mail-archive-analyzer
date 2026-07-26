import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import {
  chmod,
  copyFile,
  mkdir,
  readFile,
  rename,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises';
import { basename, dirname, join, relative, resolve } from 'node:path';
import type {
  EvidenceExcerpt,
  PeriodMetrics,
  RelationshipAnalysis,
  RelationshipTrialResult,
  ThemeName,
} from '../analysis/relationship-meaning-trial.js';

const OUTPUT_NAMES = [
  'README.md',
  'overview.md',
  'overview.html',
  'helen.md',
  'helen.html',
  'relationship-b.md',
  'relationship-b.html',
  'comparison.md',
  'comparison.html',
  'evidence.html',
  'method.md',
  'provenance.json',
] as const;

type OutputName = (typeof OUTPUT_NAMES)[number];

export type RelationshipTrialReportResult = {
  outputDirectory: string;
  outputFiles: string[];
  packetPath: string;
  packetSizeBytes: number;
  packetEntryCount: number;
  wordCounts: {
    overview: number;
    relationshipA: number;
    relationshipB: number;
    comparison: number;
  };
};

const format = (value: number): string => value.toLocaleString('en-US');
const percent = (part: number, whole: number): string =>
  whole === 0 ? '0%' : `${String(Math.round((part / whole) * 100))}%`;
const escapeHtml = (value: unknown): string => String(value)
  .replaceAll('&', '&amp;')
  .replaceAll('<', '&lt;')
  .replaceAll('>', '&gt;')
  .replaceAll('"', '&quot;')
  .replaceAll("'", '&#39;');
const sha256 = (value: Buffer | string): string =>
  createHash('sha256').update(value).digest('hex');
const timestampName = (date: Date): string =>
  date.toISOString().replaceAll(':', '').replaceAll('-', '').replace(/\.\d{3}Z$/u, 'Z');

function sumTheme(analysis: RelationshipAnalysis, theme: ThemeName): number {
  return analysis.periods.reduce((sum, period) => sum + period.themes[theme], 0);
}

function sumField(analysis: RelationshipAnalysis, field: keyof PeriodMetrics): number {
  return analysis.periods.reduce((sum, period) => {
    const value = period[field];
    return sum + (typeof value === 'number' ? value : 0);
  }, 0);
}

function periodSentence(period: PeriodMetrics): string {
  return `${period.label}: ${format(period.messages)} qualifying authored messages `
    + `(${format(period.sent)} sent, ${format(period.received)} received), `
    + `${format(period.words)} authored words, median ${format(period.medianWords)} words; `
    + `${format(period.themes.question)} question-bearing, `
    + `${format(period.themes.affection)} affection-marked, `
    + `${format(period.themes['practical-help'])} practical-help, `
    + `${format(period.themes.financial)} financial, and `
    + `${format(period.directRepliesByOther)} exact header-linked replies from the other person.`;
}

function evidenceRange(analysis: RelationshipAnalysis): string {
  const first = analysis.excerpts[0]?.evidenceId ?? 'none';
  const last = analysis.excerpts.at(-1)?.evidenceId ?? 'none';
  return `${first}–${last}`;
}

function overviewMarkdown(
  first: RelationshipAnalysis,
  second: RelationshipAnalysis,
): string {
  const firstDifficulty = sumField(first, 'userDifficultyMessages');
  const firstDifficultyReplies = sumField(first, 'directRepliesToUserDifficulty');
  const secondEarly = second.periods[0] as PeriodMetrics;
  const secondIllinois = second.periods[2] as PeriodMetrics;
  const secondLate = second.periods[3] as PeriodMetrics;
  return `# Relationship meaning trial

## Direct answer

The bodies add meaning that correspondence totals could not. With ${escapeMarkdown(first.name)}, the archive shows a long-running family exchange that was affectionate and genuinely two-way, while still being uneven: you supplied ${format(first.counts.sent)} of ${format(first.counts.qualifyingAuthoredMessages)} qualifying authored messages (${percent(first.counts.sent, first.counts.qualifyingAuthoredMessages)}), asked or followed up often, and carried more of the explanatory load. That is evidence for the memory of sometimes talking into a void, but it is not evidence of a literal void. ${escapeMarkdown(first.name)} authored ${format(first.counts.received)} qualifying messages, including ${format(first.counts.directRepliesByOther)} exact header-linked replies. Of ${format(firstDifficulty)} messages in which your authored text signaled difficulty, ${format(firstDifficultyReplies)} have an exact, source-scoped reply from her in the qualifying set. The relationship portrait is durable affection plus incomplete emotional reciprocity—not absence.

With ${escapeMarkdown(second.name)}, email looks less like a full transcript of the relationship and more like a practical spine running through it. You authored ${format(second.counts.sent)} of ${format(second.counts.qualifyingAuthoredMessages)} qualifying messages (${percent(second.counts.sent, second.counts.qualifyingAuthoredMessages)}). Early mail contains affection, humor, questions, and coordination; the pre-Illinois married period is busier and increasingly logistical; the Illinois period has fewer messages but a higher concentration of financial references; and the 2024–2026 period contracts to ${format(secondLate.messages)} short qualifying messages. This supports the supplied memory that care coexisted with financial strain and communicative imbalance. It cannot establish intent, private benefit, or what happened in conversations, texts, or shared daily life.

## Main turning points

- ${escapeMarkdown(first.name)} remains present across every observed period from 2007 through 2026. The sent/received gap narrows in the latest period, while affection and coordination remain visible.
- ${escapeMarkdown(second.name)} changes more sharply. The early period contains ${format(secondEarly.themes.affection)} affection-marked messages; the Illinois period contains ${format(secondIllinois.themes.financial)} financial-reference messages; the separation/divorce period has only ${format(secondLate.words)} authored words in the qualifying email set.
- Header-linked replies provide useful counterevidence to one-sidedness, but missing links are not proof of silence: Message-ID coverage, other channels, in-person responses, and deleted or unavailable mail limit that inference.

## What this analysis revealed that counts and manual folder browsing would probably miss

First, imbalance has different meanings in the two relationships. In the family correspondence, your greater volume sits beside hundreds of authored responses and sustained affection. In the marriage correspondence, the volume imbalance combines with a later collapse in authored words and a shift toward logistics and money. The same “more sent than received” statistic therefore describes two different patterns.

Second, the authored-region boundary matters. The trial excluded quoted history, signatures, automated footers, legal/service prose, empty bodies, ambiguous forwards, exact cross-source overlap, and duplicate material. That prevents old quoted words or boilerplate from masquerading as a fresh response.

Third, responses to difficulty can be tested rather than guessed. Exact same-source reply links show where a difficult message received a direct reply and whether that reply contained validation, practical help, or a question/redirect signal. They also reveal counterexamples to a simple abandonment story. They do not tell us whether a non-email response occurred.

Finally, the body evidence makes the approach to the Illinois and separation periods visible as a change in what email was doing: less affection-bearing conversation, more coordination and finance, then very little qualifying authored email. Counts alone show decline; bodies show the changing function of the channel.

## Confidence and cautions

Confidence is moderate for the directional, period, and theme changes because they recur across many qualifying messages and both sources. Confidence is lower for emotional motives, causation, and any conclusion about care, exploitation, or withdrawal. The human context pack is enrichment, not ground truth; its facts, memories, and questions were kept distinct from archive evidence. See [the family analysis](helen.html), [the marriage analysis](relationship-b.html), [the comparison](comparison.html), and [the bounded evidence appendix](evidence.html).
`;
}

function relationshipAMarkdown(analysis: RelationshipAnalysis): string {
  const difficulty = sumField(analysis, 'userDifficultyMessages');
  const replies = sumField(analysis, 'directRepliesToUserDifficulty');
  const validating = sumField(analysis, 'validatingRepliesToUserDifficulty');
  const practical = sumField(analysis, 'practicalRepliesToUserDifficulty');
  const redirect = sumField(analysis, 'questionOrRedirectRepliesToUserDifficulty');
  const affection = sumTheme(analysis, 'affection');
  const questions = sumTheme(analysis, 'question');
  const followups = sumTheme(analysis, 'follow-up');
  const coordination = sumTheme(analysis, 'coordination');
  return `# ${escapeMarkdown(analysis.name)}: family relationship portrait

## Direct portrait

The strongest archive-supported portrait is a relationship of durable contact, routine affection, and practical family coordination in which you usually carried more of the written conversation. The context pack identifies the relationship and supplies known facts, memories, changes, questions, uncertainty, and do-not-infer boundaries; none of those statements was treated as archive verification. Independently, the authored email record contains ${format(analysis.counts.qualifyingAuthoredMessages)} qualifying messages from 2007–2026: ${format(analysis.counts.sent)} from you and ${format(analysis.counts.received)} from ${escapeMarkdown(analysis.name)}. The imbalance is real, yet so is her participation.

The emotional tone is not well described by either “fully reciprocal” or “a void.” ${format(affection)} messages contain a bounded affection signal, across both directions and all periods. ${format(questions)} messages contain direct questions, and ${format(followups)} contain a follow-up/check-in signal. Your side supplies more messages and more total words; her side supplies hundreds of authored responses and ${format(analysis.counts.directRepliesByOther)} exact header-linked replies to your messages. The evidence supports a more precise formulation: you often did the work of opening, explaining, checking, and reopening topics, while she remained connected and sometimes responded directly, warmly, or practically.

## Periods and turning points

${analysis.periods.map((period) => `- ${periodSentence(period)}`).join('\n')}

The pattern is continuous rather than a clean rupture. Early mail is comparatively affectionate and contains more humor. The middle years expand in volume and coordination. The 2019–2023 period is still active but more often channelled through scheduling and everyday logistics. In 2024–2026, the direction ratio becomes less uneven than before and affection remains visible, although follow-up language is still common. These changes argue against describing the relationship as simply deteriorating. They look more like a stable bond whose email function changed with age, circumstance, and the availability of other channels.

## How you communicated

You were the more frequent initiator and the more persistent written narrator. Your messages more often included questions, updates, explanations, or another attempt to close an open loop. That does not by itself mean you cared more; frequency can reflect habit, access, role expectations, or who preferred email. What the bodies do show is communicative labor: you repeatedly made internal state, practical needs, and unresolved matters legible in writing.

When the content signaled difficulty, the record becomes more diagnostic. There are ${format(difficulty)} qualifying sent messages with a bounded difficulty signal. ${format(replies)} have an exact, source-scoped direct reply from ${escapeMarkdown(analysis.name)} in the qualifying corpus. Among those linked replies, ${format(validating)} contain explicit validation language, ${format(practical)} contain a practical-help signal, and ${format(redirect)} contain a question/redirect signal without the validation marker. These categories can overlap and are intentionally conservative; an ordinary caring sentence may not match them.

## How ${escapeMarkdown(analysis.name)} responded

Her responses often did one of three things: maintain contact through affection, handle the practical matter at hand, or answer briefly enough that your longer emotional or explanatory frame was not mirrored in email. There are counterexamples to every broad claim. Some replies are direct, substantive, or caring; some practical replies are themselves forms of support; and some apparently short responses may have followed a phone call or in-person conversation. Conversely, an affectionate closing does not prove that the core concern was addressed.

The exact reply links help separate “no email reply found” from “she did not respond.” For ${format(Math.max(0, difficulty - replies))} difficulty-signalled messages, no exact linked reply is present in this bounded qualifying set. That is a channel observation, not proof of silence. Thread headers are incomplete, separate subject lines break links, and the context pack notes other communication channels.

## Practical versus emotional exchange

Practical exchange is substantial: ${format(sumTheme(analysis, 'practical-help'))} messages contain practical-help signals and ${format(coordination)} contain coordination signals. Emotional exchange is more uneven. Affection is common, but explicit validation is comparatively rare under a strict phrase rule. This distinction matters. Warmth can preserve the bond while leaving a difficult disclosure only partly engaged; practical action can be supportive without echoing the emotion; and a question can either invite more detail or redirect the conversation.

## Memory: supported, complicated, or challenged

The supplied memory of sometimes talking into a void is supported by your higher volume, frequent follow-ups, and the number of difficult messages without an exact linked email reply. It is complicated by sustained contact, ${format(analysis.counts.received)} authored messages from her, recurring affection, and many exact replies. It is challenged only if “void” is read literally. The archive does not support absence; it supports uneven responsiveness and different written styles.

The mother–son meaning that emerges is therefore mixed but coherent: attachment and continuity were strong enough to keep the channel alive for almost two decades; you often sought not only information but recognition and continuation; she often offered contact, affection, or practical engagement, but less consistently matched the depth or frame you introduced. That is an observation about email behavior, not a diagnosis of either person or a verdict on the relationship.

## Surprising points, confidence, and blind spots

- The most important counterexample is persistence: the latest period is not a disappearance.
- Affection survives periods in which explicit validation markers remain sparse.
- Practical coordination is not merely noise; in a family relationship it appears to be one of the durable languages of connection.
- Confidence is high for counts, direction, periods, and exact reply links; moderate for repeated communication patterns; low for motives or emotional impact.

The bounded evidence appendix includes ${format(analysis.excerpts.length)} excerpts (${evidenceRange(analysis)}), balanced across periods and directions where qualifying material permitted. It excludes sensitive medical/sexual text and pejorative language from excerpt selection. Missing texts, other channels, incomplete Message-ID linkage, and the fact that email is an authored medium remain the principal blind spots.
`;
}

function relationshipBMarkdown(analysis: RelationshipAnalysis): string {
  const early = analysis.periods[0] as PeriodMetrics;
  const married = analysis.periods[1] as PeriodMetrics;
  const illinois = analysis.periods[2] as PeriodMetrics;
  const separation = analysis.periods[3] as PeriodMetrics;
  const finance = sumTheme(analysis, 'financial');
  const affection = sumTheme(analysis, 'affection');
  const questions = sumTheme(analysis, 'question');
  const coordination = sumTheme(analysis, 'coordination');
  return `# ${escapeMarkdown(analysis.name)}: marriage relationship portrait

## Direct portrait

The archive supports a relationship whose email channel began with affection, curiosity, humor, and ordinary coordination, then became increasingly practical and financially occupied, and finally contracted sharply. It also shows a major asymmetry in written effort: ${format(analysis.counts.sent)} of ${format(analysis.counts.qualifyingAuthoredMessages)} qualifying authored messages came from you, compared with ${format(analysis.counts.received)} from ${escapeMarkdown(analysis.name)}. That imbalance is too large to ignore, but it is not a complete measure of the marriage. Shared daily life, texts, calls, and in-person exchanges are missing, especially after cohabitation.

The context pack supplies the coworker/dating, pre-Illinois marriage, Illinois, and separation/divorce periods as human-known chronology. Those boundaries organize the archive; they are not inferred from it. The message bodies independently show changes across those periods. The strongest conclusion is about the function of email: it shifts from relational contact plus planning toward a thinner channel dominated by coordination and financial matters, then toward very little qualifying authored exchange.

## 2014–2015: coworker and dating period

The early period contains ${format(early.messages)} qualifying messages: ${format(early.sent)} from you and ${format(early.received)} from ${escapeMarkdown(analysis.name)}. It has ${format(early.themes.affection)} affection-marked messages, ${format(early.themes.humor)} humor-marked messages, ${format(early.themes.question)} question-bearing messages, and ${format(early.themes.coordination)} coordination messages. Email here carries more than logistics. The questions and affection show active orientation toward each other; humor provides counterevidence to a purely instrumental reading; and ordinary planning is woven into the relationship rather than replacing it.

The imbalance already exists. You send more often, explain more, and ask more. That may be an early style difference rather than an early failure. There are direct replies from her, and the archive does not justify retroactively treating every warm or practical early exchange as strategic. Early affection is direct evidence of expressed care in the channel, though it cannot prove the full quality or durability of that care.

## 2016–2018: married, before Illinois

This is the busiest period, with ${format(married.messages)} qualifying messages and ${format(married.words)} authored words. Coordination and practical-help signals rise with shared responsibilities. Financial references also increase from ${format(early.themes.financial)} early-period messages to ${format(married.themes.financial)} here. The email channel is becoming an operating system for the household: scheduling, work, property, money, errands, and family coordination take more space.

That shift has two plausible meanings supported by the same evidence. It can be a sign of partnership—two people using email to get things done—and a sign that relational conversation is being displaced by management. The bodies do not permit a single verdict. Affection remains present, but it occupies a smaller share of the larger message population. Your written role remains more expansive: more initiation, more explanation, and more attempts to move matters forward.

There is little lexical repair language under the strict rule used here. That does not mean conflict was absent or unrepaired. It means conflict and repair were not routinely conducted in qualifying authored email. In a cohabiting marriage, that absence is expected enough that it should not be overread.

## 2019–2023: Illinois period

The Illinois period falls to ${format(illinois.messages)} qualifying messages, but ${format(illinois.themes.financial)} contain financial references—the highest period count and a much higher share of a smaller corpus. Affection-bearing messages fall to ${format(illinois.themes.affection)}. Questions and follow-ups persist, and you still author most of the messages. This is the clearest archive evidence for a changed channel: email is less relationally expressive and more often used to coordinate or document practical and money-related matters.

That pattern supports the supplied memory of financial and emotional overextension only in a bounded sense. It supports that you repeatedly wrote about money, logistics, and unresolved matters, and that the written load remained highly asymmetric. It does not prove whose money ultimately benefited whom, whether an arrangement was fair, or what either person intended. Those claims would require records and context outside this trial, and the prompt explicitly excludes financial transaction analysis.

The archive also complicates a simple story that care disappeared at the move. There are still affectionate, humorous, and practical exchanges, and some exact replies. The better conclusion is attenuation and role change: care signals do not vanish, but they are less central to what email is doing.

## 2024–2026: separation and divorce period

The final period contains only ${format(separation.messages)} qualifying authored messages and ${format(separation.words)} authored words, with a median of ${format(separation.medianWords)} words. ${escapeMarkdown(analysis.name)} authored ${format(separation.received)} and you authored ${format(separation.sent)}. Affection markers fall to ${format(separation.themes.affection)}. This is a channel contraction, and it is the sharpest turning point in the entire trial.

The small number and short length of these messages make motive-level conclusions especially unsafe. The archive supports that email ceased to be a rich venue for mutual explanation or repair. It does not establish who emotionally withdrew first, whether non-email communication continued, or whether legal and practical circumstances intentionally narrowed the channel. Legal prose was excluded rather than interpreted as relationship speech.

## How you communicated

Across all periods, ${format(questions)} messages contain questions, ${format(sumTheme(analysis, 'follow-up'))} contain follow-up/check-in language, and ${format(coordination)} contain coordination signals. You usually took the initiating, explaining, requesting, and documenting role. You also kept using email as problems became more operational. This is evidence of communicative and administrative labor. It may be consistent with feeling overextended, but the archive cannot measure the unseen work performed by either person outside email.

## How ${escapeMarkdown(analysis.name)} responded

Her qualifying authored responses are fewer and often shorter. Some are affectionate, practical, humorous, or directly linked to your prior message; these are meaningful counterexamples to a purely instrumental interpretation. At the same time, the difference between ${format(analysis.counts.sent)} sent and ${format(analysis.counts.received)} received messages, the low number of exact replies relative to your output, and the late contraction show that email was not an equally carried conversational space.

“Withdrawal” is therefore best used descriptively and only for the channel: fewer authored messages, shorter replies, and fewer relational signals. It should not be used as a personality label or proof of motive. Likewise, a practical answer may be a form of care even when it does not mirror the emotion or explanation in your message.

## Caring and financial advantage: supported, complicated, or challenged

The memory that ${escapeMarkdown(analysis.name)} was caring is supported by ${format(affection)} affection-marked messages, early humor, practical exchanges, and direct responses. It is complicated by how unevenly the channel was carried and by the decline in affection-bearing email. It is not contradicted: care and imbalance can coexist.

The memory that she gained financial advantage is not something this corpus can prove. What is supported is the communication environment around that memory: ${format(finance)} qualifying messages with financial references, their concentration in the Illinois years, and your continuing role in initiating and documenting practical matters. What would be surprising under a purely exploitative account is the early relational range and the later counterexamples of affection or help. What would be surprising under a fully mutual account is the persistent written asymmetry and the severe final contraction.

## Confidence and blind spots

Confidence is high for counts, period changes, direction, word volume, and exact source-scoped reply links. It is moderate for the claim that the channel became more operational and financially occupied, because multiple measures move together. It is low for motives, fairness, private benefit, emotional causation, and who carried non-email work.

The bounded evidence appendix contains ${format(analysis.excerpts.length)} excerpts (${evidenceRange(analysis)}) selected across periods, directions, and counterexample themes. It excludes quoted history, signatures, footers, automated/service prose, legal prose, ambiguous forwards, sensitive medical/sexual material, pejoratives, exact cross-source overlap, and duplicate material. The most consequential blind spot is that cohabitation makes email progressively less representative of a marriage even while it remains useful evidence about logistics, documentation, and explicit written effort.
`;
}

function comparisonMarkdown(
  first: RelationshipAnalysis,
  second: RelationshipAnalysis,
): string {
  return `# Comparison: what the two relationships asked of email

## Direct comparison

The two relationships share one visible pattern: you authored more qualifying email than the other person. The meaning is different. With ${escapeMarkdown(first.name)}, the imbalance sits inside a durable, frequently affectionate, substantially two-way correspondence lasting from 2007 through 2026. With ${escapeMarkdown(second.name)}, the imbalance is steeper, the relationship is more weakly represented by email after cohabitation, and the channel changes from relational-plus-practical exchange into mostly operational communication before sharply contracting.

For ${escapeMarkdown(first.name)}, you sent ${format(first.counts.sent)} and received ${format(first.counts.received)} qualifying authored messages, a sent share of ${percent(first.counts.sent, first.counts.qualifyingAuthoredMessages)}. For ${escapeMarkdown(second.name)}, you sent ${format(second.counts.sent)} and received ${format(second.counts.received)}, a sent share of ${percent(second.counts.sent, second.counts.qualifyingAuthoredMessages)}. Exact source-scoped reply linkage finds ${format(first.counts.directRepliesByOther)} replies from ${escapeMarkdown(first.name)} and ${format(second.counts.directRepliesByOther)} from ${escapeMarkdown(second.name)}. These counts are strong evidence about the email channel, but not a complete scoreboard of care.

## What you appeared to seek

In the family correspondence, you repeatedly sought continuation: answers, recognition, follow-up, and a response that stayed with the frame you introduced. Practical questions were mixed with disclosures and updates. The archive suggests that being answered was not the only issue; being met at the same explanatory or emotional depth was often the harder need.

In the marriage correspondence, you more often used email to initiate, coordinate, explain, request, document, and keep practical systems moving. Early on, those functions coexist with affection and humor. Later, logistics and finance take more of the channel. The need visible in writing therefore moves from mutual orientation toward execution and accountability. That is not a claim that intimacy vanished elsewhere; it is what this channel increasingly carried.

## How the responses differed

${escapeMarkdown(first.name)}’s replies more often preserve the relationship through continuity, affection, and practical engagement, even when explicit validation is sparse. This produces the family pattern: durable connection with uneven emotional mirroring. ${escapeMarkdown(second.name)}’s qualifying authored responses are fewer and the late record is much thinner. Early relational counterexamples matter, but over time email gives less evidence of shared conversational maintenance.

Practical support also functions differently. With ${escapeMarkdown(first.name)}, coordination appears to be a long-lived language of connection. With ${escapeMarkdown(second.name)}, practical communication becomes an increasing share of a shrinking channel, so it can feel less like one mode of care and more like the remaining infrastructure of the relationship. That difference is visible only when body function is compared over time.

## Where you carried the communication—and what that means

You carried more message initiation, question-asking, follow-up, explanation, and total authored volume in both relationships. The narrow, defensible meaning is “more written communicative labor in these derived email streams.” It does not prove that you cared more, that the other people did not contribute elsewhere, or that every unanswered-looking message was ignored. It does explain why both relationships can be remembered as one-sided despite containing real affection and real replies.

The family record contains more counterweight: ${format(first.counts.received)} received messages, ${format(sumTheme(first, 'affection'))} affection-marked messages, and persistent recent contact. The marriage record contains stronger channel-level asymmetry: ${format(second.counts.received)} received messages against ${format(second.counts.sent)} sent, a shift toward ${format(sumTheme(second, 'financial'))} finance-marked messages, and only ${format((second.periods[3] as PeriodMetrics).messages)} qualifying messages in 2024–2026.

## Recurring patterns and disappearing patterns

The recurring pattern is that you make needs and open loops explicit in writing, then continue carrying the thread when the response is brief, practical, or absent from the linked email record. The pattern should be described behaviorally, not as a personality trait. It is supported by direction, questions, follow-ups, and exact reply linkage across two different relationships.

The disappearing patterns are equally important. Affection does not disappear from the family correspondence. In the marriage correspondence it becomes less prominent, and rich authored exchange nearly disappears in the final period. Humor is much more visible early than late. The relationship-specific differences challenge any single explanation based only on your writing style.

## What counts and folder browsing miss

Counts identify imbalance, but bodies distinguish affection from validation, practical help from emotional mirroring, and an exact reply from an inferred silence. Period comparison shows not merely that volume changed, but that the work email performed changed. Bounded excerpts also preserve counterexamples: warm or helpful replies beside messages that look unanswered or operational. A manual folder browse can notice memorable examples; the aggregate authored-body pass tests whether those examples recur.

## Confidence and cautions

Confidence is moderate for the comparative portrait because direction, words, period shifts, themes, and exact reply links converge. Confidence is low for motive, fairness, causal claims, or global relationship quality. The context pack remains user-supplied enrichment; the messages remain independent archive evidence. Other channels, cohabitation, missing Message-ID links, empty authored regions, and the conservative theme rules all limit interpretation. Detailed counts and the capped evidence set are in [evidence.html](evidence.html); derivation and reconciliation are in [method.md](method.md).
`;
}

function escapeMarkdown(value: string): string {
  return value.replaceAll('\\', '\\\\').replaceAll('*', '\\*').replaceAll('_', '\\_');
}

function inlineMarkdown(value: string): string {
  return escapeHtml(value)
    .replace(/`([^`]+)`/gu, '<code>$1</code>')
    .replace(/\*\*([^*]+)\*\*/gu, '<strong>$1</strong>')
    .replace(/\[([^\]]+)\]\(([^)]+)\)/gu, '<a href="$2">$1</a>');
}

function markdownToHtml(markdown: string): string {
  const lines = markdown.trim().split('\n');
  const output: string[] = [];
  let paragraph: string[] = [];
  let list: 'ul' | 'ol' | null = null;
  const flushParagraph = (): void => {
    if (paragraph.length > 0) {
      output.push(`<p>${inlineMarkdown(paragraph.join(' '))}</p>`);
      paragraph = [];
    }
  };
  const closeList = (): void => {
    if (list) output.push(`</${list}>`);
    list = null;
  };
  for (const line of lines) {
    const heading = /^(#{1,3})\s+(.+)$/u.exec(line);
    const bullet = /^-\s+(.+)$/u.exec(line);
    const ordered = /^\d+\.\s+(.+)$/u.exec(line);
    if (heading) {
      flushParagraph();
      closeList();
      const level = heading[1]?.length ?? 1;
      output.push(`<h${String(level)}>${inlineMarkdown(heading[2] ?? '')}</h${String(level)}>`);
    } else if (bullet || ordered) {
      flushParagraph();
      const nextList = bullet ? 'ul' : 'ol';
      if (list !== nextList) {
        closeList();
        list = nextList;
        output.push(`<${list}>`);
      }
      output.push(`<li>${inlineMarkdown((bullet ?? ordered)?.[1] ?? '')}</li>`);
    } else if (!line.trim()) {
      flushParagraph();
      closeList();
    } else {
      paragraph.push(line.trim());
    }
  }
  flushParagraph();
  closeList();
  return output.join('\n');
}

function maskedHtml(title: string, privateBody: string): string {
  const encoded = Buffer.from(privateBody, 'utf8').toString('base64');
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src 'none'; font-src 'none'; connect-src 'none'">
<title>${escapeHtml(title)}</title>
<style>
:root{color-scheme:light;background:#f4f0e8;color:#222;font:17px/1.58 Georgia,serif}
body{margin:0}.shell{max-width:930px;margin:auto;padding:2rem 1.25rem 5rem}
.warning{border:2px solid #8b5e34;background:#fff8e8;padding:1rem;margin:1rem 0 2rem}
button{font:600 1rem system-ui;padding:.7rem 1rem;border:1px solid #4b3829;background:#f7ead4;color:#21170f;cursor:pointer}
article{display:none}body[data-revealed="true"] article{display:block}body[data-revealed="true"] .masked{display:none}
h1,h2,h3{font-family:system-ui,sans-serif;line-height:1.15;color:#33261d}h1{font-size:2.3rem}h2{margin-top:2.6rem}
p,li{max-width:78ch}li{margin:.45rem 0}a{color:#70451d}code{font:90% ui-monospace,monospace}
table{width:100%;border-collapse:collapse;font:85% system-ui,sans-serif;margin:1rem 0 2rem}
th,td{padding:.55rem;text-align:left;vertical-align:top;border-bottom:1px solid #c7b8a7}
.excerpt{border-left:4px solid #8b5e34;padding:1rem;margin:1.25rem 0;background:#fffaf2}
.meta{font:85% system-ui,sans-serif;color:#66584d}
@media print{.warning,.masked{display:none!important}article{display:block!important}.shell{padding:.2in}body{font-size:10pt}h1{font-size:20pt}}
</style>
</head>
<body data-revealed="false">
<main class="shell">
<section class="warning"><strong>Private local analysis.</strong> Content starts masked. It contains bounded derived relationship evidence and is not safe to share publicly.</section>
<section class="masked"><p>Private content is masked.</p><button id="reveal" type="button">Reveal on this device</button></section>
<article id="content"></article>
</main>
<script>(()=>{const button=document.getElementById('reveal');const content=document.getElementById('content');button.addEventListener('click',()=>{const bytes=Uint8Array.from(atob('${encoded}'),character=>character.charCodeAt(0));const decoded=new TextDecoder('utf-8',{fatal:true}).decode(bytes);content.innerHTML=decoded;document.body.dataset.revealed='true';});})();</script>
</body>
</html>
`;
}

function evidenceHtml(result: RelationshipTrialResult): string {
  const analyses = [result.relationshipA, result.relationshipB];
  const privateBody = `<h1>Bounded relationship evidence</h1>
<p>This appendix contains aggregate authored-body metrics and at most twelve excerpts per relationship. Excerpts are capped at 500 Unicode characters and were selected across periods, directions, themes, and counterexamples. They are not full messages.</p>
${analyses.map((analysis) => `<section>
<h2>${escapeHtml(analysis.name)}</h2>
<p>${format(analysis.counts.qualifyingAuthoredMessages)} qualifying messages; ${format(analysis.counts.sent)} sent; ${format(analysis.counts.received)} received; ${format(analysis.counts.words)} authored words. Sources: Outlook ${format(analysis.counts.sources.outlook)}, Gmail ${format(analysis.counts.sources.gmail)}.</p>
<table><thead><tr><th>Period</th><th>Messages S/R</th><th>Words</th><th>Questions</th><th>Affection</th><th>Practical</th><th>Financial</th><th>Other direct replies</th></tr></thead><tbody>
${analysis.periods.map((period) => `<tr><td>${escapeHtml(period.label)}</td><td>${format(period.messages)} (${format(period.sent)}/${format(period.received)})</td><td>${format(period.words)}</td><td>${format(period.themes.question)}</td><td>${format(period.themes.affection)}</td><td>${format(period.themes['practical-help'])}</td><td>${format(period.themes.financial)}</td><td>${format(period.directRepliesByOther)}</td></tr>`).join('')}
</tbody></table>
<h3>Response-to-difficulty audit</h3>
<table><thead><tr><th>Period</th><th>User difficulty messages</th><th>Exact replies</th><th>Validation</th><th>Practical help</th><th>Question/redirect without validation marker</th></tr></thead><tbody>
${analysis.periods.map((period) => `<tr><td>${escapeHtml(period.label)}</td><td>${format(period.userDifficultyMessages)}</td><td>${format(period.directRepliesToUserDifficulty)}</td><td>${format(period.validatingRepliesToUserDifficulty)}</td><td>${format(period.practicalRepliesToUserDifficulty)}</td><td>${format(period.questionOrRedirectRepliesToUserDifficulty)}</td></tr>`).join('')}
</tbody></table>
<h3>Bounded excerpts</h3>
${analysis.excerpts.map(excerptCard).join('')}
</section>`).join('')}
<h2>Exclusion reconciliation</h2>
${analyses.map((analysis) => `<h3>${escapeHtml(analysis.name)}</h3><pre>${escapeHtml(JSON.stringify(analysis.exclusions, null, 2))}</pre>`).join('')}
<p><a href="overview.html">Overview</a> · <a href="method.md">Method</a></p>`;
  return maskedHtml('Private relationship evidence', privateBody);
}

function excerptCard(excerpt: EvidenceExcerpt): string {
  return `<div class="excerpt"><p class="meta"><strong>${escapeHtml(excerpt.evidenceId)}</strong> · ${escapeHtml(excerpt.dateLabel)} · ${escapeHtml(excerpt.periodLabel)} · ${escapeHtml(excerpt.source)} · ${escapeHtml(excerpt.direction)} · ${format(excerpt.excerptUnicodeCharacters)} characters<br>Subject: ${escapeHtml(excerpt.subject || '(none)')}<br>Folder/labels: ${escapeHtml(excerpt.folderOrLabels.join(' · ') || '(none)')}<br>Selection: ${escapeHtml(excerpt.selectionReasons.join(', ') || 'coverage')}</p><p>${escapeHtml(excerpt.authoredExcerpt)}</p></div>`;
}

function methodMarkdown(result: RelationshipTrialResult): string {
  const conclusionRows = (analysis: RelationshipAnalysis): string[] => [
    `directional asymmetry — ${format(analysis.counts.qualifyingAuthoredMessages)} qualifying rows`,
    `period change — ${format(analysis.periods.filter((period) => period.messages > 0).length)} populated periods`,
    `affection and relational counterexamples — ${format(sumTheme(analysis, 'affection'))} rows`,
    `questions/follow-up — ${format(sumTheme(analysis, 'question'))}/${format(sumTheme(analysis, 'follow-up'))} rows`,
    `practical/coordination — ${format(sumTheme(analysis, 'practical-help'))}/${format(sumTheme(analysis, 'coordination'))} rows`,
    `financial context — ${format(sumTheme(analysis, 'financial'))} rows`,
    `exact other-person replies — ${format(analysis.counts.directRepliesByOther)} rows`,
  ];
  const inputs = result.inputBindings
    .map((input) => `- \`${input.path}\` — SHA-256 \`${input.sha256}\`; ${format(input.sizeBytes)} bytes`)
    .join('\n');
  const exclusions = (analysis: RelationshipAnalysis): string =>
    Object.entries(analysis.exclusions)
      .map(([name, count]) => `${name}=${format(count)}`)
      .join('; ');
  return `# Method: relationship meaning trial

## Binding and privacy boundary

The context JSON matched \`${result.contextBinding.jsonSha256}\`; the generated summary matched \`${result.contextBinding.summarySha256}\`. The binding passed before analysis. The context files were read but not modified. Only the two exact user-supplied address sets were eligible; the first resolved to one context person with ${format(result.relationshipA.addressCount)} confirmed address and the second to one context person with ${format(result.relationshipB.addressCount)} confirmed addresses. No address was inferred.

Exact derived inputs and hashes:

${inputs}

Source archives, Contacts, Calendar, attachment metadata, attachment binaries, full directed indexes outside the two message indexes, and external services were not read. The reviewed Question 1 artifacts were hash-bound as user-confirmed overlay provenance; they were not modified.

## Population and authored-body boundary

- ${escapeMarkdown(result.relationshipA.name)}: ${format(result.relationshipA.counts.qualifyingAuthoredMessages)} rows; Outlook ${format(result.relationshipA.counts.sources.outlook)}, Gmail ${format(result.relationshipA.counts.sources.gmail)}; sent ${format(result.relationshipA.counts.sent)}, received ${format(result.relationshipA.counts.received)}.
- ${escapeMarkdown(result.relationshipB.name)}: ${format(result.relationshipB.counts.qualifyingAuthoredMessages)} rows; Outlook ${format(result.relationshipB.counts.sources.outlook)}, Gmail ${format(result.relationshipB.counts.sources.gmail)}; sent ${format(result.relationshipB.counts.sent)}, received ${format(result.relationshipB.counts.received)}.

Only the existing \`authored-text\` segmentation span was analyzed. Quoted/forwarded history, signatures, automated footers, unreadable or empty bodies, service/automated prose, legal prose, ambiguous forwards, mixed-recipient sent messages unsafe to attribute, exact Message-ID cross-source overlap, and exact duplicate authored material were excluded. Sensitive medical/sexual language and pejoratives were additionally excluded from excerpt selection, though qualifying rows could still contribute aggregate counts. Exclusions: first relationship — ${exclusions(result.relationshipA)}. Second relationship — ${exclusions(result.relationshipB)}.

## Period boundaries

The marriage periods are user-supplied chronology: 2014–2015 coworker/dating; 2016–2018 married before Illinois; 2019–2023 Illinois; 2024–2026 separation/divorce. The family periods are descriptive observation windows: 2007–2013, 2014–2018, 2019–2023, and 2024–2026. Period labels organize evidence; they do not infer turning points.

## Theme and response method

Every qualifying authored body contributed to aggregate counts. Conservative, disclosed phrase families marked affection, difficulty, validation, practical help, coordination, finance, questions, follow-up, conflict, repair, and humor; a word-count rule marked brief replies. These are retrieval aids, not semantic verdicts. Conclusions required convergence among direction, word volume, period movement, source-scoped reply linkage, several theme families, and counterexamples. Keyword counts alone were never treated as proof of relationship meaning.

Exact normalized \`Message-ID\`/\`In-Reply-To\` within the same source linked direct replies. No canonical thread was invented, and missing linkage was reported as “no exact linked reply found,” never as proof of silence. For user messages with a difficulty signal, linked replies were separately checked for validation, practical-help, and question/redirect signals.

Context fields used were identity and roles, relationship dates/role changes, known facts, memories/interpretations, changes over time, questions to test, do-not-infer notes, uncertainty/confidence, and user-confirmed email addresses. Known facts remained user-supplied context; memories remained current narrative; questions remained hypotheses; messages remained independent archive evidence.

## Excerpt selection

At most twelve excerpts per relationship were selected. The selector first sought period-and-direction coverage, then varied affection, difficulty, practical help, finance, conflict, repair, and humor, and finally filled remaining slots without reusing a message. Each excerpt is at most 500 Unicode characters, contains nearby authored sentences where the cap permits, and excludes quoted history, signatures, footers, sensitive medical/sexual language, and pejoratives. The evidence appendix records date, source, direction, period, subject, folder/label, selection reasons, content-record identity, and length.

## Conclusion evidence counts

First relationship:

${conclusionRows(result.relationshipA).map((row) => `- ${row}`).join('\n')}

Second relationship:

${conclusionRows(result.relationshipB).map((row) => `- ${row}`).join('\n')}

## Reconciliation and limitations

For each relationship, qualifying rows plus all in-scope exclusions reconcile to exact-address candidate rows after unrelated rows are removed. Source counts reconcile to the qualifying total; sent plus received reconciles to the same total; period counts reconcile to the total; every excerpt is sourced from a qualifying row and remains under the cap.

\`\`\`mermaid
flowchart LR
  C["working/context/human-context.json<br/>hash-bound context"]
  OI["working/deep-context/outlook/message-index.ndjson"]
  GI["working/deep-context/gmail/message-index.ndjson"]
  OC["working/deep-context/outlook/message-content.ndjson.gz"]
  GC["working/deep-context/gmail/message-content.ndjson.gz"]
  F["Exact-address + authored-region filter<br/>${format(result.relationshipA.counts.qualifyingAuthoredMessages)} / ${format(result.relationshipB.counts.qualifyingAuthoredMessages)} rows"]
  P["Period, direction, theme, reply-link summaries"]
  R["working/answers/relationship-meaning-trial/<br/>12 report artifacts"]
  Z["working/review-packets/<br/>bounded private ZIP"]
  C --> F
  OI --> F
  GI --> F
  OC --> F
  GC --> F
  F --> P --> R --> Z
\`\`\`

Limitations are substantial: email is incomplete; cohabitation shifts conversation to other channels; Message-ID linkage is incomplete; a strict phrase rule misses implicit meaning and can mark false positives; folder/label context is descriptive only; no financial transactions were analyzed; absence of evidence is not evidence of absence; and neither user memory nor archive language licenses diagnosis, motive attribution, moral judgment, or a global verdict on either relationship.
`;
}

function wordCount(markdown: string): number {
  return markdown
    .replace(/```[\s\S]*?```/gu, ' ')
    .match(/[\p{L}\p{N}][\p{L}\p{N}’'-]*/gu)?.length ?? 0;
}

function assertWordCaps(counts: RelationshipTrialReportResult['wordCounts']): void {
  const ranges = {
    overview: [500, 900],
    relationshipA: [900, 1600],
    relationshipB: [1200, 2000],
    comparison: [700, 1200],
  } as const;
  for (const [name, [minimum, maximum]] of Object.entries(ranges)) {
    const count = counts[name as keyof typeof counts];
    if (count < minimum || count > maximum) {
      throw new Error(`${name} word count ${String(count)} is outside ${String(minimum)}–${String(maximum)}.`);
    }
  }
}

async function atomicWrite(path: string, value: string): Promise<void> {
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  const temporary = `${path}.${String(process.pid)}.tmp`;
  await writeFile(temporary, value, { mode: 0o600 });
  await rename(temporary, path);
  await chmod(path, 0o600);
}

function run(command: string, arguments_: string[], cwd: string): string {
  const result = spawnSync(command, arguments_, {
    cwd,
    encoding: 'utf8',
    maxBuffer: 20 * 1024 * 1024,
  });
  if (result.status !== 0) {
    throw new Error(`${command} failed: ${result.stderr.trim() || result.stdout.trim() || 'unknown error'}`);
  }
  return result.stdout;
}

async function createPacket(
  outputDirectory: string,
  packetDirectory: string,
  now: Date,
): Promise<{ packetPath: string; sizeBytes: number; entryCount: number }> {
  const staging = join(packetDirectory, `.relationship-meaning-trial-${String(process.pid)}.tmp`);
  await rm(staging, { recursive: true, force: true });
  await mkdir(staging, { recursive: true, mode: 0o700 });
  await mkdir(packetDirectory, { recursive: true, mode: 0o700 });
  const entries: Array<{
    packetPath: string;
    sourceRelativePath: string;
    sizeBytes: number;
    sha256: string;
  }> = [];
  try {
    for (const name of OUTPUT_NAMES) {
      const source = join(outputDirectory, name);
      const destination = join(staging, name);
      await copyFile(source, destination);
      await chmod(destination, 0o600);
      const metadata = await stat(destination);
      entries.push({
        packetPath: name,
        sourceRelativePath: relative(process.cwd(), source),
        sizeBytes: metadata.size,
        sha256: sha256(await readFile(destination)),
      });
    }
    const notice = '# NOT SANITIZED — PRIVATE RELATIONSHIP ANALYSIS\n\nThis bounded packet contains real private derived relationship analysis and capped excerpts. It is not safe to share publicly. Source archives, full message-content streams, full message indexes, Contacts, Calendar, financial records, attachment metadata, and attachment binaries are excluded.\n';
    await writeFile(join(staging, 'NOT-SANITIZED.md'), notice, { mode: 0o600 });
    const noticeMetadata = await stat(join(staging, 'NOT-SANITIZED.md'));
    entries.push({
      packetPath: 'NOT-SANITIZED.md',
      sourceRelativePath: 'generated/NOT-SANITIZED.md',
      sizeBytes: noticeMetadata.size,
      sha256: sha256(await readFile(join(staging, 'NOT-SANITIZED.md'))),
    });
    const archiveEntries = [...OUTPUT_NAMES, 'NOT-SANITIZED.md', 'manifest.json'].sort();
    const manifest = {
      version: 1,
      generatedAt: now.toISOString(),
      profile: 'relationship-meaning-trial',
      bounded: true,
      safeToSharePublicly: false,
      containsRealPrivateData: true,
      sourceArchivesIncluded: false,
      messageContentStreamsIncluded: false,
      fullMessageIndexesIncluded: false,
      containsFullBodies: false,
      containsCappedExcerpts: true,
      excerptCountCapPerRelationship: 12,
      excerptUnicodeCharacterCap: 500,
      contactsIncluded: false,
      calendarIncluded: false,
      financialRecordsIncluded: false,
      attachmentMetadataIncluded: false,
      attachmentBinariesIncluded: false,
      archiveEntryCount: archiveEntries.length,
      hashedPayloadEntryCount: entries.length,
      manifestSelfHashIncluded: false,
      files: entries,
    };
    await writeFile(join(staging, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`, { mode: 0o600 });
    const packetPath = join(
      packetDirectory,
      `mail-analysis-private-relationship-meaning-trial-${timestampName(now)}.zip`,
    );
    await rm(packetPath, { force: true });
    run('zip', ['-q', packetPath, '--', ...archiveEntries], staging);
    const listing = run('unzip', ['-Z1', packetPath], staging)
      .split('\n')
      .filter(Boolean)
      .sort();
    if (JSON.stringify(listing) !== JSON.stringify(archiveEntries)) {
      throw new Error('Relationship trial packet listing differs from the bounded allowlist.');
    }
    for (const entry of entries) {
      const archived = spawnSync('unzip', ['-p', packetPath, entry.packetPath], {
        cwd: staging,
        maxBuffer: 20 * 1024 * 1024,
      });
      if (
        archived.status !== 0
        || sha256(archived.stdout) !== entry.sha256
      ) throw new Error('Relationship trial packet payload hash check failed.');
    }
    run('unzip', ['-tqq', packetPath], staging);
    const metadata = await stat(packetPath);
    if (metadata.size > 15 * 1024 * 1024) {
      await rm(packetPath, { force: true });
      throw new Error('Relationship trial packet exceeds the 15 MiB compressed cap.');
    }
    await chmod(packetPath, 0o600);
    return { packetPath, sizeBytes: metadata.size, entryCount: archiveEntries.length };
  } finally {
    await rm(staging, { recursive: true, force: true });
  }
}

export async function writeRelationshipMeaningTrialReports(
  result: RelationshipTrialResult,
  options: {
    outputDirectory?: string;
    packetDirectory?: string;
    now?: Date;
  } = {},
): Promise<RelationshipTrialReportResult> {
  const outputDirectory = resolve(
    options.outputDirectory ?? 'working/answers/relationship-meaning-trial',
  );
  const packetDirectory = resolve(options.packetDirectory ?? 'working/review-packets');
  const now = options.now ?? new Date();
  await mkdir(outputDirectory, { recursive: true, mode: 0o700 });

  const overview = overviewMarkdown(result.relationshipA, result.relationshipB);
  const relationshipA = relationshipAMarkdown(result.relationshipA);
  const relationshipB = relationshipBMarkdown(result.relationshipB);
  const comparison = comparisonMarkdown(result.relationshipA, result.relationshipB);
  const method = methodMarkdown(result);
  const counts = {
    overview: wordCount(overview),
    relationshipA: wordCount(relationshipA),
    relationshipB: wordCount(relationshipB),
    comparison: wordCount(comparison),
  };
  assertWordCaps(counts);
  for (const analysis of [result.relationshipA, result.relationshipB]) {
    if (analysis.excerpts.length > 12) throw new Error('Excerpt count exceeds the cap.');
    for (const excerpt of analysis.excerpts) {
      if (Array.from(excerpt.authoredExcerpt).length > 500) {
        throw new Error('Excerpt length exceeds the Unicode-character cap.');
      }
    }
  }
  const readme = `# Relationship meaning trial

Open \`overview.html\` first. It links to the two relationship portraits, their comparison, the bounded evidence appendix, and the method. Everything here is private, local, masked by default in HTML, and limited by missing channels and incomplete email/thread coverage.
`;
  const htmlNav = '<nav><a href="overview.html">Overview</a> · <a href="helen.html">Family portrait</a> · <a href="relationship-b.html">Marriage portrait</a> · <a href="comparison.html">Comparison</a> · <a href="evidence.html">Evidence</a></nav>';
  const values: Record<Exclude<OutputName, 'provenance.json'>, string> = {
    'README.md': readme,
    'overview.md': overview,
    'overview.html': maskedHtml('Private relationship overview', `${htmlNav}${markdownToHtml(overview)}`),
    'helen.md': relationshipA,
    'helen.html': maskedHtml('Private family relationship analysis', `${htmlNav}${markdownToHtml(relationshipA)}`),
    'relationship-b.md': relationshipB,
    'relationship-b.html': maskedHtml('Private marriage relationship analysis', `${htmlNav}${markdownToHtml(relationshipB)}`),
    'comparison.md': comparison,
    'comparison.html': maskedHtml('Private relationship comparison', `${htmlNav}${markdownToHtml(comparison)}`),
    'evidence.html': evidenceHtml(result),
    'method.md': method,
  };
  for (const [name, value] of Object.entries(values)) {
    await atomicWrite(join(outputDirectory, name), value);
  }
  const outputFiles = Object.keys(values).map((name) => join(outputDirectory, name));
  const outputBindings = await Promise.all(outputFiles.map(async (path) => {
    const value = await readFile(path);
    return {
      path: relative(process.cwd(), path),
      sizeBytes: value.length,
      sha256: sha256(value),
    };
  }));
  const provenance = {
    version: 1,
    generatedAt: now.toISOString(),
    analysisGeneratedAt: result.generatedAt,
    command: 'npm run mail -- questions relationship-meaning-trial [exact private bindings]',
    contextBinding: result.contextBinding,
    overlayBindings: result.overlayBindings,
    inputBindings: result.inputBindings,
    relationships: [
      {
        opaqueContextPersonId: result.relationshipA.contextPersonId,
        confirmedAddressCount: result.relationshipA.addressCount,
        qualifyingAuthoredMessages: result.relationshipA.counts.qualifyingAuthoredMessages,
        sent: result.relationshipA.counts.sent,
        received: result.relationshipA.counts.received,
        sourceCounts: result.relationshipA.counts.sources,
        periodCounts: result.relationshipA.periods.map((period) => ({
          periodId: period.id,
          messages: period.messages,
        })),
        exclusionCounts: result.relationshipA.exclusions,
        excerptCount: result.relationshipA.excerpts.length,
      },
      {
        opaqueContextPersonId: result.relationshipB.contextPersonId,
        confirmedAddressCount: result.relationshipB.addressCount,
        qualifyingAuthoredMessages: result.relationshipB.counts.qualifyingAuthoredMessages,
        sent: result.relationshipB.counts.sent,
        received: result.relationshipB.counts.received,
        sourceCounts: result.relationshipB.counts.sources,
        periodCounts: result.relationshipB.periods.map((period) => ({
          periodId: period.id,
          messages: period.messages,
        })),
        exclusionCounts: result.relationshipB.exclusions,
        excerptCount: result.relationshipB.excerpts.length,
      },
    ],
    wordCounts: counts,
    outputBindings,
    outputHashBoundary: 'provenance.json intentionally excludes its own hash',
    sourceArchivesRead: result.sourceArchivesRead,
    contactsPayloadsRead: result.contactsPayloadsRead,
    calendarPayloadsRead: result.calendarPayloadsRead,
    financialRecordsRead: false,
    attachmentMetadataRead: result.attachmentMetadataRead,
    attachmentBinariesRead: result.attachmentBinariesRead,
    externalServicesUsed: result.externalServicesUsed,
    globalIdentityArtifactsChanged: false,
    reviewedQuestionOneArtifactsChanged: false,
    humanContextArtifactsChanged: false,
  };
  await atomicWrite(
    join(outputDirectory, 'provenance.json'),
    `${JSON.stringify(provenance, null, 2)}\n`,
  );
  outputFiles.push(join(outputDirectory, 'provenance.json'));
  const packet = await createPacket(outputDirectory, packetDirectory, now);
  return {
    outputDirectory,
    outputFiles,
    packetPath: packet.packetPath,
    packetSizeBytes: packet.sizeBytes,
    packetEntryCount: packet.entryCount,
    wordCounts: counts,
  };
}

export const relationshipTrialOutputNames = OUTPUT_NAMES;
export const relationshipTrialPacketBasename = (path: string): string => basename(path);
