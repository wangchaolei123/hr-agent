import { afterEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { OpenAIClient } from "./openai-client.js";
import type { Env } from "../config.js";

const originalFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = originalFetch;
});

describe("OpenAIClient", () => {
  it("uses json_object response format for DeepSeek-compatible endpoints", async () => {
    const requests: unknown[] = [];
    globalThis.fetch = async (_input, init) => {
      requests.push(JSON.parse(String(init?.body)));
      return Response.json({
        choices: [{ message: { content: "{\"title\":\"Java\",\"skills\":[\"Java\"],\"screeningCriteria\":[\"Java\"]}" } }],
      });
    };

    const client = new OpenAIClient(
      makeEnv({
        OPENAI_BASE_URL: "https://api.deepseek.com/v1",
        OPENAI_MODEL: "deepseek-chat",
      }),
    );

    await client.chatStructured(
      [{ role: "user", content: "请解析岗位 JSON" }],
      {
        schemaName: "job_requirement",
        jsonSchema: {
          type: "object",
          properties: { title: { type: "string" } },
          required: ["title"],
        },
      },
    );

    const body = requests[0] as { response_format: { type: string } };
    assert.equal(body.response_format.type, "json_object");
  });

  it("retries with json_object when json_schema is unavailable", async () => {
    const responseFormats: string[] = [];
    globalThis.fetch = async (_input, init) => {
      const body = JSON.parse(String(init?.body)) as {
        response_format: { type: string };
      };
      responseFormats.push(body.response_format.type);

      if (body.response_format.type === "json_schema") {
        return new Response(
          JSON.stringify({
            error: {
              message: "This response_format type is unavailable now",
            },
          }),
          { status: 400 },
        );
      }

      return Response.json({
        choices: [{ message: { content: "{\"title\":\"Java\",\"skills\":[\"Java\"],\"screeningCriteria\":[\"Java\"]}" } }],
      });
    };

    const client = new OpenAIClient(makeEnv());
    await client.chatStructured(
      [{ role: "user", content: "请解析岗位 JSON" }],
      {
        schemaName: "job_requirement",
        jsonSchema: {
          type: "object",
          properties: { title: { type: "string" } },
          required: ["title"],
        },
      },
    );

    assert.deepEqual(responseFormats, ["json_schema", "json_object"]);
  });
});

function makeEnv(overrides: Partial<Env> = {}): Env {
  return {
    OPENAI_BASE_URL: "https://api.openai.com/v1",
    OPENAI_API_KEY: "test-key",
    OPENAI_MODEL: "gpt-4o-mini",
    LARK_CONNECTION_MODE: "webhook",
    AGENT_HOST: "127.0.0.1",
    AGENT_PORT: 3000,
    DATABASE_PATH: ":memory:",
    RATE_LIMIT_PER_MINUTE: 10,
    OPENCLAW_CHINA_ENABLED: false,
    OPENCLAW_CHINA_CHANNEL: "feishu",
    ...overrides,
  };
}
