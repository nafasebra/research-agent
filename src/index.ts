import process, { stdin, stdout } from "node:process";
import { createInterface } from "node:readline/promises";
import { chat } from "./llm/client.js";

async function main() {
  const rl = createInterface({ input: stdin, output: stdout });

  try {
    const topic = (await rl.question("What should I research? ")).trim();
    if (!topic) {
      console.log("No topic provided. Exiting.");
      return;
    }

    console.log("\nResearching...\n");

    const answer = await chat([
      {
        role: "system",
        content:
          "You are a research assistant. Give clear, well-structured answers with sources when possible.",
      },
      { role: "user", content: topic },
    ]);

    console.log(answer);
  } finally {
    rl.close();
  }
}

main().catch((error: unknown) => {
  console.error("Error:", error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
