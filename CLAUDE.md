# Dream Coach

## Spending the owner's Anthropic API key

The live app (Railway) calls the Anthropic API with the owner's `ANTHROPIC_API_KEY`, and every request to it is billed to that key. Ask the data and Team AI use a large model with long prompts and several calls per question, so one question can cost tens of cents.

- **Test locally with the fake model by default.** Use `DC_AI_FAKE=1` with `server/insights/fakeModel.ts`; the e2e config already sets it. This costs nothing.
- **Keep live calls calculated and sparse.** Send a few live questions only when they check something the fake model can't, and choose each one for a reason. Never run batches, loops or repeated eval rounds against the live app.
- **Ask first for anything bigger.** Before running a set of live questions, a recurring or scheduled run, or anything likely to cost more than a couple of dollars, tell the owner roughly how many calls it is and what it will cost, then wait for their go-ahead.
- **Report what was spent.** After any live calls, say how many were sent.
