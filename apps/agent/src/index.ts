import { createAppContext, buildServer } from "./server.js";
import { isLarkConfigured } from "./config.js";
import { isLarkWsMode, startLarkWsClient } from "./lark/ws-service.js";

/**
 * 应用入口：组装依赖并启动 Fastify HTTP 服务；可选启动飞书长连接。
 *
 * 用途：pnpm dev / node dist/index.js 启动 hr-agent L2 主控。
 *
 * @returns 无（进程常驻监听）
 * @throws 环境配置错误或端口占用时 process.exit(1)
 */
async function main() {
  const ctx = createAppContext();
  const app = await buildServer(ctx);

  const { AGENT_HOST, AGENT_PORT } = ctx.env;
  await app.listen({ host: AGENT_HOST, port: AGENT_PORT });
  console.log(`hr-agent 服务已启动: http://${AGENT_HOST}:${AGENT_PORT}`);

  if (isLarkWsMode(ctx.env) && isLarkConfigured(ctx.env)) {
    await startLarkWsClient(ctx);
    console.log(
      "飞书接入模式: 长连接（请在后台「事件配置」「回调配置」均选择长连接，并保持本进程运行）",
    );
  } else if (isLarkWsMode(ctx.env)) {
    console.warn("LARK_CONNECTION_MODE=websocket 但未配置飞书凭证，长连接未启动");
  }
}

main().catch((err) => {
  console.error("启动失败:", err);
  process.exit(1);
});
