import { Injectable } from "../../libs/nest";
import { Logger2Service } from "./logger2.service";

@Injectable()
export class LoggerService {
  constructor(readonly logger2Service: Logger2Service) {}

  log(
    data: { module?: string; provider?: string; methodName?: string } & Record<
      string,
      any
    >,
  ) {
    console.log("打日志", data);
  }
}
