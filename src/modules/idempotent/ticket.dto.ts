import { Type } from "class-transformer";
import {
  IsBoolean,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
} from "class-validator";

export class CreateTicketDto {
  /** 客户端生成的唯一请求标识（幂等键来源）——同一标识短时间内的重复提交被识别为同一次请求 */
  @IsNotEmpty()
  @IsString()
  requestId!: string;

  @IsNotEmpty()
  @IsString()
  title!: string;

  /** 演示用：拉长业务处理窗口（毫秒），让第二个并发请求能观察到"处理中"409 */
  @Type(() => Number)
  @IsInt()
  @IsOptional()
  delayMs?: number;

  /** 演示用：模拟业务失败，验证失败后占位被释放、同一 requestId 可以重试 */
  @IsBoolean()
  @IsOptional()
  simulateError?: boolean;
}
