import { Module } from "./libs/nest";
import { LoggerService } from "./logger.service";

@Module({
  global: true,
  providers: [LoggerService],
  exports: [LoggerService],
})
export class LoggerModule {}
