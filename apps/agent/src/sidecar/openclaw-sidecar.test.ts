import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  FeishuChinaSidecar,
  MockOpenClawSidecar,
  type FeishuSendParams,
} from "./openclaw-sidecar.js";

describe("MockOpenClawSidecar", () => {
  it("reports enabled flag and never throws on send", async () => {
    const disabled = new MockOpenClawSidecar(false);
    assert.equal(disabled.isEnabled(), false);

    const enabled = new MockOpenClawSidecar(true);
    assert.equal(enabled.isEnabled(), true);

    await assert.doesNotReject(
      enabled.sendNotification({
        channel: "feishu",
        recipientId: "ou_hr",
        title: "标题",
        content: "正文",
      }),
    );
  });
});

describe("FeishuChinaSidecar", () => {
  it("is enabled only when appId and appSecret present", () => {
    const ok = new FeishuChinaSidecar(
      { appId: "app", appSecret: "secret" },
      async () => ({ messageId: "m", chatId: "c" }),
    );
    assert.equal(ok.isEnabled(), true);

    const missing = new FeishuChinaSidecar(
      { appId: "", appSecret: "" },
      async () => ({ messageId: "m", chatId: "c" }),
    );
    assert.equal(missing.isEnabled(), false);
  });

  it("maps notification to feishu sender params", async () => {
    const calls: FeishuSendParams[] = [];
    const sidecar = new FeishuChinaSidecar(
      { appId: "app", appSecret: "secret" },
      async (params) => {
        calls.push(params);
        return { messageId: "m-1", chatId: "c-1" };
      },
    );

    await sidecar.sendNotification({
      channel: "feishu",
      recipientId: "ou_hr",
      title: "✅ 招聘审批已确认",
      content: "已创建发送任务",
      actions: [{ label: "查看任务", action: "view" }],
    });

    assert.equal(calls.length, 1);
    const call = calls[0]!;
    assert.equal(call.to, "ou_hr");
    assert.equal(call.receiveIdType, "open_id");
    assert.equal(call.cfg.appId, "app");
    assert.equal(call.cfg.appSecret, "secret");
    assert.match(call.text, /招聘审批已确认/);
    assert.match(call.text, /已创建发送任务/);
    assert.match(call.text, /查看任务/);
  });

  it("honors custom receiveIdType", async () => {
    const calls: FeishuSendParams[] = [];
    const sidecar = new FeishuChinaSidecar(
      { appId: "app", appSecret: "secret", receiveIdType: "chat_id" },
      async (params) => {
        calls.push(params);
        return { messageId: "m", chatId: "c" };
      },
    );

    await sidecar.sendNotification({
      channel: "feishu",
      recipientId: "oc_chat",
      title: "标题",
      content: "正文",
    });

    assert.equal(calls[0]?.receiveIdType, "chat_id");
  });

  it("propagates sender errors to the caller", async () => {
    const sidecar = new FeishuChinaSidecar(
      { appId: "app", appSecret: "secret" },
      async () => {
        throw new Error("飞书 API 失败");
      },
    );

    await assert.rejects(
      sidecar.sendNotification({
        channel: "feishu",
        recipientId: "ou_hr",
        title: "标题",
        content: "正文",
      }),
      /飞书 API 失败/,
    );
  });
});
