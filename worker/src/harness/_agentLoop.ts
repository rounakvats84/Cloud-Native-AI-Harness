import OpenAI from "openai";
import type { Sandbox } from "../sandbox";
import { executeTool } from "./_executeTools";
import { AGENT_TOOLS } from "./_tools";

export interface ConversationMessage {
  role: "user" | "assistant";
  content: string;
}

export interface ToolTraceEntry {
  iteration: number;
  toolName: string;
  arguments: string;
  resultPreview: string;
  durationMs: number;
}

export interface AgentRunResult {
  answer: string;
  iterations: number;
  stoppedReason: "completed" | "max_iterations";
  trace: ToolTraceEntry[];
  promptTokens: number;
  completionTokens: number;
}

export interface AgentConfig {
  client: OpenAI;
  model: string;
  maxIterations: number;
}

const SYSTEM_PROMPT = [
  "You are a precise coding assistant working inside an isolated /workspace directory.",
  "Multiple chat threads may share this /workspace. Always inspect files with read_file before modifying them rather than assuming file contents from prior conversation.",
  "Use write_file to create or update files directly if the workspace is empty or new files are requested.",
  "All file paths must be relative to /workspace. Do not guess file contents when you can read them.",
  "Once all required file changes are complete, respond concisely summarizing what you did.",
].join(" ");

export async function runAgentLoop(
  prompt: string,
  sandbox: Sandbox,
  config: AgentConfig,
  history: ConversationMessage[] = []
): Promise<AgentRunResult> {
  const messages: OpenAI.Chat.Completions.ChatCompletionMessageParam[] = [
    { role: "system", content: SYSTEM_PROMPT },
    ...history.map((msg) => ({
      role: msg.role,
      content: msg.content,
    })),
    { role: "user", content: prompt },
  ];

  const trace: ToolTraceEntry[] = [];
  let promptTokens = 0;
  let completionTokens = 0;

  for (let iteration = 1; iteration <= config.maxIterations; iteration++) {
    const completion = await config.client.chat.completions.create({
      model: config.model,
      messages,
      tools: AGENT_TOOLS,
      tool_choice: "auto",
    });

    if (completion.usage) {
      promptTokens += completion.usage.prompt_tokens ?? 0;
      completionTokens += completion.usage.completion_tokens ?? 0;
    }

    const assistantMessage = completion.choices[0]?.message;
    if (!assistantMessage) {
      throw new Error("LLM returned an empty response choice.");
    }

    messages.push(assistantMessage);

    const toolCalls = assistantMessage.tool_calls;

    if (!toolCalls || toolCalls.length === 0) {
      return {
        answer: assistantMessage.content ?? "",
        iterations: iteration,
        stoppedReason: "completed",
        trace,
        promptTokens,
        completionTokens,
      };
    }

    for (const toolCall of toolCalls) {
      if (toolCall.type !== "function") {
        continue;
      }

      const start = Date.now();
      const result = await executeTool(
        toolCall.function.name,
        toolCall.function.arguments,
        sandbox
      );
      const durationMs = Date.now() - start;

      trace.push({
        iteration,
        toolName: toolCall.function.name,
        arguments: toolCall.function.arguments,
        resultPreview:
          result.length > 300 ? `${result.slice(0, 300)}...` : result,
        durationMs,
      });

      messages.push({
        role: "tool",
        tool_call_id: toolCall.id,
        content: result,
      });
    }
  }

  return {
    answer: "Reached maximum iteration limit before completing the task.",
    iterations: config.maxIterations,
    stoppedReason: "max_iterations",
    trace,
    promptTokens,
    completionTokens,
  };
}
