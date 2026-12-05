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

// 核心编排器
export * from "./core/executor";
