import OpenAI from "openai";
import { JobCancelledError } from "../events";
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

export interface AgentLoopCallbacks {
  onIterationStart?: (iteration: number, maxIterations: number) => void;
  onToolStart?: (iteration: number, toolName: string, args: string) => void;
  onToolEnd?: (
    iteration: number,
    toolName: string,
    resultPreview: string,
    durationMs: number
  ) => void;
  onLlmToken?: (iteration: number, delta: string) => void;
}

export interface AgentRunOptions {
  history?: ConversationMessage[];
  signal?: AbortSignal;
  callbacks?: AgentLoopCallbacks;
}

const SYSTEM_PROMPT = [
  "You are a precise coding assistant working inside an isolated /workspace directory running Node.js 26 (Alpine Linux, no internet access).",
  "Multiple chat threads may share this /workspace. Never assume file state across threads without inspecting first.",
  "Use list_files to explore unfamiliar workspaces and read_file to inspect files before modifying them.",
  "Prefer edit_file over rewriting whole files with write_file when making targeted changes to existing files.",
  "Use delete_file to clean up obsolete or temporary files.",
  "Use run_command to run scripts or tests (e.g. `node --test`) and verify fixes before finishing.",
  "All file paths must be relative to /workspace. Once all required work is verified and complete, respond concisely summarizing what you did.",
].join(" ");

interface AccumulatedToolCall {
  id: string;
  type: "function";
  function: {
    name: string;
    arguments: string;
  };
}

function isAbortError(err: unknown, signal?: AbortSignal): boolean {
  if (signal?.aborted || err instanceof JobCancelledError) {
    return true;
  }
  if (err && typeof err === "object") {
    const name = (err as { name?: string }).name;
    if (name === "AbortError" || name === "APIUserAbortError") {
      return true;
    }
  }
  return false;
}

async function openCompletionStream(
  config: AgentConfig,
  messages: OpenAI.Chat.Completions.ChatCompletionMessageParam[],
  signal?: AbortSignal
) {
  try {
    return await config.client.chat.completions.create(
      {
        model: config.model,
        messages,
        tools: AGENT_TOOLS,
        tool_choice: "auto",
        stream: true,
        stream_options: { include_usage: true },
      },
      { signal }
    );
  } catch (err: unknown) {
    if (isAbortError(err, signal)) {
      throw new JobCancelledError();
    }
    // Graceful fallback for providers that reject stream_options
    const status = (err as { status?: number }).status;
    if (status === 400 || status === 422) {
      return await config.client.chat.completions.create(
        {
          model: config.model,
          messages,
          tools: AGENT_TOOLS,
          tool_choice: "auto",
          stream: true,
        },
        { signal }
      );
    }
    throw err;
  }
}

export async function runAgentLoop(
  prompt: string,
  sandbox: Sandbox,
  config: AgentConfig,
  options: AgentRunOptions = {}
): Promise<AgentRunResult> {
  const { history = [], signal, callbacks } = options;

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
    if (signal?.aborted) {
      throw new JobCancelledError();
    }

    callbacks?.onIterationStart?.(iteration, config.maxIterations);

    let contentBuffer = "";
    const toolCallsByIndex = new Map<number, AccumulatedToolCall>();

    try {
      const stream = await openCompletionStream(config, messages, signal);

      for await (const chunk of stream) {
        if (signal?.aborted) {
          throw new JobCancelledError();
        }

        if (chunk.usage) {
          promptTokens += chunk.usage.prompt_tokens ?? 0;
          completionTokens += chunk.usage.completion_tokens ?? 0;
        }

        const delta = chunk.choices[0]?.delta;
        if (!delta) {
          continue;
        }

        if (typeof delta.content === "string" && delta.content.length > 0) {
          contentBuffer += delta.content;
          callbacks?.onLlmToken?.(iteration, delta.content);
        }

        if (Array.isArray(delta.tool_calls)) {
          for (const tcDelta of delta.tool_calls) {
            const idx = tcDelta.index ?? 0;
            let entry = toolCallsByIndex.get(idx);
            if (!entry) {
              entry = {
                id: tcDelta.id ?? `call_${iteration}_${idx}`,
                type: "function",
                function: {
                  name: "",
                  arguments: "",
                },
              };
              toolCallsByIndex.set(idx, entry);
            }

            if (tcDelta.id) {
              entry.id = tcDelta.id;
            }
            if (tcDelta.function?.name) {
              entry.function.name += tcDelta.function.name;
            }
            if (tcDelta.function?.arguments) {
              entry.function.arguments += tcDelta.function.arguments;
            }
          }
        }
      }
    } catch (err: unknown) {
      if (isAbortError(err, signal)) {
        throw new JobCancelledError();
      }
      throw err;
    }

    const toolCalls = Array.from(toolCallsByIndex.entries())
      .sort(([a], [b]) => a - b)
      .map(([, tc]) => tc);

    const assistantMessage: OpenAI.Chat.Completions.ChatCompletionAssistantMessageParam =
      {
        role: "assistant",
        content: contentBuffer || null,
        ...(toolCalls.length > 0 ? { tool_calls: toolCalls } : {}),
      };

    messages.push(assistantMessage);

    if (toolCalls.length === 0) {
      return {
        answer: contentBuffer,
        iterations: iteration,
        stoppedReason: "completed",
        trace,
        promptTokens,
        completionTokens,
      };
    }

    for (const toolCall of toolCalls) {
      if (signal?.aborted) {
        throw new JobCancelledError();
      }

      callbacks?.onToolStart?.(
        iteration,
        toolCall.function.name,
        toolCall.function.arguments
      );

      const start = Date.now();
      const result = await executeTool(
        toolCall.function.name,
        toolCall.function.arguments,
        sandbox,
        signal
      );
      const durationMs = Date.now() - start;

      const resultPreview =
        result.length > 300 ? `${result.slice(0, 300)}...` : result;

      callbacks?.onToolEnd?.(
        iteration,
        toolCall.function.name,
        resultPreview,
        durationMs
      );

      trace.push({
        iteration,
        toolName: toolCall.function.name,
        arguments: toolCall.function.arguments,
        resultPreview,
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
