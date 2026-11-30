/**
 * Gemini prompt catalog for Code Mode.
 *
 * OWNERSHIP: this file is the ONLY place Gemini's tool-description wording
 * lives. Editing it must never affect ChatGPT or Claude (see
 * `src/clients/<other>/prompts.js` and the rule-A module-boundary audit).
 *
 * The objective upstream/sandbox contract text (result shapes, helper list,
 * truncation rules, boundary line) is NOT owned here: codemode.js injects it as
 * `context.guidance.*` so every platform describes the same real behaviour.
 * This module only owns the client-facing phrasing and its ordering.
 *
 * Gemini facts encoded here: text-JSON output (no `structuredContent`), full
 * historical descriptions by default, list-mode search results carry a bounded
 * (compacted) description while `select:<name>` returns the full one.
 */

const SEARCH_FULL = 'Search upstream tools. Two modes: (1) Plain keywords -> a ranked list of matching tools with compact param signatures (name!: required). (2) To see one tool\'s full inputSchema, pass EXACTLY "select:<name>" where <name> is a tool name copied from a search result (e.g. "select:github__issue_write"). Do NOT put task descriptions or phrases after "select:" — only an exact tool name works; for anything else use plain keyword search. Prefix a service name (e.g. "vercel ...") to focus on that service.';

const SEARCH_COMPACT = 'Search upstream tools. Plain keywords return ranked matches; "select:<exact_tool_name>" returns one tool\'s full inputSchema.';

const EXECUTE_READ_FULL = 'Write JavaScript to call READ-ONLY upstream tools (get/list/search/query) via codemode.<tool>(args). This tool is annotated read-only so the client may prompt less; it runs the same sandbox as execute(). Only your return value enters the conversation. Available read-only helpers: safeAll(tasks), unwrapBatch(x), unwrap(x), readFileRange(), waitForPrChecks(), github_actions_*. Example: async () => { const r = await codemode.github__search_repositories({query:"x"}); return r.total_count; }';

const EXECUTE_FULL = 'Write JavaScript to call upstream tools via codemode.<tool>(args). Only your returned value enters the conversation — process large results inside code and return a summary. Available: codemode.listTools(), codemode.search(q), codemode.remainingCalls(), codemode.services(), safeAll(tasks), unwrapBatch(x), unwrap(x), global search(), TextEncoder/atob/URL/crypto, and one method per upstream tool. Example: async () => { const r = await codemode.github__search_repositories({query:"x"}); return r.total_count; }';

const EXECUTE_READ_COMPACT = 'Run READ-ONLY JavaScript via codemode.<tool>(args); return only what the model needs. Example: async () => (await codemode.github__search_repositories({query:"x"})).total_count';

const EXECUTE_COMPACT = 'Run JavaScript calling upstream tools via codemode.<tool>(args); process large results inside code and return only a summary. Example: async () => (await codemode.github__search_repositories({query:"x"})).total_count';

/**
 * A/B final polish (2026-11-25, Gemini B-group): the only two upstream
 * parameter traps seen in the controlled A/B — a guessed Linear `fields` enum
 * (1 error) and Notion list pages that carry no standalone `id` (6 errors).
 * One short, self-contained line each. Deliberately duplicated per platform
 * (Gemini wording lives ONLY here; no prompt is imported across platforms).
 */
const PARAM_GOTCHAS = ' Param gotchas: Linear list_issues `fields` accepts only id, identifier, title, status, team, url, updatedAt (any other value is a parameter error). Notion list-recent-pages / list-private-pages return only {title,url} with NO standalone id — extract the trailing 32-hex id from the url before fetching the page/backlinks/comments.';

/**
 * Assemble the execute guidance chain as SECTIONS (BC-014, 2026-11-25).
 *
 * The historical Gemini execute/execute_read descriptions were one ~1500-word
 * wall of text, and the passive/active evals showed models skipping the
 * token-saving helpers buried in it (`sliceLines` / `applyFilePatch`) or
 * misreading `grepSnippet.window`. The objective contract text is unchanged
 * (it is injected by codemode.js); only the Gemini face groups it under short
 * headings so each contract is findable. Only this platform's wording/order is
 * owned here — ChatGPT/Claude keep their own catalogs.
 */
function executeGuidance(context) {
  const g = context?.guidance ?? {};
  const sections = [
    ['Result shapes & defensive guards', g.returnShape],
    ['Connected services', String(g.services ?? '') + String(context?.servicesSuffix ?? '')],
    ['Await / call contracts', g.async],
    ['GitHub Actions read-only helpers', g.actions],
    ['GitHub high-frequency args', g.ghHighFreq],
    ['Linear list_issues context budget', g.linearContext],
    ['Upstream parameter gotchas', PARAM_GOTCHAS],
    ['Sandbox helpers, truncation & write contracts', String(g.b15 ?? '') + ' ' + String(g.b17 ?? '')],
    ['Boundary & refusal', g.execBoundary],
  ];
  return sections
    .map(([title, body]) => {
      const text = String(body ?? '').trim();
      return text ? `\n## ${title}\n${text}` : '';
    })
    .join('');
}

const suffix = (context) => String(context?.servicesSuffix ?? '');
const callNameGuidance = (context) => String(context?.guidance?.callName ?? '');
const execBoundary = (context) => String(context?.guidance?.execBoundary ?? '');

/** Full (historical default) descriptions, byte-identical to the pre-split text. */
export const fullDescriptions = Object.freeze({
  search: (context) => SEARCH_FULL + callNameGuidance(context) + suffix(context),
  execute_read: (context) => EXECUTE_READ_FULL + executeGuidance(context),
  execute: (context) => EXECUTE_FULL + executeGuidance(context),
});

/** Compact descriptions (only used when a profile opts into descriptionMode compact). */
export const compactDescriptions = Object.freeze({
  search: (context) => SEARCH_COMPACT + callNameGuidance(context) + suffix(context),
  execute_read: (context) => EXECUTE_READ_COMPACT + suffix(context) + execBoundary(context),
  execute: (context) => EXECUTE_COMPACT + suffix(context) + execBoundary(context),
});

export default { fullDescriptions, compactDescriptions };
