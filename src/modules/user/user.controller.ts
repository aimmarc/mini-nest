import {
  Body,
  Controller,
  Get,
  Post,
  Query,
  UseInterceptors,
} from "../../libs/nest";
import { CacheInterceptor } from "../cache/cache.interceptor";
import { CacheKey, CacheTTL } from "../cache/cache.decorators";
import { UserInfoDto, UserLoginDto } from "./user.dto";
import { PipeToIntTransform } from "./user.pipes";

@Controller("/user")
export class UserController {
  @Post("/login")
  login(@Body() body: UserLoginDto) {
    console.log(body);
    return {
      code: 200,
      data: "ok！",
    };
  }

  /**
   * 跨模块声明式缓存（CacheModule exports → UserModule imports）：
   * 动态 key 按查询串拼装——不同 query 各自独立缓存，
   * 同一 query 10 秒内重复请求返回同一份（x-cache: HIT）。
   *
   * 验证：
   * curl -i "http://localhost:3000/user/userinfo?isValid=1"        # MISS
   * curl -i "http://localhost:3000/user/userinfo?isValid=1"        # HIT，同值
   * curl -i "http://localhost:3000/user/userinfo?isValid=2"        # MISS（key 不同）
   */
  @Get("/userinfo")
  @UseInterceptors(CacheInterceptor)
  @CacheKey((ctx) => `userinfo:${JSON.stringify(ctx.query)}`)
  @CacheTTL(10)
  userinfo(
    @Query() query: UserInfoDto,
    @Query("isValid", new PipeToIntTransform()) isValid: number,
  ) {
    return {
      code: 200,
      data: {
        username: "admin",
        age: 11,
        isValid: 1,
        servedAt: Date.now(), // 缓存命中时此值不变——handler 未执行的铁证
      },
    };
  }
}
