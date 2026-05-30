import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  buildGreetingUserPrompt,
  buildJobParseUserPrompt,
  GREETING_SYSTEM_PROMPT,
  JOB_PARSE_JSON_SCHEMA,
} from "./greeting-prompt.js";

describe("GREETING_SYSTEM_PROMPT", () => {
  it("requires generic template and human review when no candidate", () => {
    assert.match(GREETING_SYSTEM_PROMPT, /无候选人/);
    assert.match(GREETING_SYSTEM_PROMPT, /needsHumanReview=true/);
    assert.match(GREETING_SYSTEM_PROMPT, /通用招呼模板/);
  });

  it("forbids fabricating unrevealed candidate experience", () => {
    assert.match(GREETING_SYSTEM_PROMPT, /禁止/);
    assert.match(GREETING_SYSTEM_PROMPT, /编造/);
    assert.match(GREETING_SYSTEM_PROMPT, /未出现/);
  });

  it("covers insufficient info, mismatch, refusal, and sensitive rules", () => {
    assert.match(GREETING_SYSTEM_PROMPT, /信息不足/);
    assert.match(GREETING_SYSTEM_PROMPT, /不匹配/);
    assert.match(GREETING_SYSTEM_PROMPT, /拒绝/);
    assert.match(GREETING_SYSTEM_PROMPT, /禁止歧视/);
    assert.match(GREETING_SYSTEM_PROMPT, /夸大承诺/);
  });
});

describe("prompt builders", () => {
  it("builds a job parse prompt from HR input", () => {
    const prompt = buildJobParseUserPrompt("帮我找 Java 开发，3年以上经验");
    assert.match(prompt, /Java 开发/);
    assert.match(prompt, /输出 JSON/);
  });

  it("asks the LLM to enrich sparse role skills", () => {
    const prompt = buildJobParseUserPrompt("帮我招个 python 开发");
    assert.match(prompt, /补充该岗位常见技能栈/);
    assert.match(prompt, /Django/);
    assert.match(prompt, /FastAPI/);
    assert.match(prompt, /筛选标准/);
  });

  it("builds a generic greeting prompt that requires review without candidate", () => {
    const prompt = buildGreetingUserPrompt({
      title: "Java 开发",
      skills: ["Java"],
      screeningCriteria: ["熟悉 Java"],
    });
    assert.match(prompt, /暂无具体候选人/);
    assert.match(prompt, /needsHumanReview=true/);
    assert.match(prompt, /禁止编造/);
  });

  it("forbids fabricating when candidate fields exist", () => {
    const prompt = buildGreetingUserPrompt(
      {
        title: "Java 开发",
        skills: ["Java", "Spring"],
        screeningCriteria: ["3 年 Java 经验"],
      },
      {
        name: "张三",
        skills: ["Java"],
        experienceYears: 3,
        platform: "mock",
      },
    );
    assert.match(prompt, /仅可使用以下字段/);
    assert.match(prompt, /禁止编造未出现的经历/);
    assert.match(prompt, /张三/);
    assert.match(prompt, /3年/);
  });

  it("adds decline hint when candidate summary shows refusal", () => {
    const prompt = buildGreetingUserPrompt(
      {
        title: "Java 开发",
        skills: ["Java"],
        screeningCriteria: ["熟悉 Java"],
      },
      {
        skills: ["Java"],
        summary: "暂不考虑新机会，已拒绝类似岗位",
        platform: "mock",
      },
    );
    assert.match(prompt, /拒绝或无意向/);
    assert.match(prompt, /needsHumanReview=true/);
  });

  it("adds insufficient info hint when candidate fields are mostly unknown", () => {
    const prompt = buildGreetingUserPrompt(
      {
        title: "Java 开发",
        skills: ["Java"],
        screeningCriteria: ["熟悉 Java"],
      },
      {
        skills: [],
        platform: "mock",
      },
    );
    assert.match(prompt, /关键信息不足/);
    assert.match(prompt, /riskFlags/);
  });

  it("requires core fields in the job parse JSON schema", () => {
    assert.deepEqual(JOB_PARSE_JSON_SCHEMA.required, [
      "title",
      "skills",
      "screeningCriteria",
    ]);
    assert.ok("businessDirection" in JOB_PARSE_JSON_SCHEMA.properties);
  });
});
