import { Global, Module } from "../../libs/nest";
import { LoggerService } from "./logger.service";
import { Logger2Service } from "./logger2.service";
import { UserService } from "../user/user.service";

export class ConfigToken {}

@Global()
@Module({
  providers: [
    LoggerService,
    Logger2Service,
    { provide: "LOG_LEVEL", useValue: "debug" },
    { provide: ConfigToken, useValue: "v" },
  ],
  exports: [LoggerService, Logger2Service, "LOG_LEVEL", ConfigToken],
})
export class LoggerModule {}
