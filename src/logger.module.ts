import { Global, Module } from "./libs/nest";
import { LoggerService } from "./logger.service";
import { Logger2Service } from "./logger2.service";
import { UserService } from "./user.service";

@Global()
@Module({
  providers: [LoggerService, Logger2Service],
  exports: [LoggerService, Logger2Service],
})
export class LoggerModule {}
