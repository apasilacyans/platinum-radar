// src/lib/agent-detect/registry.ts
// IP list URLs were checked on 2026-12-02. All of them use the
// { creationTime, prefixes: [{ ipv4Prefix } | { ipv6Prefix }] } shape.
// Anthropic publishes one list for its three bots; Claude-User also
// fetches from Anthropic's outbound ranges listed in extraCidrs.

export type AgentDef = {
  name: string;
  vendor: string;
  pattern: RegExp;
  robotsToken: string;
  category: "training_crawler" | "search_crawler" | "user_fetcher";
  ipListUrls: string[];
  extraCidrs: string[];
};

const CLAUDE_LIST = "https://claude.com/crawling/bots.json";
const GOOGLE_LIST = "https://developers.google.com/static/crawling/ipranges/common-crawlers.json";

export const AGENTS: AgentDef[] = [
  { name: "GPTBot", vendor: "OpenAI", pattern: /\bGPTBot\b/i, robotsToken: "GPTBot", category: "training_crawler", ipListUrls: ["https://openai.com/gptbot.json"], extraCidrs: [] },
  { name: "OAI-SearchBot", vendor: "OpenAI", pattern: /\bOAI-SearchBot\b/i, robotsToken: "OAI-SearchBot", category: "search_crawler", ipListUrls: ["https://openai.com/searchbot.json"], extraCidrs: [] },
  { name: "ChatGPT-User", vendor: "OpenAI", pattern: /\bChatGPT-User\b/i, robotsToken: "ChatGPT-User", category: "user_fetcher", ipListUrls: ["https://openai.com/chatgpt-user.json"], extraCidrs: [] },
  { name: "ClaudeBot", vendor: "Anthropic", pattern: /\bClaudeBot\b/i, robotsToken: "ClaudeBot", category: "training_crawler", ipListUrls: [CLAUDE_LIST], extraCidrs: [] },
  { name: "Claude-SearchBot", vendor: "Anthropic", pattern: /\bClaude-SearchBot\b/i, robotsToken: "Claude-SearchBot", category: "search_crawler", ipListUrls: [CLAUDE_LIST], extraCidrs: [] },
  { name: "Claude-User", vendor: "Anthropic", pattern: /\bClaude-User\b/i, robotsToken: "Claude-User", category: "user_fetcher", ipListUrls: [CLAUDE_LIST], extraCidrs: ["160.79.104.0/21", "153.61.208.0/20"] },
  { name: "PerplexityBot", vendor: "Perplexity", pattern: /\bPerplexityBot\b/i, robotsToken: "PerplexityBot", category: "search_crawler", ipListUrls: ["https://www.perplexity.ai/perplexitybot.json"], extraCidrs: [] },
  { name: "Perplexity-User", vendor: "Perplexity", pattern: /\bPerplexity-User\b/i, robotsToken: "Perplexity-User", category: "user_fetcher", ipListUrls: ["https://www.perplexity.ai/perplexity-user.json"], extraCidrs: [] },
  { name: "Googlebot", vendor: "Google", pattern: /\bGooglebot\b/i, robotsToken: "Googlebot", category: "search_crawler", ipListUrls: [GOOGLE_LIST], extraCidrs: [] },
  { name: "bingbot", vendor: "Microsoft", pattern: /\bbingbot\b/i, robotsToken: "bingbot", category: "search_crawler", ipListUrls: ["https://www.bing.com/toolbox/bingbot.json"], extraCidrs: [] },
  { name: "Applebot", vendor: "Apple", pattern: /\bApplebot\b/i, robotsToken: "Applebot", category: "search_crawler", ipListUrls: ["https://search.developer.apple.com/applebot.json"], extraCidrs: [] },
  { name: "DuckAssistBot", vendor: "DuckDuckGo", pattern: /\bDuckAssistBot\b/i, robotsToken: "DuckAssistBot", category: "search_crawler", ipListUrls: [], extraCidrs: [] },
  { name: "meta-externalagent", vendor: "Meta", pattern: /\bmeta-externalagent\b/i, robotsToken: "meta-externalagent", category: "training_crawler", ipListUrls: [], extraCidrs: [] },
  { name: "meta-externalfetcher", vendor: "Meta", pattern: /\bmeta-externalfetcher\b/i, robotsToken: "meta-externalfetcher", category: "user_fetcher", ipListUrls: [], extraCidrs: [] },
  { name: "Amazonbot", vendor: "Amazon", pattern: /\bAmazonbot\b/i, robotsToken: "Amazonbot", category: "training_crawler", ipListUrls: [], extraCidrs: [] },
  { name: "Bytespider", vendor: "ByteDance", pattern: /\bBytespider\b/i, robotsToken: "Bytespider", category: "training_crawler", ipListUrls: [], extraCidrs: [] },
  { name: "CCBot", vendor: "Common Crawl", pattern: /\bCCBot\b/, robotsToken: "CCBot", category: "training_crawler", ipListUrls: [], extraCidrs: [] },
  { name: "MistralAI-User", vendor: "Mistral", pattern: /\bMistralAI-User\b/i, robotsToken: "MistralAI-User", category: "user_fetcher", ipListUrls: [], extraCidrs: [] },
];
