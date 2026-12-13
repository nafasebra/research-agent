# Research Agent

An AI-powered research agent that investigates a given topic, gathers information from different sources, analyzes the findings, and generates a structured research report.

## Understand What We Are Building

Imagine a user submits the following request:

> Research React Server Components and explain their advantages and disadvantages.

The agent should be able to perform the following steps:

1. Analyze the user's request.
2. Break down the topic into smaller research questions.
3. Determine what information is needed to answer those questions.
4. Use web search tools to find relevant information.
5. Retrieve relevant web pages and extract their content.
6. Analyze and compare information from multiple sources.
7. Perform additional searches if the collected information is insufficient.
8. Generate a structured research report.
9. Include sources and references in the final report.

The key point is:

**The agent should not simply be a predefined sequence of function calls. It should be able to make decisions about what to do next based on the information it gathers.**

## Features

- Search the web for relevant information.
- Gather information from multiple sources.
- Analyze and summarize collected data.
- Generate structured research reports.
- Provide source references for findings.


## structure

```
                User
                  |
                  v
            Research Agent
                  |
                  v
              Planner
                  |
                  v
             LLM (OpenRouter)
                  |
                  v
          Tool Calling Decision
                  |
          +-------+-------+
          |               |
          v               v
      Web Search       Web Fetch
          |               |
          v               v
       Results         Web Pages
          |               |
          +-------+-------+
                  |
                  v
             Research Memory
                  |
                  v
              Analyzer
                  |
                  v
             Report Writer
                  |
                  v
             Final Report
```

## Tech Stack

- TypeScript
- LLM API
- Web Search API

## Goal

The goal of this project is to explore AI Agent development, understand tool calling, planning, context management, and the agent execution loop.
