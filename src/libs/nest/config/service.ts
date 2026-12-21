import { readFileSync } from "fs";
import { Injectable } from "../di/injectable";
import { ConfigOptions } from "../types";
import { parse } from "dotenv";
import { existsSync } from "fs";

@Injectable()
export class ConfigService {
  private store: Record<string, any> = {};
  private cache: Record<string, any> = {};

  constructor(options: ConfigOptions) {
    if (!options.ignoreEnvFile) {
      for (const path of options.envFilePath ?? [".env"]) {
        if (existsSync(path)) {
          const parsed = parse(readFileSync(path));
          for (const [key, value] of Object.entries(parsed)) {
            if (!(key in process.env)) process.env[key] = value;
          }
          Object.assign(this.store, parsed); // dotenv 解析，后读覆盖
        }
      }
    }
    for (const factory of options.load ?? []) {
      this.store[factory.provide] = factory.useFactory(); // registerAs 命名空间
    }
    if (options.cache) this.cache = { ...this.store }; // 解析定稿
  }

  get<T = any>(path: string, defaultValue?: T): T {
    const value = path
      .split(".")
      .reduce<any>(
        (node, key) => (node == null ? undefined : node[key]),
        this.store,
      );
    return value ?? defaultValue;
  }
}
