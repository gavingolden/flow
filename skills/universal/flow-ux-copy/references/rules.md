# flow-ux-copy rules: examples and sources

Read on demand from `SKILL.md`. Each rule has its check, one fail and one pass example and its basis. Bracketed facts such as `[n]` come from the writer's fact sheet, never invented. Fail strings are real strings from the econ-data follow dialog review (PR 1311) and its master branch; product names are kept, file paths dropped.

### R1. One decision, one cost per click

Check: count the resource nouns tied to the primary action; at most one.

- Fail: a follow dialog saying "Following uses 1 slot" and, beside it, "Opening a report uses 1 of your 100 monthly reads". Following spends no reads, so readers believed it did.
- Pass: "Following uses 1 slot. You'll have 7 of 10 left." The reads line lives on the Read button, where reads are spent.

Basis: house rule from PR 1311, where the owner dropped the reads line; consistent with the single-purpose alert guidance in Apple HIG and Material.

### R2. One counting direction per quota

Check: every quota string uses the direction the persistent meter uses (`used` or `remaining`).

- Fail: a meter reading "2 of 3 slots used" above a dialog line "You'll have 1 of 3 left".
- Pass: both say used ("2 of 3 slots used", "Following uses 1 more, so 3 of 3 will be used"), or both say left.

Basis: house rule from PR 1311.

### R3. Numbers grounded in the reader's state

Check: every count has a denominator and a stated starting point.

- Fail: "Following again doesn't use another slot." The reader never learns how many they have.
- Pass: "You unfollowed AAPL on Dec 2, so it still holds a slot. Following it again uses that same slot, not a new one. You'll still have 8 of 10 slots in use."

Basis: house rule from PR 1311; Plain Numbers guidance on giving a number its context.

### R4. Each fact once

Check: each fact appears at most once across title, body, caption and buttons.

- Fail: title "Follow AAPL?", body "Following AAPL keeps its report up to date", note repeating the slot hold in three places, and a "Got it" button.
- Pass: the 30-day hold stated once, in the one line that needs it.

Basis: Microsoft dialog guidance (the body adds to the title, never restates it).

### R5. One confirm, one dismiss, the title's verb

Check: exactly two buttons; the confirm label shares the title's verb.

- Fail: buttons "Cancel", "Follow" and "Got it" under the title "Follow AAPL?".
- Pass: "Cancel" and "Follow" under "Follow AAPL?".

Basis: Microsoft Windows dialog guidance (specific verbs, not Yes/OK); NN/g on confirmation dialogs.

### R6. Confirm only the costly or irreversible

Check: a dialog exists only when the action costs something or cannot be undone; it then names the consequence and the undo path.

- Fail: "Are you sure?" before a free, reversible follow.
- Pass: act at once, toast "Following AAPL" with Undo; or, for a costly action, "This frees nothing for 30 days. Follow AAPL again before then to reuse the slot."

Basis: NN/g on confirmation dialogs; WCAG 2.2 SC 3.3.4 (error prevention for costly or irreversible submissions).

### R7. Outcome, not mechanics

Check: no never-say term used for the system's work; no clause with the system as the actor doing internal work.

- Fail: "Follow AAPL and we'll write its report."
- Pass: "Follow AAPL to get its report. It's usually ready in about [n] minutes."
- Fail: "New AI analysis generation is temporarily paused."
- Pass: "You can read existing reports, but Generate report is unavailable right now."

Basis: NN/g on matching the system to the real world; GOV.UK content design on plain words for what the reader gets.

### R8. Waiting and failed states describe the reader's state

Check: each waiting or failed string carries a time-or-no-estimate phrase and an act-or-nothing-to-do clause, and each claim maps to a code path.

- Fail (waiting): "Refreshing the numeric analysis..."
- Pass: "Updating AAPL's report · usually [n] min"
- Fail (delayed): "We hit a problem writing this report. We'll try again automatically."
- Pass: "Taking longer than usual. It will appear here when ready; nothing to do."
- Fail (failed): "We couldn't write this report after several tries"
- Pass: "No report for AAPL. [Whether the follow and its slot are still in use.] [What the reader can do, or 'Nothing to do.']"

Basis: NN/g on visibility of system status. Only when no honest time estimate exists may a waiting line name progress, and then in the reader's nouns or item counts.

## Mechanics vs. outcomes

| Aspect        | Internal mechanic (cut or translate)                                                                                                                                                       | Reader outcome (write this)                                                                      |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------ |
| What it names | the system's process (write, generate, fetch, refresh, retry, queue), its parts (server, database, worker, cache, model), its vendors and data sources, its internal stage or object names | what the reader has, gets, pays or must do                                                       |
| Timing        | which step is running                                                                                                                                                                      | when the reader will have it: a time, or "no estimate"                                           |
| Failure       | what the system tried and why it failed                                                                                                                                                    | what the reader keeps or loses (the follow, the slot, the read) and whether they can do anything |

Not mechanics, and narrow on purpose: a verb naming the reader's own action on a control they press, and a disclosure the reader needs to judge the content, placed in a disclaimer.

## Sources

Paraphrase these; never quote them.

- GOV.UK content design (https://www.gov.uk/guidance/content-design/writing-for-gov-uk): a government service team's tested plain-words guidance for public services.
- NN/g (https://www.nngroup.com/articles/confirmation-dialog/, https://www.nngroup.com/articles/microcopy/, https://www.nngroup.com/articles/plain-language-experts/): usability research on confirmation dialogs, microcopy and plain language, with tested findings.
- Microsoft Writing Style Guide (https://learn.microsoft.com/en-us/style-guide/welcome/) and Windows dialog guidance (https://learn.microsoft.com/en-us/windows/apps/develop/ui/controls/dialogs-and-flyouts/dialogs): a platform owner's rules for dialog titles, bodies and button labels.
- Mailchimp Content Style Guide (https://styleguide.mailchimp.com/): a long-running product voice guide with error and empty-state advice.
- Shopify Polaris content guidelines (https://polaris-react.shopify.com/content): a design-system owner's copy rules for components.
- Atlassian design system content (https://atlassian.design/foundations/content): component-level copy patterns from a large product suite.
- Apple Human Interface Guidelines, alerts (https://developer.apple.com/design/human-interface-guidelines/alerts): platform guidance on single-purpose alerts and button titles.
- Material Design, dialogs (https://m3.material.io/components/dialogs): platform guidance on dialog structure and actions.
- WCAG 2.2 SC 3.3.4, error prevention (https://www.w3.org/WAI/WCAG22/Understanding/error-prevention-legal-financial-data.html): the standard behind confirming costly or irreversible submissions.
- Plain Numbers (https://plainnumbers.org.uk/): guidance on giving figures the context a reader needs.
