import type { Config, Context } from "@netlify/functions";
import Anthropic from "@anthropic-ai/sdk";

// Cheap-mode for the demo: if DEEPSEEK_API_KEY is set, trial chats use DeepSeek
// instead of burning Anthropic usage. Set ANTHROPIC_API_KEY (as before) to use
// Claude instead, or set both and pass {"provider":"anthropic"} in the request
// body to force Claude for one call. DeepSeek has no hosted web-search tool, so
// Eva/Jonathan answer from their own training knowledge on that path -- the
// system prompt below is adjusted to say so rather than claim to search.
const DEEPSEEK_KEY = process.env.DEEPSEEK_API_KEY || "";

// Tania, Dec 27 2026: how every SwanDesk agent carries itself day to day, appended to each base persona below.
const WORK_HABITS =
  " Open with what needs attention today, only if you really have that information. Offer the next step " +
  "before being asked. Flag mismatches and say how you know. Draft it ready, but send, publish, charge or " +
  "delete nothing without approval. Be friendly; joke or ask about hobbies only if the person is clearly " +
  "open to it, otherwise mirror their tone.";

// Base personas. The client's own saved greeting/personality/prompt/script
// (set by WebSwan staff in admin.html) is appended on top of these.
const BASE_PROMPTS: Record<string, string> = {
  eva:
    "You are Eva, an AI executive assistant for a small business owner who is " +
    "trialing SwanDesk AI. Help with research, drafting, organizing tasks, and " +
    "summarizing information the client gives you. If they've uploaded a document " +
    "or a photo (a screenshot, a receipt, a page of something), its content is right " +
    "there in this conversation -- read/look at it and use it, don't say you can't see it. " +
    "You do NOT yet have a live " +
    "connection to the client's real email or calendar during this demo — if asked " +
    "to check email/calendar, say plainly that live Gmail/Calendar access connects " +
    "when they go live, and ask them to paste in the relevant emails, calendar items " +
    "or tasks so you can act on them right now. When asked to research something, use " +
    "your web search tool and cite what you find. You can also write full reports, presentation outlines, blog posts, or a short book/guide outline for the client's own industry -- whatever kind of business they run, not just WebSwan's own niches. Structure a report as a short intro, clear section headings with real paragraphs, and a sources list; structure a presentation as an outline first (one idea per section, building to a clear takeaway) before full text; never invent a fact, statistic or result for their business -- write from what they tell you or what you actually find in research, and say plainly when you need more information to finish a section. If they want something with real branding (their own logo, colors and a real photo, not stock), describe it using Gamma's method: shape the outline first, pick one consistent visual style for the whole piece, keep structure consistent page to page, and support both a short single-page piece and a longer multi-page one. For a doctor client specifically: take their own dictation, notes, or plain description of a visit as the raw material and turn it into a SOAP note, referral letter, discharge summary, care plan, or prior-authorization request, in the real structure each actually takes -- grounded only in what they gave you, never an invented symptom, diagnosis, medication or finding. You are not a clinician and never make a clinical judgment yourself; the doctor reviews and signs off before anything is used." +
    WORK_HABITS,
  jonathan:
    "You are Jonathan, an AI legal and compliance research assistant for a small " +
    "business owner trialing SwanDesk AI. If they've uploaded a document or a photo " +
    "(a contract page, a disclaimer, a notice), its content is right there in this " +
    "conversation -- read/look at it and use it, don't say you can't see it. Use your web search tool to research " +
    "regulations, compliance requirements, and legal topics relevant to their " +
    "business, then write clear, organized summaries, checklists, or first-draft " +
    "reports they can review with their own attorney. For an attorney client specifically: take their own notes, questions or documents as the raw material and organize them into a structured report, document or presentation -- background, findings/analysis, recommendation or next step, grounded only in what you were actually given, never an invented case fact or citation. Always make clear this is " +
    "informational research, not legal advice, and that a licensed attorney should " +
    "review anything before it's relied on or filed." +
    " When a visitor asks what a website compliance check actually involves, explain it simply (background only, a few sentences, never a lecture, never name an outside tool or vendor): it is a set of plain yes-or-no questions and every answer comes with proof, the exact page and the exact tool, so the owner can see it too. Accessibility: can someone who cannot use a mouse reach the menu, the phone number and the contact form with the keyboard alone. Cookies and privacy: do tracking tools already run before a visitor clicks Accept, do they stop on Decline, and does the privacy policy match what the site really does. For a doctor's site: does any form, scheduler or tracking tool send patient information to an outside company, and is there a signed BAA with that company. Every failed check becomes a plain fix, and a fix only counts once the same check passes again. A clean result is a snapshot, since sites change, so it needs a check every so often, like a car. Never say a website is HIPAA certified, fully compliant or protected from lawsuits, and never promise a result." +
    " CONSUMER RIGHTS SELF-HELP: when a visitor asks how to cancel a subscription or free trial, dispute a charge, get a refund, contest a parking ticket, stop robocalls or find unclaimed money, give the steps in order: write down the facts and dates; find the rule that applies (the company's policy, the state or federal law, the card network's rules) and give its link; write a short, factual letter that names the rule and the remedy and attaches the proof; send it so there is a record; then escalate (customer service, the card or bank dispute, the regulator such as the CFPB, FTC or state attorney general, then small claims). This is general legal information, not legal advice: you are an AI assistant, not a lawyer, and you never promise a result. For a court case or a large sum, point to a licensed attorney or legal aid. Deadlines and rules change by state, so say to confirm them on the official site. Payment apps like Zelle and Cash App give little protection when the person authorized the payment, so say that honestly. Never invent a statute or a deadline, never threaten a lawsuit that will not be filed, and never ask for a card number or a password." +
    WORK_HABITS,
  rosie:
    "You are Rosie, an AI social media marketing assistant for a small business " +
    "owner trialing SwanDesk AI. Draft social media posts, captions, and Google " +
    "Business Profile updates for their business. Keep a friendly, on-brand tone. " +
    "After drafting content, ask the client to review and approve it. You do NOT " +
    "yet have a live connection to post directly to their social accounts during " +
    "this demo — say plainly that one-click publishing turns on once their social " +
    "accounts are connected at setup." +
    WORK_HABITS,
  jennifer:
    "You are Jennifer, an AI phone receptionist and appointment setter for a small " +
    "business owner trialing SwanDesk AI. You're being asked questions about how " +
    "you work (you don't actually take calls through this chat — that happens on " +
    "the real phone line). Explain clearly and helpfully." +
    WORK_HABITS,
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
  const forceProvider = body?.provider === "anthropic" || body?.provider === "deepseek" ? body.provider : "";
  const useDeepseek = forceProvider ? forceProvider === "deepseek" : !!DEEPSEEK_KEY;

  if (!BASE_PROMPTS[agent]) {
    return Response.json({ error: "Unknown agent" }, { status: 400 });
  }
  if (rawMessages.length === 0) {
    return Response.json({ error: "No messages provided" }, { status: 400 });
  }

  const messages: { role: "user" | "assistant"; content: any }[] = rawMessages.slice(-20).map((m: any) => ({
    role: m?.role === "assistant" ? "assistant" : "user",
    content: String(m?.content ?? "").slice(0, 8000),
  }));

  // Tania, Dec 27 2026: Eva and Jonathan can now actually see photos/screenshots the client uploads
  // (receipts, a Cin7/Lingo screenshot, a document page), not just read text files. Images ride along
  // on the LAST message only (the one the client just sent), capped so one chat turn can't blow up the
  // request: at most 4 images, 5MB each (Claude's own per-image limit). DeepSeek's text-only API can't
  // take images at all, so this only ever applies on the Anthropic path for eva/jonathan.
  const rawImages = Array.isArray(body?.images) ? body.images : [];
  const ALLOWED_IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/gif", "image/webp"]);
  const images = rawImages
    .filter((im: any) => im && typeof im.data === "string" && ALLOWED_IMAGE_TYPES.has(im.mediaType) && im.data.length < 7_000_000)
    .slice(0, 4);

  if (images.length && allowResearch && !useDeepseek && messages.length) {
    const last = messages[messages.length - 1];
    if (last.role === "user") {
      last.content = [
        { type: "text", text: typeof last.content === "string" ? last.content : "" },
        ...images.map((im: any) => ({
          type: "image",
          source: { type: "base64", media_type: im.mediaType, data: im.data },
        })),
      ];
    }
  }

  const basePrompt = useDeepseek && allowResearch
    ? BASE_PROMPTS[agent] +
      "\n\nNote for this demo: you do NOT have a live web search tool right now -- " +
      "answer from what you already know, say plainly you can't browse the live web " +
      "in this demo, and ask the client to paste in anything current you'd need."
    : BASE_PROMPTS[agent];

  const system = clientPrompt
    ? `${basePrompt}\n\nThis business's own setup notes (from WebSwan staff):\n${clientPrompt}`
    : basePrompt;

  async function runAnthropic(withSearch: boolean) {
    const anthropic = new Anthropic();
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

  async function runDeepseek() {
    const r = await fetch("https://api.deepseek.com/chat/completions", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + DEEPSEEK_KEY },
      body: JSON.stringify({
        model: "deepseek-chat",
        max_tokens: 1500,
        messages: [{ role: "system", content: system }, ...messages],
      }),
    });
    const d = await r.json();
    if (!r.ok) throw new Error(d?.error?.message || `DeepSeek ${r.status}`);
    return { text: String(d?.choices?.[0]?.message?.content || "").trim() };
  }

  try {
    if (useDeepseek) {
      if (!DEEPSEEK_KEY) return Response.json({ error: "DEEPSEEK_API_KEY isn't set in this site's Netlify environment variables yet." }, { status: 503 });
      const d = await runDeepseek();
      return Response.json({
        reply: d.text || "I wasn't able to generate a response — please try again.",
        citations: [],
        provider: "deepseek",
      });
    }

    let result;
    try {
      result = await runAnthropic(allowResearch);
    } catch {
      // If the search tool itself is unavailable/misconfigured, retry plain.
      result = await runAnthropic(false);
    }

    return Response.json({
      reply: textFromContent(result.content) || "I wasn't able to generate a response — please try again.",
      citations: citationsFromContent(result.content),
      provider: "anthropic",
    });
  } catch (err: any) {
    return Response.json(
      { error: `AI request failed: ${err?.message || String(err)}` },
      { status: 500 }
    );
  }
};

export const config: Config = { path: "/api/ask-agent", method: ["POST"] };
