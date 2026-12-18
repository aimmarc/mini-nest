import { Global, Module } from "../../libs/nest";
import { LoggerService } from "./logger.service";
import { Logger2Service } from "./logger2.service";
import { UserService } from "../user/user.service";

@Global()
@Module({
  providers: [
    LoggerService,
    Logger2Service,
    { provide: "LOG_LEVEL", useValue: "debug" },
  ],
  exports: [LoggerService, Logger2Service, "LOG_LEVEL"],
})
export class LoggerModule {}
