import { Module } from "../ioc/module";
import { ConfigFactory, ConfigOptions, DynamicModule } from "../types";
import { ConfigService } from "./service";

@Module({})
export class ConfigModule {
  static forRoot(options: ConfigOptions = {}): DynamicModule {
    return {
      global: options.isGlobal,
      module: ConfigModule,
      providers: [
        ConfigService,
        { provide: "CONFIG_OPTIONS", useValue: options },
        {
          provide: ConfigService,
          inject: ["CONFIG_OPTIONS"],
          useFactory: (options) => new ConfigService(options),
        },
      ],
      exports: [ConfigService],
    };
  }
}

export function registerAs(
  token: string,
  factory: () => Record<string, any>,
): ConfigFactory {
  return {
    provide: token,
    useFactory: factory,
  };
}
