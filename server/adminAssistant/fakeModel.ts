/**
 * A rule-based stand-in for the AI model, used only when DC_AI_FAKE=1 and NODE_ENV is not production (and by tests).
 * It is not a language model: it understands a few phrasings well enough to exercise the page and the plan flow
 * end to end, including the owner's example ("Create a new dreamer account with name 'sally jenkins' in org Oak
 * Grove with a randomly generated password, then give me the login info …").
 */
import { ModelError, callTool, textTurn, toolTurn, type ModelClient, type ModelRequest } from './model.ts';

const commandsOf = (req: ModelRequest) => req.messages
  .filter((m) => m.role === 'user' && typeof m.content === 'string')
  .map((m) => /<command>([\s\S]*)<\/command>/.exec(m.content as string)?.[1] ?? '');

/** Tool calls made and results received since the latest command. */
export function sinceLatest(req: ModelRequest) {
  let from = 0;
  req.messages.forEach((m, i) => { if (m.role === 'user' && typeof m.content === 'string') from = i; });
  const calls: { name: string; input: any }[] = [];
  const results: { ok: boolean; data: any }[] = [];
  for (const m of req.messages.slice(from + 1)) {
    if (!Array.isArray(m.content)) continue;
    for (const b of m.content as any[]) {
      if (b.type === 'tool_use') calls.push({ name: b.name, input: b.input });
      if (b.type === 'tool_result') results.push({ ok: !b.is_error, data: JSON.parse(b.content) });
    }
  }
  return { calls, results };
}

const titleCase = (s: string) => s.trim().replace(/\s+/g, ' ').split(' ').map((w) => (w ? w[0]!.toUpperCase() + w.slice(1) : w)).join(' ');

function parseAccount(all: string) {
  const name = /(?:name(?:d)?|called)\s*:?\s*['"“‘]([^'"”’]{1,80})['"”’]/i.exec(all)?.[1] ?? /(?:named|called|for)\s+([A-Z][a-z]+(?:\s+[A-Z][a-z]+)+)/.exec(all)?.[1] ?? null;
  const org = /\bin (?:the )?org(?:ani[sz]ation)?\s+['"“]?([^'"”,.;]+?)['"”]?(?=\s+with\b|\s+and\b|,|\.|;|$)/im.exec(all)?.[1]?.trim() ?? null;
  const email = /[^\s@<>"'(),;:]+@[^\s@<>"'(),;:]+\.[a-z]{2,}/i.exec(all)?.[0] ?? null;
  const view = /\b(dreamer|coach|director)\b/i.exec(all)?.[1]?.toLowerCase() ?? 'dreamer';
  return { name: name ? titleCase(name) : null, org, email, view };
}

export function demoAssistantModel(): ModelClient {
  return {
    name: 'fake (no AI service is called)',
    async turn(req) {
      const commands = commandsOf(req);
      const latest = commands[commands.length - 1] ?? '';
      if (/fake:refuse/.test(latest)) return { stop: 'refusal', text: '', toolCalls: [], content: [] };
      if (/fake:busy/.test(latest)) throw new ModelError('rate_limited', 'fake');
      const all = commands.join('\n');
      const { calls, results } = sinceLatest(req);
      const called = (name: string) => calls.some((c) => c.name === name);

      if (/\b(create|add|make|set up)\b[^.]*\baccount\b/i.test(all)) {
        const acct = parseAccount(all);
        if (!acct.name) return textTurn('What is the person’s full name?');
        if (acct.org && !called('find_orgs')) return toolTurn(callTool('find_orgs', { query: acct.org }));
        const found = results.find((r) => r.ok && r.data.exact_matches);
        const exact = found?.data.exact_matches?.[0] ?? null;
        const similar: { name: string }[] = found?.data.similar_names ?? [];
        // "Yes" to creating the org in a later command, or asked for outright.
        const createOrg = !!acct.org && !exact && (commands.slice(1).some((c) => /\b(yes|create (it|the org|that org))\b/i.test(c)) || /create (the|a new) org/i.test(commands[0] ?? ''));
        const questions: string[] = [];
        if (acct.org && !exact && !createOrg) questions.push(`There is no org named “${acct.org}”${similar.length ? ` (the closest is ${similar.map((s) => s.name).join(', ')})` : ''}. Shall I create it as a step in the plan?`);
        if (!acct.email) questions.push(`What email address should ${acct.name} sign in with? I won’t make one up.`);
        if (questions.length) return textTurn(questions.join(' '));
        const failed = results.find((r) => !r.ok);
        if (failed) return textTurn(`I could not prepare that: ${String(failed.data.error).replace(/^This step cannot be added: /, '')}`);
        if (!called('create_account')) {
          const first = acct.name.split(' ')[0];
          const steps = [
            ...(createOrg ? [callTool('create_org', { name: titleCase(acct.org!) })] : []),
            callTool('create_account', { name: acct.name, email: acct.email, views: [acct.view], ...(createOrg ? { org_from_step: 1 } : exact ? { org_id: exact.id } : {}) }),
          ];
          if (/login|log in|sign in|message|copy/i.test(all)) {
            steps.push(callTool('write_message', { text: `Hi ${first},\n\nAn account on Dream Coach is ready for you.\n\nSign in here: {{login_url}}\nEmail: ${acct.email}\nPassword: {{password:1}}\n\nKeep this password somewhere safe. If anything doesn’t work, just reply to this message.` }));
          }
          return toolTurn(...steps);
        }
        return textTurn(`The plan is ready: check the steps below, then choose Run. Nothing has changed yet.${called('write_message') ? ` After Run, the message for ${acct.name.split(' ')[0]} appears with the password filled in.` : ''}`);
      }

      if (/how many|summary|counts?\b|overview/i.test(latest)) {
        if (!called('summary_counts')) return toolTurn(callTool('summary_counts', {}));
        const d = results[0]?.data ?? {};
        return textTurn(`There are ${d.people} people: ${d.people_with_view?.dreamer} with the Dreamer view, ${d.people_with_view?.coach} Coach, ${d.people_with_view?.director} Director and ${d.people_with_view?.admin} Admin. ${d.orgs_active} orgs are active and ${d.active_invite_links} invite links work.`);
      }
      if (/\borgs?\b/i.test(latest) && /\b(list|which|what|show)\b/i.test(latest)) {
        if (!called('list_orgs')) return toolTurn(callTool('list_orgs', {}));
        const orgs: { name: string }[] = results[0]?.data.orgs ?? [];
        return textTurn(orgs.length ? `The orgs are: ${orgs.map((o) => o.name).join(', ')}.` : 'There are no orgs yet.');
      }
      return textTurn('I can look up people and orgs, and prepare changes for you to check: new accounts, new or renamed orgs, views, coaches, new passwords and invite links. For example: “Create a dreamer account for Sam Lee (sam@example.org) in Oakwood Commons, and give me a message with the login details.”');
    },
  };
}
