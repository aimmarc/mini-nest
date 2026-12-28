/**
 * LoggerService 升级版自动化测试：
 * trace 上下文 / traceId 自动附加 / 级别过滤 / Error 展平 / context 落字段。
 * 运行：npm test（构建后 node --test dist/tests/）
 */
import "reflect-metadata";
import { test } from "node:test";
import assert from "node:assert/strict";
import { Writable } from "node:stream";
import pino from "pino";
import { LoggerService } from "../modules/logger/logger.service";
import { Logger2Service } from "../modules/logger/logger2.service";
import { runWithTrace, getTraceId } from "../modules/logger/trace.context";

/** 捕获 pino 输出的内存 sink：每行 JSON 反序列化进数组 */
function capture() {
  const lines: any[] = [];
  const stream = new Writable({
    write(chunk: any, _enc: any, cb: any) {
      lines.push(JSON.parse(chunk.toString()));
      cb();
    },
  });
  return { lines, stream };
}

/** 构造一个 sink 被替换成内存捕获的 LoggerService（不污染 stdout） */
function makeCaptureLogger() {
  const svc = new LoggerService(new Logger2Service());
  const cap = capture();
  svc.root = pino({ level: "info" }, cap.stream); // 测试专用：替换内部实例
  return { svc, cap };
}

// ── trace 上下文 ───────────────────────────────────────────────────────────

test("trace：runWithTrace 内可取 traceId，跨 await 保持一致，外层取不到", async () => {
  const seen: (string | undefined)[] = [];
  await runWithTrace(async () => {
    seen.push(getTraceId());
    await Promise.resolve(); // 模拟异步链路（Koa/Service 的 await）
    seen.push(getTraceId());
  });
  assert.ok(seen[0]);
  assert.equal(seen[0], seen[1]); // 同一请求链路 traceId 一致
  assert.equal(getTraceId(), undefined); // 上下文外（启动期）取不到
});

test("trace：嵌套 runWithTrace 各自独立", async () => {
  let outer = "";
  let inner = "";
  await runWithTrace(async () => {
    outer = getTraceId()!;
    await runWithTrace(async () => {
      inner = getTraceId()!;
    });
    assert.equal(getTraceId(), outer); // 内层结束后恢复外层
  });
  assert.notEqual(outer, inner);
});

// ── LoggerService 结构化输出 ───────────────────────────────────────────────

test("log：自动附加 traceId，输出为结构化 JSON", async () => {
  const { svc, cap } = makeCaptureLogger();
  await runWithTrace(async () => {
    svc.log({ event: "test", bizId: 42 });
  });
  assert.equal(cap.lines.length, 1);
  const line = cap.lines[0];
  assert.equal(line.event, "test");
  assert.equal(line.bizId, 42);
  assert.ok(line.traceId); // 请求链路内的日志自动带 traceId
  assert.equal(line.level, 30); // pino: 30 = info
});

test("log：不在 trace 上下文中（启动期）不带 traceId 字段", async () => {
  const { svc, cap } = makeCaptureLogger();
  svc.log({ msg: "bootstrap" }, "bootstrap");
  assert.equal(cap.lines[0].traceId, undefined);
  assert.equal(cap.lines[0].module, "bootstrap"); // context 落到 module 字段
});

test("context：第二参数作为组件名落到 module 字段（框架层标识自己）", async () => {
  const { svc, cap } = makeCaptureLogger();
  svc.info({ path: "/app/test" }, "http.access");
  assert.equal(cap.lines[0].module, "http.access");
  assert.equal(cap.lines[0].path, "/app/test");
});

test("error：Error 对象展平为 name + message + stack，不丢堆栈", async () => {
  const { svc, cap } = makeCaptureLogger();
  svc.error(new Error("boom"), "unit.test");
  const line = cap.lines[0];
  assert.equal(line.level, 50); // pino: 50 = error
  assert.equal(line.message, "boom");
  assert.ok(line.stack?.includes("boom")); // 展平后 JSON 里保留堆栈
});

test("error：对象字段里藏的 Error 也被展平", async () => {
  const { svc, cap } = makeCaptureLogger();
  svc.error({ event: "db.fail", err: new Error("timeout") });
  const line = cap.lines[0];
  assert.equal(line.err.message, "timeout");
  assert.ok(line.err.stack);
});

test("级别：root 级别为 info 时 debug 被过滤，warn/error 放行", async () => {
  const { svc, cap } = makeCaptureLogger();
  svc.debug({ hidden: true });
  svc.warn({ shown: "warn" });
  svc.error({ shown: "error" });
  assert.equal(cap.lines.length, 2);
  assert.equal(cap.lines[0].level, 40); // pino: 40 = warn
  assert.equal(cap.lines[1].level, 50);
});

test("兼容：旧调用 log({ sss: '111' }) 行为不破坏（别名 info）", async () => {
  const { svc, cap } = makeCaptureLogger();
  svc.log({ sss: "111" }); // app.controller.test() 里的历史调用
  assert.equal(cap.lines.length, 1);
  assert.equal(cap.lines[0].sss, "111");
});
