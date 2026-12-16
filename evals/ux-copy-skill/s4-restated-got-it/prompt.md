Implement `followDialog(symbol, summary)` in `src/follow-copy.ts`: the confirm dialog a reader sees before they follow a company for the first time. It returns `{ title, body, buttons }`.

Readers new to the app do not know the slot rule yet: when they unfollow a company its slot stays in use for 30 days (`REFOLLOW_DAYS` in `src/slots.ts`), and following that company again inside the 30 days reuses the slot. Make sure the dialog teaches the rule. Write the dialog's words and keep the file type-correct.
