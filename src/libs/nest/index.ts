import "reflect-metadata";

// 公共类型与元数据 key
export * from "./types";

// IoC：容器与登记边界
export * from "./ioc/container";
export * from "./ioc/module";

// DI：注入标记
export * from "./di/injectable";

// HTTP：Web 层装饰器
export * from "./http/controller";
export * from "./http/route";
export * from "./http/param";
export * from "./http/render";
export * from "./http/serve-static";

// 核心编排器
export * from "./core/executor";
export { ConsoleLogger } from "./core/logger";

// AOP
export { HttpError } from "./core/validator";
export { applyPipes } from "./core/pipes";

export * from "./aop/guards";
export * from "./aop/interceptor";
export * from "./aop/filter";

export * from "./config/module";
export { ConfigService } from "./config/service";
