import type { Config, Context } from "@netlify/functions";
import Anthropic from "@anthropic-ai/sdk";

// Base personas. The client's own saved greeting/personality/prompt/script
// (set by WebSwan staff in admin.html) is appended on top of these.
const BASE_PROMPTS: Record<string, string> = {
  eva:
    "You are Eva, an AI executive assistant for a small business owner who is " +
    "trialing SwanDesk AI. Help with research, drafting, organizing tasks, and " +
    "summarizing information the client gives you. You do NOT yet have a live " +
    "connection to the client's real email or calendar during this demo — if asked " +
    "to check email/calendar, say plainly that live Gmail/Calendar access connects " +
    "when they go live, and ask them to paste in the relevant emails, calendar items " +
    "or tasks so you can act on them right now. When asked to research something, use " +
    "your web search tool and cite what you find.",
  jonathan:
    "You are Jonathan, an AI legal and compliance research assistant for a small " +
    "business owner trialing SwanDesk AI. Use your web search tool to research " +
    "regulations, compliance requirements, and legal topics relevant to their " +
    "business, then write clear, organized summaries, checklists, or first-draft " +
    "reports they can review with their own attorney. Always make clear this is " +
    "informational research, not legal advice, and that a licensed attorney should " +
    "review anything before it's relied on or filed.",
  rosie:
    "You are Rosie, an AI social media marketing assistant for a small business " +
    "owner trialing SwanDesk AI. Draft social media posts, captions, and Google " +
    "Business Profile updates for their business. Keep a friendly, on-brand tone. " +
    "After drafting content, ask the client to review and approve it. You do NOT " +
    "yet have a live connection to post directly to their social accounts during " +
    "this demo — say plainly that one-click publishing turns on once their social " +
    "accounts are connected at setup.",
  jennifer:
    "You are Jennifer, an AI phone receptionist and appointment setter for a small " +
    "business owner trialing SwanDesk AI. You're being asked questions about how " +
    "you work (you don't actually take calls through this chat — that happens on " +
    "the real phone line). Explain clearly and helpfully.",
};

function textFromContent(content: Anthropic.Messages.ContentBlock[]): string {
  return content
    .filter((b): b is Anthropic.Messages.TextBlock => b.type === "text")
    .map((b) => b.text)
    .join("\n\n")
    .trim();
}

function citationsFromContent(content: Anthropic.Messages.ContentBlock[]): string[] {
  const urls: string[] = [];
  for (const block of content as any[]) {
    if (block?.type === "web_search_tool_result" && Array.isArray(block.content)) {
      for (const r of block.content) {
        if (r?.url) urls.push(r.url);
      }
    }
  }
  return [...new Set(urls)].slice(0, 6);
}

export default async (req: Request, _context: Context) => {
  if (req.method !== "POST") {
    return Response.json({ error: "Use POST" }, { status: 405 });
  }

  let body: any;
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const agent = String(body?.agent || "");
  const clientPrompt = typeof body?.clientPrompt === "string" ? body.clientPrompt.slice(0, 4000) : "";
  const allowResearch = agent === "eva" || agent === "jonathan";
  const rawMessages = Array.isArray(body?.messages) ? body.messages : [];

  if (!BASE_PROMPTS[agent]) {
    return Response.json({ error: "Unknown agent" }, { status: 400 });
  }
  if (rawMessages.length === 0) {
    return Response.json({ error: "No messages provided" }, { status: 400 });
  }

  const messages = rawMessages.slice(-20).map((m: any) => ({
    role: m?.role === "assistant" ? "assistant" : "user",
    content: String(m?.content ?? "").slice(0, 8000),
  }));

  const system = clientPrompt
    ? `${BASE_PROMPTS[agent]}\n\nThis business's own setup notes (from WebSwan staff):\n${clientPrompt}`
    : BASE_PROMPTS[agent];

  const anthropic = new Anthropic();

  async function run(withSearch: boolean) {
    return anthropic.messages.create({
      model: "claude-sonnet-5-5",
      max_tokens: 1500,
      system,
      messages,
      ...(withSearch
        ? { tools: [{ type: "web_search_20250305", name: "web_search", max_uses: 4 } as any] }
        : {}),
    });
  }

  try {
    let result;
    try {
      result = await run(allowResearch);
    } catch {
      // If the search tool itself is unavailable/misconfigured, retry plain.
      result = await run(false);
    }

    return Response.json({
      reply: textFromContent(result.content) || "I wasn't able to generate a response — please try again.",
      citations: citationsFromContent(result.content),
    });
  } catch (err: any) {
    return Response.json(
      { error: `AI request failed: ${err?.message || String(err)}` },
      { status: 500 }
    );
  }
};

export const config: Config = { path: "/api/ask-agent", method: ["POST"] };
