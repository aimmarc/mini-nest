import { ConfigModule, DynamicModule, Module } from "../../libs/nest";
import { ConfigService } from "../../libs/nest/config/service";
import { DbController } from "./db.controller";
import { DatabaseRepository } from "./db.repository";
import { PrismaMariaDb } from "@prisma/adapter-mariadb";
import { PrismaClient } from "../../generated/prisma/client";
import { CacheModule } from "../cache/cache.module";

/**
 * 数据库模块：forRootAsync 异步装配样本。
 * 依赖链由容器拓扑保证：ConfigService 先就绪 → 工厂取值建 PrismaClient → Repository 注入。
 * Prisma 7 无内置引擎：必须传 driver adapter（mariadb 驱动兼容 MySQL），池参数由 adapter 管理。
 * 建连是惰性的（首个查询才真正握手），启动不阻塞、坏配置在首个查询暴露。
 */
@Module({})
export class DBModule {
  static forRootAsync(): DynamicModule {
    return {
      module: DBModule,
      // CacheModule：DbController 分页查询的声明式缓存依赖它 exports 的 CacheInterceptor
      imports: [ConfigModule, CacheModule], // 声明依赖：工厂要取 ConfigService
      controllers: [DbController],
      providers: [
        {
          provide: "PRISMA_CLIENT", // 全应用单例，owner 归属本模块容器
          inject: [ConfigService],
          useFactory: (config: ConfigService) => {
            const mysql = config.get("mysql");
            const adapter = new PrismaMariaDb({
              host: mysql.host,
              port: mysql.port,
              user: mysql.user,
              password: mysql.password,
              database: mysql.database,
            });
            return new PrismaClient({ adapter }); // ← 工厂必须返回值，容器物化的就是它
          },
        },
        DatabaseRepository,
      ],
      exports: ["PRISMA_CLIENT", DatabaseRepository],
    };
  }
}
