import { Injectable } from "./libs/nest";

@Injectable()
export class LoggerService {
  log(
    data: { module?: string; provider?: string; methodName?: string } & Record<
      string,
      any
    >,
  ) {
    console.log("打日志", data);
  }
}
