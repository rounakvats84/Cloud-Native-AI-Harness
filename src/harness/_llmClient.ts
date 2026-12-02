import OpenAI from "openai";
import { env } from "../config";

export function createLlmClient(): OpenAI {
  return new OpenAI({
    apiKey: env.LLM_API_KEY,
    baseURL: env.LLM_BASE_URL,
  });
}
