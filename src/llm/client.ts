import "dotenv/config";
import process from "node:process";
import { OpenRouter } from "@openrouter/sdk";
import type { ChatMessages } from "@openrouter/sdk/models";

const apiKey = process.env.OPENROUTER_API_KEY;
if (!apiKey) {
  throw new Error(
    "OPENROUTER_API_KEY is not set. Copy env-example to .env and add your key.",
  );
}

export const model = process.env.CURRENT_MODEL;

export const client = new OpenRouter({
  apiKey,
  appTitle: "Research Agent",
  // httpReferer: "https://github.com/nafasebra/research-agent", // your app httpreferer
});

export async function chat(messages: ChatMessages[]): Promise<string> {
  const result = await client.chat.send({
    chatRequest: {
      model,
      messages,
    },
  });

  const content = result.choices[0]?.message.content;
  if (typeof content === "string") {
    return content;
  }
  if (Array.isArray(content)) {
    return content
      .map((part) => (part.type === "text" ? part.text : ""))
      .join("");
  }
  return "";
}
