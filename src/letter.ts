import ruleset from '../prep/rules/ftc-453@2026.1.json';
import txRuleset from '../prep/rules/tx-651@2026.2.json';
import { STATES } from './audit';
import { FEDERAL_EXEMPTIONS, isCheckedState, isExemptState, STATE_RULESETS } from './rules/states';
import type { GplExtraction } from './extraction';
import type { Finding, Report, Verdict } from './rules/types';

export type LetterInput = {
  extraction: GplExtraction | null;
  report: Report;
  modelName: string;
  // When the review finished; the letter, its closing line and the PDF filename all use it.
  date: Date;
  // When this file was first uploaded; a repeat upload reuses the audit, so this stays fixed.
  uploadedAt: Date;
  docSha256: string;
};

export type LetterMode = 'screen' | 'print';

const ESCAPES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const escapeHtml = (value: unknown) => String(value).replace(/[&<>"']/g, (ch) => ESCAPES[ch]!);

// Compliance-reviewed wording. Shown on the page before any upload and as the letter's postscript.
// Why state checks did or did not run. Reports from before engine-7 carry no jurisdiction: say nothing.
export function stateSentence(report: Report, extraction: GplExtraction | null): string | null {
  const j = report.jurisdiction;
  if (!j) return null;
  if (isCheckedState(j.state)) {
    const name = STATE_RULESETS[j.state].name;
    return j.source === 'upload'
      ? `${name} requirements were checked because ${name} was chosen as the funeral home’s state.`
      : `${name} requirements were checked because the list’s address is in ${name}.`;
  }
  if (isExemptState(j.state)) {
    const ex = FEDERAL_EXEMPTIONS[j.state];
    const why = j.source === 'upload' ? `${ex.name} was chosen as the funeral home’s state` : `The list’s address is in ${ex.name}`;
    return `${why}. ${ex.name} holds a partial exemption from the federal Funeral Rule (${ex.source}): only its rules against misrepresentations and required purchases, 16 CFR 453.3(a)–(d) and 453.4, apply there, so the other federal checks are marked not applicable. Itemized does not check ${ex.name} law.`;
  }
  if (j.state) {
    const name = STATES[j.state] ?? j.state;
    return `${name} was chosen as the funeral home’s state. Itemized does not check ${name} law, so only the federal Funeral Rule was checked.`;
  }
  return extraction?.address
    ? 'Only the federal Funeral Rule was checked: the list’s address is not in a state Itemized checks, and no state was chosen.'
    : 'Only the federal Funeral Rule was checked: the list shows no address, and no state was chosen.';
}

export const LIMITS_PARAGRAPHS = `<p>Itemized is an automated, AI-assisted check of a General Price List against the federal FTC Funeral Rule (16 CFR Part 453). When the funeral home is in Texas, Florida or Ohio, by the state chosen at upload or else by the list’s address, it also checks a few price-list requirements that state adds: in Texas, Occupations Code §651.405 and §651.4055 and Texas Funeral Service Commission rules 22 TAC §203.9, §203.46 and §203.49; in Florida, Florida Statutes §497.152(12)(b) and §497.4555; in Ohio, which adopts the federal rule, Ohio Revised Code §4717.13. It does not check any other state law. In Arizona, which the FTC exempted from most of the federal rule in 1987, it applies only the federal provisions that still apply there. It does not check the Casket Price List, the Outer Burial Container Price List, the Urn Price List or the Statement of Funeral Goods and Services Selected.</p>
      <p>The AI can misread documents, especially photos. These results are not legal advice and are not a finding that anyone broke the law.</p>
      <p><strong>Funeral homes:</strong> confirm any result with your attorney or your state funeral regulator before acting on it.</p>
      <p><strong>Families:</strong> if something here concerns you, ask the funeral home about it. You can also contact the Federal Trade Commission or the state agency that licenses funeral homes.</p>`;

const REVIEW_NOTES = {
  deterministic: 'Itemized could not read or match this part of the list clearly enough to decide. A person should check it.',
  semantic: 'This item calls for judgment about wording or placement. A person should read the quoted text and decide.',
  legal: 'Itemized read this part of the list. Whether it meets the requirement depends on how the law is read, or on facts the list does not show, such as payment terms. A person should decide.',
} as const;

// Keyed on the ruleset's engine, not the stored finding, so reports saved before this note existed get it too.
const ENGINE_OF = new Map(ruleset.checks.map((c) => [c.id, c.engine]));
// Texas checks review by design where the law or off-list facts decide; a misread is still a misread.
const misread = (f: Finding) => /^(extraction|photo)_uncertain:/.test(f.reason);
const reviewNote = (f: Finding) =>
  REVIEW_NOTES[ENGINE_OF.get(f.checkId) === 'semantic' ? 'semantic' : f.checkId.startsWith('TX-') && !misread(f) ? 'legal' : 'deterministic'];

const BASIS: Record<string, string> = { ...ruleset.basis_values, ...txRuleset.basis_values };

const DETAILED: [Verdict, string][] = [
  ['fail', 'Did not pass'],
  ['review', 'Needs a person’s review'],
];
const LISTED: [Verdict, string][] = [
  ['pass', 'Passed'],
  ['not_applicable', 'Not applicable to this list'],
];

export const letterDate = (date: Date) =>
  date.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' });

export const citeOf = (f: Finding) => f.cite || BASIS[f.basis] || '';

// Shared by the PDF and the fix-prompt download so both files of one review sort together.
export function fileStem(provider: string | null, date: Date): string {
  const slug = (provider ?? '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60)
    .replace(/-+$/, '');
  return `${slug || 'price-list'}-${date.toISOString().slice(0, 10)}`;
}

type DisclosureKey = keyof typeof ruleset.disclosures;
type Segment = { kind: string; t?: string; name?: string; when?: string; within?: string; omission_note?: string };

// Checks that report a required statement as missing or reworded, and the statement each one asks for.
const STATEMENT_OF: Record<string, DisclosureKey> = {
  'C-010': 'D-selection',
  'C-022': 'D-basic-nondeclinable',
  'C-024': 'D-basic-in-casket',
  'C-030': 'D-embalming',
  'C-044': 'D-alt-container',
  'C-072': 'D-casket-list',
  'C-073': 'D-obc-list',
};
// C-073 covers two statements; its evidence names D-obc-legal only when that one was the one checked.
const statementOf = (f: Finding): DisclosureKey | undefined =>
  f.checkId === 'C-073' && f.evidence.disclosureId === 'D-obc-legal' ? 'D-obc-legal' : STATEMENT_OF[f.checkId];

const CONDITION_LABELS: Record<string, string> = {
  basic_services_declared_nondeclinable: 'your basic services fee cannot be declined',
};

// Wording comes only from the ruleset's segments. An optional phrase with an omission note is kept
// inline. The full Rule wording is lawful everywhere, and leaving the phrase out is lawful only in some states.
export function requiredWording(id: DisclosureKey): string {
  const out: string[] = [];
  for (const s of ruleset.disclosures[id].segments as readonly Segment[]) {
    if (s.kind === 'conditional') {
      out.push(`[only when ${CONDITION_LABELS[s.when!] ?? s.when}: ${s.t}]`);
      continue;
    }
    const piece = s.kind === 'slot' ? `[${s.name}]` : s.kind === 'optional' && !s.omission_note ? `[optional: ${s.t}]` : s.t!;
    if (s.within === 'previous' && out.length) out[out.length - 1] = out[out.length - 1]!.replace(/\]$/, ` ${piece}]`);
    else out.push(piece);
  }
  // The ruleset splits statements at optional, conditional and slot pieces, so a sentence-ending
  // period that follows one of them belongs to no piece. The Rule's text ends every sentence.
  const ended = out.map((p) => (p.startsWith('[only when') && !/[.?!]\]$/.test(p) ? p.replace(/\]$/, '.]') : p));
  const text = ended.join(' ');
  return /[.?!]$/.test(text) ? text : `${text}.`;
}

const PROMPT_LABELS: [Verdict, string][] = [
  ['fail', 'Did not pass'],
  ['review', "Needs a person's review"],
];

const oneLine = (text: string) => text.replace(/\s+/g, ' ').trim();

function promptBlock(f: Finding, label: string): string {
  const cite = citeOf(f).replace(/\.$/, '');
  const lines = [`- ${label}: ${oneLine(f.title)}${cite ? ` (${cite})` : ''}. ${oneLine(f.plain)}`];
  if (f.evidence.quote) {
    lines.push(`  From our list${f.evidence.page ? `, page ${f.evidence.page}` : ''}: "${oneLine(f.evidence.quote)}"`);
  }
  const statement = statementOf(f);
  if (statement) lines.push(`  Required wording: "${requiredWording(statement)}"`);
  return lines.join('\n');
}

// Plain text, never HTML. It is copied to the clipboard and saved as .txt as-is.
export function fixPromptText(report: Report): string | null {
  const blocks = PROMPT_LABELS.flatMap(([verdict, label]) =>
    report.findings.filter((f) => f.verdict === verdict).map((f) => promptBlock(f, label)),
  );
  if (!blocks.length) return null;
  const state = report.findings.some((f) => f.checkId.startsWith('TX-')) ? 'Texas'
    : report.findings.some((f) => f.checkId.startsWith('FL-')) ? 'Florida'
    : report.findings.some((f) => f.checkId.startsWith('OH-')) ? 'Ohio' : null;
  return `I run a funeral home. Below is a review of our General Price List against the Federal Trade Commission's Funeral Rule (16 CFR Part 453)${state ? ` and the price-list requirements ${state} adds` : ''}, made by Itemized. Please help me draft a revised General Price List.

Rules for your draft:
- Keep every price exactly as it is. Do not invent, change or remove prices. If a required item needs a price we have not given, write [PRICE NEEDED] and leave it for me.
- Where a required statement is missing or worded differently, add the exact required wording given below. Do not paraphrase it.
- For items marked "Needs a person's review", do not change anything. List them at the end as questions for me.
- Do not add services, packages or claims that are not already on our list.
- At the end, list every change you made and every question for me.
- Remind me to have the final list checked by our attorney or our state funeral regulator before we use it.

Itemized findings:
${blocks.join('\n')}

Our current General Price List is attached.`;
}

function fixPromptSection(report: Report, filename: string): string {
  const text = fixPromptText(report);
  if (!text) return '';
  return `<section class="group fix-prompt" aria-labelledby="fix-prompt-heading">
      <h3 id="fix-prompt-heading">Fix it with your AI assistant</h3>
      <p>Copy this prompt into an AI assistant such as ChatGPT or Claude, and attach your price list.</p>
      <pre id="fix-prompt-text" tabindex="0" aria-labelledby="fix-prompt-heading">${escapeHtml(text)}</pre>
      <div class="fix-prompt-actions">
        <button type="button" class="btn" data-fix-prompt="copy">Copy prompt</button>
        <button type="button" class="btn" data-fix-prompt="download" data-filename="${escapeHtml(filename)}">Download as text</button>
        <p class="actions-status" id="fix-prompt-status" role="status" aria-live="polite"></p>
      </div>
    </section>`;
}

export function findingItem(f: Finding): string {
  const quote = f.evidence.quote
    ? `<blockquote>${escapeHtml(f.evidence.quote)}<span class="from">${
        f.evidence.page ? `From your list, page ${escapeHtml(f.evidence.page)}` : 'From your list'
      }</span></blockquote>`
    : '';
  const note = f.verdict === 'review' ? `<p class="review-note">${reviewNote(f)}</p>` : '';
  return `<li class="finding"><h4>${escapeHtml(f.title)}</h4><p class="plain">${escapeHtml(f.plain)}</p>${quote}${note}<div class="margin">${escapeHtml(citeOf(f))}</div></li>`;
}

const simpleItem = (f: Finding) =>
  `<li><span>${escapeHtml(f.title)}</span><span class="cite">${escapeHtml(citeOf(f))}</span></li>`;

// Zero counts are left out: "0 did not pass, 0 need review, and 40 passed" read as a contradiction.
export function summarySentence(fail: number, review: number, pass: number): string {
  const ran = fail + review + pass;
  if (ran === 0) return 'Itemized could not run any checks on this list.';
  if (fail === 0 && review === 0) return `All <strong>${pass}</strong> checks Itemized could run on this list passed.`;
  const parts = [
    fail ? `<strong>${fail}</strong> did not pass` : '',
    review ? `<strong>${review}</strong> ${review === 1 ? 'needs' : 'need'} a person’s review` : '',
    pass ? `<strong>${pass}</strong> passed` : '',
  ].filter(Boolean);
  const joined = parts.length === 1 ? parts[0] : parts.length === 2 ? `${parts[0]} and ${parts[1]}` : `${parts[0]}, ${parts[1]}, and ${parts[2]}`;
  return `Of the ${ran} checks Itemized could run on this list, ${joined}.`;
}

export function renderLetterHtml({ extraction, report, modelName, date, uploadedAt, docSha256 }: LetterInput, mode: LetterMode = 'screen'): string {
  const provider = extraction?.providerName;
  const when = letterDate(date);
  // Reports stored before Texas checks existed have no `rulesets`; they name the federal ruleset only.
  const stateRuleset = report.rulesets?.slice(1)[0] ?? null;
  const stateName = report.jurisdiction && isCheckedState(report.jurisdiction.state) ? STATE_RULESETS[report.jurisdiction.state].name
    : stateRuleset?.startsWith('tx-') ? 'Texas' : null;
  const stateLine = stateSentence(report, extraction);
  const c = report.counts;
  const byVerdict = (v: Verdict) => report.findings.filter((f) => f.verdict === v);

  const detailed = DETAILED.map(([verdict, label]) => {
    const items = byVerdict(verdict);
    if (!items.length) return '';
    return `<section class="group ${verdict}"><h3>${label}<span class="count">${items.length}</span></h3><ul class="findings">${items.map(findingItem).join('')}</ul></section>`;
  }).join('');

  // A closed <details> prints collapsed, so the PDF renders these groups open.
  const listed = LISTED.map(([verdict, label]) => {
    const items = byVerdict(verdict);
    if (!items.length) return '';
    return `<details class="group"${mode === 'print' ? ' open' : ''}><summary>${label} (${items.length})</summary><ul class="simple">${items.map(simpleItem).join('')}</ul></details>`;
  }).join('');

  const notRun = report.notRun.length
    ? `<p>${report.notRun.length} further checks that need judgment about wording and placement are not part of this review yet.</p>`
    : '';

  return `<p class="letter-date">${escapeHtml(when)}</p>
    <h2 class="letter-re" id="letter-re" tabindex="-1">Re: ${provider ? `the General Price List of ${escapeHtml(provider)}` : 'your General Price List'}</h2>
    <p class="summary">${summarySentence(c.fail, c.review, c.pass)}</p>
    <dl class="key" aria-label="How to read this review">
      <div><dt>Did not pass</dt><dd>A requirement Itemized could check directly against the text of the Rule, or of Texas law for a Texas list, was not met on this list.</dd></div>
      <div><dt>Needs a person’s review</dt><dd>Itemized could not decide on its own, or the item calls for judgment.</dd></div>
      <div><dt>Passed</dt><dd>The requirement was met.</dd></div>
      <div><dt>Not applicable</dt><dd>The requirement does not apply to this list, for example because the funeral home does not list that service.</dd></div>
    </dl>
    ${detailed}${listed}
    ${mode === 'screen' ? fixPromptSection(report, `itemized-fix-prompt-${fileStem(provider ?? null, date)}.txt`) : ''}
    <div class="closing">
      <p class="signature">Itemized</p>
      <p>Read by ${escapeHtml(modelName)}. Checked against the FTC Funeral Rule, ruleset ${escapeHtml(report.rulesetId)}@${escapeHtml(report.rulesetVersion)}${stateRuleset && stateName ? `, and ${stateName} price-list requirements, ruleset ${escapeHtml(stateRuleset)}` : ''}, on ${escapeHtml(when)}.</p>${stateLine ? `
      <p>${escapeHtml(stateLine)}</p>` : ''}
      <p>This review covers the document first uploaded to Itemized on ${escapeHtml(letterDate(uploadedAt))} (file fingerprint ${escapeHtml(docSha256.slice(0, 12).toLowerCase())}). Itemized does not verify who published the document.</p>
      ${notRun}
    </div>
    <section class="limits" aria-labelledby="letter-limits">
      <h3 id="letter-limits">About these results</h3>
      ${LIMITS_PARAGRAPHS}
    </section>`;
}
