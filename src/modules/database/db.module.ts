import { ConfigModule, DynamicModule, Module } from "../../libs/nest";
import { ConfigService } from "../../libs/nest/config/service";

function createConnection(options: any) {
  console.log("createConnection::::", options);
}

@Module({})
export class DBModule {
  static forRootAsync(): DynamicModule {
    return {
      module: DBModule,
      imports: [ConfigModule], // 声明依赖，取 ConfigService
      providers: [
        {
          provide: "MYSQL_CONNECTION", // 连接实例的 token
          inject: [ConfigService], // 注入 ConfigService
          useFactory: async (config: ConfigService) => {
            const mysql = config.get("mysql"); // 取命名空间
            return createConnection({
              host: mysql.host,
              port: mysql.port,
              user: mysql.user,
              password: mysql.password,
              database: mysql.database,
            });
          },
        },
      ],
      exports: ["MYSQL_CONNECTION"],
    };
  }
}
